#!/usr/bin/env node
/**
 * shipyard-logcap — tee a command's output to a rotating file in $TMPDIR.
 *
 * Cross-platform Node implementation. Skills invoke this as a bare command;
 * PATH lookup finds `shipyard-logcap` (sh wrapper) on Unix and
 * `shipyard-logcap.cmd` on Windows.
 *
 * Purpose: when a verification command is run live, the unfiltered stream
 * disappears the moment it passes through a grep or a live tail. If a
 * different signal is needed later, the only recourse is to re-run the
 * command — burning tokens, time, and device minutes. This tool wraps the
 * command, tees raw stdout+stderr to a rotating file in tmp, and propagates
 * the child's exit code. Re-analysis happens over the captured file via
 * `tail` and `grep` subcommands — no re-run required.
 *
 * `run` is dumb I/O plumbing: no log parsing, keyword classification, or
 * platform detection beyond what's needed to locate tmp. Only `summary` reads
 * a capture for its meaning (run-summary.mjs), and nothing is proven by it.
 * The skill invoking this tool is the smart layer — it picks bounds based
 * on project context via the decision table in live-capture.md.
 *
 * Storage: $TMPDIR/shipyard/<project-hash>/<session>/<name>.log[.1][.2]...
 *   - project-hash via shipyard-resolver (worktree-aware; all worktrees of
 *     one project share one capture dir, matching plugin-data semantics).
 *   - session from $SHIPYARD_LOGCAP_SESSION (ship-execute sets it to
 *     <sprint>-wave-<N>) or per-shell-timestamp fallback.
 *
 * Not to be confused with Android's `adb logcat` — Shipyard-logc*a*p is the
 * output-capture wrapper; Android log*ca*t is a separate device-log stream.
 * Shipyard-logcap can wrap `adb logcat` to capture Android device logs (see
 * the "Android adb logcat" section in skills/ship-execute/references/live-
 * capture.md), but the two names refer to different tools.
 *
 * Usage:
 *   shipyard-logcap run <name> [--max-size S] [--max-files N]
 *     [--filter <regex>] [--duration <duration>] [--exit-file <path>] [--reuse] [--as <text>]
 *     [--gate] [--uses <resource>] [--wait <duration>] [--keep N] -- <command...>
 *
 * A run of the project's build or test tool waits at the build gate first
 * (build-gate.mjs). Exit 75 = QUEUED, not run (or RUNNING on the project's
 * runner, not finished): run the same command again.
 * Exit 69 from a configured runner = it could not run the command.
 *   shipyard-logcap run <name> [options] --cmd-file <path>
 *   shipyard-logcap view <name|latest> [--filter <regex>] [--since TS]
 *     [--until TS] [--max N] [--tail] [--count]
 *   shipyard-logcap summary <name|latest> [--json]
 *   shipyard-logcap tail <name|latest> [--filter <regex>] [--follow | --lines N]
 *   shipyard-logcap grep <name> <pattern> [--context N]
 *   shipyard-logcap list [--project]
 *   shipyard-logcap path <name|latest>
 *   shipyard-logcap probe
 *   shipyard-logcap prune [--older-than 24h] [--keep N]
 */

import { spawn } from "node:child_process";
import {
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createInterface } from "node:readline";
import { platform, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  getDataDir,
  getProjectHash,
  getProjectRoot,
  ShipyardResolverError,
} from "./shipyard-resolver.mjs";
import {
  captureSegments,
  readBounded,
  readRunMeta,
  runMetaPath,
  summarize,
  writeRunMeta,
} from "./run-summary.mjs";
import { argvOf, nameOfArgv, sameArgv, shellScriptOf } from "./command-argv.mjs";

// ─── Constants ──────────────────────────────────────────────────────────────

// Built-in safety fallback. Skills should always pick bounds explicitly via
// the decision table in live-capture.md; this exists only so the primitive
// doesn't crash if something upstream forgot. 500KB × 10 = 5MB ceiling.
const DEFAULT_MAX_SIZE = 500 * 1024;
const DEFAULT_MAX_FILES = 10;

// Minimum --max-size. Rationale: Node's child-process stdout pipe default
// is a 64 KB high-water mark, so individual data chunks can reach that
// size. When a single chunk exceeds --max-size we can't split it at an
// arbitrary byte without breaking text lines, so the file overflows the
// ceiling by up to one chunk. Setting the floor at 64 KB ensures the
// overflow is bounded to at most one chunk's worth — a well-understood
// size-based rotation semantic. Bounds tighter than this surprise users.
// Minimum --max-size bound. Historically 64K (matching Node's child-process
// pipe chunk size) because the old rotation logic couldn't split a chunk
// mid-text without breaking lines. With the carryOver-based line-boundary
// rotation in teeChunk (see ~line 366), line boundaries are preserved
// regardless of chunk size, so we can safely lower the floor to 1K. This
// enables tight bounds for testing and for commands with very small
// expected output where a 64K floor would mean "no rotation ever."
const MIN_MAX_SIZE = 1024;

// Capture name allowlist. Same shape as worktree name validation elsewhere
// in shipyard: first char alnum, 1-64 chars total, no path traversal, no
// reserved .lock suffix. Names become filenames on disk — strict by design.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESERVED_SUFFIXES = [".lock"];

// Breadcrumb log — one-line-per-event trail for `shipyard-context diagnose`.
// Capped at 1000 lines, rotated at 256KB. Errors here are swallowed; the
// breadcrumb must never break capture itself.
const BREADCRUMB_NAME = ".logcap.log";
const BREADCRUMB_MAX_LINES = 1000;
const BREADCRUMB_MAX_BYTES = 256 * 1024;
const LATEST_NAME = ".latest-logcap";
const DEFAULT_VIEW_MAX = 300;

// ─── Error types ────────────────────────────────────────────────────────────

class LogcapError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = "LogcapError";
    this.exitCode = exitCode;
  }
}

// ─── Path resolution ────────────────────────────────────────────────────────

/**
 * Return the per-project capture root:
 *   $TMPDIR/shipyard/<project-hash>/
 *
 * Uses the shared resolver for project-hash computation — same hash as
 * plugin-data, which is worktree-aware. Never duplicates resolver logic.
 */
function getProjectCaptureRoot() {
  let projectRoot;
  try {
    projectRoot = getProjectRoot();
  } catch (err) {
    if (err instanceof ShipyardResolverError) {
      throw new LogcapError(
        `shipyard-logcap: cannot resolve project root.\n${err.message}`,
      );
    }
    throw err;
  }
  const hash = getProjectHash(projectRoot);
  return join(tmpdir(), "shipyard", hash);
}

/**
 * Return the current session directory under the project capture root.
 *
 * Session resolution priority (first wins):
 *
 *   1. `$SHIPYARD_LOGCAP_SESSION` env var — highest priority, lets a user
 *      or test override on a per-command basis.
 *   2. `<SHIPYARD_DATA>/.active-logcap-session` file — the canonical
 *      in-project pointer set by ship-execute at wave-start. This is the
 *      bulletproof path: Bash tool calls in Claude Code don't share env
 *      state (each call spawns a fresh shell), so an `export` in one
 *      invocation doesn't propagate to the next. Writing the session
 *      name to a file bypasses env propagation entirely.
 *   3. Per-day fallback (`session-YYYYMMDD`) — lets a cross-command
 *      tail/grep in the same day still find earlier captures.
 *
 * ship-execute writes `.active-logcap-session` via the Write tool at the
 * start of each wave (`<sprint>-wave-<N>`) and clears it (or overwrites)
 * on the next wave. Other skills (ship-debug, ship-quick, ship-review)
 * benefit automatically — they don't need to know about sessions at all.
 */
function getSessionDir(captureRoot) {
  const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

  // 1. Env var — highest priority, allows overrides
  let session = process.env.SHIPYARD_LOGCAP_SESSION;
  if (session) {
    if (!SESSION_RE.test(session)) {
      throw new LogcapError(
        `shipyard-logcap: invalid SHIPYARD_LOGCAP_SESSION value. ` +
          `Must match [A-Za-z0-9][A-Za-z0-9._-]{0,127}.`,
      );
    }
    return join(captureRoot, session);
  }

  // 2. Active session file under SHIPYARD_DATA — the path that actually
  //    works across Claude Code Bash tool calls. Best-effort: if the
  //    resolver can't find the data dir (e.g., running outside a project)
  //    or the file is missing/unreadable/invalid, fall through silently.
  try {
    const dataDir = getDataDir({ silent: true });
    if (dataDir) {
      const sessionFile = join(dataDir, ".active-logcap-session");
      if (existsSync(sessionFile)) {
        const raw = readFileSync(sessionFile, "utf8").trim();
        if (raw && SESSION_RE.test(raw)) {
          return join(captureRoot, raw);
        }
        // Invalid content in session file → log a breadcrumb and fall
        // through to the per-day fallback. Don't fail loud — the user
        // may have hand-edited the file or a prior write corrupted it;
        // in either case the right thing is to keep capturing, not abort.
        writeBreadcrumb("invalid_session_file", {
          path: sessionFile,
          content_length: raw.length,
        });
      }
    }
  } catch {
    // Any resolver error → fall through. Logcap must remain usable
    // even if the plugin data dir is unreachable.
  }

  // 3. Per-day fallback
  session = getFallbackSession();
  return join(captureRoot, session);
}

/**
 * Fallback session when $SHIPYARD_LOGCAP_SESSION is unset. Uses a per-day
 * bucket (`session-YYYYMMDD`) instead of per-process so `run` and a
 * subsequent `list`/`tail`/`grep`/`path` in a different shell invocation
 * find each other. Same day → same session; cross-day → new bucket.
 * Skills that want tighter grouping (per-sprint-wave) set the env var.
 */
function getFallbackSession() {
  const now = new Date();
  const ts = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");
  return `session-${ts}`;
}

/**
 * Validate a capture name. Names become filenames; strict allowlist prevents
 * path traversal, reserved suffixes, and shell-surprising characters.
 */
function validateName(name) {
  if (!name || typeof name !== "string") {
    throw new LogcapError("shipyard-logcap: <name> is required.");
  }
  if (!NAME_RE.test(name)) {
    throw new LogcapError(
      `shipyard-logcap: invalid name "${name}". Must match ` +
        `[A-Za-z0-9][A-Za-z0-9._-]{0,63} (first char alnum, max 64 chars).`,
    );
  }
  for (const suffix of RESERVED_SUFFIXES) {
    if (name.endsWith(suffix)) {
      throw new LogcapError(
        `shipyard-logcap: name "${name}" uses reserved suffix "${suffix}".`,
      );
    }
  }
  if (name === "." || name === ".." || name === "latest" || name.includes("/") || name.includes("\\")) {
    throw new LogcapError(
      `shipyard-logcap: name "${name}" contains path separators or is reserved.`,
    );
  }
}

function getSessionDirForCurrentProject() {
  const captureRoot = getProjectCaptureRoot();
  return getSessionDir(captureRoot);
}

function latestMarkerPath() {
  return join(getSessionDirForCurrentProject(), LATEST_NAME);
}

function writeLatestName(name) {
  try {
    const marker = latestMarkerPath();
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, `${name}\n`);
  } catch {
    // Latest is a convenience pointer; capture must not depend on it.
  }
}

function resolveCaptureName(name) {
  if (name !== "latest") {
    validateName(name);
    return name;
  }
  const marker = latestMarkerPath();
  if (!existsSync(marker)) {
    throw new LogcapError(
      `shipyard-logcap: no latest capture in this session.\n` +
        `Run \`shipyard-logcap list\` to see available captures.`,
    );
  }
  const latest = readFileSync(marker, "utf8").trim();
  validateName(latest);
  return latest;
}

/** Resolve the live log file path for a capture name (not a rotated tail). */
function getLogPath(name) {
  name = resolveCaptureName(name);
  const captureRoot = getProjectCaptureRoot();
  const sessionDir = getSessionDir(captureRoot);
  return join(sessionDir, `${name}.log`);
}

function getSessionDirFromLogPath(logPath) {
  return dirname(logPath);
}

function getCaptureFilesNewestFirst(logPath) {
  const files = [logPath];
  for (let i = 1; i < 100; i++) {
    const rotated = `${logPath}.${i}`;
    if (!existsSync(rotated)) break;
    files.push(rotated);
  }
  return files;
}

function getCaptureFilesOldestFirst(logPath) {
  return getCaptureFilesNewestFirst(logPath).reverse();
}

// ─── Size parsing ───────────────────────────────────────────────────────────

/**
 * Parse a human size string ("500K", "2M", "1G", or plain bytes) into bytes.
 * Used for --max-size and the built-in defaults.
 */
function parseSize(input) {
  if (typeof input === "number") return input;
  const match = /^(\d+)\s*([KMG]?)(B?)$/i.exec(String(input).trim());
  if (!match) {
    throw new LogcapError(
      `shipyard-logcap: invalid size "${input}". Expected NNN, NNNK, NNNM, or NNNG.`,
    );
  }
  const n = parseInt(match[1], 10);
  const unit = match[2].toUpperCase();
  const mult = unit === "G" ? 1024 ** 3 : unit === "M" ? 1024 ** 2 : unit === "K" ? 1024 : 1;
  return n * mult;
}

/** Format bytes back into a short human string for the banner. */
function formatSize(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}G`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)}M`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}K`;
  return `${bytes}B`;
}

/** Parse "24h", "7d", "30m" → ms. Used by prune. */
function parseDuration(input) {
  const match = /^(\d+)([smhd])$/.exec(String(input).trim());
  if (!match) {
    throw new LogcapError(
      `shipyard-logcap: invalid duration "${input}". Expected NNNs/m/h/d.`,
    );
  }
  const n = parseInt(match[1], 10);
  const unit = match[2];
  const mult = unit === "d" ? 86400000 : unit === "h" ? 3600000 : unit === "m" ? 60000 : 1000;
  return n * mult;
}

function parseViewMax(input) {
  const n = parseInt(String(input), 10);
  if (!Number.isFinite(n) || n < 0) {
    throw new LogcapError("shipyard-logcap view: --max must be a non-negative integer.");
  }
  return n;
}

function normalizeTimeBound(input, isUntil) {
  if (!input) return "";
  const value = String(input);
  if (/^\d\d:\d\d:\d\d$/.test(value)) return `${value}.${isUntil ? "999" : "000"}`;
  return value;
}

function lineTime(line) {
  const match = /(?:^|\s)(\d\d:\d\d:\d\d(?:\.\d+)?)(?:\s|$)/.exec(line);
  return match ? match[1] : null;
}

function lineWithinTimeWindow(line, since, until, state) {
  if (!since && !until) return true;
  const t = lineTime(line);
  if (t) {
    state.inRange = (!since || t >= since) && (!until || t <= until);
  }
  return state.inRange;
}

// ─── Breadcrumbs ────────────────────────────────────────────────────────────

/**
 * Append a one-line event to the project's breadcrumb log. Errors swallowed.
 * Mirrors the .auto-approve.log pattern: tiny, capped, fail-quiet so
 * diagnostics never break capture itself.
 */
function writeBreadcrumb(action, details = {}) {
  try {
    const captureRoot = getProjectCaptureRoot();
    mkdirSync(captureRoot, { recursive: true });
    const crumb = join(captureRoot, BREADCRUMB_NAME);
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      action,
      ...details,
    }) + "\n";

    // Rotate if oversized. One-shot truncation to the last half of lines —
    // same approach as auto-approve-data.py, avoids a separate .1 file.
    if (existsSync(crumb)) {
      const size = statSync(crumb).size;
      if (size > BREADCRUMB_MAX_BYTES) {
        const content = readFileSync(crumb, "utf8");
        const lines = content.split("\n").filter(Boolean);
        const kept = lines.slice(-Math.floor(BREADCRUMB_MAX_LINES / 2));
        writeFileSync(crumb, kept.join("\n") + "\n");
      }
    }
    // Append. If the file doesn't exist, writeFileSync with flag "a" creates it.
    writeFileSync(crumb, line, { flag: "a" });
  } catch {
    // Diagnostics are best-effort — never let breadcrumb failures break capture.
  }
}

// ─── Rotation ───────────────────────────────────────────────────────────────

/**
 * Rename chain: <name>.log.N-1 → <name>.log.N, ..., <name>.log → <name>.log.1.
 * Drop anything past maxFiles. Called when the live file size exceeds maxSize.
 *
 * This is the only "complex" disk operation in the run loop. It runs in the
 * single writer process (one shipyard-logcap per capture name), so in-process
 * synchronization is sufficient — no cross-process lock file. If the user
 * invokes two concurrent `run` calls with the same name, output will
 * interleave regardless of any locking, and that's already documented as
 * unsupported in live-capture.md.
 */
function rotate(logPath, maxFiles) {
  // Drop the oldest, if any.
  const oldest = `${logPath}.${maxFiles - 1}`;
  if (existsSync(oldest)) {
    try {
      rmSync(oldest);
    } catch (err) {
      throw new Error(`cannot remove oldest rotated file ${oldest}: ${err.message}`);
    }
  }
  // Shift each .N → .N+1 from highest to lowest.
  for (let i = maxFiles - 2; i >= 1; i--) {
    const src = `${logPath}.${i}`;
    const dst = `${logPath}.${i + 1}`;
    if (existsSync(src)) {
      renameSync(src, dst);
    }
  }
  // Finally, live file → .1
  if (existsSync(logPath)) {
    renameSync(logPath, `${logPath}.1`);
  }
}

// ─── Subcommand: run ────────────────────────────────────────────────────────

/**
 * Spawn a command, tee its stdout+stderr to a rotating capture file and the
 * parent's corresponding streams, and exit with the child's exit code.
 */
/**
 * One line in the project's event log per finished run (4.0): name, exit code
 * and how long it took. Why: build and test runs were the largest single cost
 * of a real sprint (about 44 of 140 minutes) and nothing recorded their time,
 * so the sprint review could not show it. Best effort: a capture never fails
 * because the event could not be written.
 */
async function recordRun(name, exitCode, startedAt, text) {
  try {
    const dataDir = getDataDir({ silent: true });
    if (!dataDir || !existsSync(dataDir)) return;
    const { logEvent } = await import("./_hook_lib.mjs");
    logEvent(dataDir, "command_run", {
      name,
      exit: exitCode,
      seconds: Math.round((Date.now() - startedAt) / 1000),
      command: text.slice(0, 160),
    });
  } catch { /* best effort */ }
}

/** --reuse: the proof, when a fresh one exists and the run was skipped; else null. Never throws. */
async function reuseEarlierProof(opts, text, logPath) {
  try {
    const dataDir = getDataDir({ silent: true });
    if (!dataDir || !existsSync(dataDir)) return null;
    const { reuseByCommand } = await import("./verify-ledger.mjs");
    const entry = reuseByCommand(dataDir, text);
    if (!entry) return null;
    const line = `logcap: PROVEN, not run again: this exact command passed on this exact code at ${entry.recordedAt} (capture: ${entry.capturePath})\n`;
    process.stdout.write(line);
    // Leave a capture under this run's name that points at the proof, unless
    // this name IS the proof's capture (writing there would spoil it).
    if (entry.capturePath !== logPath) {
      try { writeFileSync(logPath, line); } catch { /* the line above is the record */ }
    }
    if (opts.exitFile) {
      try { mkdirSync(dirname(opts.exitFile), { recursive: true }); writeFileSync(opts.exitFile, "0\n"); } catch { /* same as a normal run: best effort */ }
    }
    writeBreadcrumb("run_reused", { name: opts.name, proof: entry.capturePath });
    try {
      const { logEvent } = await import("./_hook_lib.mjs");
      logEvent(dataDir, "command_run_reused", { name: opts.name, command: text.slice(0, 160), recorded_at: entry.recordedAt });
    } catch { /* best effort */ }
    return entry;
  } catch { return null; }
}

/** After a green run: record it as proof of this command on this code (the ledger decides whether it can be one). */
async function recordProof(name, text, logPath, cmdArgs) {
  // Returns `{ recorded, reason }`. Only a real `sh -c <script>` argv hands the ledger a script to split
  // into `&&` parts (review 412 #1): a plain argv holding the word `&&` ran one program with it as an argument.
  // A refusal with a reason (a tracked file changed) is logged, so the run that was not a proof is on record.
  try {
    const dataDir = getDataDir({ silent: true });
    if (!dataDir || !existsSync(dataDir)) return { recorded: false, reason: null };
    const { proveByCommand } = await import("./verify-ledger.mjs");
    const r = proveByCommand(dataDir, { command: text, capturePath: logPath, script: shellScriptOf(cmdArgs) });
    if (!r.recorded && r.reason) {
      try {
        const { logEvent } = await import("./_hook_lib.mjs");
        logEvent(dataDir, "verification_not_recorded", { name, command: text.slice(0, 160), reason: r.reason.slice(0, 300) });
      } catch { /* best effort */ }
    }
    return r;
  } catch { return { recorded: false, reason: null }; }
}

/** After a red run: a green proof of this same command on record is replaced by the red result (the ledger decides). */
async function recordRed(text, logPath, exitCode) {
  try {
    const dataDir = getDataDir({ silent: true });
    if (!dataDir || !existsSync(dataDir)) return 0;
    const { disproveByCommand } = await import("./verify-ledger.mjs");
    return disproveByCommand(dataDir, { command: text, capturePath: logPath, exitCode });
  } catch { return 0; }
}

/**
 * Take a place at the build gate, or leave with QUEUED (exit 75) when the wait
 * ran out. Returns null for a command the gate does not hold: anything that is
 * not the project's build or test tool, a stream cut by --duration, a project
 * with no data folder. Any failure of the gate itself means "run": a broken
 * gate must never stop a build.
 */
async function enterBuildGate(opts, cmdArgs) {
  if (opts.durationMs !== null) return null;
  let dataDir, g;
  try {
    dataDir = getDataDir({ silent: true });
    if (!dataDir || !existsSync(dataDir)) return null;
    g = await import("./build-gate.mjs");
  } catch { return null; }
  let cfg, lane, first = false, entered, uses = [], light = false;
  try {
    cfg = g.readGateConfig(dataDir);
    const sigs = g.heavySignatures(cfg.commands);
    // build_gate: false turns off waiting for room; a shared resource is still held one run at a time.
    const heavy = cfg.enabled && (Boolean(opts.gate) || g.isHeavyArgv(cmdArgs, sigs));
    // A shared resource (a port, an emulator): from --uses, the step file, or the configured tier (build-gate.mjs).
    uses = g.resourcesFor(cfg, cmdArgs, [...(opts.uses ?? []), ...g.stepResources(dataDir, g.taskOf(opts.name))]);
    if (!heavy && !uses.length) return null;
    light = !heavy;
    lane = light ? "local" : g.chooseLane(dataDir, cfg, cmdArgs, sigs);
    // A run from the project's own checkout is the wave boundary's: the whole wave waits on it.
    try { first = (await import("./verify-ledger.mjs")).inLedgerCheckout(dataDir); } catch { first = false; }
    const waitMs = opts.waitMs ?? (Number(process.env.SHIPYARD_GATE_WAIT_MS) > 0 ? Number(process.env.SHIPYARD_GATE_WAIT_MS) : undefined);
    const pollMs = Number(process.env.SHIPYARD_GATE_POLL_MS) > 0 ? Number(process.env.SHIPYARD_GATE_POLL_MS) : undefined;
    entered = await g.enter(dataDir, {
      key: `${process.cwd()}\u0000${cmdArgs.join(" ")}`,
      name: opts.name, lane, first, cfg, waitMs, pollMs, uses, light,
      onWait: (v) => process.stderr.write(v.resource ? `logcap: waiting for ${v.resource} (place ${v.place} of ${v.of}): ${v.why}\n` : `logcap: waiting for room to build (place ${v.place} of ${v.of}): ${v.why}\n`),
    });
  } catch (err) {
    writeBreadcrumb("gate_failed", { name: opts.name, error: String(err?.message ?? err) });
    return null;
  }
  if (!entered.granted) {
    writeBreadcrumb("run_queued", { name: opts.name, place: entered.place });
    // A waiter polling for the exit file must not wait for a run that never started.
    if (opts.exitFile) {
      try { mkdirSync(dirname(opts.exitFile), { recursive: true }); writeFileSync(opts.exitFile, `${g.QUEUED_EXIT}\n`); } catch { /* best effort */ }
    }
    process.stdout.write(
      entered.turn
        ? `logcap: YOUR TURN, not run yet: a place is held for this command for 90 seconds. This is not a failure. Run the same command again now.\n`
        : `logcap: QUEUED, not run (place ${entered.place} of ${entered.of}): ${entered.why}. ` +
          `This is not a failure. Run the same command again to keep your place; it is held for 6 minutes.\n`,
    );
    process.exit(g.QUEUED_EXIT);
  }
  // A job the runner already has stays with the runner, whatever lane a new run would take now.
  if (entered.lane === "runner" && cfg.runner) lane = "runner";
  let meter = null;
  try { if (lane === "local" && entered.solo && !light) meter = await g.startMeter(); } catch { meter = null; }
  let left = false;
  return {
    lane,
    argv: lane === "runner" ? g.runnerArgv(cfg, cmdArgs, process.cwd(), entered.job) : null,
    // A run the runner is still doing started when its first call did.
    startedAt: lane === "runner" && entered.resumed ? entered.started : null,
    /** The runner said "still running" (exit 75): keep the place for the same command and end this call. */
    stillRunning(exitCode) {
      if (lane !== "runner" || exitCode !== g.QUEUED_EXIT) return false;
      left = true;
      try { g.park(dataDir, entered.id, opts.name); } catch { /* the next call asks for a place again */ }
      return true;
    },
    runnerDown(exitCode) {
      if (lane !== "runner" || exitCode !== g.RUNNER_UNAVAILABLE_EXIT) return false;
      try { g.markRunnerDown(dataDir); } catch { /* best effort */ }
      return true;
    },
    leave(exitCode, seconds) {
      if (left) return;
      left = true;
      try { g.leave(dataDir, entered.id, { seconds, sample: meter?.stop() ?? null, killed: exitCode === 137, name: opts.name }); } catch { /* the place is freed when this process ends */ }
    },
  };
}

async function cmdRun(args) {
  // Two ways to pass the wrapped command:
  //
  //   1. Trailing `-- <argv...>` (the classic form — use this on POSIX or
  //      for commands with simple tokens)
  //   2. `--cmd-file <path>` option (use this on Windows for commands with
  //      spaces, quotes, globs, or other cmd.exe-hostile tokens — the file
  //      contains one argv token per line, no shell interpretation)
  //
  // The `--cmd-file` escape hatch exists because the .cmd wrapper cannot
  // reliably pass quoted arguments containing spaces, `& | < > ^ " *`
  // through cmd.exe's `%*` expansion. This is a real-world blocker for
  // Android `adb logcat ActivityManager:I '*:S'` on Windows — the filter
  // spec has quotes and a literal `*` that cmd.exe globs. Writing the
  // command to a file and passing --cmd-file sidesteps the entire cmd.exe
  // tokenizer.
  //
  // Mutually exclusive: a run with --cmd-file must not also have `--`
  // followed by a command. A run without --cmd-file must have `--`.
  const cmdFileIdx = args.indexOf("--cmd-file");
  const sep = args.indexOf("--");

  let logcapArgs;
  let cmdArgs;

  if (cmdFileIdx !== -1) {
    // --cmd-file form. Pull the path out of args, keep the rest as logcap options.
    const cmdFilePath = args[cmdFileIdx + 1];
    if (!cmdFilePath || cmdFilePath.startsWith("--")) {
      throw new LogcapError(
        `shipyard-logcap run: --cmd-file requires a path argument.`,
      );
    }
    if (sep !== -1) {
      throw new LogcapError(
        `shipyard-logcap run: --cmd-file and \`-- <command>\` are mutually exclusive. ` +
          `Pick one.`,
      );
    }
    // Read the file. Each non-empty non-comment line is one argv token,
    // verbatim (no quote handling, no variable expansion). This is
    // intentionally dumb — the whole point is to bypass shell tokenization.
    let fileContent;
    try {
      fileContent = readFileSync(cmdFilePath, "utf8");
    } catch (err) {
      throw new LogcapError(
        `shipyard-logcap run: cannot read --cmd-file "${cmdFilePath}": ${err.message}`,
      );
    }
    cmdArgs = fileContent
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0 && !l.startsWith("#"));
    if (cmdArgs.length === 0) {
      throw new LogcapError(
        `shipyard-logcap run: --cmd-file "${cmdFilePath}" contains no command tokens ` +
          `(every line is empty or starts with #).`,
      );
    }
    // Remove --cmd-file and its arg from the logcap options list.
    logcapArgs = args.slice(0, cmdFileIdx).concat(args.slice(cmdFileIdx + 2));
  } else {
    // Classic `--` form. Everything before is logcap options; everything
    // after is the user's command.
    if (sep === -1) {
      throw new LogcapError(
        `shipyard-logcap run: missing \`--\` separator before the command.\n` +
          `Usage: shipyard-logcap run <name> [--max-size S] [--max-files N] -- <command...>\n` +
          `  or:  shipyard-logcap run <name> [--max-size S] [--max-files N] --cmd-file <path>`,
      );
    }
    logcapArgs = args.slice(0, sep);
    cmdArgs = args.slice(sep + 1);
    if (cmdArgs.length === 0) {
      throw new LogcapError("shipyard-logcap run: no command given after `--`.");
    }
  }

  const opts = parseRunOptions(logcapArgs);
  // --as names the run's proof, so it must be the command that runs (review 412 #1): free text let
  // `--as "<a test tier>" -- true` record a green proof of a tier that never ran. Checked before anything is
  // written, so a refused call leaves no exit file, no run and no proof.
  if (opts.as != null && !sameArgv(argvOf(opts.as), cmdArgs)) {
    throw new LogcapError(
      `shipyard-logcap run: --as "${opts.as}" is not the command after \`--\`, so its result cannot be recorded under that text. ` +
        `Pass the same command in both places (for a command with shell syntax: --as "<text>" -- ${process.platform === "win32" ? "cmd.exe /d /s /c" : "sh -c"} "<text>"), or leave --as out.`,
      2,
    );
  }
  // A sentinel left by an earlier run with the same path must not look like
  // THIS run's result: a waiter polling for the file (`until [ -f <exit-file> ]`)
  // would return at once and read the old exit code. Seen live at a sprint's
  // final suite: an agent reported green from a stale exit file while make was
  // still running. So the file is removed before the command starts and is
  // written only when it ends.
  if (opts.exitFile) {
    try { rmSync(opts.exitFile, { force: true }); } catch { /* unwritable path: the write at the end reports it */ }
  }

  // Resolve paths. Fail-loud if resolver can't find project.
  const logPath = getLogPath(opts.name);
  mkdirSync(dirname(logPath), { recursive: true });
  writeLatestName(opts.name);

  const proofText = opts.as ?? nameOfArgv(cmdArgs);
  // --reuse (4.0): this exact command already passed on this exact code, so it
  // is not run again. Only the caller knows the command has no side effect the
  // next stage needs (a test tier, never a deploy or a device run), so reuse is
  // asked for, never assumed. Any doubt (other checkout, changed file, old
  // proof) means "run it".
  if (opts.reuse) {
    const proof = await reuseEarlierProof(opts, proofText, logPath);
    if (proof) {
      // A proof in this very capture was not rewritten, and every run of the
      // name is in it. Keep the note only when the last run is the proven one;
      // else start at the end, so `summary` counts nothing rather than all.
      const last = readRunMeta(logPath);
      const same = proof.capturePath === logPath;
      const note = same && last?.proved === proofText
        ? last
        : { start: same ? statSync(logPath).size : 0, rotations: 0 };
      writeRunMeta(logPath, { ...note, exit: 0, reused: true, proof: proof.capturePath });
      process.exit(0);
    }
  }

  // Noted before the gate: a call that only queues must not leave `summary`
  // showing an earlier run's result as its own.
  const before = readRunMeta(logPath);
  const unfinished = before?.still_running === true ? before : null;
  const sizeNow = () => { try { return statSync(logPath).size; } catch { return 0; } };
  if (!unfinished) writeRunMeta(logPath, { start: sizeNow(), rotations: 0, exit: null, not_run: true });

  // The build gate: a build or test run of the project's tool waits here for
  // room on the machine (or on the project's runner). See build-gate.mjs.
  const gate = await enterBuildGate(opts, cmdArgs);
  const spawnArgs = gate?.argv ?? cmdArgs;
  const runStartedAt = Date.now();

  // Startup banner → stderr so it doesn't pollute the child's stdout.
  process.stderr.write(
    `logcap: ${logPath}\n` +
      `logcap: bounds ${formatSize(opts.maxSize)} × ${opts.maxFiles} ` +
      `(session: ${basename(dirname(logPath))})\n`,
  );

  writeBreadcrumb("run_start", {
    name: opts.name,
    session: basename(dirname(logPath)),
    command: cmdArgs[0],
    max_size: opts.maxSize,
    max_files: opts.maxFiles,
  });

  // Open the live file in append mode and seed `written` from the current
  // on-disk size. Append mode may attach to an existing file from a prior
  // run within the same session (same day, same SHIPYARD_LOGCAP_SESSION),
  // so size can be >0 here; a freshly-created file reports 0. Track bytes
  // in-process from here on so we don't statSync on every write (hot path).
  let fd = openSync(logPath, "a");
  let written = statSync(logPath).size;
  // Where this run starts, so `summary` reads it and not the runs before it. A
  // runner job picked up again is one run, so it keeps its first start.
  const meta = {
    start: unfinished ? unfinished.start : written,
    rotations: unfinished ? unfinished.rotations : 0,
    exit: null,
    exit_file: opts.exitFile,
  };
  writeRunMeta(logPath, meta);

  // Line-boundary rotation: accumulate partial lines in `carryOver` so the
  // file on disk always ends on a newline (except at EOF when the child
  // emitted a final line without a trailing \n). This prevents the "line
  // split across rotation boundary" bug that breaks `grep` context on
  // high-rate streams like `adb logcat`:
  //
  //   chunk N (before fix): "...ActivityManager: Start"  → written to file.log.1
  //   chunk N+1            : "ing activity foo\n..."     → written to file.log
  //   grep "Starting activity foo" → NO MATCH in either file
  //
  // With line-boundary rotation, `file.log.1` ends on the previous \n and
  // the "ActivityManager: Starting activity foo\n" line lands whole in
  // `file.log`. Grep works cross-rotation within a single file.
  //
  // Safety cap: if a stream produces no newlines at all (binary dump,
  // pathological single-line input), force-flush after CARRY_MAX_BYTES so
  // carryOver can't grow unbounded in memory. At that point we lose the
  // line-boundary guarantee but the process stays bounded.
  const CARRY_MAX_BYTES = 1024 * 1024; // 1 MB
  let carryOver = Buffer.alloc(0);
  const liveCarry = new Map([
    [process.stdout, ""],
    [process.stderr, ""],
  ]);

  // Write a pre-line-aligned slice to the current file, rotating first if
  // the slice would push the file past maxSize. Splitting the rotation
  // check out of teeChunk lets us reuse it for EOF flushing (flushCarry).
  function writeSlice(slice) {
    if (slice.length === 0) return;
    if (written + slice.length > opts.maxSize) {
      try {
        closeSync(fd);
      } catch {
        // Already closed; ignore.
      }
      try {
        rotate(logPath, opts.maxFiles);
      } catch (err) {
        // Rotation failure is non-fatal. Log a warning and keep trying to
        // write — losing capture is always worse than killing the run.
        writeBreadcrumb("rotate_failed", {
          name: opts.name,
          error: err.message,
        });
        process.stderr.write(
          `logcap: warning: rotation failed (${err.message}); capture may grow unbounded\n`,
        );
      }
      meta.rotations++;
      writeRunMeta(logPath, meta);
      try {
        fd = openSync(logPath, "a");
        written = 0;
      } catch (err) {
        writeBreadcrumb("reopen_failed", {
          name: opts.name,
          error: err.message,
        });
        process.stderr.write(
          `logcap: warning: cannot reopen capture file (${err.message}); further output not captured\n`,
        );
        fd = -1;
        return;
      }
    }
    if (fd !== -1) {
      try {
        writeSync(fd, slice);
        written += slice.length;
      } catch (err) {
        writeBreadcrumb("write_failed", {
          name: opts.name,
          error: err.message,
        });
        process.stderr.write(
          `logcap: warning: write failed (${err.message}); capture may be incomplete\n`,
        );
      }
    }
  }

  function writeLive(chunk, parentStream) {
    if (!opts.filter) {
      try {
        parentStream.write(chunk);
      } catch {
        // Parent stream closed (pipe broken upstream). Continue capturing to
        // the file; don't let a closed pipe kill the wrapped command.
      }
      return;
    }

    const text = (liveCarry.get(parentStream) ?? "") + chunk.toString("utf8");
    const parts = text.split(/\n/);
    liveCarry.set(parentStream, parts.pop() ?? "");
    for (const line of parts) {
      if (opts.filter.test(line)) {
        try {
          parentStream.write(line + "\n");
        } catch {}
      }
    }
  }

  function flushLive(parentStream) {
    const residual = liveCarry.get(parentStream) ?? "";
    if (opts.filter && residual.length > 0) {
      if (opts.filter.test(residual)) {
        try {
          parentStream.write(residual + "\n");
        } catch {}
      }
      liveCarry.set(parentStream, "");
    }
  }

  function teeChunk(chunk, parentStream) {
    // Forward to parent stream first. If --filter is present, the live view is
    // narrowed but capture remains raw and complete.
    writeLive(chunk, parentStream);

    // Append to the carry buffer.
    carryOver = carryOver.length === 0 ? chunk : Buffer.concat([carryOver, chunk]);

    // Find the last newline in the accumulated buffer. Everything up to and
    // including that newline is line-aligned and safe to write to the file.
    // Everything after it is a partial line that stays in carryOver until
    // the next chunk arrives (or flushCarry runs at EOF).
    const lastNL = carryOver.lastIndexOf(0x0a); // \n
    if (lastNL >= 0) {
      const slice = carryOver.subarray(0, lastNL + 1);
      carryOver = carryOver.subarray(lastNL + 1);
      writeSlice(slice);
      return;
    }

    // No newline yet. Hold the carryOver until more data comes in — unless
    // we've accumulated so much that holding it risks running out of memory
    // (binary dump, pathological single-line input). At that point the
    // line-boundary guarantee is worth less than staying bounded; flush what
    // we have.
    if (carryOver.length >= CARRY_MAX_BYTES) {
      writeBreadcrumb("carry_overflow_flushed", {
        name: opts.name,
        bytes: carryOver.length,
      });
      writeSlice(carryOver);
      carryOver = Buffer.alloc(0);
    }
  }

  // Flush any residual partial line at EOF. Called when the child exits so
  // the final line (which may or may not end in \n) lands on disk before
  // the wrapper returns.
  function flushCarry() {
    if (carryOver.length > 0) {
      writeSlice(carryOver);
      carryOver = Buffer.alloc(0);
    }
  }

  // Spawn child. stdin is inherited so interactive programs still work;
  // stdout/stderr are piped so we can tee them.
  const child = spawn(spawnArgs[0], spawnArgs.slice(1), {
    stdio: ["inherit", "pipe", "pipe"],
  });
  let durationTimer = null;
  let durationElapsed = false;
  if (opts.durationMs !== null) {
    durationTimer = setTimeout(() => {
      durationElapsed = true;
      forward("SIGTERM");
    }, opts.durationMs);
    durationTimer.unref?.();
  }

  child.on("error", (err) => {
    // Usually ENOENT — command not found. Fail loud with a clear message.
    writeBreadcrumb("spawn_failed", {
      name: opts.name,
      command: cmdArgs[0],
      error: err.message,
    });
    process.stderr.write(`logcap: failed to spawn "${spawnArgs[0]}": ${err.message}\n`);
    try {
      if (fd !== -1) closeSync(fd);
    } catch {}
    gate?.leave(127, 0);
    writeRunMeta(logPath, { ...meta, exit: 127 });
    process.exit(127);
  });

  child.stdout.on("data", (chunk) => teeChunk(chunk, process.stdout));
  child.stderr.on("data", (chunk) => teeChunk(chunk, process.stderr));

  // Forward signals to child so Ctrl-C propagates cleanly.
  const forward = (signal) => {
    if (!child.killed) {
      try {
        child.kill(signal);
      } catch {}
    }
  };
  process.on("SIGINT", () => forward("SIGINT"));
  process.on("SIGTERM", () => forward("SIGTERM"));
  process.on("SIGHUP", () => forward("SIGHUP"));

  // Wait for child to exit and propagate its exit code.
  // Note: on Windows, `signal` is typically null because real POSIX signals
  // aren't delivered — children usually exit with a numeric code instead.
  // The signal path below is therefore mostly POSIX behavior; on Windows,
  // we fall through to the numeric-code branch which is what we want.
  const exitCode = await new Promise((resolve) => {
    child.on("exit", (code, signal) => {
      if (durationTimer) clearTimeout(durationTimer);
      if (signal) {
        const SIGNAL_NUMS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15, SIGKILL: 9 };
        resolve(durationElapsed ? 0 : 128 + (SIGNAL_NUMS[signal] ?? 0));
      } else {
        resolve(code ?? 0);
      }
    });
  });

  // Flush any residual partial line from the carry buffer. This handles
  // the case where the child emitted a final line without a trailing \n,
  // or died mid-line (crash, SIGKILL). Without this flush, the tail of
  // the output would be silently lost.
  flushCarry();
  flushLive(process.stdout);
  flushLive(process.stderr);

  try {
    if (fd !== -1) closeSync(fd);
  } catch {}

  if (opts.exitFile) {
    try {
      mkdirSync(dirname(opts.exitFile), { recursive: true });
      writeFileSync(opts.exitFile, `${exitCode}\n`);
    } catch (err) {
      writeBreadcrumb("exit_file_failed", {
        name: opts.name,
        path: opts.exitFile,
        error: err.message,
      });
      process.stderr.write(
        `logcap: warning: cannot write exit file "${opts.exitFile}" (${err.message})\n`,
      );
    }
  }

  // The project's runner has not finished: the run goes on there. Not a result, so not a recorded run.
  if (gate?.stillRunning(exitCode)) {
    writeRunMeta(logPath, { ...meta, still_running: true });
    writeBreadcrumb("run_still_running", { name: opts.name });
    process.stdout.write("logcap: RUNNING on the project's runner, not finished yet. This is not a failure. Run the same command again to keep waiting for it.\n");
    process.exit(exitCode);
  }
  const startedAt = gate?.startedAt ?? runStartedAt;
  const runSeconds = Math.round((Date.now() - startedAt) / 1000);
  gate?.leave(exitCode, runSeconds);
  writeBreadcrumb("run_end", {
    name: opts.name,
    exit: exitCode,
    bytes: written,
    seconds: runSeconds,
  });
  // The runner could not run the command at all: that is not a result of the
  // command, so it is neither a recorded run nor a proof.
  if (gate?.runnerDown(exitCode)) {
    writeRunMeta(logPath, { ...meta, not_run: true });
    process.stdout.write("logcap: RUNNER UNAVAILABLE, not a test result: the project's runner could not run this command. Run the same command again; it will run on this machine.\n");
    process.exit(exitCode);
  }
  // A run cut short by --duration proved nothing, whatever it exits with.
  const done = { ...meta, exit: exitCode, ...(durationElapsed ? { cut_by_duration: true } : {}) };
  writeRunMeta(logPath, done);
  await recordRun(opts.name, exitCode, startedAt, proofText);
  if (exitCode === 0 && !durationElapsed) {
    const proof = await recordProof(opts.name, proofText, logPath, cmdArgs);
    if (proof.recorded) writeRunMeta(logPath, { ...done, proved: proofText });
    else if (proof.reason) {
      // Issue #39: a green run the ledger refused looked exactly like one it took.
      writeRunMeta(logPath, { ...done, not_proved: proof.reason });
      process.stderr.write(`logcap: passed, but not recorded as proof: ${proof.reason}\n  A story held for its milestone stays held until a green run is recorded: commit or restore the changed files, then run again.\n`);
    }
  } else if (exitCode !== 0 && exitCode !== 75 && !durationElapsed) {
    // The command ran and failed: an earlier green run of it is no longer proof (75 is "not finished", never a result).
    await recordRed(proofText, logPath, exitCode);
  }

  if (opts.keep !== null) {
    pruneSessionKeep(getSessionDirFromLogPath(logPath), opts.keep);
  }

  if (exitCode !== 0) {
    process.stderr.write(`logcap: for what failed, run: shipyard-logcap summary ${opts.name}\n`);
  }

  process.exit(exitCode);
}

/** Parse run-specific options (everything before `--`). */
function parseRunOptions(args) {
  if (args.length === 0) {
    throw new LogcapError("shipyard-logcap run: <name> is required.");
  }
  const name = args[0];
  validateName(name);
  let maxSize = DEFAULT_MAX_SIZE;
  let maxFiles = DEFAULT_MAX_FILES;
  let filter = null;
  let durationMs = null;
  let exitFile = null;
  let keep = null;
  let reuse = false;
  let as = null;
  let gate = false;
  let waitMs = null;
  const uses = [];

  // Env-var overrides come between defaults and CLI flags.
  if (process.env.SHIPYARD_LOGCAP_MAX_SIZE) {
    maxSize = parseSize(process.env.SHIPYARD_LOGCAP_MAX_SIZE);
  }
  if (process.env.SHIPYARD_LOGCAP_MAX_FILES) {
    maxFiles = parseInt(process.env.SHIPYARD_LOGCAP_MAX_FILES, 10);
    if (!Number.isFinite(maxFiles) || maxFiles < 1) {
      throw new LogcapError(
        `shipyard-logcap: invalid SHIPYARD_LOGCAP_MAX_FILES value.`,
      );
    }
  }

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--max-size") {
      maxSize = parseSize(args[++i]);
    } else if (arg === "--max-files") {
      maxFiles = parseInt(args[++i], 10);
      if (!Number.isFinite(maxFiles) || maxFiles < 1) {
        throw new LogcapError(`shipyard-logcap: --max-files must be a positive integer.`);
      }
    } else if (arg === "--filter") {
      const pattern = args[++i];
      if (!pattern) throw new LogcapError("shipyard-logcap run: --filter requires a regex.");
      filter = new RegExp(pattern);
    } else if (arg === "--reuse") {
      reuse = true;
    } else if (arg === "--as") {
      // The text the run is known by: its proof key, its `command_run`, its reuse. A caller that wraps a
      // command in a shell (`milestone run` with a tier like `cd sub && make test`) names it by the config's
      // own text, so the tier match and `--reuse` see the command the owner wrote, not `sh -c …`.
      // It must name the argv after `--` exactly (command-argv.mjs `argvOf`), else exit 2 (review 412 #1).
      as = args[++i];
      if (!as || !as.trim()) throw new LogcapError("shipyard-logcap run: --as requires the command's text.");
    } else if (arg === "--gate") {
      gate = true;
    } else if (arg === "--uses") {
      // A shared fixed resource this run holds (a port, an emulator): one run at a time uses it (build-gate.mjs).
      const v = args[++i];
      if (!v || !v.trim()) throw new LogcapError("shipyard-logcap run: --uses requires a resource name (for example port:3000).");
      uses.push(...v.split(",").map((x) => x.trim()).filter(Boolean));
    } else if (arg === "--wait") {
      waitMs = parseDuration(args[++i]);
    } else if (arg === "--duration") {
      durationMs = parseDuration(args[++i]);
    } else if (arg === "--exit-file") {
      exitFile = args[++i];
      if (!exitFile) throw new LogcapError("shipyard-logcap run: --exit-file requires a path.");
    } else if (arg === "--keep") {
      keep = parseInt(args[++i], 10);
      if (!Number.isFinite(keep) || keep < 1) {
        throw new LogcapError("shipyard-logcap run: --keep must be a positive integer.");
      }
    } else {
      throw new LogcapError(`shipyard-logcap run: unknown option "${arg}".`);
    }
  }

  if (maxSize < MIN_MAX_SIZE) {
    throw new LogcapError(
      `shipyard-logcap: --max-size must be at least ${MIN_MAX_SIZE} bytes (1K). ` +
        `Smaller bounds make rotation overhead dominate actual capture.`,
    );
  }

  return { name, maxSize, maxFiles, filter, durationMs, exitFile, keep, reuse, as, gate, waitMs, uses };
}

// ─── Subcommand: tail ───────────────────────────────────────────────────────

/**
 * Stream a capture file, optionally with a read-side regex filter and/or
 * follow mode. Capture itself is always unfiltered — filter is a view.
 */
async function cmdTail(args) {
  if (args.length === 0) {
    throw new LogcapError("shipyard-logcap tail: <name> is required.");
  }
  const name = args[0];
  let filter = null;
  let follow = false;
  let last = null;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--filter") {
      filter = new RegExp(args[++i]);
    } else if (args[i] === "--lines") {
      last = Number(args[++i]);
      if (!Number.isInteger(last) || last < 1) {
        throw new LogcapError("shipyard-logcap tail: --lines needs a number of 1 or more, as in --lines 20.");
      }
    } else if (args[i] === "--follow" || args[i] === "-f") {
      follow = true;
    } else {
      throw new LogcapError(`shipyard-logcap tail: unknown option "${args[i]}".`);
    }
  }

  const logPath = getLogPath(name);
  if (!existsSync(logPath)) {
    throw new LogcapError(
      `shipyard-logcap tail: no capture named "${name}" in this session.\n` +
        `Run \`shipyard-logcap list\` to see available captures.`,
    );
  }

  if (last !== null) {
    if (follow) {
      throw new LogcapError("shipyard-logcap tail: --lines prints and ends. Drop --follow, or drop --lines to follow.");
    }
    // The last lines only, rotated files included, read from the end.
    const lines = readBounded(captureSegments(logPath), { headLines: 0 }).text.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    const found = lines.map((l) => l.replace(/\r$/, "")).filter((l) => !filter || filter.test(l));
    for (const line of found.slice(-last)) process.stdout.write(line + "\n");
    return;
  }

  // Stream existing content line-by-line.
  await streamFileLines(logPath, filter);

  if (!follow) return;

  // Follow mode: poll the file for growth. Simple polling beats fs.watch
  // portability headaches; captures are low-frequency enough for a 250ms
  // tick to be invisible.
  //
  // Partial-line handling: the producer may flush a write that ends mid-line,
  // and the next write completes it. We mustn't emit that partial line as a
  // complete line or the filter regex will see torn input. Buffer any
  // trailing fragment (the bytes after the last '\n') between ticks and
  // prepend it to the next read.
  let pos = statSync(logPath).size;
  let residual = "";
  setInterval(() => {
    try {
      const st = statSync(logPath);
      if (st.size > pos) {
        const buf = readFileSync(logPath).subarray(pos, st.size);
        const text = residual + buf.toString("utf8");
        const lastNewline = text.lastIndexOf("\n");
        if (lastNewline === -1) {
          // No complete line yet — keep buffering.
          residual = text;
        } else {
          const complete = text.slice(0, lastNewline);
          residual = text.slice(lastNewline + 1);
          for (const line of complete.split("\n")) {
            if (!filter || filter.test(line)) process.stdout.write(line + "\n");
          }
        }
        pos = st.size;
      } else if (st.size < pos) {
        // Rotated — flush any residual as a final line then restart.
        if (residual.length > 0) {
          if (!filter || filter.test(residual)) process.stdout.write(residual + "\n");
          residual = "";
        }
        pos = 0;
      }
    } catch {
      // File gone (pruned or rotated mid-read); stop silently.
    }
  }, 250);
}

function streamFileLines(path, filter) {
  return new Promise((resolve, reject) => {
    const rs = createReadStream(path);
    rs.on("error", reject);
    const rl = createInterface({ input: rs });
    rl.on("line", (line) => {
      if (!filter || filter.test(line)) process.stdout.write(line + "\n");
    });
    rl.on("close", resolve);
  });
}

// ─── Subcommand: summary ────────────────────────────────────────────────────

/** The exit code of the run the capture holds, or null when nothing says. */
async function exitOfRun(name, meta) {
  if (meta) {
    if (meta.not_run) return null;
    if (Number.isInteger(meta.exit)) return meta.exit;
    try {
      const code = Number.parseInt(readFileSync(meta.exit_file, "utf8"), 10);
      return Number.isInteger(code) ? code : null;
    } catch { return null; }
  }
  // A capture with no note of its run: ask the event log.
  try {
    const dataDir = getDataDir({ silent: true });
    const { readEvents } = await import("./terminal-gate.mjs");
    const last = readEvents(dataDir).filter((e) => e.type === "command_run" && e.name === name).pop();
    return Number.isInteger(last?.exit) ? last.exit : null;
  } catch { return null; }
}

/** What happened in the last run of this name, in a few lines. Exit 2 = could not read it. */
async function cmdSummary(args) {
  const json = args.includes("--json");
  const rest = args.filter((a) => a !== "--json");
  let name, logPath, meta, exit, result, cut, lost;
  try {
    if (rest.length !== 1) throw new LogcapError("shipyard-logcap summary: usage: summary <name|latest> [--json]");
    name = resolveCaptureName(rest[0]);
    logPath = getLogPath(name);
    if (!existsSync(logPath)) {
      throw new LogcapError(
        `shipyard-logcap summary: no capture named "${name}" in this session.\n` +
          `Run \`shipyard-logcap list\` to see available captures.`,
      );
    }
    meta = readRunMeta(logPath);
    exit = await exitOfRun(name, meta);
    const segments = captureSegments(logPath, meta);
    const read = readBounded(segments);
    cut = read.cut;
    lost = segments.lost;
    // A run that was cut off can exit 0 with its failures already printed.
    result = summarize(read.text, { exit: meta?.cut_by_duration ? null : exit });
  } catch (err) {
    throw new LogcapError(err instanceof LogcapError ? err.message : `shipyard-logcap summary: cannot read the capture (${err.message}).`, 2);
  }

  // Cases where the capture's own lines are not a result of the last call.
  let state = null;
  if (meta?.not_run) {
    state = "the last call did not run the command (queued at the build gate, or the runner was unavailable): run it again";
    result = { ...result, counts: null, runner: null, first_error: [], failing: [], failing_more: 0, lines: 0, note: null };
  } else if (meta?.reused) {
    state = `not run again: already proven on this code, by the capture ${meta.proof}`;
    if (!result.runner) result = { ...result, note: null };
  } else if (meta?.cut_by_duration) {
    state = "cut off by --duration before it ended: this proves nothing, and the output is only part of the run";
  } else if (meta?.still_running) {
    state = "still running on the project's runner: run the same command again";
  } else if (exit === null) {
    state = "no exit code on record: the run has not finished, or was cut off";
  }

  // Runners print totals per module or per binary, so with a part unread a sum is only a lower bound.
  const partial = Boolean(cut || lost || meta?.cut_by_duration);
  const notes = [
    result.note,
    cut ? "the capture is large: only its first lines and its last 5 MB were read" : null,
    lost ? "the capture rotated past its file limit, so the start of this run is gone" : null,
  ].filter(Boolean);
  if (json) {
    process.stdout.write(JSON.stringify({ name, exit, state, ...result, counts_partial: partial, note: notes.join("; ") || null, capture: logPath }, null, 2) + "\n");
    return;
  }

  const out = [`${name}: exit ${exit ?? "not known"}`];
  if (state) out.push(state);
  const c = result.counts;
  if (c) {
    const n = (v) => v ?? "not printed";
    out.push(`tests${partial ? ", at least (not all of the output was read)" : ""}: passed ${n(c.passed)}, failed ${n(c.failed)}, skipped ${n(c.skipped)}${result.runner ? ` (${result.runner})` : ""}`);
  } else if (result.runner) {
    out.push(`runner: ${result.runner}`);
  }
  out.push(...notes.map((t) => `note: ${t}`));
  if (result.failing.length) {
    out.push("failing:", ...result.failing.map((t) => `  - ${t}`));
    if (result.failing_more) out.push(`  and ${result.failing_more} more`);
  }
  if (result.first_error.length) out.push("first error:", ...result.first_error.map((l) => `  | ${l}`));
  out.push(`capture: ${logPath}`);
  process.stdout.write(out.join("\n") + "\n");
}

// ─── Subcommand: view ───────────────────────────────────────────────────────

async function cmdView(args) {
  if (args.length === 0) {
    throw new LogcapError("shipyard-logcap view: <name|latest> is required.");
  }
  const name = args[0];
  let filter = null;
  let since = "";
  let until = "";
  let max = process.env.SHIPYARD_LOGCAP_VIEW_MAX
    ? parseViewMax(process.env.SHIPYARD_LOGCAP_VIEW_MAX)
    : DEFAULT_VIEW_MAX;
  let tailMode = false;
  let countOnly = false;

  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--filter") {
      const pattern = args[++i];
      if (!pattern) throw new LogcapError("shipyard-logcap view: --filter requires a regex.");
      filter = new RegExp(pattern);
    } else if (args[i] === "--since") {
      since = normalizeTimeBound(args[++i], false);
    } else if (args[i] === "--until") {
      until = normalizeTimeBound(args[++i], true);
    } else if (args[i] === "--max") {
      max = parseViewMax(args[++i]);
    } else if (args[i] === "--tail") {
      tailMode = true;
    } else if (args[i] === "--count") {
      countOnly = true;
    } else {
      throw new LogcapError(`shipyard-logcap view: unknown option "${args[i]}".`);
    }
  }

  const logPath = getLogPath(name);
  if (!existsSync(logPath)) {
    throw new LogcapError(
      `shipyard-logcap view: no capture named "${name}" in this session.`,
    );
  }

  const rangeState = { inRange: false };
  const matches = [];
  for (const file of getCaptureFilesOldestFirst(logPath)) {
    const lines = readFileSync(file, "utf8").split("\n");
    for (const line of lines) {
      if (line.length === 0) continue;
      if (!lineWithinTimeWindow(line, since, until, rangeState)) continue;
      if (filter && !filter.test(line)) continue;
      matches.push(line);
    }
  }

  if (countOnly) {
    process.stdout.write(`${matches.length} matching lines\n`);
    return;
  }

  let visible = matches;
  if (max > 0 && matches.length > max) {
    visible = tailMode ? matches.slice(-max) : matches.slice(0, max);
  }
  for (const line of visible) {
    process.stdout.write(line + "\n");
  }
  if (max > 0 && matches.length > max) {
    process.stderr.write(
      `# [logcap] truncated: showing ${visible.length} of ${matches.length} ` +
        `matching lines; narrow --since/--until or pass --max N (0=all)\n`,
    );
  }
}

// ─── Subcommand: grep ───────────────────────────────────────────────────────

/**
 * Post-hoc search across the live file AND all rotated tails. Iterates
 * newest-first so the most recent output appears at the top of the results.
 */
async function cmdGrep(args) {
  if (args.length < 2) {
    throw new LogcapError(
      "shipyard-logcap grep: usage: grep <name> <pattern> [--context N]",
    );
  }
  const name = args[0];
  const pattern = new RegExp(args[1]);
  let context = 0;
  for (let i = 2; i < args.length; i++) {
    if (args[i] === "--context" || args[i] === "-C") {
      context = parseInt(args[++i], 10);
      if (!Number.isFinite(context) || context < 0) {
        throw new LogcapError("shipyard-logcap grep: --context must be a non-negative integer.");
      }
    } else {
      throw new LogcapError(`shipyard-logcap grep: unknown option "${args[i]}".`);
    }
  }

  const logPath = getLogPath(name);
  if (!existsSync(logPath)) {
    throw new LogcapError(
      `shipyard-logcap grep: no capture named "${name}" in this session.`,
    );
  }

  // Gather files newest-first: live, then .1, .2, ...
  const files = getCaptureFilesNewestFirst(logPath);

  let matchCount = 0;
  for (const file of files) {
    const content = readFileSync(file, "utf8").split("\n");
    for (let i = 0; i < content.length; i++) {
      if (pattern.test(content[i])) {
        if (context > 0) {
          const start = Math.max(0, i - context);
          const end = Math.min(content.length, i + context + 1);
          process.stdout.write(
            `── ${basename(file)}:${i + 1} ────────────────\n`,
          );
          for (let j = start; j < end; j++) {
            const marker = j === i ? ">" : " ";
            process.stdout.write(`${marker} ${content[j]}\n`);
          }
        } else {
          process.stdout.write(`${basename(file)}:${i + 1}: ${content[i]}\n`);
        }
        matchCount++;
      }
    }
  }

  process.exit(matchCount > 0 ? 0 : 1);
}

// ─── Subcommand: list ───────────────────────────────────────────────────────

function cmdList() {
  const captureRoot = getProjectCaptureRoot();
  if (!existsSync(captureRoot)) {
    process.stdout.write("(no captures for this project)\n");
    return;
  }

  const sessions = readdirSync(captureRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

  if (sessions.length === 0) {
    process.stdout.write("(no captures for this project)\n");
    return;
  }

  for (const session of sessions) {
    const sessionDir = join(captureRoot, session);
    const files = readdirSync(sessionDir)
      .filter((f) => f.endsWith(".log"))
      .sort();
    if (files.length === 0) continue;
    process.stdout.write(`${session}/\n`);
    for (const f of files) {
      const st = statSync(join(sessionDir, f));
      const rotatedCount = readdirSync(sessionDir).filter((n) =>
        n.startsWith(f + "."),
      ).length;
      const tail = rotatedCount > 0 ? ` (+${rotatedCount} rotated)` : "";
      process.stdout.write(
        `  ${f.padEnd(32)} ${formatSize(st.size).padStart(6)}${tail}\n`,
      );
    }
  }
}

// ─── Subcommand: path ───────────────────────────────────────────────────────

function cmdPath(args) {
  if (args.length === 0) {
    throw new LogcapError("shipyard-logcap path: <name> is required.");
  }
  const logPath = getLogPath(args[0]);
  process.stdout.write(logPath + "\n");
}

// ─── Subcommand: prune ───────────────────────────────────────────────────────

function captureEntries(sessionDir) {
  if (!existsSync(sessionDir)) return [];
  const names = readdirSync(sessionDir)
    .filter((f) => f.endsWith(".log"))
    .map((f) => {
      const path = join(sessionDir, f);
      const st = statSync(path);
      return {
        name: f.slice(0, -4),
        path,
        mtimeMs: st.mtimeMs,
      };
    });
  names.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return names;
}

function removeCapture(entry) {
  rmSync(entry.path, { force: true });
  rmSync(runMetaPath(entry.path), { force: true });
  for (let i = 1; i < 100; i++) {
    const rotated = `${entry.path}.${i}`;
    if (!existsSync(rotated)) break;
    rmSync(rotated, { force: true });
  }
}

function pruneSessionKeep(sessionDir, keep) {
  const entries = captureEntries(sessionDir);
  for (const entry of entries.slice(keep)) {
    removeCapture(entry);
  }
}

function cmdPrune(args) {
  let keep = null;
  let olderThanMs = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--keep") {
      keep = parseInt(args[++i], 10);
      if (!Number.isFinite(keep) || keep < 1) {
        throw new LogcapError("shipyard-logcap prune: --keep must be a positive integer.");
      }
    } else if (args[i] === "--older-than") {
      olderThanMs = parseDuration(args[++i]);
    } else {
      throw new LogcapError(`shipyard-logcap prune: unknown option "${args[i]}".`);
    }
  }

  const sessionDir = getSessionDirForCurrentProject();
  if (!existsSync(sessionDir)) {
    process.stdout.write("(no captures in this session)\n");
    return;
  }

  let removed = 0;
  if (olderThanMs !== null) {
    const cutoff = Date.now() - olderThanMs;
    for (const entry of captureEntries(sessionDir)) {
      if (entry.mtimeMs < cutoff) {
        removeCapture(entry);
        removed++;
      }
    }
  }
  if (keep !== null) {
    const before = captureEntries(sessionDir).length;
    pruneSessionKeep(sessionDir, keep);
    const after = captureEntries(sessionDir).length;
    removed += Math.max(0, before - after);
  }

  process.stdout.write(`removed ${removed} capture${removed === 1 ? "" : "s"}\n`);
}

// ─── Subcommand: probe ──────────────────────────────────────────────────────

/**
 * Print platform facts relevant to deciding bounds. Skills call this when
 * they want to sanity-check free space before picking a generous --max-size.
 */
function cmdProbe() {
  const tmp = tmpdir();
  let projectHash = "(resolver error)";
  let projectRoot = "(resolver error)";
  try {
    projectRoot = getProjectRoot();
    projectHash = getProjectHash(projectRoot);
  } catch (err) {
    if (!(err instanceof ShipyardResolverError)) throw err;
  }

  let tmpType = "(unknown)";
  if (platform() === "linux") {
    try {
      const mounts = readFileSync("/proc/mounts", "utf8");
      // Find the longest mount point that is a prefix of tmp.
      let best = { path: "", fs: "unknown" };
      for (const line of mounts.split("\n")) {
        const parts = line.split(/\s+/);
        if (parts.length < 3) continue;
        const mnt = parts[1];
        const fs = parts[2];
        if (tmp === mnt || tmp.startsWith(mnt + "/")) {
          if (mnt.length > best.path.length) best = { path: mnt, fs };
        }
      }
      if (best.fs) tmpType = best.fs;
    } catch {
      // /proc/mounts not readable; leave as unknown.
    }
  } else if (platform() === "darwin") {
    tmpType = "apfs (per-user, disk-backed)";
  } else if (platform() === "win32") {
    tmpType = "ntfs (disk-backed)";
  }

  // Free space — best effort via statfsSync if the Node runtime supports it.
  // statfsSync landed in Node 18.15+; on older runtimes the import resolves
  // to undefined and we skip quietly rather than fail the whole probe.
  let freeBytes = null;
  try {
    if (typeof statfsSync === "function") {
      const st = statfsSync(tmp);
      freeBytes = Number(st.bavail) * Number(st.bsize);
    }
  } catch {
    // No statfs on this path — leave null.
  }

  process.stdout.write(`project_root: ${projectRoot}\n`);
  process.stdout.write(`project_hash: ${projectHash}\n`);
  process.stdout.write(`tmp_dir:      ${tmp}\n`);
  process.stdout.write(`tmp_type:     ${tmpType}\n`);
  if (freeBytes !== null) {
    process.stdout.write(`tmp_free:     ${formatSize(freeBytes)}\n`);
  } else {
    process.stdout.write(`tmp_free:     (unavailable)\n`);
  }
  const captureRoot = join(tmp, "shipyard", projectHash);
  process.stdout.write(`capture_root: ${captureRoot}\n`);

  // Print the session the primitive would USE for a new `run` right now.
  // If SHIPYARD_LOGCAP_SESSION is set but invalid, don't echo the bad value
  // (avoids leaking control chars / attacker-controlled strings into probe
  // output that might be pasted into bug reports). Run it through the same
  // allowlist `getSessionDir` uses, and mark it invalid on mismatch.
  const sessionEnv = process.env.SHIPYARD_LOGCAP_SESSION;
  let session;
  if (sessionEnv) {
    session = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(sessionEnv)
      ? sessionEnv
      : "(invalid — rejected by SHIPYARD_LOGCAP_SESSION allowlist)";
  } else {
    session = getFallbackSession();
  }
  process.stdout.write(`session:      ${session}\n`);
}

// ─── CLI dispatch ───────────────────────────────────────────────────────────

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    printHelp();
    process.exit(argv.length === 0 ? 1 : 0);
  }

  const subcommand = argv[0];
  const rest = argv.slice(1);

  try {
    switch (subcommand) {
      case "run":
        await cmdRun(rest);
        return;
      case "summary":
        await cmdSummary(rest);
        return;
      case "view":
        await cmdView(rest);
        return;
      case "tail":
        await cmdTail(rest);
        return;
      case "grep":
        await cmdGrep(rest);
        return;
      case "list":
        cmdList();
        return;
      case "path":
        cmdPath(rest);
        return;
      case "probe":
        cmdProbe();
        return;
      case "prune":
        cmdPrune(rest);
        return;
      default:
        process.stderr.write(`shipyard-logcap: unknown subcommand "${subcommand}".\n`);
        printHelp();
        process.exit(1);
    }
  } catch (err) {
    if (err instanceof LogcapError) {
      process.stderr.write(err.message + "\n");
      process.exit(err.exitCode);
    }
    throw err;
  }
}

function printHelp() {
  process.stderr.write(
    `shipyard-logcap — tee a command's output to a rotating file in tmp\n` +
      `  (Not to be confused with Android's \`adb logcat\`. Shipyard-logcap can\n` +
      `   wrap an \`adb logcat\` invocation to capture device logs, but the two\n` +
      `   names refer to different tools: logc[a]p = Shipyard wrapper (this);\n` +
      `   log[ca]t = Android device log stream.)\n\n` +
      `Usage:\n` +
      `  shipyard-logcap run <name> [--max-size S] [--max-files N]\n` +
      `       [--filter <regex>] [--duration <duration>] [--exit-file <path>] [--reuse] [--as <text>]\n` +
      `       [--gate] [--wait <duration>]   (the project's build/test tool waits at the build gate by itself,\n` +
      `                   100 s unless --wait says longer: set it under your call's own time limit;\n` +
      `                   exit 75 = QUEUED, not run, or RUNNING elsewhere, not finished: run the same command again)\n` +
      `       [--keep N] -- <command...>\n` +
      `  shipyard-logcap run <name> [options] --cmd-file <path>\n` +
      `       (--cmd-file reads newline-delimited argv tokens from a file — use this\n` +
      `        on Windows or for commands with quotes, globs, or shell-hostile tokens\n` +
      `        like \`adb logcat ActivityManager:I '*:S'\`)\n` +
      `  shipyard-logcap summary <name|latest> [--json]\n` +
      `       (read this first: counts, failing tests, first error of the last run. For reading only, not proof)\n` +
      `  shipyard-logcap view <name|latest> [--filter <regex>] [--since TS]\n` +
      `       [--until TS] [--max N] [--tail] [--count]\n` +
      `  shipyard-logcap tail <name|latest> [--filter <regex>] [--follow | --lines N]\n` +
      `  shipyard-logcap grep <name|latest> <pattern> [--context N]\n` +
      `  shipyard-logcap list\n` +
      `  shipyard-logcap path <name|latest>\n` +
      `  shipyard-logcap probe\n` +
      `  shipyard-logcap prune [--older-than 24h] [--keep N]\n\n` +
      `Session (directory grouping) resolution order:\n` +
      `  1. $SHIPYARD_LOGCAP_SESSION env var\n` +
      `  2. <SHIPYARD_DATA>/.active-logcap-session file contents\n` +
      `  3. per-day fallback (session-YYYYMMDD)\n\n` +
      `See skills/ship-execute/references/live-capture.md for the full guide,\n` +
      `including the Android \`adb logcat\` section for mobile device workflows.\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`shipyard-logcap: ${err.stack ?? err.message}\n`);
  process.exit(1);
});
