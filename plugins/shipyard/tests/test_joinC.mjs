/**
 * joinC: the joins between the mutation engine (fixM) and the review gates
 * (fixG), and what three independent reviews asked of both.
 *
 *   - a mutation survivor is an open finding until a recheck kills it, in
 *     every round, and a story with one does not settle without the owner;
 *   - while a pass holds the checkout, the readers that look at it wait
 *     (exit 75, one line); a marker whose process is gone never blocks;
 *   - the pass's lock is the repository's, so two data folders of one
 *     install on one repository cannot run two passes at once;
 *   - one call never passes the time box: a mutant starts only when its own
 *     timeout fits, and the next call picks up the rest;
 *   - a test group left running by a killed CLI is stopped before its file
 *     is put back.
 *
 * Run: node --test tests/test_joinC.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";
import * as record from "../bin/mutation-record.mjs";
import * as engine from "../bin/mutation.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BIN = join(ROOT, "bin");
const CLI = join(BIN, "shipyard-data.mjs");
const CTX = join(BIN, "shipyard-context.mjs");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settledOf = (f, story = "S001") => storySettled(f.events(), story, "sprint-001");

// ---------------------------------------------------------------- fixtures

/** A mutation record as the engine writes it: one survivor M1 on src/a.ts. */
function mutRecord(f, mutants, extra = {}) {
  const dir = join(f.d, "sprints/current/mutation");
  mkdirSync(dir, { recursive: true });
  const rec = { story: "S001", sprint: "sprint-001", budget: 6, base: f.b0, command: "node test/a.test.mjs", test_files: ["test/a.test.mjs"], baseline: "green", baseline_head: f.head(), mutants, runs: 3, seconds: 2, skipped_reason: null, ...extra };
  writeFileSync(join(dir, "S001.json"), JSON.stringify(rec, null, 2));
  // rev-E F5: a record counts only while mutation is on (off, it is display only).
  if (!existsSync(join(f.d, "config.md"))) writeFileSync(join(f.d, "config.md"), "---\nexecution:\n  mutants_per_story: 6\n---\n");
  return rec;
}
const SURVIVOR = (o = {}) => ({ id: "M1", file: "src/a.ts", line: 4, op: "compare", before: "a line 4", after: "a line 4 !", result: "survived", ...o });
const KILLED = (o = {}) => ({ id: "M2", file: "src/a.ts", line: 5, op: "number", before: "a line 5", after: "a line 6", result: "killed", ...o });

const record1 = (f, verdict, findings = [], name = "r1.md") =>
  f.cli("story-review", "record", "S001", "--verdict", verdict, "--code", verdict === "approve" ? "CLEAN" : "FINDINGS", "--returns", f.ret(name, RET(["src/a.ts", "src/b.ts"], findings)));
const approveAgain = (f, name) => f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret(name, RET(["src/a.ts"])));

/** A fix step from `fix-step add`, its commit and its status. */
function fixStep(f, finding, { from = "review", status = "done", file = "src/a.ts" } = {}) {
  const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", `fix ${finding}`, "--from", from, "--finding", finding, "--touches", file, "--probe", "node test/a.test.mjs");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const id = r.stdout.match(/^(P\d+)/m)[1];
  commit(f.repo, { [file]: `fixed by ${id}\n` }, `fix(${id}): ${finding}`);
  f.setStatus(id, status);
  return id;
}

// ---------------------------------------------------------------- finding 6: survivors stay open

test("6a: a survivor is a finding of round 1 even when a mutation fix step holds it, and `fixes` writes no second step for it", () => {
  const f = fixture();
  try {
    mutRecord(f, [SURVIVOR(), KILLED()]);
    // `mutation fixes` → `fix-step add --from mutation --finding M1` before the review
    const id = fixStep(f, "M1", { from: "mutation", status: "in-progress", file: "test/a.test.mjs" });
    const r = record1(f, "approve");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /approve is recorded as overruled/, "a held survivor is still open: the approve is overruled");
    assert.match(r.stdout, /1 defect/);
    assert.equal(settledOf(f).settled, false);
    const out = join(f.base, "fx.json");
    const fx = f.cli("story-review", "fixes", "S001", "--probe", "node test/a.test.mjs", "--out", out);
    assert.equal(fx.status, 0, fx.stderr);
    assert.match(fx.stdout, new RegExp(`every finding is already held: S001-r1-1 \\(${id}\\)`), fx.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("6b: in a confirming round every unresolved survivor is an open finding; only a recheck that kills it confirms", () => {
  const f = fixture();
  try {
    mutRecord(f, [SURVIVOR(), KILLED()]);
    let r = record1(f, "changes");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 defect/, "the survivor is round 1's defect");
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    assert.equal(r.status, 0, r.stderr);
    // the survivor's fix step is `mutation fixes`' (finding M1): it holds round 1's finding by its mutant
    fixStep(f, "M1", { from: "mutation", file: "test/a.test.mjs" });
    r = approveAgain(f, "r2.md");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /S001-r1-1 has no fix step/, "the mutation fix step holds the finding");
    assert.match(r.stdout, /overruled/, "the survivor is not rechecked yet: still an open finding");
    assert.equal(settledOf(f).settled, false);
    // a recheck on red tests confirms nothing
    mutRecord(f, [SURVIVOR({ rechecks: 1 }), KILLED()], { recheck: { baseline: "red", exit: 1, n: 1, head: f.head() } });
    r = approveAgain(f, "r3.md");
    assert.match(r.stdout, /overruled/);
    assert.match(r.stdout, /recheck/);
    assert.equal(settledOf(f).settled, false);
    // the recheck kills it: the next round on this head confirms
    mutRecord(f, [SURVIVOR({ result: "killed", rechecked: true, rechecks: 2 }), KILLED()], { recheck: { baseline: "green", n: 2, head: f.head() } });
    r = approveAgain(f, "r4.md");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /overruled/, r.stdout);
    assert.equal(settledOf(f).settled, true, r.stdout + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("6c: a rechecked survivor that is now not a mutant, or whose line changed, stays unresolved", () => {
  const rec = { mutants: [SURVIVOR({ result: "not_a_mutant", rechecked: true, was: "survived" }), SURVIVOR({ id: "M3", result: "stale", was: "survived", rechecked: true }), KILLED({ rechecked: true, id: "M4" }), KILLED()] };
  assert.deepEqual(record.unresolved(rec).map((m) => m.id), ["M1", "M3"]);
});

test("6d: a mutation record that cannot be read is not zero survivors (mutation on)", () => {
  const f = fixture({ config: "---\nexecution:\n  mutants_per_story: 6\n---\n" });
  try {
    mkdirSync(join(f.d, "sprints/current/mutation"), { recursive: true });
    writeFileSync(join(f.d, "sprints/current/mutation/S001.json"), "{ not json");
    const r = record1(f, "approve");
    assert.equal(r.status, 0, "record never refuses");
    assert.match(r.stdout, /overruled/);
    assert.match(r.stdout, /mutation record/);
    assert.equal(settledOf(f).settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("6e: a survivor is not closed with no_change; the owner's --answer accepts it", () => {
  const f = fixture();
  try {
    mutRecord(f, [SURVIVOR()]);
    record1(f, "changes");
    f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    commit(f.repo, { "src/z.ts": "other\n" }, "feat(P002): other");
    // a reviewer cannot "not reproduce" a survivor: the record says it survived
    const ret = f.ret("r2.md", RET(["src/a.ts"], [], ["NOT_REPRODUCED: S001-r1-1"]));
    f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", ret);
    let r = f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1", "--reason", "the reviewer could not reproduce it");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /recheck/);
    assert.equal(settledOf(f).settled, false);
    r = f.cli("story-review", "disposition", "S001", "--via", "accepted");
    assert.equal(r.status, 2);
    r = f.cli("story-review", "disposition", "S001", "--via", "accepted", "--answer", "keep the survivor, the line is a log message");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- the project fixture (env-resolved data folder)

const CALC = ["export function size(n) {", "  if (n > 10) return 'big';", "  if (n > 5) return 'mid';", "  if (n > 2) return 'low';", "  return 'small';", "}", ""].join("\n");
const TEST = [
  "import { size } from '../src/calc.mjs';",
  "const ms = Number(process.env.JOINC_SLOW_MS || 0); if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);",
  "let bad = 0;",
  "const check = (name, ok) => { console.log(`${ok ? 'ok' : 'not ok'} 1 - ${name}`); if (!ok) bad++; };",
  "check('eleven is big', size(11) === 'big');",
  "check('ten is mid', size(10) === 'mid');",
  "check('four is low', size(4) === 'low');",
  "check('one is small', size(1) === 'small');",
  "process.exitCode = bad ? 1 : 0;",
  "",
].join("\n");

/**
 * A repository and a data folder under a plugin data root (`<pd>/projects/<hash>`),
 * resolved the way the CLIs resolve it. `second: true` adds another data folder
 * of the same install on the same repository.
 */
export function project({ budget = 6, pd = null } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "joinC-")));
  const repo = join(base, "repo");
  pd = pd ?? join(base, "pd");
  for (const p of [repo, pd, join(repo, "src"), join(repo, "test")]) mkdirSync(p, { recursive: true });
  const git = (...a) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" });
  writeFileSync(join(repo, "README.md"), "x\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(repo, "src", "calc.mjs"), CALC);
  git("add", "-A"); git("commit", "-q", "-m", "P001 calc");
  const unitSha = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(repo, "test", "calc.test.mjs"), TEST);
  git("add", "-A"); git("commit", "-q", "-m", "P002 tests");
  const testSha = git("rev-parse", "HEAD").stdout.trim();
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "joinC" };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES", "CLAUDE_CONFIG_DIR", "SHIPYARD_MUTATION_BOX_MS"]) delete env[k];
  mkdirSync(env.TMPDIR, { recursive: true });
  const d = spawnSync(process.execPath, ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  assert.ok(d.startsWith(pd), `the data folder is under the temp plugin data root: ${d}`);
  seed(d, { repo, baseSha, unitSha, testSha, budget });
  const data = (args, extraEnv = {}, dd = d) => { const r = spawnSync(process.execPath, [CLI, ...args, "--data-dir", dd], { cwd: repo, env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 240000 }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  const dataBg = (args, extraEnv = {}, dd = d) => spawn(process.execPath, [CLI, ...args, "--data-dir", dd], { cwd: repo, env: { ...env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
  const ctx = (args) => { const r = spawnSync(process.execPath, [CTX, ...args], { cwd: repo, env, encoding: "utf8", timeout: 60000 }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  const mdir = join(d, "sprints/current/mutation");
  const result = (dd = d) => { try { return JSON.parse(readFileSync(join(dd, "sprints/current/mutation", "S001.json"), "utf8")); } catch { return null; } };
  const file = (fl = "src/calc.mjs") => readFileSync(join(repo, fl));
  const events = () => readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { base, repo, pd, d, env, git, data, dataBg, ctx, mdir, result, file, events, baseSha, unitSha, testSha, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** The sprint, story and steps of one data folder (shared by a second folder on the same repository). */
function seed(d, { repo, baseSha, unitSha, testSha, budget }) {
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), ["---", "config_version: 5", "execution:", "  verify: milestone", "  build_gate: false", `  mutants_per_story: ${budget}`, "---", ""].join("\n"));
  writeFileSync(join(d, "spec/stories/S001-calc.md"), "---\nid: S001\ntype: feature\nstatus: in-progress\nuser_flow_probe:\n  kind: auto\n  command: node test/calc.test.mjs\n---\n");
  writeFileSync(join(d, "spec/steps/P001-calc.md"), '---\nid: "P001"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nunit: true\nproved_by: ["AC-1"]\ntouches: ["src/calc.mjs"]\n---\n');
  writeFileSync(join(d, "spec/steps/P002-calc.md"), '---\nid: "P002"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nproves: ["AC-1"]\ntouches: ["test/calc.test.mjs"]\n---\n');
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: active\nbase_sha: ${baseSha}\nstarted_at: 2026-12-10T08:00:00Z\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n`);
  const ev = (o) => JSON.stringify({ ts: new Date().toISOString(), ...o });
  writeFileSync(join(d, ".shipyard-events.jsonl"), [ev({ type: "task_commit_anchored", task: "P001", sha: unitSha }), ev({ type: "task_commit_anchored", task: "P002", sha: testSha })].join("\n") + "\n");
}

/** A marker of a pass: by default this test process (alive), started now. */
function marker(d, o = {}) {
  writeFileSync(join(d, record.RUNNING_MARKER), JSON.stringify({ pid: process.pid, host: hostname(), story: "S001", started_at: new Date().toISOString(), file: "src/calc.mjs", ...o }) + "\n");
}

// ---------------------------------------------------------------- readers wait while a pass holds the checkout

test("readers wait (exit 75, one line) while a pass holds the checkout: story-review files, stray list and set-aside, check-dirty-tree, verify-wave-integrated", () => {
  const p = project();
  try {
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("n > 10", "n <= 10")); // the mutant, as a pass leaves it while it runs
    marker(p.d);
    const files = p.data(["story-review", "files", "S001"]);
    assert.equal(files.code, 75, files.out + files.err);
    assert.match(files.err, /a mutation pass holds the checkout/);
    const list = p.data(["stray", "list"]);
    assert.equal(list.code, 75, list.out + list.err);
    assert.match(list.out + list.err, /a mutation pass holds the checkout/);
    const aside = p.data(["stray", "set-aside", "--reason", "a builder left it"]);
    assert.equal(aside.code, 75, aside.out + aside.err);
    assert.equal(p.git("stash", "list").stdout.trim(), "", "the mutant is never stashed");
    const dirty = p.ctx(["check-dirty-tree"]);
    assert.equal(dirty.code, 75, dirty.out + dirty.err);
    assert.match(dirty.out, /a mutation pass holds the checkout/, "on stdout: a caller that reads stdout never sees a clean tree");
    const before = p.events().length;
    const wave = p.data(["verify-wave-integrated"]);
    assert.equal(wave.code, 75, wave.out + wave.err);
    assert.match(wave.err, /a mutation pass holds the checkout/);
    assert.equal(p.events().filter((e) => /^wave_integration_/.test(e.type)).length, 0, "no integration verdict is written while it waits");
    assert.equal(p.events().length, before);
  } finally { p.cleanup(); }
});

test("a marker whose process is gone, or older than any pass can live, never blocks", () => {
  const p = project();
  try {
    marker(p.d, { pid: 999999 });
    assert.equal(record.mutationRunning(p.d), null);
    assert.equal(p.data(["stray", "list"]).code, 0);
    marker(p.d, { started_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
    assert.equal(record.mutationRunning(p.d), null, "a live pid an hour later is another process (pid reuse)");
    marker(p.d, { host: "another-host" });
    assert.notEqual(record.mutationRunning(p.d), null, "another machine's pass is trusted while it is young");
    marker(p.d, { host: "another-host", started_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
    assert.equal(record.mutationRunning(p.d), null);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- the lock is the repository's

test("the lock is the repository's: a second data folder of the same install on the same repository waits", async () => {
  const p = project();
  try {
    const d2 = join(p.pd, "projects", "second-folder");
    seed(d2, { repo: p.repo, baseSha: p.baseSha, unitSha: p.unitSha, testSha: p.testSha, budget: 6 });
    const bg = p.dataBg(["mutation", "run", "--story", "S001"], { JOINC_SLOW_MS: "1500" });
    let err = ""; bg.stderr.on("data", (c) => { err += c; });
    const t0 = Date.now();
    while (Date.now() - t0 < 30000 && !existsSync(join(p.mdir, "S001.journal.json"))) await sleep(100);
    assert.ok(existsSync(join(p.mdir, "S001.journal.json")), `the first pass is inside a mutant: ${err}`);
    assert.notEqual(record.mutationRunning(d2), null, "the other folder sees the pass");
    const second = p.data(["mutation", "run", "--story", "S001"], {}, d2);
    assert.equal(second.code, 75, second.out + second.err);
    assert.match(second.err, /a pass is running/);
    await new Promise((r) => bg.on("exit", r));
    assert.deepEqual(p.file(), Buffer.from(CALC), "the file is back");
    assert.equal(record.mutationRunning(d2), null, "the lock is released at the end");
  } finally { p.cleanup(); }
});

test("limit, pinned: two data folders outside a plugin data root do not share the lock (no folder of the install to hold it)", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "joinC-lim-")));
  try {
    const repo = join(base, "repo");
    mkdirSync(repo, { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: repo });
    const a = join(base, "a"), b = join(base, "b");
    for (const d of [a, b]) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, ".project-root"), repo + "\n"); }
    const la = record.repoLockPath(a), lb = record.repoLockPath(b);
    assert.ok(la && lb, "each folder has a repository lock path");
    assert.equal(dirname(dirname(la)), a, "outside a plugin data root the lock lives in the data folder itself");
    assert.notEqual(la, lb);
    // under a plugin data root the two meet in one file
    const pa = join(base, "pd", "projects", "x"), pb = join(base, "pd", "projects", "y");
    for (const d of [pa, pb]) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, ".project-root"), repo + "\n"); }
    assert.equal(record.repoLockPath(pa), record.repoLockPath(pb));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- the time box

test("timing: a mutant's timeout never exceeds what one call can give it, and a baseline too slow for one call is a final reason, not a retry", () => {
  const box = 8 * 60 * 1000;
  for (const b of [100, 20000, 120000, 160000, 300000]) {
    const t = engine.mutantTimeoutMs(b, box);
    assert.ok(t <= box - 15000, `timeout ${t} for a baseline of ${b} ms fits the box with room`);
    assert.ok(t >= 30000, "never less than 30 s in the real box");
  }
  assert.equal(engine.tooSlowForBox(100000, box), false);
  assert.equal(engine.tooSlowForBox(400000, box), true, "a baseline of nearly the whole box cannot be mutated within one call");
});

test("timing: a pass that stops at the box records how many mutants were not run, and the next call resumes without running any again", () => {
  const p = project();
  try {
    // each run sleeps long enough that the whole budget cannot fit one box on any machine (a fast one fitted it with 400 ms)
    const env = { SHIPYARD_MUTATION_BOX_MS: "4000", JOINC_SLOW_MS: "1200" };
    const seen = new Map(); // mutant id -> its capture, once run
    let stops = 0, last = null;
    for (let i = 0; i < 15; i++) {
      const r = p.data(["mutation", "run", "--story", "S001"], env);
      assert.ok([0, 75].includes(r.code), r.out + r.err);
      last = p.result();
      for (const m of last.mutants) if (m.result !== "pending") {
        if (seen.has(m.id)) assert.equal(m.capture, seen.get(m.id), `${m.id} was not run again`);
        else seen.set(m.id, m.capture);
      }
      if (r.code === 75) {
        stops++;
        const pending = last.mutants.filter((m) => m.result === "pending").length;
        assert.equal(last.not_run?.count, pending, "the pass says how many were not run");
        assert.match(String(last.not_run?.why), /time box/);
        assert.match(record.mutationLine(last), new RegExp(`${pending} not run`));
        assert.match(r.out, /picks up the rest/);
      }
      if (r.code === 0) break;
    }
    assert.ok(stops >= 1, "the small box made at least one call stop early");
    assert.equal(last.mutants.filter((m) => m.result === "pending").length, 0, "the budget is met across calls");
    assert.equal(last.runs, 1 + last.mutants.length, "one baseline, each mutant once: a resume, never a restart");
    assert.equal(last.not_run ?? null, null, "a finished pass has nothing not run");
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- a test group left by a killed CLI

/** A process group that looks like a mutant's test run (or not), detached like runGroup's. */
function fakeGroup(argvTail) {
  const c = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)", ...argvTail], { detached: true, stdio: "ignore" });
  c.unref();
  return c.pid;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

test("a test group left running by a killed CLI is stopped before its file is put back; a group that is not that run is left alone", { skip: process.platform === "win32" }, async () => {
  const p = project();
  const groups = [];
  try {
    const mutated = Buffer.from(CALC.replace("n > 10", "n <= 10"));
    writeFileSync(join(p.repo, "src/calc.mjs"), mutated);
    const pg = fakeGroup(["shipyard-logcap.mjs", "run", "mut-S001-M1"]);
    const other = fakeGroup(["an-unrelated-program"]);
    groups.push(pg, other);
    mkdirSync(p.mdir, { recursive: true });
    const j = (pgid) => writeFileSync(join(p.mdir, "S001.journal.json"), JSON.stringify({ v: 2, pid: 999999, host: hostname(), started_at: new Date().toISOString(), repo: p.repo, file: "src/calc.mjs", original_b64: Buffer.from(CALC).toString("base64"), mutated_sha256: sha(mutated), mutant: "M1", pgid, run_name: "mut-S001-M1" }));
    j(other);
    let r = p.data(["mutation", "restore"]);
    assert.ok(alive(other), "a group whose command is not the recorded run is never signalled (pid reuse)");
    j(pg);
    r = p.data(["mutation", "restore"]);
    assert.equal(r.code, 0, r.out + r.err);
    const t0 = Date.now();
    while (alive(pg) && Date.now() - t0 < 5000) await sleep(100);
    assert.equal(alive(pg), false, "the orphaned test group is stopped");
    assert.deepEqual(p.file(), Buffer.from(CALC), "then the file is put back");
  } finally {
    for (const g of groups) { try { process.kill(-g, "SIGKILL"); } catch { /* gone */ } }
    p.cleanup();
  }
});

// ---------------------------------------------------------------- texts

test("the command summary lists `mutation restore`, and the deny text for the owner's rule files names `rubric add` and `rubric done-rule add`", () => {
  const help = spawnSync(process.execPath, [CLI, "mutation", "--help"], { encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_DATA: tmpdir() } });
  const src = readFileSync(join(BIN, "shipyard-data.mjs"), "utf8");
  assert.match(src, /mutation <run\|recheck\|show\|fixes\|restore>/);
  const hook = readFileSync(join(BIN, "hooks", "auto-approve-data.mjs"), "utf8");
  assert.match(hook, /shipyard-data rubric add --kind/);
  assert.match(hook, /shipyard-data rubric done-rule add/);
  void help;
});

test("SIGKILL of the CLI mid-mutant: the journal names the test group, and the next call stops that group before it puts the file back", { skip: process.platform === "win32" }, async () => {
  const p = project();
  let pg = null;
  try {
    const bg = p.dataBg(["mutation", "run", "--story", "S001"], { JOINC_SLOW_MS: "20000" });
    const jp = join(p.mdir, "S001.journal.json");
    const t0 = Date.now();
    let j = null;
    while (Date.now() - t0 < 60000) {
      try { j = JSON.parse(readFileSync(jp, "utf8")); } catch { j = null; }
      if (j?.pgid) break;
      await sleep(100);
    }
    assert.ok(j?.pgid, `the journal names the test group: ${JSON.stringify(j)}`);
    pg = j.pgid;
    assert.ok(engine.groupOfRun(pg, j.run_name), "the group is that run");
    process.kill(bg.pid, "SIGKILL");
    await new Promise((r) => bg.on("exit", r));
    assert.ok(alive(pg), "the orphaned group still runs after the CLI is gone");
    assert.notDeepEqual(p.file(), Buffer.from(CALC), "the mutant is still in the file");
    const r = p.data(["mutation", "restore"]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /stopped the test group/);
    assert.equal(alive(pg), false);
    assert.deepEqual(p.file(), Buffer.from(CALC));
    assert.equal(existsSync(jp), false);
  } finally {
    if (pg) { try { process.kill(-pg, "SIGKILL"); } catch { /* gone */ } }
    p.cleanup();
  }
});

test("a recheck that stops at the box resumes on the same head: no second baseline, no survivor run twice", () => {
  const p = project();
  try {
    // a pass with three survivors: the test checks nothing
    writeFileSync(join(p.repo, "test/calc.test.mjs"), "const ms = Number(process.env.JOINC_SLOW_MS || 0); if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);\nconsole.log('ok 1 - nothing');\n");
    p.git("add", "-A"); p.git("commit", "-q", "-m", "P002 weak tests");
    const r0 = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r0.code, 0, r0.out + r0.err);
    const surv = record.unresolved(p.result()).length;
    assert.ok(surv >= 2, `survivors to recheck: ${surv}`);
    const env = { SHIPYARD_MUTATION_BOX_MS: "4000", JOINC_SLOW_MS: "1500" };
    const before = p.result().runs;
    let stops = 0, last = null, code = null;
    for (let i = 0; i < 15; i++) {
      const r = p.data(["mutation", "recheck", "--story", "S001"], env);
      code = r.code;
      assert.ok([0, 75].includes(r.code), r.out + r.err);
      last = p.result();
      if (r.code === 75) { stops++; assert.equal(last.not_run?.count >= 1, true); }
      else break;
    }
    assert.equal(code, 0);
    assert.ok(stops >= 1, "the small box stopped at least one call");
    assert.equal(last.recheck.n, 1, "one recheck round across the calls");
    assert.equal(last.runs, before + 1 + surv, "one baseline and each survivor once");
    assert.equal(last.recheck.open, false);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- end to end: the confirm path, CLI only

/** A reviewer return in the code reviewer's shape (as fixG_fixture's RET). */
const RETURN = (read, findings = [], extra = []) => [findings.length ? "STATUS: FINDINGS" : "STATUS: CLEAN", `FINDINGS: ${findings.length}`, `READ: ${read.join(", ") || "none"}`, "NOT_READ: none", ...extra, "-----",
  ...findings.flatMap(([tag, file, line, what, more = []]) => [`${tag} ${what}`, `  file: ${file}:${line}`, ...more])].join("\n") + "\n";

/** The e2e project: weak tests (the low and small checks missing), so the pass leaves a survivor; review after green on the owner's word. */
function e2eProject() {
  const p = project({ budget: 6 });
  writeFileSync(join(p.repo, "test/calc.test.mjs"), TEST.replace("check('four is low', size(4) === 'low');\n", "").replace("check('one is small', size(1) === 'small');\n", ""));
  p.git("add", "-A"); p.git("commit", "-q", "-m", "P002 tests, two checks short");
  const ok = (r, what) => { assert.equal(r.code, 0, `${what}: ${r.out}${r.err}`); return r; };
  ok(p.data(["milestone", "accept", "--answer", "the owner ran the suite by hand"]), "green on the owner's word");
  const settled = () => storySettled(p.events(), "S001", "sprint-001").settled;
  const ret = (name, text) => { const f = join(p.base, name); writeFileSync(f, text); return f; };
  const steps = () => p.events().filter((e) => e.type === "patch_step_created").map((e) => e.step);
  return { p, ok, settled, ret, steps };
}

test("e2e 1: two defects, a tidy finding and a survivor → fix steps → forged head and open step confirm nothing → fixes land, recheck kills → the confirming round settles", () => {
  const { p, ok, settled, ret, steps } = e2eProject();
  try {
    const run = ok(p.data(["mutation", "run", "--story", "S001"]), "mutation run");
    const surv = record.unresolved(p.result());
    assert.ok(surv.length >= 1, `a survivor: ${run.out}`);
    // round 1: two defects and one tidy finding from the reviewer, plus the survivor(s) from the record
    const r1 = ret("r1.md", RETURN(["src/calc.mjs", "test/calc.test.mjs"], [
      ["[bugs][confidence:90]", "src/calc.mjs", 2, "big is off by one", ["  kind: defect"]],
      ["[silent-failures][confidence:85]", "src/calc.mjs", 4, "a negative size is not refused", ["  kind: defect"]],
      ["[patterns][confidence:80]", "src/calc.mjs", 1, "name the limits", ["  kind: tidy"]],
    ]));
    let r = ok(p.data(["story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", r1]), "round 1");
    assert.match(r.out, new RegExp(`${2 + surv.length} defect, 1 tidy`));
    ok(p.data(["story-review", "disposition", "S001", "--via", "patch_steps"]), "disposition");
    const fx = join(p.base, "fixes.json");
    ok(p.data(["story-review", "fixes", "S001", "--probe", "node test/calc.test.mjs", "--out", fx]), "fixes");
    const plan = JSON.parse(readFileSync(fx, "utf8")).fixes;
    assert.equal(plan.filter((x) => x.tidy).length, 1, "one tidy step");
    assert.ok(plan.some((x) => surv.every((m) => x.finding.split(",").includes(m.id))), "the survivor's fix step names its mutant");
    ok(p.data(["sprint", "fix-step", "add", "--input", fx]), "fix-step add");
    const ids = steps();
    assert.equal(ids.length, plan.length);
    assert.equal(settled(), false);
    // a round on a head that does not exist confirms nothing
    r = ok(p.data(["story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", "abcdef1234567", "--returns", ret("r2.md", RETURN(["src/calc.mjs"]))]), "forged head");
    assert.equal(settled(), false, "a forged head settles nothing");
    // the code fixes land; the survivor's test fix lands; one step (the tidy one) is still open
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("export function size(n) {", "export function size(n) {\n  if (n < 0) throw new Error('negative');"));
    p.git("add", "-A"); p.git("commit", "-q", "-m", `fix(${ids[0]}): review round 1`);
    writeFileSync(join(p.repo, "test/calc.test.mjs"), TEST);
    p.git("add", "-A"); p.git("commit", "-q", "-m", `fix(${ids.slice(1, -1).join(",") || ids[0]}): survivor test`);
    for (const id of ids.slice(0, -1)) {
      ok(p.data(["step", "set-status", id, "in-progress"]), `${id} in progress`);
      ok(p.data(["step", "set-status", id, "done"]), `${id} done`);
    }
    const head1 = p.git("rev-parse", "HEAD").stdout.trim();
    ok(p.data(["mutation", "recheck", "--story", "S001"]), "recheck");
    assert.equal(record.unresolved(p.result()).length, 0, "the recheck killed the survivor");
    r = ok(p.data(["story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", head1, "--returns", ret("r3.md", RETURN(["src/calc.mjs", "test/calc.test.mjs"]))]), "round with a step open");
    assert.match(r.err, /still open/);
    assert.equal(settled(), false, "a round while a fix step is open confirms nothing");
    // the tidy step lands: the confirming round on the new head settles
    writeFileSync(join(p.repo, "src/calc.mjs"), readFileSync(join(p.repo, "src/calc.mjs"), "utf8") + "// limits: 2, 5, 10\n");
    p.git("add", "-A"); p.git("commit", "-q", "-m", `fix(${ids[ids.length - 1]}): tidy`);
    ok(p.data(["step", "set-status", ids[ids.length - 1], "in-progress"]), "tidy in progress");
    ok(p.data(["step", "set-status", ids[ids.length - 1], "done"]), "tidy done");
    r = ok(p.data(["story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", ret("r4.md", RETURN(["src/calc.mjs", "test/calc.test.mjs"]))]), "confirming round");
    assert.match(r.out, /confirms the fix: settled/, r.out + r.err);
    assert.equal(settled(), true);
  } finally { p.cleanup(); }
});

test("e2e 2: a finding that was wrong: NOT_REPRODUCED in the approving round, then no_change settles, and the pack lists the decision", () => {
  const { p, ok, settled, ret } = e2eProject();
  try {
    writeFileSync(join(p.repo, "test/calc.test.mjs"), TEST);
    p.git("add", "-A"); p.git("commit", "-q", "-m", "P002 tests, whole");
    ok(p.data(["mutation", "run", "--story", "S001"]), "mutation run");
    assert.equal(record.unresolved(p.result()).length, 0);
    ok(p.data(["story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", ret("r1.md", RETURN(["src/calc.mjs", "test/calc.test.mjs"], [["[bugs][confidence:80]", "src/calc.mjs", 3, "mid is off by one", ["  kind: defect"]]]))]), "round 1");
    ok(p.data(["story-review", "disposition", "S001", "--via", "patch_steps"]), "disposition");
    const r = ok(p.data(["story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", ret("r2.md", RETURN(["src/calc.mjs"], [], ["NOT_REPRODUCED: S001-r1-1"]))]), "round 2");
    assert.match(r.out, /confirms nothing/);
    assert.equal(settled(), false);
    const nc = ok(p.data(["story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1", "--reason", "ten is mid by the spec, the finding read the old table"]), "no_change");
    assert.match(nc.out, /settled/);
    assert.equal(settled(), true);
    const ev = p.events().filter((e) => e.type === "execute_decision" && e.subject === "story_review_no_change");
    assert.equal(ev.length, 1);
    const pack = p.data(["review-pack", "--json"]);
    assert.match(pack.out, /S001-r1-1 closed with no change/, pack.out.slice(0, 400) + pack.err);
  } finally { p.cleanup(); }
});

test("e2e 3: --via accepted needs the owner's words: without --answer exit 2 and nothing recorded; with it the story settles", () => {
  const { p, ok, settled, ret } = e2eProject();
  try {
    ok(p.data(["mutation", "run", "--story", "S001"]), "mutation run");
    assert.ok(record.unresolved(p.result()).length >= 1);
    ok(p.data(["story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", ret("r1.md", RETURN(["src/calc.mjs", "test/calc.test.mjs"]))]), "round 1");
    const before = p.events().length;
    const no = p.data(["story-review", "disposition", "S001", "--via", "accepted"]);
    assert.equal(no.code, 2, no.out + no.err);
    assert.equal(p.events().length, before, "nothing recorded");
    assert.equal(settled(), false);
    ok(p.data(["story-review", "disposition", "S001", "--via", "accepted", "--answer", "the survivor is a log line, keep it"]), "accepted with the owner's words");
    assert.equal(settled(), true);
    const d = p.events().filter((e) => e.type === "story_review_dispositioned").pop();
    assert.equal(d.answer, "the survivor is a log line, keep it");
  } finally { p.cleanup(); }
});

test("e2e 4: review data written by 4.1.1 (a story settled by a patch_steps disposition, one approved) still reads as settled", () => {
  // tests/lib/joinC-review-4.1.1.json was written by the 4.1.1 CLI (release 78322df, run once from a
  // temporary worktree against a temp repository and data folder; paths scrubbed). See its made_by.
  const old = JSON.parse(readFileSync(join(ROOT, "tests", "lib", "joinC-review-4.1.1.json"), "utf8"));
  const f = fixture();
  try {
    for (const e of old.events) appendFileSync(join(f.d, ".shipyard-events.jsonl"), JSON.stringify(e) + "\n");
    writeFileSync(join(f.d, "sprints/current/.story-reviews.json"), JSON.stringify(old.ledger, null, 2));
    assert.equal(storySettled(f.events(), "S001", "sprint-001").settled, true, "patch_steps without the confirm marker settles, as in 4.1.1");
    assert.equal(storySettled(f.events(), "S002", "sprint-001").settled, true);
    const r = f.cli("story-review", "check");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /S001: .*review changes \(settled\)/);
    assert.match(r.stdout, /S002: .*review approve \(settled\)/);
    const rounds = f.cli("story-review", "rounds", "S001", "--json");
    assert.equal(rounds.status, 0, rounds.stderr);
    assert.equal(JSON.parse(rounds.stdout).rounds.length, 1, "a ledger entry with no rounds array is round 1");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
