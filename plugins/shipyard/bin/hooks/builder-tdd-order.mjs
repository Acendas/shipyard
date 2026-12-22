/**
 * PostToolUse and PostToolUseFailure hook (builder only): test-first order.
 *
 * The builder's first Iron Law is "no production code without a failing test
 * first", and its brief says to watch the test fail. On real sprints builders
 * broke it in about one step in three, almost always the same way: the step
 * file already described the fix, the builder read the code, applied the fix,
 * and wrote the test afterwards; or it wrote the test and the fix back to back
 * and never ran the test in between; or it finished without a passing run of
 * its tests after the last change (only a probe script ran). A test that was
 * never seen failing proves nothing about the fix, and a "red" shown later by
 * stashing the fix is not the cycle either.
 *
 * Refusing the source edit would not help: the builder then simply has a
 * refused edit before its test. So this hook watches and coaches instead. Per
 * builder agent it keeps a small record, outside the repository, of:
 *   - each call that changed a test file or a source file (read from the
 *     working tree after each call and compared with the tree after the call
 *     before, so every tool counts: Edit, Write, a heredoc, `sed -i`, a Python
 *     one-off),
 *   - each test-runner summary line in a tool's output, failing or passing,
 *   - a changed file going back to what it was before the builder touched it
 *     (the change is taken out and no longer counts), and commits.
 * Only the builder's own changes count. A build in place shares the tree with
 * the owner, so: the first call records the tree as it was found and blames
 * nothing; an Edit or Write is blamed for the file it names and no other; a
 * shell command that is plainly a read or a test run is blamed for nothing,
 * one that names changed source files for those, and one that names none
 * (`git apply`, a script, a formatter) for every source file that changed.
 * Reads take no new look at the tree, so a change somebody else made between
 * two of the builder's writing shell commands can still be counted as its own.
 * After a call it says, at most twice per kind and only to the builder:
 *   order  a source file changed before any test file did (or in the same call):
 *          take the edit back out, then test, red, change, green;
 *   red    a source file changed after the test was written but before any run
 *          showed it failing: take it back out, run the test red, change again;
 *   green  a commit or the task return came with no passing run since the last
 *          source change: run the step's tests by name and see them pass.
 * No message tells the builder to put a file back to its committed state: the
 * file may hold a change that is not the builder's, and Shipyard sets such a
 * change aside, it never discards one. The builder reverses its own edit.
 * The message is added context for the builder; the call is never blocked.
 * A second order or red message waits until the builder has acted since the
 * last one: a run with a summary line, an edit taken back out or a commit. Calls sent in one
 * message all finish before the builder reads the first message, so such a
 * batch gets one message.
 * A tidy-up with no test change is fine when a passing run came before it.
 * Two cases have no usual red run, and builders who were told to "run it red"
 * could not: a test that hangs on the current code (a run stopped by a timeout
 * prints no summary, so it shows nothing), and a step with no behaviour to test
 * whose session also edits a test file that cannot fail (neither test-first nor
 * a tidy-up). The order and red messages say what to do in each case.
 * Anything unexpected (no git, no record, a parse error) stays silent.
 * The records (`<data>/.tdd-order/<agent>.json`, a few hundred bytes each) are
 * not removed: archive-sprint has no sweep of scratch files in the data folder.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve as resolvePath, sep } from "node:path";
import { logEvent } from "../_hook_lib.mjs";

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const READ_ONLY_TOOLS = new Set(["Read", "Grep", "Glob", "LSP"]);
const MAX_NUDGES = 2;

export const isBuilder = (h) => /(^|:)shipyard-disciplined-builder$/.test(String(h?.agent_type ?? ""));

// ─── File classes ───────────────────────────────────────────────────────────

// Code a step can change. Rust is left out on purpose: its unit tests live in the
// source file itself, so a test-first edit there looks like a source change.
const CODE_EXT = /\.(py|pyx|pxd|pyi|c|h|cc|cpp|cxx|hh|hpp|js|jsx|mjs|cjs|ts|tsx|go|java|kt|kts|scala|rb|php|cs|swift|m|mm|lua|pl|pm|ex|exs|erl|dart|vue|svelte)$/i;
const SKIP_PREFIX = [".git/", ".claude/", "node_modules/"];

/** "test" for a test file, "source" for other code, null for anything else (docs, data, config). */
export function fileClass(rel) {
  const p = String(rel ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!p || p.startsWith("../") || isAbsolute(p)) return null;
  if (SKIP_PREFIX.some((s) => p.startsWith(s)) || /^\.shipyard/.test(p)) return null;
  const parts = p.split("/");
  const name = parts[parts.length - 1];
  const dirs = parts.slice(0, -1);
  const testDir = dirs.some((d) => /^(tests?|__tests__|specs?)$/i.test(d)) || /^testing$/i.test(dirs[0] ?? "");
  const testName = /^test_.+\.\w+$/i.test(name) || /_test\.\w+$/i.test(name) || /\.(test|spec)\.\w+$/i.test(name)
    || /^tests?\.\w+$/i.test(name) || name === "conftest.py" || /^unittest_.+\.py$/i.test(name)
    || /[a-z0-9]Tests?\.(java|kt|scala|cs|swift|php)$/.test(name) || /_spec\.rb$/i.test(name);
  if (testDir || testName) return "test";
  return CODE_EXT.test(name) ? "source" : null;
}

// ─── Test-runner summary lines ──────────────────────────────────────────────

/** Every string inside a tool response, joined by newlines. */
export function responseText(v, depth = 0) {
  if (v == null || depth > 6) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => responseText(x, depth + 1)).filter(Boolean).join("\n");
  if (typeof v === "object") return Object.values(v).map((x) => responseText(x, depth + 1)).filter(Boolean).join("\n");
  return "";
}

const n = (s) => Number.parseInt(s, 10) || 0;

/**
 * { fail, pass }: whether the text holds a failing and/or a passing summary line of a
 * test runner (pytest, unittest-style runners, runners that print "tests finished:", Jest, Mocha, Go, Cargo,
 * RSpec, JUnit runners, PHPUnit). Line numbers from a file read are ignored.
 */
export function testSummaries(text) {
  const out = { fail: false, pass: false };
  const lines = String(text ?? "")
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "") // colour codes
    .split(/\r?\n/).map((l) => l.replace(/^\s*\d+(\t|→)/, "").trim());
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l || l.length > 4000) continue; // no runner's summary line is that long
    // pytest: "==== 1 failed, 2 passed in 0.12s ====" or "-q": "1 failed, 2 passed in 0.12s"
    if (/^=*\s*(\d+ (failed|passed|errors?|skipped|xfailed|xpassed|deselected|warnings?|rerun)(, )?)+.*\bin [\d.]+ ?s(ec(ond)?s?)?\b/.test(l)) {
      if (/\b[1-9]\d* (failed|errors?)\b/.test(l)) out.fail = true;
      else if (/\b[1-9]\d* passed\b/.test(l)) out.pass = true;
      continue;
    }
    // "tests finished: 47 passed, 1 failed, 2 exceptions, in 1.9 seconds"
    if (/^=*\s*tests finished:/.test(l)) {
      if (/\b[1-9]\d* (failed|exceptions?)\b/.test(l)) out.fail = true;
      else if (/\b[1-9]\d* passed\b/.test(l)) out.pass = true;
      continue;
    }
    // unittest-style runners: "Ran 3 tests in 0.01s" then "OK" | "FAILED (failures=1, errors=1)". The verdict
    // counts only with its "Ran" line: an output cut with `tail` that keeps "FAILED (...)" alone is no result.
    const ranBefore = () => { for (let j = i - 1; j >= Math.max(0, i - 6); j--) if (/^Ran [1-9]\d* tests? in /.test(lines[j])) return true; return false; };
    if (/^FAILED \((failures|errors|unexpected successes)=\d+/.test(l)) { if (ranBefore()) out.fail = true; continue; }
    if (/^OK( \(.*\))?$/.test(l)) { if (ranBefore()) out.pass = true; continue; }
    // Jest / Vitest: "Tests:  1 failed, 3 passed, 4 total"
    let m = /^Tests?:?\s+(.*\btotal\b.*|.*\b(passed|failed)\b.*)$/.exec(l);
    if (m && /\d+ (passed|failed)/.test(l)) {
      if (/\b[1-9]\d* failed\b/.test(l)) out.fail = true;
      else if (/\b[1-9]\d* passed\b/.test(l)) out.pass = true;
      continue;
    }
    // Mocha: "3 passing", "1 failing"
    if (/^[1-9]\d* failing\b/.test(l)) { out.fail = true; continue; }
    if (/^[1-9]\d* passing\b/.test(l)) { out.pass = true; continue; }
    // Go: "--- FAIL: TestX", "FAIL\tpkg", "ok  \tpkg\t0.01s"
    if (/^--- FAIL: /.test(l) || /^FAIL\s+\S+/.test(l)) { out.fail = true; continue; }
    if (/^ok\s+\S+\s+[\d.]+s\b/.test(l)) { out.pass = true; continue; }
    // Cargo: "test result: ok. 3 passed; 0 failed"
    if (/^test result: FAILED\./.test(l)) { out.fail = true; continue; }
    if (/^test result: ok\./.test(l)) { out.pass = true; continue; }
    // RSpec: "4 examples, 1 failure"
    m = /^\d+ examples?, (\d+) failures?/.exec(l);
    if (m) { if (n(m[1]) > 0) out.fail = true; else out.pass = true; continue; }
    // JUnit runners (Maven, Gradle): "Tests run: 4, Failures: 1, Errors: 0"
    m = /^(?:\[\w+\]\s*)?Tests run: [1-9]\d*, Failures: (\d+), Errors: (\d+)/.exec(l);
    if (m) { if (n(m[1]) + n(m[2]) > 0) out.fail = true; else out.pass = true; continue; }
    // PHPUnit
    if (/^FAILURES!$/.test(l) || /^ERRORS!$/.test(l)) { out.fail = true; continue; }
    if (/^OK \([1-9]\d* tests?, /.test(l)) { out.pass = true; continue; }
  }
  return out;
}

// ─── Working tree ───────────────────────────────────────────────────────────

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8000, maxBuffer: 32 * 1024 * 1024 });
}

/** The checkout (or worktree) the call ran in, or null. */
export function worktreeRoot(cwd) {
  try { return git(cwd, ["rev-parse", "--show-toplevel"]).trim() || null; } catch { return null; }
}

function headOf(root) {
  try { return git(root, ["rev-parse", "--verify", "-q", "HEAD"]).trim(); } catch { return ""; }
}

function hashFile(abs) {
  try { return createHash("sha1").update(readFileSync(abs)).digest("hex"); } catch { return "-"; }
}

/** { path: content hash } of every changed or untracked code file in the tree (paths relative, `/`). */
export function snapshot(root) {
  const out = {};
  let raw = "";
  try {
    raw = git(root, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ".", ":(exclude).claude", ":(exclude).git", ":(exclude).shipyard*"]);
  } catch { return null; }
  const parts = raw.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (!e || e.length < 4) continue;
    const xy = e.slice(0, 2);
    const p = e.slice(3);
    if (/[RC]/.test(xy)) i++; // the next field is the rename's source
    if (!fileClass(p)) continue;
    out[p] = hashFile(join(root, p));
  }
  return out;
}

// ─── The record ─────────────────────────────────────────────────────────────

function stateDir(dataDir) {
  return dataDir ? join(dataDir, ".tdd-order") : join(tmpdir(), "shipyard-tdd-order");
}

function stateFile(dataDir, agentId) {
  return join(stateDir(dataDir), `${String(agentId).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80)}.json`);
}

export function loadState(dataDir, agentId) {
  try { return JSON.parse(readFileSync(stateFile(dataDir, agentId), "utf8")); } catch { return null; }
}

export function saveState(dataDir, agentId, state) {
  try {
    mkdirSync(stateDir(dataDir), { recursive: true });
    writeFileSync(stateFile(dataDir, agentId), JSON.stringify(state));
  } catch { /* best-effort */ }
}

export function freshState(root, head) {
  return { root, head, snap: {}, call: 0, firstTest: null, src: [], fails: [], passes: [], nudges: { order: 0, red: 0, green: 0 }, lastNudge: null, lastAct: 0 };
}

const RESET_CMD = /\bgit\s+(-C\s+\S+\s+)?(checkout|restore)\b/;
const STASH_CMD = /\bgit\s+(-C\s+\S+\s+)?stash\b/;
const RETURN_CMD = /\bshipyard-data\s+task-return\b/;
const WRITE_HINT = /(^|[^0-9&])>{1,2}\s*[^&\s|]|\btee\b|\bsed\s+(-\w*\s+)*-i|\bperl\s+(-\w*\s+)*-i|\bpython[\d.]*\b|\bnode\b|\bcp\b|\bmv\b|\bgit\s+(apply|am|checkout|restore|stash)\b|\bpatch\b/;

const TEST_RUN = /\bpython[\d.]*\s+-m\s+(pytest|unittest|nose2?)\b/g;

/** A call that plainly changes no file: a read, or a shell command with no sign of a write (a test run is none). */
export function readOnlyCall(tool, command) {
  if (READ_ONLY_TOOLS.has(tool)) return true;
  if (tool !== "Bash") return false;
  const c = String(command ?? "").replace(/\d?>\s*\/dev\/null|2>&1|>&2/g, "").replace(TEST_RUN, "");
  return !WRITE_HINT.test(c);
}

function relPath(p, root, cwd) {
  if (!p) return null;
  const abs = isAbsolute(p) ? p : resolvePath(cwd || root, p);
  const r = relative(root, abs);
  if (!r || r.startsWith("..") || isAbsolute(r)) return null;
  return r.split(sep).join("/");
}

/**
 * Fold one finished tool call into the record. Returns { state, changed: {test:[], source:[], reset:[]}, commit }.
 * `snapNow`/`headNow` are the tree after the call; `output` is the tool's output text.
 * On the builder's first call there is no tree from before it: `snapNow` becomes the baseline and nothing is blamed.
 */
export function recordCall(state, { tool, command = "", filePath = null, cwd = null, output = "", snapNow, headNow, firstCall = false }) {
  const st = state;
  st.call += 1;
  const call = st.call;
  const prev = st.snap || {};
  const commit = Boolean(st.head && headNow && st.head !== headNow);
  const isReset = tool === "Bash" && RESET_CMD.test(command);
  const isStash = tool === "Bash" && STASH_CMD.test(command);
  const changed = { test: [], source: [], reset: [] };
  const named = FILE_TOOLS.has(tool) ? relPath(filePath, st.root, cwd) : null;
  const shellWrites = tool === "Bash" && !readOnlyCall(tool, command);
  // Could this call have written the file? A file tool writes the one it names. A shell command that names
  // changed source files wrote those; one that names none may have written any. A test file counts either way.
  const namedByShell = new Set(!shellWrites ? [] : Object.keys(snapNow)
    .filter((p) => prev[p] !== snapNow[p] && fileClass(p) === "source" && String(command).includes(basename(p))));
  const couldWrite = (p, cls) => (named !== null ? p === named : shellWrites && (cls === "test" || namedByShell.size === 0 || namedByShell.has(p)));
  if (firstCall) {
    if (named && fileClass(named) === "test") st.firstTest = call;
  } else {
    const paths = new Set([...Object.keys(prev), ...Object.keys(snapNow)]);
    if (named) paths.add(named);
    for (const p of paths) {
      const cls = fileClass(p);
      if (!cls) continue;
      const before = prev[p];
      const after = snapNow[p];
      if (before === after && p !== named) continue;
      if (after === undefined && before !== undefined && commit) continue; // committed, not changed
      if (isStash) continue; // a stash neither changes nor undoes a change in the record
      // Back to what it was before the builder's first open change to it: the change is taken out.
      const mine = st.src.filter((e) => e.path === p && !e.committed && !e.reset);
      const back = mine.length > 0 && before !== after
        && (("before" in mine[0] && (after ?? null) === mine[0].before) || (after === undefined && isReset));
      if (back) {
        for (const e of mine) e.reset = true;
        changed.reset.push(p);
        continue;
      }
      if (after === undefined && before !== undefined && isReset) continue;
      if (!couldWrite(p, cls)) continue;
      if (cls === "test") {
        changed.test.push(p);
        if (st.firstTest === null) st.firstTest = call;
      } else {
        changed.source.push(p);
        st.src.push({ call, path: p, before: before ?? null, committed: false, reset: false });
      }
    }
  }
  if (commit) for (const e of st.src) if (!e.reset) e.committed = true;
  const s = testSummaries(output);
  if (s.fail) st.fails.push(call);
  if (s.pass) st.passes.push(call);
  if (s.fail || s.pass || changed.reset.length || commit) st.lastAct = call;
  st.snap = snapNow;
  if (headNow) st.head = headNow;
  return { state: st, changed, commit };
}

// ─── What to say ────────────────────────────────────────────────────────────

const list = (xs) => [...new Set(xs)].slice(0, 8).join(" ");

const HAS_BEHAVIOUR = "An edit has behaviour when the step's probe or acceptance criteria check it, or when it adds or removes a log call, " +
  "an output, a raised error, a check or a write: a test can observe it (for a log record, capture records at every level).";

// How to take an edit back out. Never by putting the file back to its committed state: it may hold a change that is not the builder's.
const TAKE_OUT = "reverse only your own edit, with the tool that made it (edit the lines back; remove a file you created), and keep the text: you make the same change again later. " +
  "Leave everything else in the file as it is: it may hold a change that is not yours. A copy kept elsewhere while the change stays in the file does not count.";

export const ORDER_NUDGE = (files) =>
  `Shipyard test-first check (your call ran): source file(s) ${files} changed before this step's test was written and seen failing. ` +
  `The change belongs after the test. Take it back out of ${files} now: ${TAKE_OUT} ` +
  "Then, each in its own tool call: (1) write the test and change nothing else in that call; (2) run it through `shipyard-logcap run` with the project's test runner, selected by name, and see the runner's summary line report it failing; " +
  "(3) make the source change again (you know it already); (4) run the same tests and see the summary report them passing. " +
  "A probe or a `python -c` check is not a test run; if the runner the step names is not installed, use the one the project documents for contributors. " +
  "Only when the step changes no behaviour at all (a rename, a comment, a wrapped line): skip (1) and (2), and run the tests that cover the code and see them pass before you change it and again after; " +
  "then change no test file in this session, because a test edit with no failing run makes the session neither test-first nor a tidy-up. " +
  `${HAS_BEHAVIOUR} Such an edit takes steps (1) to (4).`;

export const RED_NUDGE = (files) =>
  `Shipyard test-first check (your call ran): source file(s) ${files} changed after you wrote the test, but no test run since then has shown it failing. ` +
  `Take the change back out of ${files} now: ${TAKE_OUT} Then run your new test through \`shipyard-logcap run\` with the project's test runner, selected by name, and see the runner's summary line report it failing; ` +
  "then make the change again and run the same tests to see them pass. A probe or a `python -c` check is not a test run; if the runner the step names is not installed, use the one the project documents for contributors. " +
  "If the test passes without the change, it does not test the change: fix the test first. " +
  "If the run hangs, or a timeout or a kill stops it, it printed no summary and is not red: make the test bound the slow call itself " +
  "(start it in a child process with a limit of a few seconds and fail the test when the limit passes), then run it red. " +
  "If this source edit changes no behaviour (a comment, an AC marker, a rename) and your test edits cannot fail, this session cannot make both: " +
  "leave the source edit out, finish the test-file edits, and say in your commit message that the source edit is left for a separate tidy-up step. " +
  `${HAS_BEHAVIOUR} Never leave such an edit out: write that test and run it red; if no test you can write fails without the edit, return BLOCKED and say why.`;

export const GREEN_NUDGE =
  "Shipyard test-first check (your call ran): no test run since your last source change has shown a passing summary. " +
  "Before you return, run the tests this step added or changed through `shipyard-logcap run` with the project's test runner, selected by name (a test id, `-k`, or the runner's test label) so that unrelated failures elsewhere in the module cannot hide the result, " +
  "and see the runner's summary line report them passing. A probe script alone does not show it.";

/** { kind, message, files } to tell the builder after this call, or null. */
export function verdict(state, info, { command = "" } = {}) {
  const st = state;
  const live = st.src.filter((e) => !e.reset);
  if (!live.length) return null;
  const firstSrc = Math.min(...live.map((e) => e.call));
  const lastSrc = Math.max(...live.map((e) => e.call));
  const open = live.filter((e) => !e.committed).map((e) => e.path);
  const touched = info.changed.source.length > 0 || info.changed.test.length > 0;

  if (touched && open.length) {
    // A second order or red message waits until the builder acted on the last one.
    const waiting = st.lastNudge != null && (st.lastAct ?? 0) <= st.lastNudge;
    const refactorOk = st.firstTest === null && st.passes.some((r) => r < firstSrc);
    const orderOk = st.firstTest !== null ? st.firstTest < firstSrc : refactorOk;
    const firstOpen = live.filter((e) => e.call === firstSrc).every((e) => !e.committed);
    if (!orderOk && firstOpen && st.nudges.order < MAX_NUDGES && !waiting) {
      st.nudges.order += 1;
      st.lastNudge = st.call;
      return { kind: "order", files: list(open), message: ORDER_NUDGE(list(open)) };
    }
    if (orderOk && st.firstTest !== null && info.changed.source.length > 0) {
      const redOk = st.fails.some((r) => r >= st.firstTest && r < lastSrc);
      if (!redOk && st.nudges.red < MAX_NUDGES && !waiting) {
        st.nudges.red += 1;
        st.lastNudge = st.call;
        return { kind: "red", files: list(open), message: RED_NUDGE(list(open)) };
      }
    }
  }

  if (info.commit || RETURN_CMD.test(command)) {
    const greenOk = st.passes.some((r) => r >= lastSrc);
    if (!greenOk && st.nudges.green < MAX_NUDGES) {
      st.nudges.green += 1;
      return { kind: "green", files: "", message: GREEN_NUDGE };
    }
  }
  return null;
}

// ─── Hook entry ─────────────────────────────────────────────────────────────

/** The text a tool call produced: its response, or for a failed call its error. */
export function callOutput(hookInput) {
  return [responseText(hookInput?.tool_response), responseText(hookInput?.error)].filter(Boolean).join("\n");
}

export function process_(hookInput, dataDir, opts = {}) {
  const tool = String(hookInput?.tool_name ?? "");
  if (!FILE_TOOLS.has(tool) && tool !== "Bash" && !READ_ONLY_TOOLS.has(tool)) return null;
  const agentId = String(hookInput?.agent_id ?? "");
  if (!agentId || !isBuilder(hookInput)) return null;
  const cwd = String(hookInput?.cwd || process.cwd());
  const root = opts.root ?? worktreeRoot(cwd);
  if (!root) return null;
  let state = loadState(dataDir, agentId);
  let firstCall = false;
  if (!state || state.root !== root) {
    state = freshState(root, opts.head ?? headOf(root));
    firstCall = true;
  }
  // A read changes nothing: only its output is looked at (a test log can hold a summary line).
  const reuse = READ_ONLY_TOOLS.has(tool) && !firstCall;
  const snapNow = opts.snap ?? (reuse ? { ...(state.snap || {}) } : snapshot(root));
  if (!snapNow) return null;
  const headNow = opts.headNow ?? (reuse ? state.head : headOf(root));
  const command = String(hookInput?.tool_input?.command ?? "");
  const filePath = hookInput?.tool_input?.file_path ?? hookInput?.tool_input?.notebook_path ?? null;
  const info = recordCall(state, { tool, command, filePath, cwd, output: callOutput(hookInput), snapNow, headNow, firstCall });
  const v = verdict(state, info, { command });
  saveState(dataDir, agentId, state);
  return v;
}

export function run(hookInput, env) {
  const dataDir = (env && env.SHIPYARD_DATA) || process.env.SHIPYARD_DATA || null;
  let v = null;
  try { v = process_(hookInput, dataDir); } catch { v = null; }
  if (!v) return 0;
  try { if (dataDir) logEvent(dataDir, "builder_tdd_order_nudge", { kind: v.kind, agent: String(hookInput?.agent_id ?? "").slice(0, 40), files: v.files.slice(0, 160) }); } catch { /* best-effort */ }
  // Added context only. `decision: "block"` after a call that already ran was never probed here, and the person
  // would see it as an error.
  const event = String(hookInput?.hook_event_name ?? "PostToolUse");
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: v.message } }));
  return 0;
}
