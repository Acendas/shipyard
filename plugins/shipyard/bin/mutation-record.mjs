/**
 * The mutation record of a story, read by the story review and the review
 * pack (a leaf: no import of the engine in bin/mutation.mjs, which reaches the
 * build gate and the plan readers).
 *
 *   <sprint folder>/mutation/<story>.json   written only by `shipyard-data mutation`
 *
 * A survived mutant is a defect in the story's TESTS: at the story's review
 * point it is a finding of every review round until a recheck kills it (bin/story-review.mjs).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

/**
 * While a mutation pass holds the project's checkout (a mutant may be in a
 * file), this file in the data folder names it. It is also the pass's lock.
 */
export const RUNNING_MARKER = ".mutation-running.json";

/** The folder under the install's data root that holds one lock per repository. */
export const LOCKS_DIR = "mutation-locks";

/**
 * Longer than any pass can live: one call ends at its time box (8 minutes),
 * so a marker older than this is left by a process that is gone, even when
 * its pid now belongs to another process (pid reuse) or to another machine.
 */
export const MAX_PASS_MS = 15 * 60 * 1000;

/**
 * The folder every data folder of this install shares: the plugin data root
 * when the data folder is `<root>/projects/<hash>` (a quick run's folder
 * counts as its project's). Else the data folder itself: outside a plugin
 * data root there is no folder of the install that Shipyard may write, and
 * the repository's own `.git` is the owner's, so the lock is per data folder.
 */
export function lockHome(dataDir) {
  let home = dataDir;
  const up = dirname(dataDir);
  if (basename(up) === "quick" && existsSync(join(dataDir, "quick.json"))) home = dirname(up);
  const parent = dirname(home);
  return basename(parent) === "projects" ? dirname(parent) : home;
}

/** The project folder a data folder records (its `.project-root`, or its quick run's project's). */
function projectRootOf(dataDir) {
  for (const d of [dataDir, dirname(dirname(dataDir))]) {
    try { const r = readFileSync(join(d, ".project-root"), "utf8").trim(); if (r) return r; } catch { /* next */ }
  }
  return null;
}

/**
 * The repository's own identity: its git common folder (one for every
 * worktree of the repository), found by reading files, never by running git.
 * Normalised (real path; on Windows lower case and one separator) and hashed.
 */
export function repoKey(projectRoot) {
  if (!projectRoot) return null;
  let dir = resolve(projectRoot);
  for (let i = 0; i < 64; i++) {
    const dotgit = join(dir, ".git");
    let st = null;
    try { st = statSync(dotgit); } catch { st = null; }
    if (st) {
      let common = dotgit;
      if (st.isFile()) {
        let gitdir = null;
        try { gitdir = (readFileSync(dotgit, "utf8").match(/^gitdir:[ \t]*(.+)$/m) ?? [])[1]?.trim() ?? null; } catch { gitdir = null; }
        if (!gitdir) return null;
        gitdir = isAbsolute(gitdir) ? gitdir : resolve(dir, gitdir);
        let c = null;
        try { c = readFileSync(join(gitdir, "commondir"), "utf8").trim(); } catch { c = null; }
        common = c ? (isAbsolute(c) ? c : resolve(gitdir, c)) : gitdir;
      }
      let real = common;
      try { real = realpathSync.native(common); } catch { real = resolve(common); }
      if (process.platform === "win32") real = real.replace(/\//g, "\\").toLowerCase();
      return createHash("sha256").update(real).digest("hex").slice(0, 24);
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

/** The repository's lock file for this data folder's project, or null when no repository is known. */
export function repoLockPath(dataDir) {
  const key = repoKey(projectRootOf(dataDir));
  return key ? join(lockHome(dataDir), LOCKS_DIR, `${key}.json`) : null;
}

/** A marker that still holds: written by a live process here (or by another machine), and young. */
export function liveMarker(m) {
  if (!m || typeof m !== "object") return false;
  const at = Date.parse(m.started_at ?? "");
  if (!Number.isFinite(at) || Date.now() - at > MAX_PASS_MS) return false;
  if (m.host === hostname() && !pidAlive(Number(m.pid))) return false;
  return true;
}

/** Is this process still there? A pid we may not signal is alive. */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; }
}

/**
 * The pass holding the checkout now: { pid, host, story, started_at, file }
 * or null. A marker left by a process that is gone (same machine) is null.
 * Readers that must not look at the checkout while a mutant may be in it
 * (reviewer dispatch, stray, the dirty-tree check, boundary merges) wait or
 * stop (exit 75) while this is not null.
 */
export function mutationRunning(dataDir) {
  // The data folder's own marker, then the repository's lock (another data folder of this install on this repository).
  let lock = null;
  try { lock = repoLockPath(dataDir); } catch { lock = null; }
  for (const p of [join(dataDir, RUNNING_MARKER), lock]) {
    if (!p) continue;
    let m;
    try { m = JSON.parse(readFileSync(p, "utf8")); } catch { continue; }
    if (!liveMarker(m)) continue;
    return { pid: Number(m.pid), host: m.host ?? null, story: m.story ?? null, started_at: m.started_at ?? null, file: m.file ?? null, data: m.data ?? null };
  }
  // fixE N9: no pass runs, but a stopped one left a mutant in a file. Readers stop too (exit 3) and name the way out.
  return leftMutant(dataDir);
}

/** At most this many journals are read by a reader (a pass writes one per story at a time). */
const MAX_JOURNALS = 64;

/**
 * A mutant a stopped pass left in the checkout: a journal in the running
 * sprint's mutation folder whose file still holds exactly the mutated bytes.
 * { left: true, file, mutant, journal, story } or null. Read-only.
 */
export function leftMutant(dataDir) {
  const dir = join(dataDir, "sprints", "current", "mutation");
  let names = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith(".journal.json")).slice(0, MAX_JOURNALS); } catch { return null; }
  for (const n of names) {
    let j;
    try { j = JSON.parse(readFileSync(join(dir, n), "utf8")); } catch { continue; }
    if (!j || typeof j.file !== "string" || typeof j.repo !== "string" || typeof j.mutated_sha256 !== "string") continue;
    let cur;
    try { cur = readFileSync(resolve(j.repo, j.file)); } catch { continue; }
    if (createHash("sha256").update(cur).digest("hex") !== j.mutated_sha256) continue;
    return { left: true, pid: Number(j.pid) || null, host: j.host ?? null, story: n.replace(/\.journal\.json$/, ""), started_at: j.started_at ?? null, file: j.file, mutant: j.mutant ?? null, journal: join(dir, n) };
  }
  return null;
}

/**
 * The one line a reader prints while a pass holds the checkout (exit 75: run
 * again when it ends), or while a stopped pass left a mutant (exit 3: restore it).
 */
export function waitLine(running) {
  if (running?.left) return `${running.file} still holds mutant ${running.mutant ?? "?"} of a stopped mutation pass (story ${running.story ?? "?"}): \`shipyard-data mutation restore\` puts it back, then run this again`;
  return `a mutation pass holds the checkout (pid ${running?.pid ?? "?"}, story ${running?.story ?? "?"}, since ${running?.started_at ?? "?"}): a mutant may be in a file. Run this again when it ends (exit 75 = not yet)`;
}

/** The exit code of a reader that met `running`: 3 for a left mutant (a person or `mutation restore` must act), 75 for a live pass. */
export function waitCode(running) {
  return running?.left ? 3 : 75;
}

/** The record of a story in a sprint folder (default: the running sprint), or null. */
export function readMutation(dataDir, story, sprintDir = null) {
  try { return JSON.parse(readFileSync(join(sprintDir ?? join(dataDir, "sprints", "current"), "mutation", `${story}.json`), "utf8")); } catch { return null; }
}

/** { rec, unreadable }: a record that exists and cannot be read is never "no record" (zero survivors). */
export function readMutationState(dataDir, story, sprintDir = null) {
  const p = join(sprintDir ?? join(dataDir, "sprints", "current"), "mutation", `${story}.json`);
  if (!existsSync(p)) return { rec: null, unreadable: false };
  try {
    const rec = JSON.parse(readFileSync(p, "utf8"));
    if (!rec || typeof rec !== "object" || (rec.mutants !== undefined && !Array.isArray(rec.mutants))) return { rec: null, unreadable: true };
    return { rec, unreadable: false };
  } catch { return { rec: null, unreadable: true }; }
}

/**
 * The line shown on a review round and in the pack (fixE N11, display only):
 * null when mutation is off (budget 0) and no record exists; "not done" when
 * it is on and no pass is on record, or mutants were planned and not run.
 */
export function mutationShown(rec, budget, story) {
  if (!rec) return Number(budget) > 0 ? `mutation: not done (no pass on record: \`shipyard-data mutation run --story ${story}\`)` : null;
  const ms = Array.isArray(rec.mutants) ? rec.mutants : [];
  const pending = ms.filter((m) => m.result === "pending" || m.result === "pending_confirm").length;
  if (!rec.skipped_reason && pending) return `mutation: not done (${pending} not run${rec.not_run?.why ? `: ${rec.not_run.why}` : ""}; \`shipyard-data mutation run --story ${story}\` picks up the rest) · ${mutationLine(rec)}`;
  return mutationLine(rec);
}

/** The pack's line for a story, or null with no record. */
export function mutationLine(rec) {
  if (!rec) return null;
  if (rec.skipped_reason) return /^nothing to mutate/.test(rec.skipped_reason) ? `mutation: ${rec.skipped_reason}` : `mutation: not run (${rec.skipped_reason})`;
  const ms = Array.isArray(rec.mutants) ? rec.mutants : [];
  const ran = ms.filter((m) => !["pending", "stale", "gone"].includes(m.result)).length;
  const n = (k) => ms.filter((m) => m.result === k).length;
  let line = `mutation: ${ran} of ${rec.budget} mutant${rec.budget === 1 ? "" : "s"} run, ${n("survived")} survived, ${n("killed")} killed, ${n("not_a_mutant")} not a mutant · ${rec.runs} run${rec.runs === 1 ? "" : "s"} of the story's tests, ${rec.seconds} s`;
  const stale = ms.filter((m) => m.result === "stale" && m.was === "survived").length;
  const open = unresolved(rec).length;
  if (stale) line += ` · unresolved ${open} (${stale} survivor${stale === 1 ? "" : "s"} whose line changed and could not be run again)`;
  const timeouts = ms.filter((m) => m.result === "killed" && m.timeout).length;
  if (timeouts) line += ` · ${timeouts} killed by timeout`;
  const unclassified = ms.filter((m) => m.result === "killed" && m.unclassified).length;
  if (unclassified) line += ` · ${unclassified} kills not classified (runner output not parsed)`;
  const gone = n("gone");
  if (gone) line += ` · ${gone} gone (the line left the story's changes)`;
  const covered = n("covered");
  if (covered) line += ` · ${covered} covered outside the story's tests (a wider run killed ${covered === 1 ? "it" : "them"})`;
  if (Number(rec.confirm_runs) > 0) line += ` · ${rec.confirm_runs} wider run${rec.confirm_runs === 1 ? "" : "s"} to confirm survivors, ${rec.confirm_seconds ?? 0} s`;
  if (rec.recheck?.baseline === "red") line += ` · recheck not run: the story's tests fail without a mutant (exit ${rec.recheck.exit ?? "?"})`;
  if (rec.not_run?.count) line += ` · ${rec.not_run.count} not run (${rec.not_run.why}): run it again to finish`;
  return line;
}

/**
 * The survivors not yet shown killed: survived, or a survivor a recheck did
 * not kill (its line changed so the edit could not be run again, or it no
 * longer compiles: `was: "survived"`). Only a recheck that kills it resolves
 * a survivor. Every review round treats each as an open finding.
 */
export function unresolved(rec) {
  return (Array.isArray(rec?.mutants) ? rec.mutants : []).filter((m) => m.result === "survived" || (m.was === "survived" && !["killed", "gone", "covered"].includes(m.result)));
}

/** The survived mutants of a record: [{ id, file, line, op, before, after }]. */
export function survivors(rec) {
  return (Array.isArray(rec?.mutants) ? rec.mutants : []).filter((m) => m.result === "survived");
}

/** One survivor as a line a reviewer or a fix builder reads. */
export function survivorLine(m) {
  return `${m.id} ${m.file}:${m.line} (${m.op}): \`${String(m.before ?? "").trim()}\` → \`${String(m.after ?? "").trim()}\``;
}
