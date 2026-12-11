/**
 * `shipyard-data mutation run|recheck|show|fixes --story <id>` (planB C2)
 *
 * Why: in one real sprint the whole unit suite was green on the exact tree
 * that then needed 93 review fixes; 67 of 140 fixes were test quality. Line
 * mutants on the story's changed lines would have exposed about 24 of them,
 * and the sprint's one hand-made mutation pass found one survivor, a real
 * defect, an hour before review. Before this, "run a small mutation check" was
 * a sentence for a general-purpose agent; nothing picked the lines, counted
 * the cost or kept the result. This is the one engine.
 *
 * What it does, per story, at the story's review point (after its green
 * milestone run, before review round 1):
 *   - targets: changed lines (sprint base..HEAD) of the story's own files
 *     (`storyOwnFiles`, risk.mjs), never a test file; when the story's units
 *     name `proved_by` (a scenario's Then depends on them), only their files.
 *     Branch and comparison lines first, one mutant per line, at most
 *     `execution.mutants_per_story` (default 0: off; a number turns it on).
 *   - operators: language-neutral text edits, a small set: flip a comparison,
 *     negate an `if`/`while` condition, a number plus one, drop a call
 *     statement. Only code files (an allowlist of source extensions); never
 *     inside a string, a comment (a trailing one included), a docstring, a
 *     block comment, a multi-line string or template, or an import.
 *   - each mutant runs the story's own probe (its trailing whole-suite tier
 *     cut off) through `shipyard-logcap run mut-<story>-<id> --gate`, one at a
 *     time, in the project's checkout, after one baseline run. Cost: N runs of
 *     the story's tests, plus one. Each run has a timeout of max(30 s, 3 x the
 *     baseline), counted from the run's start (not its wait at the gate); a
 *     hang is killed with its whole process group and counts as killed.
 *   - green = survived (the test cannot fail for that line: a defect on the
 *     TEST); red with a failed test named = killed; a compile, syntax or
 *     collection error = not a mutant; a red the runner's output does not
 *     explain = killed, marked not classified.
 *   - one pass at a time per data folder (`.mutation-running.json`, the lock
 *     and the marker other readers check); a second `run`/`recheck` exits 75.
 *   - files are read and written as bytes: a file that is not UTF-8 is
 *     skipped; a BOM and CRLF come back as they were. The journal holds the
 *     original bytes and the mutated bytes' hash. A stopped pass's file is put
 *     back only when its writer is gone and the file still holds the mutant;
 *     anything else is left alone ("compare by hand", exit 3). `show` and
 *     `fixes` never write a project file. A mutant's run leaves no proof (the
 *     tree is dirty) and no reader counts it as the story's run
 *     (`isMutationRun`, milestone.mjs).
 *
 * Record: <sprint folder>/mutation/<story>.json (read by the story review and
 * the review pack). `fixes` turns survivors into one fix step for the test.
 * Exit: 0 done, 75 not finished (queued at the gate, or the time box: run
 * again), 69 the runner could not run it, 3 a refusal (dirty file, no
 * project root), 2 usage.
 */
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { atomicWrite, logEvent, withLockfile } from "./_hook_lib.mjs";
import { inSprintWindow, isStoryId } from "./vocab.mjs";
import { parseFrontmatter, parseWaves, readEvents, readSprintEvents, liveAgents } from "./terminal-gate.mjs";
import { planFile, stepRecords } from "./plan-score.mjs";
import { readBlockScalar, readMutantsPerStory } from "./config-read.mjs";
import { readProbeCommand, trailingSuite } from "./probe-command.mjs";
import { summarize, captureSegments, readBounded, readRunMeta } from "./run-summary.mjs";
import { argvOf } from "./command-argv.mjs";
import { MUTATION_RUN_PREFIX } from "./milestone.mjs";
import { where, Stop } from "./milestone-run.mjs";
import { runIsolationRecord } from "./readiness-check.mjs";
import { liveMarker, mutationLine, mutationRunning, pidAlive, readMutation as readRecordIn, repoLockPath, unresolved, MAX_PASS_MS, RUNNING_MARKER } from "./mutation-record.mjs";
const readRecord = (dataDir, story) => readRecordIn(dataDir, story, dirname(recordDir(dataDir)));

const LOGCAP = join(dirname(fileURLToPath(import.meta.url)), "shipyard-logcap.mjs");
const QUEUED = 75, RUNNER_DOWN = 69;
const DEFAULT_BUDGET = 0; // off until the project turns it on
const TIME_BOX_MS = 8 * 60 * 1000; // a tool call dies at ten minutes
/** The box of one call: 8 minutes (SHIPYARD_MUTATION_BOX_MS, a smaller box, exists for the tests). */
function boxMs() {
  const n = Number(process.env.SHIPYARD_MUTATION_BOX_MS);
  return Number.isFinite(n) && n >= 1000 && n <= TIME_BOX_MS ? n : TIME_BOX_MS;
}
/** The part of the box no run may take: the end of the call (save, restore, print). */
const marginOf = (box) => Math.min(15000, Math.floor(box / 8));
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

/** `execution.mutants_per_story`: default 0 (off), a number turns it on (config-read.mjs). */
export function readBudget(dataDir) {
  try { return readMutantsPerStory(dataDir); } catch { return DEFAULT_BUDGET; }
}

/**
 * One mutant may run max(30 s, 3 x the baseline's time), and never more than
 * a fresh call's box minus its margin: so the first mutant of a call can
 * always start, and one call never passes ten minutes. Unknown baseline: 30 s.
 */
export function mutantTimeoutMs(baselineMs, box = TIME_BOX_MS) {
  const cap = box - marginOf(box);
  return Math.min(cap, Math.max(Math.min(30000, Math.floor(cap / 2)), 3 * (Number(baselineMs) > 0 ? Number(baselineMs) : 0)));
}

/** A baseline this slow leaves a mutant less than 1.5 x its time inside one call: mutation cannot run here. */
export function tooSlowForBox(baselineMs, box = TIME_BOX_MS) {
  return Number(baselineMs) * 1.5 > box - marginOf(box);
}

/** Is `p` (relative to `root`, or absolute) a path inside `root`? Works with Windows drives too. */
export function insideRepo(root, p) {
  const rel = relative(resolve(root), resolve(root, String(p)));
  return rel !== "" && !isAbsolute(rel) && rel.split(/[\\/]/)[0] !== "..";
}

// ---------------------------------------------------------------- code files

/** Languages whose comments the engine knows; only their files are mutated. */
const HASH_EXT = new Set(["py", "pyi", "rb"]);
const SLASH_EXT = new Set(["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "kt", "kts", "java", "scala", "groovy", "go", "rs", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "m", "mm", "swift", "cs", "dart", "php"]);
/** A backtick opens a string that may span lines (a template literal, a Go raw string). */
const TEMPLATE_EXT = new Set(["js", "mjs", "cjs", "jsx", "ts", "tsx", "mts", "cts", "go"]);
/** Triple quotes open a string that may span lines (a docstring, a text block). */
const TRIPLE_EXT = new Set(["py", "pyi", "kt", "kts", "scala", "groovy", "swift", "java", "dart"]);

const extOf = (p) => extname(String(p)).slice(1).toLowerCase();
/** "hash" (`#` comments), "slash" (`//` and block comments), or null: not a code file. */
export function langOf(p) {
  const e = extOf(p);
  return HASH_EXT.has(e) ? "hash" : SLASH_EXT.has(e) ? "slash" : null;
}
/** Only source code is mutated: never docs, config, data or SQL. */
export const isCodePath = (p) => langOf(p) !== null;

/**
 * Per line of a whole file: { skip, cut }. `skip` is true for a line that
 * starts or ends inside a block comment, a docstring or a multi-line string
 * or template (the state is carried across the file). `cut` is where the
 * line's trailing comment starts (the line's length when there is none).
 */
export function scanLines(text, path) {
  const ext = extOf(path);
  const lang = langOf(path) ?? "slash";
  const tmpl = TEMPLATE_EXT.has(ext), triple = TRIPLE_EXT.has(ext);
  let state = null; // null | "block" | '"""' | "\'\'\'" | "`"
  return String(text).split("\n").map((raw) => {
    const line = raw.replace(/\r$/, "");
    const startState = state;
    let cut = line.length, q = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i], two = line.slice(i, i + 2), three = line.slice(i, i + 3);
      if (state === "block") { if (two === "*/") { state = null; i++; } continue; }
      if (state === "`") { if (c === "\\") i++; else if (c === "`") state = null; continue; }
      if (state) { if (c === "\\") i++; else if (three === state) { state = null; i += 2; } continue; }
      if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
      if (triple && (three === '"""' || (three === "\'\'\'" && lang === "hash"))) { state = three; i += 2; continue; }
      if (tmpl && c === "`") { state = "`"; continue; }
      if (c === '"' || c === "'" || c === "`") { q = c; continue; }
      if (lang === "slash" && two === "/*") { cut = Math.min(cut, i); state = "block"; i++; continue; }
      if (lang === "slash" && two === "//") { cut = Math.min(cut, i); break; }
      if (lang === "hash" && c === "#") { cut = Math.min(cut, i); break; }
    }
    return { skip: startState !== null || state !== null, cut };
  });
}

// ---------------------------------------------------------------- bytes

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** { bom, text } when the bytes are UTF-8 that comes back byte for byte, else null. */
export function decodeExact(buf) {
  const bom = buf.length >= 3 && buf.subarray(0, 3).equals(BOM);
  const body = bom ? buf.subarray(3) : buf;
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body); } catch { return null; }
  return Buffer.from(text, "utf8").equals(body) ? { bom, text } : null;
}
const encodeExact = (d, text) => (d.bom ? Buffer.concat([BOM, Buffer.from(text, "utf8")]) : Buffer.from(text, "utf8"));

// ---------------------------------------------------------------- operators

/** The line with string and char literals blanked (same length), so no edit lands in text. */
function mask(line) {
  let out = "", q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { out += "\0"; if (c === "\\") { out += line[i + 1] !== undefined ? "\0" : ""; i++; } else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; out += "\0"; continue; }
    out += c;
  }
  return out;
}
const NOT_CODE = /^\s*(?:\/\/|#|\/\*|\*|--|;;|$)/;
const IMPORTS = /^\s*(?:import|package|using|from\s+\S+\s+import|export\s+(?:\*|\{[^}]*\})\s+from|require\s*\()/;
const SWAP = { "===": "!==", "!==": "===", "==": "!=", "!=": "==", "<=": ">", ">=": "<", "<": ">=", ">": "<=" };
const splice = (s, at, len, put) => s.slice(0, at) + put + s.slice(at + len);

function compareOp(line, m) {
  const re = /===|!==|==|!=|<=|>=|\s<\s|\s>\s/g;
  let x;
  while ((x = re.exec(m))) {
    let tok = x[0], at = x.index;
    if (/^\s/.test(tok)) { tok = tok.trim(); at += 1; }
    const before = m[at - 1], after = m[at + tok.length];
    if (["<=", ">="].includes(tok) && (/[<>=]/.test(before ?? "") || after === ">")) continue;
    if (["==", "!="].includes(tok) && (before === "=" || before === "!" || after === "=")) continue;
    return splice(line, at, tok.length, SWAP[tok]);
  }
  return null;
}

function negateOp(line, m) {
  const py = /^(\s*)(if|elif|while)\s+(.+?):\s*$/.exec(m);
  if (py && !/\(\s*$/.test(py[3]) && !/[{;]/.test(m)) {
    const start = py[1].length + py[2].length;
    const cond = line.slice(start, line.lastIndexOf(":")).trim();
    return `${line.slice(0, start)} not (${cond}):${line.slice(line.lastIndexOf(":") + 1)}`;
  }
  const k = /\b(if|while)\s*\(/.exec(m);
  if (!k) return null;
  const open = k.index + k[0].length - 1;
  let depth = 0;
  for (let i = open; i < m.length; i++) {
    if (m[i] === "(") depth++;
    else if (m[i] === ")" && --depth === 0) return `${line.slice(0, open + 1)}!(${line.slice(open + 1, i)})${line.slice(i)}`;
  }
  return null;
}

function numberOp(line, m) {
  const x = /(?<![\w.$])(\d+)(?![\w.])/.exec(m);
  return x ? splice(line, x.index, x[1].length, String(BigInt(x[1]) + 1n)) : null;
}

function dropOp(line, m) {
  const t = m.trim();
  if (/^(?:return|throw|if|while|for|val|var|let|const|def|fun|function|new|await|yield|else|case|super|this)\b/.test(t)) return null;
  if (!/^[A-Za-z_$][\w$]*(?:(?:\?\.|\.)[A-Za-z_$][\w$]*)*\s*\(.*\)\s*;?$/.test(t)) return null;
  // The call's parentheses close at the end, and nothing assigns.
  let depth = 0, closedAt = -1;
  for (let i = 0; i < t.length; i++) { if (t[i] === "(") depth++; else if (t[i] === ")" && --depth === 0) { closedAt = i; break; } }
  if (closedAt === -1 || t.slice(closedAt + 1).replace(/[;\s]/g, "") !== "") return null;
  return line.slice(0, line.length - line.trimStart().length);
}

/** Where a line's trailing comment starts, in the masked line (strings blanked). */
function commentCut(m, lang) {
  let at = m.length;
  if (lang !== "hash") { const s = m.search(/\/\/|\/\*/); if (s !== -1) at = s; }
  if (lang === "hash") { const h = m.indexOf("#"); if (h !== -1) at = Math.min(at, h); }
  else if (lang === null) { const h = m.search(/(?:^|[ \t])#/); if (h !== -1) at = Math.min(at, h); }
  return at;
}

/**
 * Every mutant this line allows, one per operator, in the order they are
 * preferred. Only the code part is edited: a trailing comment stays as it is.
 * `lang`: "hash" or "slash" (from the file), null when unknown; `cutAt`: where
 * the comment starts when the caller scanned the whole file.
 */
export function mutantsFor(line, lang = null, cutAt = null) {
  const text = String(line ?? "").replace(/\r$/, "");
  if (NOT_CODE.test(text) || IMPORTS.test(text)) return [];
  const full = mask(text);
  const cut = Number.isInteger(cutAt) ? Math.min(cutAt, commentCut(full, lang)) : commentCut(full, lang);
  const code = text.slice(0, cut), tail = text.slice(cut), m = full.slice(0, cut);
  if (!code.trim()) return [];
  const out = [];
  for (const [op, fn] of [["compare", compareOp], ["negate", negateOp], ["number", numberOp], ["drop", dropOp]]) {
    const after = fn(code, m);
    if (after !== null && after !== code) out.push({ op, after: after + tail });
  }
  return out;
}

/** The code part of a line, trimmed (no trailing comment). */
function codeOf(line, lang) {
  const text = String(line ?? "").replace(/\r$/, "");
  return text.slice(0, commentCut(mask(text), lang)).trim();
}

/** Branch and comparison lines first, then the rest; one mutant per line; at most `budget`. */
export function pickTargets(lines, budget) {
  if (!budget) return [];
  const cands = [];
  lines.forEach((l, i) => {
    if (l.skip) return;
    const ms = mutantsFor(l.text, l.lang ?? null, l.cut ?? null);
    if (!ms.length) return;
    const branch = ms.some((x) => x.op === "compare" || x.op === "negate");
    cands.push({ i, branch, l, m: ms[0] });
  });
  cands.sort((a, b) => (a.branch === b.branch ? a.i - b.i : a.branch ? -1 : 1));
  return cands.slice(0, budget).map((c, k) => ({ id: `M${k + 1}`, file: c.l.file, line: c.l.line, op: c.m.op, before: c.l.text.replace(/\r$/, ""), after: c.m.after }));
}

/** A test file is never mutated. */
export function isTestPath(p) {
  const s = String(p).replace(/\\/g, "/");
  if (/(^|\/)(test|tests|__tests__|spec|specs|androidTest|testFixtures|testfixtures)\//i.test(s)) return true;
  const b = s.split("/").pop();
  return /^test_|_test\.|\.test\.|\.spec\.|Tests?\.[A-Za-z]+$/.test(b);
}

/** Failing names that are not a test: a build task (`task :app:compileDebugKotlin`), a suite that could not load, a file that could not be collected. */
const NOT_A_TEST = /^task\s|test suite failed to run|\bcompil|\bbuild failed\b|\bsyntax ?error\b|\bindentation ?error\b|\berror collecting\b|error during collection/i;
/** Output that says the code did not compile or could not be collected: no test judged the mutant, whatever the counts say (pytest counts a collection error as an error). */
// Anchored to what a compiler or build tool prints when it fails, never to a task name: a rich
// console prints `> :app:compileKotlin` on its progress bar in every run, red or green (fixE D4/D5).
const NO_PROGRAM = /\bIndentationError\b|\bTabError\b|\bERROR collecting\b|error during collection|\berror TS\d+|\berror\[E\d+\]|could not compile|Unresolved reference|cannot find symbol|[Cc]ompilation (?:failed|error)|Test suite failed to run|^> Task :\S*compile\w* FAILED$|^Execution failed for task '\S*:compile\w*'/m;
/** A test file that could not be collected (pytest): checked before any count. */
const COLLECT = /\bERROR collecting\b|error during collection/;
/** A syntax error with no failed test counted: the program did not load. */
const NO_LOAD = /\bSyntaxError\b/;

/**
 * { result, classified }: green is a survivor; a red run with a failed test
 * named is killed; a compile, syntax or collection error is not a mutant; a
 * red the runner's output does not explain is counted killed, marked not
 * classified (the line says so).
 */
export function classifyRunDetail(exit, text) {
  if (exit === 0) return { result: "survived", classified: true };
  const t = plainConsole(text);
  // A file that could not be collected: no test judged the mutant (pytest counts it as an error).
  if (COLLECT.test(t)) return { result: "not_a_mutant", classified: true };
  const s = summarize(t, { exit });
  // A counted failed test judged the mutant: killed, whatever else the console printed (fixE D4).
  if (Number(s.counts?.failed) > 0) return { result: "killed", classified: true };
  if (NO_PROGRAM.test(t)) return { result: "not_a_mutant", classified: true };
  if (NO_LOAD.test(t)) return { result: "not_a_mutant", classified: true };
  if (s.failing.some((n) => !NOT_A_TEST.test(String(n)))) return { result: "killed", classified: true };
  if (!t.trim()) return { result: "not_a_mutant", classified: true };
  return { result: "killed", classified: false };
}
/**
 * A rich console as plain lines: colour and cursor codes removed, and of a
 * line a progress bar redrew with carriage returns only what it ended as.
 */
export function plainConsole(text) {
  return String(text ?? "")
    .replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]/g, "")
    .split("\n")
    .map((l) => { const parts = l.replace(/\r+$/, "").split("\r"); return parts[parts.length - 1]; })
    .join("\n");
}

/** green: survived; red with a failing test named: killed; a broken program: not a mutant. */
export function classifyRun(exit, text) { return classifyRunDetail(exit, text).result; }

// ---------------------------------------------------------------- reading the project

const git = (args, cwd) => {
  try { const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 ? r.stdout : null; } catch { return null; }
};

/** Added lines per file of `base..HEAD`: [{ file, line, text }]. */
export function changedLines(repo, base, files) {
  if (!files.length) return [];
  const out = [];
  const diff = git(["diff", "-U0", "--no-color", "--no-ext-diff", `${base}..HEAD`, "--", ...files.map((f) => `:(top)${f}`)], repo);
  if (diff === null) return out;
  let file = null, n = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) { file = l === "+++ /dev/null" ? null : l.slice(4).replace(/^b\//, ""); continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = Number(h[1]); continue; }
    if (file && l.startsWith("+")) { out.push({ file, line: n, text: n === 1 ? l.slice(1).replace(/^﻿/, "") : l.slice(1) }); n++; }
  }
  return out;
}

function storyFile(dataDir, id) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.endsWith(".md") && (x === `${id}.md` || x.startsWith(`${id}-`)));
    if (n) return join(dataDir, "spec", sub, n);
  }
  return null;
}

/** Where the record lives: the running sprint's folder. */
export const recordDir = (dataDir) => join(dirname(planFile(dataDir)), "mutation");
const recordPath = (dataDir, story) => join(recordDir(dataDir), `${story}.json`);
const journalPath = (dataDir, story) => join(recordDir(dataDir), `${story}.journal.json`);

/** The story's steps in the plan: code files (from units a scenario proves) and test files, project-relative. */
function storySteps(dataDir, story) {
  const text = readIf(planFile(dataDir));
  const ids = new Set(text ? parseWaves(text).flatMap((w) => w.tasks) : []);
  return [...stepRecords(dataDir, ids).values()].filter((r) => r.story === story);
}

/**
 * The changed lines a pass may mutate: code files only, read as bytes; a file
 * that is not UTF-8 is skipped whole (its bytes would not come back the same);
 * lines inside block comments, docstrings and multi-line strings are left out.
 */
function mutableLines(repo, base, files) {
  const skipped = [];
  const keep = [];
  const scans = new Map();
  for (const f of files) {
    if (!isCodePath(f) || !insideRepo(repo, f)) continue;
    let buf;
    try { buf = readFileSync(resolve(repo, f)); } catch { continue; }
    const dec = decodeExact(buf);
    if (!dec) { skipped.push({ file: f, why: "not UTF-8 text: its bytes would not come back the same" }); continue; }
    scans.set(f, scanLines(dec.text, f));
    keep.push(f);
  }
  const lines = changedLines(repo, base, keep).map((l) => {
    const s = scans.get(l.file)?.[l.line - 1];
    return { ...l, lang: langOf(l.file), cut: s?.cut ?? null, skip: s ? s.skip : true };
  });
  return { lines, skipped };
}

/**
 * Build the plan of a story's pass: { command, base, mutants } or { skipped_reason }.
 * `keep`: mutants carried over (unresolved survivors of an earlier plan): they
 * keep their ids and slots, and no new mutant goes on their lines.
 */
async function planPass(dataDir, story, repo, prefix, budget, keep = []) {
  const st = storyFile(dataDir, story);
  const probe = st ? readProbeCommand(readIf(st)) : null;
  // The probe's command is run whatever its kind (fixE D2): an assisted or manual probe's steps for a person are never run.
  if (!probe?.command) return { skipped_reason: `${story} has no probe command to run (user_flow_probe)` };
  let command = probe.command.trim();
  const suite = trailingSuite(dataDir, command);
  if (suite) command = command.slice(0, -suite.command.length).trimEnd().replace(/&&$/, "").trim();
  if (!command) return { skipped_reason: `${story}'s probe is only the whole suite; mutation runs the story's own tests` };
  const base = String(parseFrontmatter(readIf(planFile(dataDir)) ?? "").base_sha ?? "").trim().replace(/^["']|["']$/g, "");
  if (!base) return { command, skipped_reason: "the sprint has no base_sha, so its changed lines are unknown" };
  const { storyOwnFiles } = await import("./risk.mjs");
  let own = null;
  try { own = storyOwnFiles(dataDir, story, { base, head: "HEAD", cwd: repo }); } catch { own = null; }
  if (!own) return { command, base, skipped_reason: `no file is attributed to ${story}'s steps (no anchored commit)` };
  const toRepo = (t) => { const c = String(t).split("#")[0].trim().replace(/\\/g, "/").replace(/^\.\//, ""); return prefix ? `${prefix}/${c}` : c; };
  const steps = storySteps(dataDir, story);
  const testFiles = new Set(steps.filter((s) => s.proves.length).flatMap((s) => s.touches.map(toRepo)));
  const proven = new Set(steps.filter((s) => !s.proves.length && s.proved_by.length).flatMap((s) => s.touches.map(toRepo)));
  let files = own.filter((f) => !isTestPath(f) && !testFiles.has(f));
  // Narrow to the code a scenario proves, never to a data or doc file, and never to nothing (fixE D6).
  const provenCode = files.filter((f) => proven.has(f) && isCodePath(f));
  if (provenCode.length) files = provenCode;
  const { lines, skipped } = mutableLines(repo, base, files);
  const taken = new Set(keep.map((m) => `${m.file}:${m.line}`));
  let n = keep.reduce((x, m) => Math.max(x, Number(String(m.id).replace(/^M/, "")) || 0), 0);
  const fresh = pickTargets(lines.filter((l) => !taken.has(`${l.file}:${l.line}`)), Math.max(0, budget - keep.length)).map((m) => ({ ...m, id: keep.length ? `M${++n}` : m.id, result: "pending" }));
  const mutants = [...keep, ...fresh];
  const test_files = [...new Set(steps.filter((s) => s.proves.length).flatMap((s) => s.touches.map((t) => String(t).split("#")[0].trim())))];
  if (!mutants.length) {
    const code = files.filter(isCodePath);
    const why = !code.length ? `none of the ${files.length} file${files.length === 1 ? "" : "s"} the story changed is code a mutant can go in` : "the story's code changes have no line a mutant can change (comments, imports, blank lines)";
    return { command, base, mutants: [], skipped_files: skipped, test_files, skipped_reason: `nothing to mutate: ${why}; no baseline was run` };
  }
  return { command, base, mutants, skipped_files: skipped, test_files };
}

/**
 * The wider tier a survivor is confirmed by (fixE D7): `test_commands.scoped`
 * with `{files}` (the mutated file) and `{base}` (the sprint's base) filled
 * in, else the unit tier. Null when neither is set.
 */
function widerTier(dataDir, base, file) {
  const read = (k) => { try { return String(readBlockScalar(dataDir, "test_commands", k) ?? "").trim().replace(/^["']|["']$/g, ""); } catch { return ""; } };
  const scoped = read("scoped");
  if (scoped) return { name: "scoped", command: scoped.replaceAll("{files}", /\s/.test(file) ? `"${file}"` : file).replaceAll("{base}", base ?? "HEAD") };
  const unit = read("unit");
  return unit ? { name: "unit", command: unit } : null;
}

// ---------------------------------------------------------------- running

/** Stop a process and everything it started: its process group (POSIX), its tree (Windows). */
export function killGroup(pid, signal = "SIGTERM") {
  if (!pid) return;
  if (process.platform === "win32") {
    try { spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 15000, windowsHide: true }); } catch { /* gone */ }
    return;
  }
  try { process.kill(-pid, signal); } catch { /* gone */ }
}

/**
 * Run `argv` in a process group of its own. With `timeoutMs`, the clock
 * starts only once `started()` says the run began (a command waiting at the
 * build gate is not running yet); past it the whole group is stopped.
 * The run's output goes nowhere here: `shipyard-logcap run` writes it to its
 * capture file, and a build log on the caller's stream is noise (fixE D9).
 * Resolves { code, signal, timedOut, hardCut } (hardCut: stopped at the
 * call's own end, not by the run's timeout: the run is unfinished, never judged).
 */
export function runGroup(argv, { cwd, env = process.env, timeoutMs = null, hardAt = null, started = () => true, pollMs = 500, onChild = () => {} } = {}) {
  return new Promise((done) => {
    const win = process.platform === "win32";
    let child;
    try { child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: "ignore", detached: !win, windowsHide: true }); } catch { done({ code: 127, signal: null, timedOut: false, hardCut: false }); return; }
    onChild(child);
    let startAt = null, timedOut = false, hardCut = false, finished = false;
    const timer = timeoutMs || hardAt ? setInterval(() => {
      // the call's own end: a run (or a wait at the gate) never outlives the box
      const hard = hardAt !== null && Date.now() > hardAt;
      if (!hard && startAt === null) { if (!timeoutMs || started()) startAt = Date.now(); return; }
      if (hard || (timeoutMs && Date.now() - startAt > timeoutMs)) {
        timedOut = true;
        hardCut = hard;
        clearInterval(timer);
        killGroup(child.pid, "SIGTERM");
        setTimeout(() => { if (!finished) killGroup(child.pid, "SIGKILL"); }, 3000).unref();
      }
    }, pollMs) : null;
    child.on("error", () => { if (finished) return; finished = true; if (timer) clearInterval(timer); done({ code: 127, signal: null, timedOut, hardCut }); });
    child.on("exit", (code, signal) => {
      if (finished) return;
      finished = true;
      if (timer) clearInterval(timer);
      // whatever the run left behind in its group goes too
      if (timedOut && !win) killGroup(child.pid, "SIGKILL");
      const nums = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };
      done({ code: code ?? (signal ? 128 + (nums[signal] ?? 0) : 1), signal, timedOut, hardCut });
    });
  });
}

/** The pass's process state: the running child (for a signal) and the signal seen. */
const pass = { child: null, signalled: null };

async function runLogcap(cwd, name, command, timeoutMs = null, { hardAt = null, onChild = () => {} } = {}) {
  const started = Date.now();
  const p0 = spawnSync(process.execPath, [LOGCAP, "path", name], { cwd, encoding: "utf8" });
  const logPath0 = p0.status === 0 ? p0.stdout.trim() : null;
  // Without a log path the start cannot be seen: the clock runs from the spawn (never a run with no timeout).
  const begun = () => { if (!logPath0) return true; const m = readRunMeta(logPath0); return Boolean(m && !m.not_run && m.exit == null); };
  const r = await runGroup([process.execPath, LOGCAP, "run", name, "--gate", "--as", command, "--", ...argvOf(command)], {
    cwd, timeoutMs, hardAt, started: begun, onChild: (c) => { pass.child = c; onChild(c); },
  });
  pass.child = null;
  const p = spawnSync(process.execPath, [LOGCAP, "path", name], { cwd, encoding: "utf8" });
  const logPath = p.status === 0 ? p.stdout.trim() : null;
  const meta = logPath ? readRunMeta(logPath) : null;
  let text = "";
  try { text = logPath ? readBounded(captureSegments(logPath, meta)).text : ""; } catch { text = ""; }
  return { code: r.code, timedOut: r.timedOut, hardCut: Boolean(r.hardCut), meta, text, logPath, ms: Date.now() - started, seconds: Math.round((Date.now() - started) / 1000) };
}

const samePath = (a, b) => { try { return realpathSync(a) === realpathSync(b); } catch { return resolve(a) === resolve(b); } };

/**
 * The journals a stopped pass may have left (`<story>.journal.json`, any
 * story). A file is put back only when its writer is gone AND the file still
 * holds exactly the mutated bytes; a file back to the original only loses its
 * journal; anything else is left alone with the journal ("changed since the
 * run: compare by hand"). With `write: false` nothing is written or removed.
 * { restored, cleared, pending, changed, running, unreadable }.
 */
export function settleJournals(dataDir, { repo = null, write = false } = {}) {
  const out = { restored: [], cleared: [], pending: [], changed: [], running: [], unreadable: [], stopped: [] };
  let dir, names = [];
  try { dir = recordDir(dataDir); names = readdirSync(dir).filter((n) => n.endsWith(".journal.json")); } catch { return out; }
  for (const n of names) {
    const jp = join(dir, n);
    let j;
    try { j = JSON.parse(readFileSync(jp, "utf8")); } catch { out.unreadable.push({ journal: jp, why: "cannot be read" }); continue; }
    if (!j || j.v !== 2 || typeof j.file !== "string" || typeof j.original_b64 !== "string" || typeof j.mutated_sha256 !== "string") {
      out.unreadable.push({ journal: jp, file: j?.file ?? null, why: "holds no hash of the mutated file (an older or unknown journal)" });
      continue;
    }
    const root = repo ?? j.repo;
    if (typeof root !== "string" || !insideRepo(root, j.file) || (repo && typeof j.repo === "string" && !samePath(j.repo, repo))) {
      out.unreadable.push({ journal: jp, file: j.file, why: "names a file outside the repository" });
      continue;
    }
    const abs0 = resolve(root, j.file);
    let cur0 = null;
    try { cur0 = readFileSync(abs0); } catch { cur0 = null; }
    const orig0 = Buffer.from(j.original_b64, "base64");
    // A journal older than any pass can live is judged by its hash alone: its writer is gone,
    // whatever its pid now names (reuse) or the host it names (a renamed machine).
    const at = Date.parse(j.started_at ?? "");
    const old = Number.isFinite(at) && Date.now() - at > MAX_PASS_MS;
    const pid = Number(j.pid);
    const live = !old && ((j.host && j.host !== hostname()) || (pid !== process.pid && pidAlive(pid)));
    // fixE N4: a file back to the original only loses its journal, whoever wrote it (checked first);
    // a test group its dead writer left running is stopped first.
    if (cur0 && cur0.equals(orig0)) {
      if (!write) continue;
      const pg0 = Number(j.pgid);
      if (!live && pg0 > 0 && pg0 !== process.pid && (!j.host || j.host === hostname()) && groupOfRun(pg0, j.run_name)) {
        if (!stopGroup(pg0, j.run_name)) { out.running.push({ journal: jp, file: j.file, pid: pg0, group: true }); continue; }
        out.stopped.push({ file: j.file, pgid: pg0 });
      }
      rmSync(jp, { force: true }); out.cleared.push(j.file);
      continue;
    }
    if (live) { out.running.push({ journal: jp, file: j.file, pid }); continue; }
    // The CLI is gone; its test group may not be (a SIGKILL of the CLI leaves it). Stopped before
    // the file is put back, and only when it is still that run (a group id can be reused).
    const pg = Number(j.pgid);
    if (pg > 0 && pg !== process.pid && !(old && j.host && j.host !== hostname()) && groupOfRun(pg, j.run_name)) {
      if (!write) { out.running.push({ journal: jp, file: j.file, pid: pg, group: true }); continue; }
      if (!stopGroup(pg, j.run_name)) { out.running.push({ journal: jp, file: j.file, pid: pg, group: true }); continue; }
      out.stopped.push({ file: j.file, pgid: pg });
    }
    const abs = resolve(root, j.file);
    let cur = null;
    try { cur = readFileSync(abs); } catch { cur = null; }
    const orig = Buffer.from(j.original_b64, "base64");
    if (cur && sha256(cur) === j.mutated_sha256) {
      if (!write) { out.pending.push({ journal: jp, file: j.file, mutant: j.mutant ?? null }); continue; }
      writeFileSync(abs, orig); // in place: the file keeps its mode
      rmSync(jp, { force: true });
      out.restored.push(j.file);
      continue;
    }
    if (cur && cur.equals(orig)) { if (write) { rmSync(jp, { force: true }); out.cleared.push(j.file); } continue; }
    out.changed.push({ journal: jp, file: j.file });
  }
  return out;
}

/**
 * Is process group `pg` still the test run `name` of a stopped pass? Only a
 * group whose processes name `shipyard-logcap` and the run is that run; any
 * other process with that id (reuse) is never signalled.
 */
export function groupOfRun(pg, name) {
  if (!(pg > 0) || !name || !pidAlive(pg)) return false;
  const want = (cmd) => cmd.includes("shipyard-logcap") && cmd.includes(String(name));
  if (process.platform === "win32") {
    const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pg)}").CommandLine`], { encoding: "utf8", timeout: 15000, windowsHide: true });
    return r.status === 0 && want(String(r.stdout ?? ""));
  }
  const r = spawnSync("ps", ["-A", "-o", "pgid=,command="], { encoding: "utf8", timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) return false;
  return String(r.stdout ?? "").split("\n").some((l) => { const m = l.trim().match(/^(\d+)[ \t]+(.*)$/); return m && Number(m[1]) === pg && want(m[2]); });
}

/** Stop a stopped pass's test group: TERM, then KILL, waiting at most about 8 s. True once it is gone. */
function stopGroup(pg, name) {
  const gone = () => !groupOfRun(pg, name);
  const wait = (ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (gone()) return true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); } return gone(); };
  killGroup(pg, "SIGTERM");
  if (wait(5000)) return true;
  killGroup(pg, "SIGKILL");
  return wait(3000);
}

/** The lines a person reads about journals that need a hand or a `mutation restore`. */
function journalLines(s) {
  return [
    ...s.pending.map((x) => `${x.file} still holds mutant ${x.mutant ?? "?"} of a stopped pass: \`shipyard-data mutation restore\` puts it back`),
    ...s.changed.map((x) => `${x.file} changed since the run: compare by hand (git diff), keep what is yours, then delete ${x.journal}`),
    ...s.running.map((x) => x.group ? `${x.file}: the test group (pgid ${x.pid}) of a stopped pass still runs on it: \`shipyard-data mutation restore\` stops it and puts the file back` : `${x.file}: a mutation pass (pid ${x.pid}) still runs on it`),
    ...s.unreadable.map((x) => `${x.journal} ${x.why}${x.file ? ` (${x.file})` : ""}: the file may still hold a mutant; compare by hand (git diff), then delete the journal`),
  ];
}

/**
 * The pass's lock: `<data>/.mutation-running.json`, taken with O_EXCL, one per
 * data folder; a marker whose process is gone is taken over. Released when
 * this process exits. { ok } or { ok: false, holder }.
 */
function takeLock(dataDir, story) {
  const mine = { pid: process.pid, host: hostname(), story: story ?? null, started_at: new Date().toISOString(), file: null, data: dataDir };
  // The repository's lock first (every data folder of this install on this repository), then the folder's marker.
  let repoLock = null;
  try { repoLock = repoLockPath(dataDir); } catch { repoLock = null; }
  const paths = [repoLock, join(dataDir, RUNNING_MARKER)].filter(Boolean);
  const taken = [];
  const release = () => { for (const p of taken) { try { const m = JSON.parse(readFileSync(p, "utf8")); if (Number(m.pid) === process.pid) unlinkSync(p); } catch { /* gone */ } } };
  let holder = null;
  for (const path of paths) {
    const create = () => { const fd = openSync(path, "wx"); try { writeSync(fd, JSON.stringify(mine) + "\n"); } finally { closeSync(fd); } };
    let ok = false;
    try {
      mkdirSync(dirname(path), { recursive: true });
      withLockfile(`${path}.take`, () => {
        try { create(); ok = true; return; } catch (e) { if (e?.code !== "EEXIST") throw e; }
        let m = null;
        try { m = JSON.parse(readFileSync(path, "utf8")); } catch { m = null; }
        if (m && liveMarker(m)) { holder = { pid: Number(m.pid), host: m.host ?? null, story: m.story ?? null, started_at: m.started_at ?? null, file: m.file ?? null }; return; }
        rmSync(path, { force: true }); // its process is gone
        create(); ok = true;
      }, { ttlMs: 10000, maxRetries: 100 });
    } catch { ok = false; }
    if (!ok) { release(); return { ok: false, holder: holder ?? mutationRunning(dataDir) ?? { pid: null, story: null, started_at: null } }; }
    taken.push(path);
  }
  process.on("exit", release);
  return { ok: true, mark: (file) => { for (const p of taken) { try { atomicWrite(p, JSON.stringify({ ...mine, file }) + "\n"); } catch { /* best effort */ } } } };
}

/**
 * Builders that may be editing the project's checkout right now: live
 * `builder-*` / `fix-*` agents or queue workers in the agent ledger, unless
 * this run's isolation is on record as worktree (each builder in its own
 * worktree). A mutant is written into the checkout, so a builder working
 * there would read it, or commit it. Only agents started in the running
 * sprint's window count: one an earlier sprint left in the ledger belongs to
 * a sprint that is over (fixE D1). { names, agents: [{ name, since }] }.
 */
export function inPlaceBuilders(dataDir) {
  let rec = null;
  try { rec = runIsolationRecord(dataDir); } catch { rec = null; }
  if (rec?.isolation === "worktree") return { names: [], agents: [], isolation: "worktree" };
  let events = [];
  const fm = parseFrontmatter(readIf(planFile(dataDir)) ?? "");
  const sprintId = String(fm.id ?? "").trim().replace(/^["']|["']$/g, "") || null;
  try { events = sprintId ? readSprintEvents(dataDir, sprintId) : readEvents(dataDir, 20000); } catch { return { names: [], agents: [], isolation: rec?.isolation ?? null, unknown: true }; }
  // A sprint that has not started has no builder of its own: whatever the ledger lists is an earlier sprint's.
  const notStarted = /^["']?planned["']?$/i.test(String(fm.status ?? "").trim()) && !String(fm.started_at ?? "").trim();
  if (sprintId && notStarted && !events.some((e) => inSprintWindow(e, sprintId))) events = [];
  const agents = liveAgents(events).filter((a) => a.source === "queue" || /^(?:builder|fix)-/.test(a.name));
  return { names: agents.map((a) => a.name), agents: agents.map((a) => ({ name: a.name, since: a.since ?? null })), isolation: rec?.isolation ?? null };
}

/** "7 h", "25 min", "2 d": how long ago `ts` was, or null. */
function ago(ts) {
  const t = Date.parse(ts ?? "");
  if (!Number.isFinite(t)) return null;
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  return min < 90 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

/**
 * Where the mutant goes now: the recorded line, the same text elsewhere
 * (once), or a line whose code is the same with only a comment or spacing
 * changed (re-picked: the same edit on the new line). Null: the line is gone.
 */
function locate(lines, m) {
  const plain = (l) => String(l ?? "").replace(/\r$/, "");
  if (plain(lines[m.line - 1]) === m.before) return { at: m.line - 1, after: m.after };
  const same = lines.map((l, i) => (plain(l) === m.before ? i : -1)).filter((i) => i >= 0);
  if (same.length === 1) return { at: same[0], after: m.after };
  const lang = langOf(m.file);
  const want = codeOf(m.before, lang);
  if (!want) return null;
  const hits = lines.map((l, i) => (codeOf(l, lang) === want ? i : -1)).filter((i) => i >= 0);
  if (hits.length !== 1) return null;
  const now = plain(lines[hits[0]]);
  const fresh = mutantsFor(now, lang).find((x) => x.op === m.op && codeOf(x.after, lang) === codeOf(m.after, lang));
  return fresh ? { at: hits[0], after: fresh.after, repick: { line: hits[0] + 1, before: now, after: fresh.after } } : null;
}

/** Put the file back if it still holds this mutant: "restored" | "same" | "changed". */
function putBack(dataDir, story, cur) {
  let now = null;
  try { now = readFileSync(cur.abs); } catch { now = null; }
  if (now && sha256(now) === cur.mutatedSha) { writeFileSync(cur.abs, cur.original); rmSync(journalPath(dataDir, story), { force: true }); return "restored"; }
  if (now && now.equals(cur.original)) { rmSync(journalPath(dataDir, story), { force: true }); return "same"; }
  return "changed";
}

/** Apply one mutant, run, restore. Returns { result, ... }, { stop: 75|69 } or { changed: file }. */
async function runMutant(ctx, m, name, timeoutMs) {
  const { dataDir, story, repo, cwd, rec } = ctx;
  if (!insideRepo(repo, m.file)) return { result: "stale", why: "the path is outside the repository: refused" };
  const abs = resolve(repo, m.file);
  let original;
  try { original = readFileSync(abs); } catch { return { result: "stale", why: "the file is gone" }; }
  const dec = decodeExact(original);
  if (!dec) return { result: "stale", why: "the file is not UTF-8 text: its bytes would not come back the same" };
  const lines = dec.text.split("\n");
  let loc = locate(lines, m);
  if (!loc) {
    // fixE N5: the line was rewritten. A fresh mutant on the changed line takes the same slot (same id);
    // a line that left the story's changes is gone (resolved, shown).
    const fresh = freshMutant(ctx, m);
    if (fresh === "gone") return { result: "gone", why: "its line left the story's changes" };
    if (!fresh) return { result: "stale", why: "the line changed since it was picked" };
    m.replaced = [...(Array.isArray(m.replaced) ? m.replaced : []), { line: m.line, op: m.op, before: m.before, after: m.after, at: new Date().toISOString() }];
    Object.assign(m, fresh);
    loc = { at: m.line - 1, after: m.after };
  }
  if (loc.repick) Object.assign(m, loc.repick, { repicked: true });
  lines[loc.at] = loc.after + (lines[loc.at].endsWith("\r") ? "\r" : "");
  const mutated = encodeExact(dec, lines.join("\n"));
  const cur = { abs, original, mutatedSha: sha256(mutated) };
  mkdirSync(recordDir(dataDir), { recursive: true });
  // The journal is whole on disk before the file changes: a pass killed at any later point leaves it.
  const jr = { v: 2, pid: process.pid, host: hostname(), started_at: new Date().toISOString(), repo, file: m.file, original_b64: original.toString("base64"), mutated_sha256: cur.mutatedSha, mutant: m.id, run_name: name };
  atomicWrite(journalPath(dataDir, story), JSON.stringify(jr));
  ctx.mark?.(m.file);
  let r, back, wide = null;
  const wider = widerTier(dataDir, rec.base, relative(cwd, abs).replace(/\\/g, "/"));
  try {
    writeFileSync(abs, mutated);
    // the test group's id goes in the journal: a next call stops it if this CLI is killed
    const onChild = (c) => { if (c?.pid) { try { atomicWrite(journalPath(dataDir, story), JSON.stringify({ ...jr, pgid: c.pid })); } catch { /* best effort */ } } };
    r = await runLogcap(cwd, name, rec.command, timeoutMs, { hardAt: ctx.hardAt ?? null, onChild });
    // fixE D7: a survivor is confirmed by one run of the wider tier with the mutant still in place
    // (never --reuse: a proof of the committed tree says nothing about a mutated file).
    if (r.code === 0 && !r.timedOut && wider) {
      if (wider.command.trim() === String(rec.command).trim()) wide = { same: true };
      else if (ctx.hardAt && ctx.hardAt - Date.now() < 2000) wide = { cut: true };
      else wide = await runLogcap(cwd, `${name}-wide`, wider.command, ctx.hardAt ? Math.max(1000, ctx.hardAt - Date.now()) : null, { hardAt: ctx.hardAt ?? null, onChild });
    }
  } finally {
    back = putBack(dataDir, story, cur);
    ctx.mark?.(null);
  }
  if (back === "changed") return { changed: m.file };
  // The call's own end cut the run: unfinished, never judged (fixE N10).
  if (r.hardCut) return { stop: QUEUED };
  if (r.code === QUEUED && (r.meta?.not_run || r.meta?.still_running)) return { stop: QUEUED };
  if (r.code === RUNNER_DOWN && r.meta?.not_run) return { stop: RUNNER_DOWN };
  if (r.timedOut) return { result: "killed", timeout: true, why: `timed out after ${Math.round(timeoutMs / 1000)} s (the mutant made the tests hang)`, capture: name, seconds: r.seconds };
  const c = classifyRunDetail(r.code, r.text);
  const out = { result: c.result, unclassified: !c.classified, capture: name, seconds: r.seconds };
  if (c.result === "survived" && wide) {
    if (wide.same) return { ...out, confirmed: wider.name };
    if (!wide.cut) { rec.confirm_runs = (rec.confirm_runs ?? 0) + 1; rec.confirm_seconds = (rec.confirm_seconds ?? 0) + (wide.seconds ?? 0); }
    const unfinished = wide.cut || wide.hardCut || ((wide.code === QUEUED || wide.code === RUNNER_DOWN) && (wide.meta?.not_run || wide.meta?.still_running));
    if (unfinished) return { ...out, result: "pending_confirm", why: `the wider run (${wider.name}) did not fit this call: run again to confirm it` };
    if (wide.code === 0) return { ...out, confirmed: wider.name };
    const w = wide.timedOut ? { result: "killed" } : classifyRunDetail(wide.code, wide.text);
    if (w.result === "killed") return { ...out, result: "covered", confirmed: wider.name, wide_capture: `${name}-wide`, why: `the story's tests stay green; ${wider.name} kills it (covered outside the story's tests)` };
    return { ...out, confirmed: `${wider.name} (${w.result === "not_a_mutant" ? "did not build" : w.result})` };
  }
  return out;
}

/**
 * A fresh mutant for `m` whose line a fix rewrote: the story's changed line
 * now at the same place, when it is code with a mutant and no other mutant of
 * the record is on it. { line, op, before, after }, "gone" when the line
 * left the story's changes, or null when it cannot be read.
 */
function freshMutant(ctx, m) {
  const { repo, rec } = ctx;
  if (!rec.base) return null;
  let ch;
  try { ch = mutableLines(repo, rec.base, [m.file]).lines; } catch { return null; }
  const l = ch.find((x) => x.file === m.file && x.line === m.line);
  if (!l || l.skip) return "gone";
  if (rec.mutants.some((o) => o !== m && o.file === m.file && o.line === m.line)) return "gone";
  const ms = mutantsFor(l.text, l.lang ?? null, l.cut ?? null);
  if (!ms.length) return "gone";
  const pick = ms.find((x) => x.op === m.op) ?? ms[0];
  return { line: l.line, op: pick.op, before: l.text.replace(/\r$/, ""), after: pick.after };
}

function totals(rec) {
  const c = (k) => rec.mutants.filter((m) => m.result === k).length;
  rec.survivors = c("survived"); rec.killed = c("killed"); rec.not_a_mutant = c("not_a_mutant"); rec.stale = c("stale");
  rec.unresolved = unresolved(rec).length;
  rec.recorded_at = new Date().toISOString();
  return rec;
}
const save = (dataDir, rec) => { mkdirSync(recordDir(dataDir), { recursive: true }); atomicWrite(recordPath(dataDir, rec.story), JSON.stringify(totals(rec), null, 2) + "\n"); };

/** The record and its line live in a leaf, so the story review and the pack read them without this engine. */
export { mutationLine, unresolved, mutationRunning } from "./mutation-record.mjs";
export function readMutation(dataDir, story) { return readRecord(dataDir, story); }

// ---------------------------------------------------------------- CLI

const USAGE = `  Usage: mutation run --story <id> [--fresh]   one baseline, then each mutant (run again on exit 75); --fresh plans again, keeping every unresolved survivor
         mutation restore                puts back a file a stopped pass left mutated, when it still holds the mutant
         mutation recheck --story <id>   a baseline, then the unresolved survivors again (after the test was fixed)
         mutation show --story <id> [--json]
         mutation fixes --story <id> --out <fixes.json>   survivors → one fix step for the test (sprint fix-step add --input)
`;

export async function main(dataDir, args = []) {
  // One wall clock for the whole call: the box starts now, not at the first mutant.
  const box = boxMs();
  const deadline = Date.now() + box;
  const hardAt = deadline - Math.floor(marginOf(box) / 2);
  const sub = args[0];
  const rest = args.slice(1);
  const flag = (n) => { const i = rest.indexOf(n); return i === -1 ? undefined : rest[i + 1]; };
  const bad = rest.find((a, i) => (a.startsWith("--") ? !["--story", "--out", "--json", "--fresh"].includes(a) : !["--story", "--out"].includes(rest[i - 1])));
  const freshFlag = rest.includes("--fresh");
  if (freshFlag && sub !== "run") { process.stderr.write(`shipyard-data mutation: --fresh goes with run\n${USAGE}`); process.exit(2); }
  const fail = (code, msg) => { process.stderr.write(`shipyard-data mutation: ${msg}\n`); process.exit(code); };
  if (!["run", "recheck", "show", "fixes", "restore"].includes(sub)) fail(2, `unknown subcommand "${sub ?? ""}"\n${USAGE}`);
  if (bad) fail(2, `unknown argument "${bad}"\n${USAGE}`);
  const note = () => { for (const l of journalLines(settleJournals(dataDir))) process.stderr.write(`shipyard-data mutation: ${l}\n`); };
  let story = null;
  if (sub !== "restore") {
    story = String(flag("--story") ?? "").trim().toUpperCase();
    if (!isStoryId(story)) fail(2, `--story needs a story id such as S012\n${USAGE}`);
  }
  let rec = story ? readMutation(dataDir, story) : null;

  // Read-only verbs: never a project file written, never a journal removed.
  if (sub === "show") {
    note();
    const running = mutationRunning(dataDir);
    if (running) process.stderr.write(`shipyard-data mutation: a pass is running (pid ${running.pid}, story ${running.story ?? "?"})\n`);
    if (rest.includes("--json")) process.stdout.write(JSON.stringify(rec) + "\n");
    else process.stdout.write(rec ? `${story} ${mutationLine(rec)}\n${unresolved(rec).map((m) => `  ${m.result === "stale" ? "unresolved (line changed)" : "survived"} ${m.id} ${m.file}:${m.line} ${m.op}: \`${m.before.trim()}\` → \`${m.after.trim()}\`\n`).join("")}` : `${story}: no mutation pass on record\n`);
    return;
  }
  if (sub === "fixes") {
    note();
    const out = flag("--out");
    if (!out) fail(2, `fixes needs --out <fixes.json>\n${USAGE}`);
    const surv = unresolved(rec);
    if (!surv.length) { process.stdout.write(`${story}: no survivor, no fix\n`); return; }
    const fix = {
      story, from: "mutation", probe: rec.command, touches: rec.test_files ?? [], finding: surv.map((m) => m.id).join(","),
      title: `mutation: ${surv.length} survivor${surv.length === 1 ? "" : "s"} in ${story}'s tests`.slice(0, 120),
      what: [`The story's tests stay green when these lines change. Each is a defect in the TEST: make a test fail for the change (never change the code to suit the test). Then \`shipyard-data mutation recheck --story ${story}\`.`,
        ...surv.map((m) => `- ${m.id} ${m.file}:${m.line} (${m.op}): \`${m.before.trim()}\` → \`${m.after.trim()}\`${m.result === "stale" ? " (the line changed since; the survivor is still open)" : ""}`)].join("\n"),
    };
    writeFileSync(out, JSON.stringify({ fixes: [fix] }, null, 2) + "\n");
    process.stdout.write(`${out}: 1 fix for ${surv.length} survivor${surv.length === 1 ? "" : "s"}; next: shipyard-data sprint fix-step add --input ${out}\n`);
    return;
  }
  const budget = readBudget(dataDir);
  // rev-F G2: off means off for run and recheck, record or not: nothing is written into the checkout,
  // no test runs, no record changes. `show`, `fixes` and `restore` stay as they are.
  if ((sub === "run" || sub === "recheck") && budget === 0) { note(); process.stdout.write("mutation: off (execution.mutants_per_story: 0)\n"); return; }

  // One pass at a time per repository: the lock is held until this process ends. Taken first, so a
  // second data folder on the same repository hears "a pass is running" before anything else.
  const lock = takeLock(dataDir, story);
  if (!lock.ok) fail(QUEUED, `a pass is running (pid ${lock.holder?.pid ?? "?"}, story ${lock.holder?.story ?? "?"}, since ${lock.holder?.started_at ?? "?"}): a mutant may be in the checkout. Wait for it to end, then run again`);
  let cwd;
  try { cwd = where(dataDir); } catch (e) { if (e instanceof Stop) fail(e.code, e.message); throw e; }
  const repo = String(git(["rev-parse", "--show-toplevel"], cwd) ?? "").trim();
  if (!repo) fail(3, `${cwd} is not in a git repository`);
  const settled = settleJournals(dataDir, { repo, write: true });
  for (const g of settled.stopped) process.stdout.write(`stopped the test group (pgid ${g.pgid}) a stopped pass had left running on ${g.file}\n`);
  for (const f of settled.restored) process.stdout.write(`restored ${f}: a stopped mutation pass had left its mutant in it\n`);
  const stuck = journalLines(settled);
  if (sub === "restore") {
    if (!stuck.length) process.stdout.write(settled.restored.length ? `mutation restore: restored ${settled.restored.length} file${settled.restored.length === 1 ? "" : "s"}\n` : "mutation restore: nothing to restore\n");
  }
  if (stuck.length) fail(3, stuck.join("\n"));
  if (sub === "restore") return;

  const root = readIf(join(dataDir, ".project-root"))?.trim() ?? cwd;
  const prefix = relative(repo, root).replace(/\\/g, "/");
  // A mutant is written into the project's checkout: never while a builder may be working there.
  const busy = inPlaceBuilders(dataDir);
  if (busy.names.length) {
    const who = busy.agents.map((a) => `${a.name}${ago(a.since) ? ` (started ${ago(a.since)} ago, no stop on record)` : " (no stop on record)"}`).join(", ");
    fail(3, `${who} ${busy.names.length === 1 ? "is" : "are"} live in the agent ledger and ${busy.isolation === "none" ? "this run builds without isolation, so builders work" : "this run's isolation is not on record, so builders may work"} in the project's checkout, where a mutant is written. When ${busy.names.length === 1 ? "it has" : "they have"} returned, close ${busy.names.length === 1 ? "it" : "them"} in the ledger: ${busy.names.map((n) => `\`shipyard-data agents stopped ${n}\``).join(", ")}; then run mutation again`);
  }

  // A signal stops the running group; the file is put back before this process ends.
  const onSignal = (sig) => { pass.signalled = sig; if (pass.child) killGroup(pass.child.pid, "SIGTERM"); };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, onSignal);
  const codeOfSignal = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
  const head = String(git(["rev-parse", "HEAD"], repo) ?? "").trim();

  // fixE D3: a skip is never sticky. Every run plans again from what is true now (a probe command
  // added, a red baseline gone green), keeping every unresolved survivor; so does --fresh. Only
  // "too slow for one call" waits for a new commit (each try costs a whole call).
  let keep = [];
  if (sub === "run" && rec && (freshFlag || (rec.skipped_reason && rec.slow_head !== head))) { keep = unresolved(rec).map((m) => ({ ...m })); rec = null; }
  if (sub === "run" && !rec) {
    if (budget === 0) { process.stdout.write("mutation: off (execution.mutants_per_story: 0)\n"); return; }
    const p = await planPass(dataDir, story, repo, prefix === "" || prefix.startsWith("..") ? "" : prefix, budget, keep);
    rec = { story, sprint: String(parseFrontmatter(readIf(planFile(dataDir)) ?? "").id ?? "").trim(), budget, base: p.base ?? null, command: p.command ?? null, test_files: p.test_files ?? [], skipped_files: p.skipped_files ?? [], baseline: null, mutants: p.mutants ?? keep, runs: 0, seconds: 0, skipped_reason: p.skipped_reason ?? null };
    save(dataDir, rec);
  }
  if (!rec) fail(3, `${story} has no mutation pass on record: run \`shipyard-data mutation run --story ${story}\` first`);
  if (rec.skipped_reason) { process.stdout.write(`${story} ${mutationLine(rec)}\n`); return; }

  // A recheck that stopped early on this head goes on: no second baseline, no survivor run twice.
  const resume = sub === "recheck" && rec.recheck?.open === true && rec.recheck.head === head && rec.recheck.baseline === "green" && rec.baseline_ms;
  const todo = sub === "run" ? rec.mutants.filter((m) => m.result === "pending" || m.result === "pending_confirm") : unresolved(rec).filter((m) => !resume || m.recheck_round !== rec.recheck.n);
  if (sub === "run" && rec.baseline === "green" && !todo.length) { process.stdout.write(`${story} ${mutationLine(rec)}\n`); return; }
  if (sub === "recheck" && !todo.length) {
    if (resume) { rec.recheck.open = false; delete rec.not_run; save(dataDir, rec); }
    process.stdout.write(`${story} ${mutationLine(rec)}\n`);
    return;
  }
  // Never edit a file the person or a builder has changed and not committed, nor one outside the repository.
  const outside = todo.filter((m) => !insideRepo(repo, m.file));
  for (const m of outside) { m.result = "stale"; m.why = "the path is outside the repository: refused"; }
  const files = [...new Set(todo.filter((m) => insideRepo(repo, m.file)).map((m) => m.file))];
  const dirty = files.length ? String(git(["status", "--porcelain", "--", ...files.map((f) => `:(top)${f}`)], repo) ?? "").split("\n").filter((l) => l.trim()).map((l) => l.slice(3)) : [];
  if (dirty.length) fail(3, `${dirty.join(", ")} has uncommitted changes: mutation edits only committed files. Commit or set aside the change, then run again`);

  // A pass that stops early says how many were not run and why; the next call picks up the rest.
  const left = () => todo.filter((m) => (sub === "run" ? m.result === "pending" || m.result === "pending_confirm" : m.recheck_round !== rec.recheck?.n) && m.why !== "the path is outside the repository: refused").length;
  const stop = (code, why) => {
    rec.not_run = { count: left(), why, at: new Date().toISOString() };
    save(dataDir, rec);
    process.stdout.write(`${story} mutation not finished: ${rec.not_run.count} mutant${rec.not_run.count === 1 ? "" : "s"} not run (${why}). Run again: shipyard-data mutation ${sub} --story ${story} (it picks up the rest)\n`);
    process.exit(code);
  };
  const onSignalled = () => { if (pass.signalled) { save(dataDir, rec); process.stderr.write(`shipyard-data mutation: stopped by ${pass.signalled}; every file is back as it was\n`); process.exit(codeOfSignal[pass.signalled] ?? 143); } };
  // The baseline: the story's tests without a mutant. Its time sets each mutant's timeout. A run
  // resumed on a moved HEAD runs it again: the code under the mutants changed (fixE N7).
  if ((sub === "recheck" && !resume) || (sub === "run" && (rec.baseline !== "green" || rec.baseline_head !== head))) {
    const r = await runLogcap(cwd, sub === "run" ? `${MUTATION_RUN_PREFIX}${story}-base` : `${MUTATION_RUN_PREFIX}${story}-base-r${(rec.recheck?.n ?? 0) + 1}`, rec.command, Math.max(1000, hardAt - Date.now()), { hardAt });
    onSignalled();
    if (r.code === QUEUED && (r.meta?.not_run || r.meta?.still_running)) stop(QUEUED, "the baseline is queued at the build gate");
    if (r.code === RUNNER_DOWN && r.meta?.not_run) stop(RUNNER_DOWN, "the project's runner could not run the baseline");
    // fixE N10: cut at the end of the call's box is unfinished, never red. Twice on one commit: too slow for a call.
    if (r.hardCut) {
      rec.baseline_cuts = rec.baseline_cut_head === head ? (rec.baseline_cuts ?? 0) + 1 : 1;
      rec.baseline_cut_head = head;
      if (rec.baseline_cuts < 2 || sub !== "run") stop(QUEUED, "the baseline did not finish inside this call's time box");
      rec.skipped_reason = `the story's tests did not finish inside one call twice on this commit (a call ends at ten minutes); no mutant was run; a run on a new commit, or with --fresh, tries again`;
      rec.slow_head = head;
      save(dataDir, rec);
      process.stdout.write(`${story} ${mutationLine(rec)}\n`);
      return;
    }
    delete rec.baseline_cuts; delete rec.baseline_cut_head;
    rec.runs++; rec.seconds += r.seconds;
    const green = r.code === 0 && !r.timedOut;
    // Tests that take most of one call cannot be mutated inside a call: a final reason, never a retry.
    const slow = green && tooSlowForBox(r.ms, box);
    if (sub === "run") {
      rec.baseline = green && !slow ? "green" : "red";
      rec.baseline_head = head;
      if (green) rec.baseline_ms = r.ms;
      if (slow) {
        rec.skipped_reason = `the story's tests take ${Math.round(r.ms / 1000)} s, too long to run a mutant inside one call (a call ends at ten minutes); no mutant was run; a run on a new commit, or with --fresh, tries again`;
        rec.slow_head = head;
        save(dataDir, rec);
        process.stdout.write(`${story} ${mutationLine(rec)}\n`);
        return;
      }
      if (!green) {
        rec.skipped_reason = `the story's tests fail without a mutant (${rec.command}, exit ${r.code}${r.timedOut ? ", timed out" : ""}); no mutant was run; the next run tries again`;
        save(dataDir, rec);
        process.stdout.write(`${story} ${mutationLine(rec)}\n`);
        return;
      }
    } else {
      rec.recheck = { at: new Date().toISOString(), head, baseline: green ? "green" : "red", n: (rec.recheck?.n ?? 0) + 1, ...(green ? { open: true } : { exit: r.code }) };
      if (!green) {
        save(dataDir, rec);
        process.stdout.write(`${story} ${mutationLine(rec)}\n`);
        return;
      }
      rec.baseline_ms = r.ms;
    }
    save(dataDir, rec);
  }
  const timeoutMs = mutantTimeoutMs(rec.baseline_ms ?? 0, box);
  const ctx = { dataDir, story, repo, cwd, rec, mark: lock.mark, hardAt };
  for (const m of todo) {
    if (m.why === "the path is outside the repository: refused") continue;
    // A mutant starts only when what is left of the box covers its own timeout.
    if (deadline - Date.now() < timeoutMs + marginOf(box) / 2) stop(QUEUED, `the time box of one call (${Math.round(box / 60000) || 1} min) is used`);
    const name = sub === "run" ? `${MUTATION_RUN_PREFIX}${story}-${m.id}` : `${MUTATION_RUN_PREFIX}${story}-${m.id}-r${(m.rechecks ?? 0) + 1}`;
    const r = await runMutant(ctx, m, name, timeoutMs);
    if (r.changed) { save(dataDir, rec); fail(3, `${r.changed} changed while its mutant ran: it was left as it is now with its journal. Compare by hand (git diff), keep what is yours, then delete ${journalPath(dataDir, story)}`); }
    onSignalled();
    if (r.stop) stop(r.stop, r.stop === QUEUED ? `${m.id} is queued at the build gate` : "the project's runner could not run it");
    if (r.result !== "stale") { rec.runs++; rec.seconds += r.seconds ?? 0; }
    const wasSurvivor = sub === "recheck";
    m.result = r.result; m.capture = r.capture ?? null; m.seconds = r.seconds ?? null;
    for (const k of ["why", "timeout", "unclassified", "confirmed", "wide_capture"]) delete m[k];
    if (r.why) m.why = r.why;
    if (r.confirmed) m.confirmed = r.confirmed;
    if (r.wide_capture) m.wide_capture = r.wide_capture;
    if (r.timeout) m.timeout = true;
    if (r.unclassified) m.unclassified = true;
    if (wasSurvivor) { m.rechecked = true; m.rechecks = (m.rechecks ?? 0) + 1; m.recheck_round = rec.recheck?.n ?? null; if (r.result !== "killed") m.was = "survived"; else delete m.was; }
    save(dataDir, rec);
  }
  delete rec.not_run;
  if (sub === "recheck" && rec.recheck) rec.recheck.open = false;
  save(dataDir, rec);
  try { logEvent(dataDir, "mutation_pass_recorded", { story, sub, survivors: rec.survivors, unresolved: rec.unresolved, killed: rec.killed, not_a_mutant: rec.not_a_mutant, runs: rec.runs, seconds: rec.seconds }); } catch { /* best effort */ }
  process.stdout.write(`${story} ${mutationLine(rec)}\n`);
  for (const m of unresolved(rec)) process.stdout.write(`  ${m.result === "stale" ? "unresolved (line changed)" : "survived"} ${m.id} ${m.file}:${m.line} ${m.op}: \`${m.before.trim()}\` → \`${m.after.trim()}\`\n`);
  if (rec.unresolved) process.stdout.write(`  each survivor is a defect in the story's tests: shipyard-data mutation fixes --story ${story} --out <file>, then shipyard-data sprint fix-step add --input <file>\n`);
}
