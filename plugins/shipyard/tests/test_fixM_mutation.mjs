/**
 * fixM: the mutation engine must never cost the owner work, never leave a
 * mutant in the checkout and never report a false green.
 *
 * An independent review of the first version found: a journal was written
 * back blindly by every call (even `show`), over uncommitted work; a second
 * call removed a running pass's mutant; a mutant that loops ran forever; a
 * recheck had no baseline and dropped changed lines from the count; a file
 * that is not UTF-8 came back changed; comments and docs were mutated; a red
 * baseline was final; and a runner's unparsed red was a guess.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as engine from "../bin/mutation.mjs";
import * as record from "../bin/mutation-record.mjs";

const { classifyRunDetail, isCodePath, mutantTimeoutMs, mutantsFor, runGroup, scanLines } = engine;
const { mutationLine, mutationRunning, unresolved, RUNNING_MARKER } = record;

const BIN = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin");
const CLI = join(BIN, "shipyard-data.mjs");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CALC = ["export function size(n) {", "  if (n > 10) return 'big';", "  return 'small';", "}", "export const LIMIT = 3;", ""].join("\n");
const TEST = [
  "import { size } from '../src/calc.mjs';",
  "const ms = Number(process.env.FIXM_SLOW_MS || 0); if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);",
  "let bad = 0;",
  "const check = (name, ok) => { console.log(`${ok ? 'ok' : 'not ok'} 1 - ${name}`); if (!ok) bad++; };",
  "check('eleven is big', size(11) === 'big');",
  "check('ten is small', size(10) === 'small');",
  "process.exitCode = bad ? 1 : 0;",
  "",
].join("\n");

function project({ budget = 6, calc = CALC, test: testText = TEST, extra = {} } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "fixM-mut-")));
  const repo = join(base, "repo"), pd = join(base, "pd");
  for (const p of [repo, pd, join(repo, "src"), join(repo, "test")]) mkdirSync(p, { recursive: true });
  const git = (...a) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" });
  writeFileSync(join(repo, "README.md"), "x\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(repo, "src", "calc.mjs"), calc);
  for (const [k, v] of Object.entries(extra)) { mkdirSync(dirname(join(repo, k)), { recursive: true }); writeFileSync(join(repo, k), v); }
  git("add", "-A"); git("commit", "-q", "-m", "P001 calc");
  const unitSha = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(repo, "test", "calc.test.mjs"), testText);
  git("add", "-A"); git("commit", "-q", "-m", "P002 tests");
  const testSha = git("rev-parse", "HEAD").stdout.trim();
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "fixM" };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES", "CLAUDE_CONFIG_DIR"]) delete env[k];
  mkdirSync(env.TMPDIR, { recursive: true });
  const d = spawnSync(process.execPath, ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  assert.ok(d.startsWith(base), `the data folder is in the temp folder: ${d}`);
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), ["---", "config_version: 5", "execution:", "  verify: milestone", "  build_gate: false", `  mutants_per_story: ${budget}`, "---", ""].join("\n"));
  writeFileSync(join(d, "spec/stories/S001-calc.md"), "---\nid: S001\ntype: feature\nstatus: in-progress\nuser_flow_probe:\n  kind: auto\n  command: node test/calc.test.mjs\n---\n");
  writeFileSync(join(d, "spec/steps/P001-calc.md"), `---\nid: "P001"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nunit: true\nproved_by: ["AC-1"]\ntouches: ${JSON.stringify(["src/calc.mjs", ...Object.keys(extra)])}\n---\n`);
  writeFileSync(join(d, "spec/steps/P002-calc.md"), '---\nid: "P002"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nproves: ["AC-1"]\ntouches: ["test/calc.test.mjs"]\n---\n');
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: active\nbase_sha: ${baseSha}\nstarted_at: 2026-12-10T08:00:00Z\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n`);
  const ev = (o) => JSON.stringify({ ts: new Date().toISOString(), ...o });
  writeFileSync(join(d, ".shipyard-events.jsonl"), [ev({ type: "task_commit_anchored", task: "P001", sha: unitSha }), ev({ type: "task_commit_anchored", task: "P002", sha: testSha })].join("\n") + "\n");
  const data = (args, extraEnv = {}) => { const r = spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { cwd: repo, env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 180000 }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  const dataBg = (args, extraEnv = {}) => spawn(process.execPath, [CLI, ...args, "--data-dir", d], { cwd: repo, env: { ...env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
  const mdir = join(d, "sprints/current/mutation");
  const result = () => { try { return JSON.parse(readFileSync(join(mdir, "S001.json"), "utf8")); } catch { return null; } };
  const file = (f = "src/calc.mjs") => readFileSync(join(repo, f));
  return { base, repo, d, env, git, data, dataBg, mdir, result, file, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** A journal as a stopped pass leaves it: original bytes, the mutated bytes' hash, a pid that is gone. */
function journal(p, { story = "S001", original = Buffer.from(CALC), mutated = Buffer.from(CALC.replace("n > 10", "n <= 10")), pid = 999999, file = "src/calc.mjs" } = {}) {
  mkdirSync(p.mdir, { recursive: true });
  const j = join(p.mdir, `${story}.journal.json`);
  writeFileSync(j, JSON.stringify({ v: 2, pid, host: hostname(), started_at: new Date().toISOString(), repo: p.repo, file, original_b64: original.toString("base64"), mutated_sha256: sha(mutated), mutant: "M1" }));
  return j;
}

// ---- 1. a journal is never written back blindly --------------------------------

test("#1 a stale journal never overwrites newer work: show, fixes and budget 0 write nothing; run stops with compare by hand", () => {
  const p = project();
  try {
    const j = journal(p);
    const mine = Buffer.from(CALC + "// the person's uncommitted line\n");
    writeFileSync(join(p.repo, "src/calc.mjs"), mine);
    const s = p.data(["mutation", "show", "--story", "S001"]);
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(p.file(), mine, "show never writes a project file");
    assert.ok(existsSync(j), "and never removes the journal");
    assert.match(s.err, /compare by hand/);
    const r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /changed since the run: compare by hand/);
    assert.deepEqual(p.file(), mine, "the person's work is still there");
    assert.ok(existsSync(j));
    const rs = p.data(["mutation", "restore"]);
    assert.equal(rs.code, 3);
    assert.deepEqual(p.file(), mine);
  } finally { p.cleanup(); }
});

test("#1 budget 0 is off and touches nothing, even with a journal of another story", () => {
  const p = project({ budget: 0 });
  try {
    journal(p, { story: "S009", original: Buffer.from("OLD\n"), mutated: Buffer.from(CALC) });
    const r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /off/);
    assert.deepEqual(p.file(), Buffer.from(CALC));
  } finally { p.cleanup(); }
});

test("#1 a journal whose writer is gone and whose file still holds the mutant is restored by restore and by run; a file back to the original only loses its journal", () => {
  const p = project();
  try {
    let j = journal(p);
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("n > 10", "n <= 10"));
    let r = p.data(["mutation", "restore"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /restored 1 file/);
    assert.deepEqual(p.file(), Buffer.from(CALC));
    assert.ok(!existsSync(j));
    j = journal(p); // file already equals the original
    r = p.data(["mutation", "restore"]);
    assert.equal(r.code, 0, r.err);
    assert.ok(!existsSync(j));
    assert.deepEqual(p.file(), Buffer.from(CALC));
    // a live writer: left alone
    j = journal(p, { pid: process.pid });
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("n > 10", "n <= 10"));
    r = p.data(["mutation", "restore"]);
    assert.notEqual(r.code, 0);
    assert.ok(existsSync(j));
    assert.notDeepEqual(p.file(), Buffer.from(CALC));
  } finally { p.cleanup(); }
});

test("#1 an old journal with no hash is never written back", () => {
  const p = project();
  try {
    mkdirSync(p.mdir, { recursive: true });
    writeFileSync(join(p.mdir, "S001.journal.json"), JSON.stringify({ file: join(p.repo, "src/calc.mjs"), content: "OLD\n", mutant: "M1" }));
    const r = p.data(["mutation", "restore"]);
    assert.equal(r.code, 3);
    assert.deepEqual(p.file(), Buffer.from(CALC));
  } finally { p.cleanup(); }
});

test("#14 a journal naming a file outside the repository is never written", () => {
  const p = project();
  try {
    const outside = join(p.base, "outside.txt");
    writeFileSync(outside, "MUTANT\n");
    journal(p, { file: "../outside.txt", original: Buffer.from("OLD\n"), mutated: Buffer.from("MUTANT\n") });
    const r = p.data(["mutation", "restore"]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /outside the repository/);
    assert.equal(readFileSync(outside, "utf8"), "MUTANT\n");
  } finally { p.cleanup(); }
});

// ---- 2. one pass at a time ------------------------------------------------------

test("#2 while a pass holds the checkout: a second run exits 75, show writes nothing, and the running pass's result stands", async () => {
  const p = project({ budget: 2 });
  try {
    const a = p.dataBg(["mutation", "run", "--story", "S001"], { FIXM_SLOW_MS: "2500" });
    let outA = ""; a.stdout.on("data", (b) => { outA += b; }); a.stderr.on("data", (b) => { outA += b; });
    const done = new Promise((r) => a.on("exit", r));
    const jp = join(p.mdir, "S001.journal.json");
    for (let i = 0; i < 400 && !existsSync(jp); i++) await sleep(50);
    assert.ok(existsSync(jp), "a mutant is applied");
    const running = mutationRunning(p.d);
    assert.ok(running && running.story === "S001" && running.pid, JSON.stringify(running));
    assert.ok(existsSync(join(p.d, RUNNING_MARKER)));
    const s = p.data(["mutation", "show", "--story", "S002"]);
    assert.equal(s.code, 0, s.err);
    assert.ok(existsSync(jp), "show did not take the running mutant away");
    const b = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(b.code, 75, b.out + b.err);
    assert.match(b.out + b.err, /a pass is running/);
    await done;
    const res = p.result();
    const flip = res.mutants.find((m) => m.line === 2);
    assert.equal(flip.result, "killed", outA);
    assert.deepEqual(p.file(), Buffer.from(CALC));
    assert.equal(mutationRunning(p.d), null, "the marker is gone after the pass");
    assert.ok(!existsSync(join(p.d, RUNNING_MARKER)));
  } finally { p.cleanup(); }
});

test("#2 a marker left by a pass whose process is gone does not block the next pass", () => {
  const p = project({ budget: 1 });
  try {
    writeFileSync(join(p.d, RUNNING_MARKER), JSON.stringify({ pid: 999999, host: hostname(), story: "S001", started_at: new Date().toISOString() }));
    assert.equal(mutationRunning(p.d), null);
    const r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
  } finally { p.cleanup(); }
});

// ---- 3. a mutant run has a timeout ----------------------------------------------

test("#3 the mutant timeout is max(30 s, 3 x the baseline)", () => {
  assert.equal(mutantTimeoutMs(1000), 30000);
  assert.equal(mutantTimeoutMs(20000), 60000);
  assert.equal(mutantTimeoutMs(null), 30000);
});

test("#3 runGroup kills the whole process group on timeout, counted only from the start of the run", { skip: process.platform === "win32" }, async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fixM-grp-")));
  try {
    const pidFile = join(dir, "grandchild.pid");
    const script = `const { spawn } = require("node:child_process"); const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); setInterval(() => {}, 1000);`;
    const t0 = Date.now();
    const r = await runGroup([process.execPath, "-e", script], { cwd: dir, timeoutMs: 1200, started: () => true, pollMs: 100 });
    assert.equal(r.timedOut, true);
    assert.ok(Date.now() - t0 < 15000);
    const gc = Number(readFileSync(pidFile, "utf8"));
    await sleep(300);
    let alive = true;
    try { process.kill(gc, 0); } catch { alive = false; }
    assert.equal(alive, false, "the grandchild is gone too");
    // not started yet (waiting at the build gate): the clock does not run
    const t1 = Date.now();
    const q = await runGroup([process.execPath, "-e", "setTimeout(() => {}, 2000)"], { cwd: dir, timeoutMs: 1000, started: () => Date.now() - t1 > 1500, pollMs: 100 });
    assert.equal(q.timedOut, false);
    assert.equal(q.code, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("#3 a mutant that loops forever is killed by the timeout, counted killed, and the file comes back", { timeout: 180000 }, () => {
  const calc = ["export function walk(n) {", "  let step = 1;", "  let i = 0;", "  while (i !== n) i += step;", "  return i;", "}", ""].join("\n");
  const t = ["import { walk } from '../src/calc.mjs';", "const ok = walk(3) === 3; console.log(ok ? 'ok 1 - walk' : 'not ok 1 - walk'); process.exitCode = ok ? 0 : 1;", ""].join("\n");
  const p = project({ calc, test: t, budget: 6 });
  try {
    const r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
    const res = p.result();
    const hang = res.mutants.find((m) => m.timeout);
    assert.ok(hang, JSON.stringify(res.mutants));
    assert.equal(hang.result, "killed");
    assert.deepEqual(p.file(), Buffer.from(calc));
    assert.ok(!existsSync(join(p.mdir, "S001.journal.json")));
    assert.equal(p.git("status", "--porcelain").stdout.trim(), "");
    assert.match(mutationLine(res), /by timeout/);
  } finally { p.cleanup(); }
});

test("#3 SIGTERM during a mutant: the file is put back, the journal and the marker are gone", { skip: process.platform === "win32" }, async () => {
  const p = project({ budget: 1 });
  try {
    const a = p.dataBg(["mutation", "run", "--story", "S001"], { FIXM_SLOW_MS: "20000" });
    const done = new Promise((r) => a.on("exit", (code, sig) => r({ code, sig })));
    const jp = join(p.mdir, "S001.journal.json");
    // the baseline also sleeps: wait for the mutant's journal
    for (let i = 0; i < 1200 && !existsSync(jp); i++) await sleep(50);
    assert.ok(existsSync(jp));
    a.kill("SIGTERM");
    const r = await done;
    assert.equal(r.code, 143, JSON.stringify(r));
    assert.deepEqual(p.file(), Buffer.from(CALC));
    assert.ok(!existsSync(jp));
    assert.equal(mutationRunning(p.d), null);
  } finally { p.cleanup(); }
});

// ---- 4, 5, 9. recheck and red baselines -------------------------------------------

test("#4 recheck runs the baseline first: a test that always fails kills nothing", () => {
  const p = project();
  try {
    assert.equal(p.data(["mutation", "run", "--story", "S001"]).code, 0);
    const before = p.result().survivors;
    assert.ok(before >= 1);
    writeFileSync(join(p.repo, "test/calc.test.mjs"), "console.log('not ok 1 - always'); process.exitCode = 1;\n");
    p.git("commit", "-qam", "P003 test fix");
    const r = p.data(["mutation", "recheck", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
    const res = p.result();
    assert.equal(res.recheck.baseline, "red");
    assert.equal(res.survivors, before, "the survivors stay");
    assert.equal(unresolved(res).length, before);
    assert.match(mutationLine(res), /recheck not run/);
    assert.equal(res.skipped_reason ?? null, null, "the pass itself is not marked skipped");
  } finally { p.cleanup(); }
});

test("#5 recheck: a survivor whose line only gained a comment is re-picked; a rewritten line with nothing to mutate is gone (fixE N5) and shown", () => {
  const p = project();
  try {
    assert.equal(p.data(["mutation", "run", "--story", "S001"]).code, 0);
    const limit = p.result().mutants.find((m) => m.line === 5);
    assert.equal(limit.result, "survived");
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("export const LIMIT = 3;", "export const LIMIT = 3; // three"));
    p.git("commit", "-qam", "P003 comment");
    let r = p.data(["mutation", "recheck", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
    let m = p.result().mutants.find((x) => x.id === limit.id);
    assert.equal(m.result, "survived", "re-picked and run: the test still cannot see it");
    assert.equal(m.rechecked, true);
    assert.deepEqual(p.file(), Buffer.from(CALC.replace("export const LIMIT = 3;", "export const LIMIT = 3; // three")));
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("export const LIMIT = 3;", "export const LIMIT = Number('3');"));
    p.git("commit", "-qam", "P004 rewrite");
    r = p.data(["mutation", "recheck", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
    const res = p.result();
    m = res.mutants.find((x) => x.id === limit.id);
    // fixE N5 (was: stale and unresolved for good): the changed line has no mutant to put on it
    assert.equal(m.result, "gone");
    assert.ok(!unresolved(res).some((x) => x.id === limit.id));
    assert.match(mutationLine(res), /1 gone/);
  } finally { p.cleanup(); }
});

test("#9 a red baseline is tried again once HEAD moved", () => {
  const p = project({ test: "console.log('not ok 1 - flaky'); process.exitCode = 1;\n" });
  try {
    let r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 0);
    assert.equal(p.result().baseline, "red");
    writeFileSync(join(p.repo, "test/calc.test.mjs"), TEST);
    p.git("commit", "-qam", "fix test");
    r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.result().baseline, "green");
    assert.ok(p.result().mutants.some((m) => m.result === "killed"));
  } finally { p.cleanup(); }
});

// ---- 7. bytes in, bytes out ---------------------------------------------------------

test("#7 a file that is not UTF-8 is skipped and left byte for byte; a BOM and CRLF file comes back identical", () => {
  const latin = Buffer.concat([Buffer.from("// caf"), Buffer.from([0xe9]), Buffer.from("\nexport const LEGACY = 3;\n")]);
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(["export function big(n) {", "  return n > 100;", "}"].join("\r\n"))]);
  const p = project({ extra: { "src/legacy.mjs": latin, "src/bom.mjs": bom } });
  try {
    const r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
    const res = p.result();
    assert.ok(!res.mutants.some((m) => m.file === "src/legacy.mjs"), "never mutated");
    assert.ok((res.skipped_files ?? []).some((f) => f.file === "src/legacy.mjs"), JSON.stringify(res.skipped_files));
    assert.ok(res.mutants.some((m) => m.file === "src/bom.mjs"), "the BOM file is mutated");
    assert.deepEqual(p.file("src/legacy.mjs"), latin);
    assert.deepEqual(p.file("src/bom.mjs"), bom);
    assert.equal(p.git("status", "--porcelain").stdout.trim(), "");
  } finally { p.cleanup(); }
});

// ---- 8. only code ---------------------------------------------------------------------

test("#8 a trailing comment is not mutated; only code files are", () => {
  const ops = (l, lang) => mutantsFor(l, lang).map((m) => m.after);
  assert.ok(ops("  save(item); // retry 3 times").every((a) => a.endsWith("// retry 3 times")));
  assert.deepEqual(ops("x = compute(y)  # wait 5 seconds", "hash").filter((a) => !a.endsWith("# wait 5 seconds")), []);
  assert.ok(!ops("  foo(x, y) // TODO(3)").some((a) => a.includes("TODO(4)")));
  for (const f of ["README.md", "docs/usage.md", "config/app.yml", "package.json", "db/001.sql", "notes.txt"]) assert.equal(isCodePath(f), false, f);
  for (const f of ["src/a.mjs", "app/Foo.kt", "lib/x.py", "main.go", "a.rs", "b.ts", "c.tsx", "d.cs", "e.swift", "f.c", "g.cpp", "h.java"]) assert.equal(isCodePath(f), true, f);
});

test("#8 lines inside block comments, docstrings and multi-line templates are skipped, state carried across the file", () => {
  const js = ["/*", " * if (n > 3) the limit is 10", " */", "const t = `", "  ${a} == ${b}", "`;", "if (n > 3) go();", ""].join("\n");
  const s = scanLines(js, "src/a.mjs");
  assert.deepEqual(s.map((x) => x.skip), [true, true, true, true, true, true, false, false]);
  const py = ['def f(x):', '    """', '    The limit is 10 when x > 3.', '    """', '    if x > 3:', '        return 1', ''].join("\n");
  const q = scanLines(py, "lib/a.py");
  assert.equal(q[2].skip, true);
  assert.equal(q[4].skip, false);
});

test("#8 end to end: a docs file and a comment in the story's files are never mutated", () => {
  const calc = ["export function size(n) {", "  if (n > 10) return 'big'; // over 10 is big", "  return 'small';", "}", ""].join("\n");
  const p = project({ calc, extra: { "docs/usage.md": "# Usage\n\nRun the 2 commands below, a == b.\n" } });
  try {
    const r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 0, r.out + r.err);
    const res = p.result();
    assert.ok(!res.mutants.some((m) => m.file === "docs/usage.md"));
    assert.ok(res.mutants.every((m) => !m.after.includes("over 11")), JSON.stringify(res.mutants));
  } finally { p.cleanup(); }
});

// ---- 12. classification -----------------------------------------------------------------

test("#12 a collection or syntax error is not a mutant; a red the runner did not explain is a kill marked not classified", () => {
  const pytestSyntax = "_____ ERROR collecting tests/test_calc.py _____\nE   SyntaxError: '(' was never closed\nERROR tests/test_calc.py\n!!!! Interrupted: 1 error during collection !!!!\n";
  const pytestIndent = "_____ ERROR collecting tests/test_calc.py _____\nE   IndentationError: expected an indented block\nERROR tests/test_calc.py\n1 error in 0.03s\n";
  assert.equal(classifyRunDetail(2, pytestSyntax).result, "not_a_mutant");
  assert.equal(classifyRunDetail(2, pytestIndent).result, "not_a_mutant");
  const custom = classifyRunDetail(1, "running calc checks\nassertion failed: size(11) expected big got small\n1 check failed\n");
  assert.equal(custom.result, "killed");
  assert.equal(custom.classified, false);
  assert.equal(classifyRunDetail(1, "not ok 1 - a\n# fail 1\n").classified, true);
  const rec = { budget: 2, runs: 3, seconds: 1, mutants: [{ id: "M1", result: "killed", unclassified: true }, { id: "M2", result: "survived" }] };
  assert.match(mutationLine(rec), /kills not classified/);
});
