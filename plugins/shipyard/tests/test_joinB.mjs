/**
 * The join of round B (plan side: contract review, wiring, mutation; review
 * side: tidy batched, tester, done list, rule proposals) with round A and with
 * each other: the places where one part reads what another writes, and the
 * weak spots both implementers named. Run: node --test tests/test_joinB.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixture, RET } from "./test_reviewB_fixture.mjs";
import { findingClass } from "../bin/review-rounds.mjs";
import { classifyRun } from "../bin/mutation.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BIN = join(ROOT, "bin");
const CLI = join(BIN, "shipyard-data.mjs");
const read = (p) => readFileSync(p, "utf8");
const withF = async (o, fn) => { const f = fixture(o); try { await fn(f); } finally { f.cleanup(); } };

// ---------------------------------------------------------------- wiring ticks

test("a return's wiring= is read by number like endings=; a number left out is open, and rubric open lists it", () => withF({}, (f) => {
  const p = join(f.d, "spec/steps/P001-x.md");
  writeFileSync(p, read(p).replace("created:", 'wiring: ["the app entry builds the cart screen", "the pay screen passes total in cents", "config ships the tax table"]\ncreated:'));
  let r = f.cli("task-return", "P001", "status=COMPLETE", `commit=${f.p1}`, "probe-exit=0", "rubric=rb-code-placement:ok", "wiring=1:handled,2:open:no caller passes it yet");
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(read(join(f.d, "sprints/current/.subagent-returns/P001.json")));
  assert.deepEqual(a.wiring.map((x) => [x.id, x.state]), [["1", "handled"], ["2", "open"], ["3", "open"]]);
  assert.equal(a.wiring[1].reason, "no caller passes it yet");
  r = f.cli("rubric", "open", "P001");
  assert.equal(r.status, 3, r.stdout);
  assert.match(r.stdout, /wiring 2: no caller passes it yet/);
  assert.match(r.stdout, /wiring 3: not named in the return/);
  // no wiring= at all on a step that lists wiring: not stated, a warning only
  r = f.cli("task-return", "P001", "status=COMPLETE", `commit=${f.p1}`, "probe-exit=0", "rubric=rb-code-placement:ok");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(read(join(f.d, "sprints/current/.subagent-returns/P001.json"))).wiring, "not stated");
}));

// ---------------------------------------------------------------- fix-step add: a dependency on an earlier fix of the same input

test("fix-step add --input: a fix may depend on an earlier fix of the same file (#1); self and forward references are refused", () => withF({}, (f) => {
  const fx = (fixes) => { const p = join(f.base, `fx-${Math.random().toString(36).slice(2)}.json`); writeFileSync(p, JSON.stringify({ fixes })); return p; };
  const one = { story: "S001", title: "defect", from: "review", touches: ["src/cart.ts"], probe: "npm test -- cart" };
  let r = f.cli("sprint", "fix-step", "add", "--input", fx([one, { ...one, title: "second", touches: ["src/pay.ts"], depends: ["#3"] }]));
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /#3.*earlier fix of this input/);
  r = f.cli("sprint", "fix-step", "add", "--input", fx([{ ...one, depends: ["#1"] }]));
  assert.equal(r.status, 3, r.stdout + r.stderr);
  r = f.cli("sprint", "fix-step", "add", "--input", fx([one, { ...one, title: "tidy after", touches: ["src/pay.ts"], depends: ["#1"] }]), "--json");
  assert.equal(r.status, 0, r.stderr);
  const steps = JSON.parse(r.stdout).steps;
  assert.ok(steps[1].wave > steps[0].wave, "the dependent fix lands in a later wave");
  const file = readdirSync(join(f.d, "spec/steps")).find((n) => n.startsWith(steps[1].id));
  assert.match(read(join(f.d, "spec/steps", file)), new RegExp(`dependencies: \\[["']?${steps[0].id}["']?\\]`));
}));

// ---------------------------------------------------------------- config

test("config: mutants_per_story, batch_tidy and done_rules are read in config-read, named in the template, and settable", async () => withF({}, async (f) => {
  const cr = await import("../bin/config-read.mjs");
  assert.equal(cr.readMutantsPerStory(f.d), 0, "off by default (fixE)");
  assert.equal(cr.readBatchTidy(f.d), true);
  assert.equal(cr.readDoneRules(f.d), null);
  for (const [k, v] of [["mutants-per-story", "2"], ["batch-tidy", "false"], ["done-rules", "docs/done.md"]]) {
    const r = f.cli("config", "set", k, v);
    assert.equal(r.status, 0, `${k}: ${r.stderr}`);
  }
  assert.equal(cr.readMutantsPerStory(f.d), 2);
  assert.equal(cr.readBatchTidy(f.d), false);
  assert.equal(cr.readDoneRules(f.d), "docs/done.md");
  assert.equal(f.cli("config", "set", "mutants-per-story", "lots").status !== 0, true);
  const tpl = read(join(ROOT, "project-files/templates/config.md"));
  for (const k of ["mutants_per_story: 0", "batch_tidy: true", "done_rules:"]) assert.ok(tpl.includes(k), k);
}));

test("the step template names `wiring:` beside `endings:`", () => {
  assert.match(read(join(ROOT, "project-files/templates/step.md")), /^# wiring: \[\]\s+#/m);
});

// ---------------------------------------------------------------- the write hook

test("the write hook refuses a model write of <data>/rubric.md and <data>/done.md; the same name deeper is not guarded", () => {
  const base = mkdtempSync(join(tmpdir(), "joinB-hook-"));
  try {
    const d = join(base, "data");
    mkdirSync(join(d, "spec"), { recursive: true });
    const hook = (file) => {
      const r = spawnSync("node", [join(BIN, "hook-runner.mjs"), "auto-approve-data"], { input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: file, content: "x" } }), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: d } });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
    };
    for (const name of ["rubric.md", "done.md"]) {
      const out = hook(join(d, name));
      assert.equal(out?.permissionDecision, "deny", name);
      assert.match(out.permissionDecisionReason, /rubric accept/);
    }
    assert.notEqual(hook(join(d, "spec", "done.md"))?.permissionDecision, "deny");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- the contract review return

test("contract review: the spec reviewer's plan-scope return records its gaps; a BLOCKED or empty return is a round that read nothing", () => withF({}, (f) => {
  const save = (t) => f.ret(`c-${Math.random().toString(36).slice(2)}.md`, t);
  const body = read(join(ROOT, "agents/shipyard-spec-reviewer.md"));
  // the agent's own plan-scope example, as it would come back
  const shape = body.slice(body.indexOf("# Required Return Shape"));
  const ex = /STATUS: PLAN[\s\S]*?NONE[^\n]*\n/.exec(shape);
  assert.ok(ex, "the spec reviewer's return shape has a plan block");
  const ret = ex[0].replace(/\(.*?\)/g, "").replace(/<[^>]*>/g, "x").replace(/STORY: x/g, "STORY: S001");
  let r = f.cli("sprint", "contract-review", "record", "--story", "S001", "--returns", save(ret));
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /not read as a gap/, "every line of the agent's own shape is understood");
  r = f.cli("sprint", "contract-review", "record", "--story", "S001", "--returns", save("STATUS: BLOCKED\nREASON: no plan file\n"));
  assert.equal(r.status, 0, r.stderr);
  let rec = JSON.parse(read(join(f.d, "sprints/current/contract-review/S001.json")));
  assert.equal(rec.rounds.at(-1).unread, true, "a BLOCKED return read nothing");
  r = f.cli("sprint", "contract-review", "record", "--story", "S001", "--returns", save(""));
  rec = JSON.parse(read(join(f.d, "sprints/current/contract-review/S001.json")));
  assert.equal(rec.rounds.at(-1).unread, true, "an empty return read nothing");
  // the agent body: plan scope needs no refs, and it says so before the BLOCKED rule bites
  assert.match(body, /Scope: plan/);
  assert.match(body, /With `Scope: plan` no base or head ref is needed/);
}));

// ---------------------------------------------------------------- the finding class

test("findingClass: a finding about a test that cannot fail is a defect even when the reviewer wrote kind: tidy", () => {
  for (const summary of ["this test can never fail: it asserts on the list it built", "the assertion always passes", "test asserts nothing about the total", "mutation survivor M1: the tests stay green"]) {
    assert.equal(findingClass({ summary, kind: "tidy", concern: "patterns" }), "defect", summary);
  }
  assert.equal(findingClass({ summary: "rename the helper to match the file", kind: "tidy", concern: "patterns" }), "tidy");
  assert.equal(findingClass({ summary: "x", kind: "tidy", class: "vacuous-assertion" }), "defect");
});

// ---------------------------------------------------------------- one call for defects and the tidy step; never a tidy step alone

const roundWith = (f, findings) => {
  const r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret(`r1-${Math.random().toString(36).slice(2)}.md`, RET(findings)));
  assert.equal(r.status, 0, r.stderr);
};

test("story-review fixes writes the defect steps and ONE tidy step that depends on them, in one file that fix-step add takes in one call", () => withF({}, (f) => {
  roundWith(f, [["bugs", "src/cart.ts", 3, "total off by one"], ["patterns", "src/cart.ts", 5, "rename x", "tidy"], ["patterns", "src/pay.ts", 7, "comment cites the wrong id", "tidy"]]);
  const out = join(f.base, "fx.json");
  let r = f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out);
  assert.equal(r.status, 0, r.stderr);
  const fixes = JSON.parse(read(out)).fixes;
  assert.equal(fixes.length, 2);
  assert.equal(fixes[1].tidy, true);
  assert.deepEqual(fixes[1].depends, ["#1"]);
  r = f.cli("sprint", "fix-step", "add", "--input", out, "--json");
  assert.equal(r.status, 0, r.stderr);
  const [d1, t1] = JSON.parse(r.stdout).steps;
  const tidyFile = readdirSync(join(f.d, "spec/steps")).find((n) => n.startsWith(t1.id));
  assert.match(read(join(f.d, "spec/steps", tidyFile)), new RegExp(`dependencies: \\[["']?${d1.id}`));
  // the two-call form still answers: the tidy findings are in a step already
  r = f.cli("story-review", "fixes", "S001", "--tidy", "--probe", "npm test -- cart", "--out", join(f.base, "fx2.json"));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /in step .* already/);
}));

test("fix-step add refuses a tidy step while a defect of the story's round has no step (a hand-cut file); nothing is written", () => withF({}, (f) => {
  roundWith(f, [["bugs", "src/cart.ts", 3, "total off by one"], ["patterns", "src/cart.ts", 5, "rename x", "tidy"]]);
  const out = join(f.base, "fx.json");
  assert.equal(f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out).status, 0);
  const { fixes } = JSON.parse(read(out));
  const tidyOnly = join(f.base, "tidy-only.json");
  writeFileSync(tidyOnly, JSON.stringify({ fixes: [{ ...fixes[1], depends: [] }] }));
  const before = readdirSync(join(f.d, "spec/steps")).length;
  const r = f.cli("sprint", "fix-step", "add", "--input", tidyOnly);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /S001-r1-1 has no fix step/);
  assert.equal(readdirSync(join(f.d, "spec/steps")).length, before);
}));

// ---------------------------------------------------------------- the done list in a project folder below the repository root

test("done list: a project folder that is not the repository root; an absent: rule with a planted hit fails, a glob from the project folder matches", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "joinB-sub-")));
  try {
    const repo = join(base, "repo"), app = join(repo, "app"), d = join(base, "data");
    const g = (...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" }).trim();
    mkdirSync(join(app, "src"), { recursive: true });
    writeFileSync(join(repo, "README.md"), "x\n");
    g("init", "-q"); g("add", "-A"); g("commit", "-q", "-m", "init");
    const b0 = g("rev-parse", "HEAD");
    writeFileSync(join(app, "src", "cart.ts"), "export const a = 1;\nconsole.log('debug');\n");
    writeFileSync(join(app, "CHANGELOG.md"), "- cart\n");
    g("add", "-A"); g("commit", "-q", "-m", "feat(P001): cart");
    const p1 = g("rev-parse", "HEAD");
    for (const s of ["spec/stories", "spec/steps", "sprints/current"]) mkdirSync(join(d, s), { recursive: true });
    writeFileSync(join(d, ".project-root"), app + "\n");
    writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\n---\n");
    writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: in-progress\nbase_sha: ${b0}\nstories: [S001]\nstarted_at: 2026-12-01T10:00:00Z\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001]\n`);
    writeFileSync(join(d, "spec/steps/P001-x.md"), '---\nid: "P001"\ntitle: "s"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\ntouches: ["src/cart.ts"]\ncreated: 2026-12-01\n---\n');
    writeFileSync(join(d, "spec/stories/S001-cart.md"), "---\nid: S001\ntitle: \"cart\"\ntype: story\nstatus: in-progress\nsteps: [P001]\n---\n\n## Definition of Done\n\n- no debug output `absent:console\\.log`\n- a changelog line `exists:CHANGELOG.md`\n- a changelog under src is not there `exists:src/CHANGELOG.md`\n");
    appendFileSync(join(d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", type: "task_commit_anchored", task: "P001", sha: p1 }) + "\n");
    const r = spawnSync(process.execPath, [CLI, "story-review", "done-list", "S001", "--json", "--data-dir", d], { encoding: "utf8", cwd: app });
    assert.equal(r.status, 0, r.stderr);
    const rows = JSON.parse(r.stdout).rules;
    assert.deepEqual(rows.map((x) => x.state), ["fail", "pass", "fail"]);
    assert.match(rows[0].detail, /cart\.ts:2/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- mutation: compile failures, restore, in-place builders

test("classifyRun: a compile failure or a suite that could not run is not a mutant; only a failed test kills", () => {
  const syntax = spawnSync(process.execPath, ["--input-type=module", "-e", "export function f( {"], { encoding: "utf8" });
  assert.notEqual(syntax.status, 0);
  assert.equal(classifyRun(1, syntax.stdout + syntax.stderr), "not_a_mutant");
  assert.equal(classifyRun(1, "FAIL src/a.test.ts\n  ● Test suite failed to run\n\n    SyntaxError: x\n\nTest Suites: 1 failed, 1 total\nTests:       0 total\n"), "not_a_mutant");
  assert.equal(classifyRun(1, "> Task :app:compileDebugKotlin FAILED\ne: file.kt:3:5 Unresolved reference: x\n\nFAILURE: Build failed with an exception.\nBUILD FAILED in 3s\n"), "not_a_mutant");
  assert.equal(classifyRun(1, "error[E0425]: cannot find value `x` in this scope\nerror: could not compile `app` due to previous error\n"), "not_a_mutant");
  assert.equal(classifyRun(1, "> Task :app:testDebugUnitTest FAILED\n\nCalcTest > big FAILED\n    java.lang.AssertionError\n\n2 tests completed, 1 failed\nBUILD FAILED in 3s\n"), "killed");
  assert.equal(classifyRun(1, "not ok 1 - eleven is big\n# tests 2\n# pass 1\n# fail 1\n"), "killed");
  assert.equal(classifyRun(0, "ok 1\n"), "survived");
});

const CALC = ["export function size(n) {", "  if (n > 10) return 'big';", "  return 'small';", "}", ""].join("\n");
const CALC_TEST = [
  "import { size } from '../src/calc.mjs';",
  "let bad = 0;",
  "const check = (name, ok) => { console.log(`${ok ? 'ok' : 'not ok'} 1 - ${name}`); if (!ok) bad++; };",
  "check('eleven is big', size(11) === 'big');",
  "process.exitCode = bad ? 1 : 0;",
  "",
].join("\n");

/** A tiny real project whose test misses the boundary (ten is never checked): `n > 10` → `n >= 10` survives. */
export function tinyProject({ budget = 1, probe = "node test/calc.test.mjs", config = "" } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "joinB-mut-")));
  const repo = join(base, "repo"), pd = join(base, "pd");
  for (const p of [repo, pd, join(repo, "src"), join(repo, "test")]) mkdirSync(p, { recursive: true });
  const git = (...a) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" });
  writeFileSync(join(repo, "README.md"), "x\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(repo, "src", "calc.mjs"), CALC);
  git("add", "-A"); git("commit", "-q", "-m", "feat(P001): calc");
  const unitSha = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(repo, "test", "calc.test.mjs"), CALC_TEST);
  git("add", "-A"); git("commit", "-q", "-m", "test(P002): calc");
  const testSha = git("rev-parse", "HEAD").stdout.trim();
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "joinB" };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES"]) delete env[k];
  mkdirSync(env.TMPDIR, { recursive: true });
  const d = spawnSync(process.execPath, ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), ["---", "config_version: 5", "execution:", "  build_gate: false", "  max_patch_tasks: 20", `  mutants_per_story: ${budget}`, config, "---", ""].filter((l) => l !== "").join("\n") + "\n");
  writeFileSync(join(d, "spec/stories/S001-calc.md"), `---\nid: S001\ntitle: "calc"\ntype: story\nstatus: in-progress\nstory_points: 2\nsteps: [P001, P002]\nuser_flow_probe:\n  kind: auto\n  command: ${probe}\n---\n`);
  writeFileSync(join(d, "spec/steps/P001-calc.md"), '---\nid: "P001"\ntitle: "calc"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\ndependencies: []\nproved_by: ["AC-1"]\ntouches: ["src/calc.mjs"]\nacceptance_probe: "node test/calc.test.mjs"\ncreated: 2026-12-01\n---\n');
  writeFileSync(join(d, "spec/steps/P002-calc.md"), '---\nid: "P002"\ntitle: "calc tests"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\ndependencies: ["P001"]\nproves: ["AC-1"]\ntouches: ["test/calc.test.mjs"]\nacceptance_probe: "node test/calc.test.mjs"\ncreated: 2026-12-01\n---\n');
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: in-progress\nbase_sha: ${baseSha}\nstarted_at: 2026-12-10T08:00:00Z\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001]\n\n### Wave 2\nTasks: [P002]\n`);
  const ev = (o) => appendFileSync(join(d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", ...o }) + "\n");
  ev({ type: "sprint_started" });
  ev({ type: "task_commit_anchored", task: "P001", sha: unitSha });
  ev({ type: "task_commit_anchored", task: "P002", sha: testSha });
  const data = (...a) => { const r = spawnSync(process.execPath, [CLI, ...a, "--data-dir", d], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  const result = () => JSON.parse(read(join(d, "sprints/current/mutation/S001.json")));
  return { base, repo, d, env, git, data, ev, result, baseSha, unitSha, testSha, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("mutation: a pass stopped mid-mutant leaves its journal; `mutation restore` or the next run puts the file back while it still holds the mutant; show writes nothing (fixM)", () => {
  const p = tinyProject();
  try {
    const journal = (story) => join(p.d, "sprints/current/mutation", `${story}.journal.json`);
    const mutant = CALC.replace("n > 10", "n >= 10");
    const plant = (story) => {
      mkdirSync(dirname(journal(story)), { recursive: true });
      writeFileSync(join(p.repo, "src/calc.mjs"), mutant);
      writeFileSync(journal(story), JSON.stringify({ v: 2, pid: 999999, host: hostname(), repo: p.repo, file: "src/calc.mjs", original_b64: Buffer.from(CALC).toString("base64"), mutated_sha256: createHash("sha256").update(mutant).digest("hex"), mutant: "M1" }));
    };
    // another story's journal: a `show` of S001 names it and writes nothing
    plant("S002");
    let r = p.data("mutation", "show", "--story", "S001");
    assert.equal(r.code, 0, r.err);
    assert.equal(read(join(p.repo, "src/calc.mjs")), mutant);
    assert.ok(existsSync(journal("S002")));
    assert.match(r.err, /mutation restore/);
    // the verb of its own
    r = p.data("mutation", "restore");
    assert.equal(r.code, 0, r.err);
    assert.equal(read(join(p.repo, "src/calc.mjs")), CALC);
    assert.match(r.out, /restored 1 file/);
    assert.match(p.data("mutation", "restore").out, /nothing to restore/);
    // a journal that does not parse is left for the person, and said
    writeFileSync(journal("S003"), "{ not json");
    r = p.data("mutation", "restore");
    assert.equal(r.code, 3, r.out);
    assert.match(r.err, /S003\.journal\.json cannot be read/);
  } finally { p.cleanup(); }
});

test("mutation: a killed run (SIGKILL mid-mutant) leaves the file mutated; the next run restores it before anything else", { timeout: 60000 }, () => {
  // the probe of this project sleeps long enough for the kill; it ends by itself after 20 s at most
  const p = tinyProject({ probe: "node test/slow.mjs" });
  try {
    writeFileSync(join(p.repo, "test", "slow.mjs"), "setTimeout(() => process.exit(0), Number(process.env.JOINB_SLOW_MS || 0));\n");
    p.git("add", "-A"); p.git("commit", "-q", "-m", "test(P002): slow");
    // baseline green, then the mutant's run is killed
    const child = spawnSync(process.execPath, ["-e", `
      const { spawn } = require("node:child_process");
      const c = spawn(process.execPath, [${JSON.stringify(CLI)}, "mutation", "run", "--story", "S001", "--data-dir", ${JSON.stringify(p.d)}], { cwd: ${JSON.stringify(p.repo)}, env: { ...process.env, JOINB_SLOW_MS: "3000" }, stdio: "ignore" });
      const fs = require("node:fs");
      const j = ${JSON.stringify(join(p.d, "sprints/current/mutation/S001.journal.json"))};
      const f = ${JSON.stringify(join(p.repo, "src/calc.mjs"))}, orig = fs.readFileSync(f, "utf8");
      // the journal is written before the edit: kill only once the file holds the mutant
      const t = setInterval(() => { if (fs.existsSync(j) && fs.readFileSync(f, "utf8") !== orig) { c.kill("SIGKILL"); clearInterval(t); } }, 5);
      c.on("exit", () => { clearInterval(t); process.exit(0); });
      setTimeout(() => { c.kill("SIGKILL"); }, 30000);
    `], { env: { ...p.env }, encoding: "utf8", timeout: 45000 });
    assert.equal(child.status, 0, child.stderr);
    const j = join(p.d, "sprints/current/mutation/S001.journal.json");
    assert.ok(existsSync(j), "killed between the edit and the restore: the journal is left");
    assert.notEqual(read(join(p.repo, "src/calc.mjs")), CALC);
    // show writes nothing; restore puts it back (the writer is gone, the file still holds the mutant)
    assert.equal(p.data("mutation", "show", "--story", "S001").code, 0);
    assert.notEqual(read(join(p.repo, "src/calc.mjs")), CALC);
    const r = p.data("mutation", "restore");
    assert.equal(r.code, 0, r.err);
    assert.equal(read(join(p.repo, "src/calc.mjs")), CALC);
    assert.ok(!existsSync(j));
  } finally { p.cleanup(); }
});

test("mutation run refuses while builders work in place (isolation none, a live builder in the ledger), naming why", () => {
  const p = tinyProject();
  try {
    writeFileSync(join(p.d, ".readiness-left.json"), JSON.stringify({ isolation: "none", resolved_at: new Date().toISOString(), by: "resolve-isolation" }) + "\n");
    p.ev({ type: "agent_spawned", agent: "builder-P007", step: "P007" });
    let r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /builder-P007/);
    assert.match(r.err, /in the project's checkout/);
    assert.equal(read(join(p.repo, "src/calc.mjs")), CALC);
    // the builder stopped: it runs
    p.ev({ type: "agent_stopped", agent: "builder-P007", reason: "done" });
    r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    // builders in worktrees do not stop it
    p.ev({ type: "agent_spawned", agent: "builder-P008", step: "P008" });
    writeFileSync(join(p.d, ".readiness-left.json"), JSON.stringify({ isolation: "worktree", resolved_at: new Date().toISOString(), by: "resolve-isolation" }) + "\n");
    r = p.data("mutation", "recheck", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- the mutation record in the story review

test("a survivor is a round-1 finding of class defect on the story's test file; files and the pack print the mutation line", { timeout: 60000 }, async () => {
  const p = tinyProject({ budget: 2 });
  try {
    const code = ["export const seen = [];", "export function size(n) {", "  seen.push(n);", "  if (n > 10) return 'big';", "  return 'small';", "}", ""].join("\n");
    writeFileSync(join(p.repo, "src/calc.mjs"), code);
    p.git("add", "-A"); p.git("commit", "-q", "-m", "feat(P001): remember each size");
    p.ev({ type: "task_commit_anchored", task: "P001", sha: p.git("rev-parse", "HEAD").stdout.trim() });
    p.ev({ type: "milestone_green_accepted", reason: "the owner: tests ran green on the build host" });
    let r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.result().survivors, 1, r.out);
    r = p.data("story-review", "files", "S001");
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^Mutation: mutation: 2 of 2 mutants run, 1 survived, 1 killed/m);
    r = p.data("story-review", "record", "S001", "--verdict", "changes", "--code", "CLEAN", "--head", p.git("rev-parse", "HEAD").stdout.trim());
    assert.equal(r.code, 0, r.out + r.err);
    const ledger = JSON.parse(read(join(p.d, "sprints/current/.story-reviews.json")));
    const f = ledger.stories.S001.rounds[0].findings_list.find((x) => x.concern === "mutation");
    assert.ok(f, "the survivor is a finding of round 1");
    assert.equal(f.finding_class, "defect");
    assert.equal(f.file, "test/calc.test.mjs");
    assert.match(f.summary, /src\/calc\.mjs:3/);
    const { buildReviewPack, renderReviewDocument } = await import("../bin/review-pack.mjs");
    assert.match(renderReviewDocument(buildReviewPack(p.d, {})), /S001: mutation: 2 of 2 mutants run, 1 survived/);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- one walk across both rounds

test("end to end: contract review → plan gate → returns with ticks → done list → mutation → round 1 → defect and tidy steps → confirming rounds → pack → rubric accept", { timeout: 120000 }, async () => {
  const { planGateProblems } = await import("../bin/plan-score.mjs");
  await import("../bin/coverage.mjs"); // registers the contract, endings and wiring checks with the plan gate
  const { buildReviewPack, renderReviewDocument, renderReviewPack } = await import("../bin/review-pack.mjs");
  const p = tinyProject({ budget: 2, config: "  probe_must_fail_first: false" });
  const head = () => p.git("rev-parse", "HEAD").stdout.trim();
  const commit = (files, msg) => { for (const [f, body] of Object.entries(files)) writeFileSync(join(p.repo, f), body); p.git("add", "-A"); p.git("commit", "-q", "-m", msg); return head(); };
  const save = (name, text) => { const f = join(p.base, name); writeFileSync(f, text); return f; };
  const stepFile = (id) => join(p.d, "spec/steps", readdirSync(join(p.d, "spec/steps")).find((n) => n.startsWith(`${id}-`)));
  const setDone = (id) => writeFileSync(stepFile(id), read(stepFile(id)).replace(/^status: .*$/m, "status: done"));
  try {
    const ENDS = ["Ask for eleven", "Ask for ten"];
    const WIRE = ["the command line entry calls size", "the caller passes n as a number"];
    writeFileSync(join(p.d, "spec/stories/S001-calc.md"), [
      "---", "id: S001", 'title: "calc"', "type: story", "status: in-progress", "story_points: 2", "steps: [P001, P002]",
      "user_flow_probe:", "  kind: auto", "  command: node test/calc.test.mjs", "---", "",
      "## Paths", "", "| Trigger | Ending | Covered by |", "|---|---|---|",
      `| ${ENDS[0]} | big is printed | @AC-1 |`, `| ${ENDS[1]} | small is printed | @AC-1 |`, "",
      "## Acceptance Criteria", "", "@AC-1 @e2e", "Scenario: size a number", "",
      "## Definition of Done", "", "- no debug output left in the code `absent:console\\.log\\('size'`", "- the help text reads well", "",
    ].join("\n"));
    writeFileSync(stepFile("P001"), read(stepFile("P001")).replace("created:", `endings: [${ENDS.map((e) => JSON.stringify(e)).join(", ")}]\nwiring: [${WIRE.map((w) => JSON.stringify(w)).join(", ")}]\ncreated:`));
    writeFileSync(stepFile("P002"), read(stepFile("P002")).replace("created:", `endings: [${ENDS.map((e) => JSON.stringify(e)).join(", ")}]\nwiring: ["the test calls size through the module entry"]\ncreated:`));
    const sprint = (extra) => writeFileSync(join(p.d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: ${extra ? "in-progress" : "planned"}\nstories: [S001]\n${extra}---\n\n## Waves\n\n### Wave 1\nTasks: [P001]\n\n### Wave 2\nTasks: [P002]\n`);
    sprint("");
    const contract = (d) => planGateProblems(d).filter((x) => x.startsWith("contract"));
    // the plan's other checks, done as a planner does them (the fixture's code exists before its plan,
    // so the probe-fails-first check is the owner's switch here: execution.probe_must_fail_first: false)
    let r = p.data("impact", "record", "--story", "S001", "--none", "a new module that nothing else calls yet");
    assert.equal(r.code, 0, r.out + r.err);

    // 1. the contract review finds one gap: the plan gate refuses
    r = p.data("sprint", "contract-review", "record", "--story", "S001", "--returns", save("c1.md", "STATUS: PLAN\nSCOPE: plan\nSTORIES: S001\nSTORY: S001\nGAP wiring: nothing reads n from the command line\n"));
    assert.equal(r.code, 0, r.err);
    assert.equal(contract(p.d).length, 1, "an open gap is a plan problem");
    r = p.data("sprint", "plan-score", "--check");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.out + r.err, /contract: S001: 1 gap/);
    // 2. the plan changes (P001's wiring names the reader), the gap is resolved, the gate passes
    writeFileSync(stepFile("P001"), read(stepFile("P001")).replace(JSON.stringify(WIRE[1]), `${JSON.stringify(WIRE[1])}, "the command line entry reads n"`));
    WIRE.push("the command line entry reads n");
    r = p.data("sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G1", "--plan", "P001: wiring now names the command line reader");
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(contract(p.d), []);
    r = p.data("sprint", "plan-score", "--check");
    assert.equal(r.code, 0, r.out + r.err);

    // build: the sprint starts; P001's code holds a debug line, P002's test misses the remembered sizes
    sprint(`base_sha: ${p.baseSha}\nstarted_at: 2026-12-10T08:00:00Z\n`);
    p.ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_1_dispatch" });
    const CODE = ["export const seen = [];", "export function size(n) {", "  seen.push(n);", "  console.log('size', n);", "  if (n > 10) return 'big';", "  return 'small';", "}", ""];
    const c1 = commit({ "src/calc.mjs": CODE.join("\n") }, "feat(P001): remember each size");
    p.ev({ type: "task_commit_anchored", task: "P001", sha: c1 });
    // 3. the returns tick the rubric, the endings and the wiring
    r = p.data("task-return", "P001", "status=COMPLETE", `commit=${c1}`, "probe-exit=0", "rubric=rb-code-placement:ok", "wiring=1:handled,2:handled,3:open:the reader is a later story");
    assert.equal(r.code, 0, r.err);
    r = p.data("task-return", "P002", "status=COMPLETE", `commit=${p.testSha}`, "probe-exit=0", "rubric=rb-tests-then-asserted:ok", `endings=${ENDS[0]}:handled,${ENDS[1]}:open:ten is not checked`, "wiring=1:handled");
    assert.equal(r.code, 0, r.err);
    r = p.data("rubric", "open", "P001");
    assert.equal(r.code, 3);
    assert.match(r.out, /wiring 3: the reader is a later story/);
    assert.match(p.data("rubric", "open", "P002").out, /ending Ask for ten: ten is not checked/);
    // 4. the done list: the absent: rule fails on the debug line; the other line is by eye
    r = p.data("story-review", "done-list", "S001", "--json");
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out).rules.map((x) => x.state), ["fail", "by eye"]);
    // the story's tests ran green (the owner's word stands in for a recorded milestone run here)
    p.ev({ type: "milestone_green_accepted", reason: "the owner: the suite ran green on the build host" });
    // 5. mutation on budget: the dropped `seen.push` survives
    r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.result().survivors, 1, r.out);
    assert.equal(read(join(p.repo, "src/calc.mjs")), CODE.join("\n"), "every mutant was put back");
    // 6. round 1: code review return (one defect, two tidy of one class) + the done rule + the survivor
    r = p.data("story-review", "files", "S001");
    assert.match(r.out, /^Mutation: mutation: 2 of 2 mutants run, 1 survived/m);
    assert.match(r.out, /^Done by eye: the help text reads well/m);
    const R1 = save("r1.md", RET([
      ["bugs", "src/calc.mjs", 5, "size of a negative number is 'small' without a check", "defect", "missing-guard"],
      ["patterns", "src/calc.mjs", 1, "comment cites the ticket, not the rule", "tidy", "comment-cites-ticket"],
      ["patterns", "test/calc.test.mjs", 1, "comment cites the ticket id", "tidy", "comment-cites-ticket"],
    ], ["src/calc.mjs", "test/calc.test.mjs"]));
    r = p.data("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "3", "--head", head(), "--returns", R1);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /3 defect, 2 tidy/);
    // 7. one file: the defect steps, then ONE tidy step that depends on them
    const fx = join(p.base, "fx1.json");
    r = p.data("story-review", "fixes", "S001", "--probe", "node test/calc.test.mjs", "--out", fx);
    assert.equal(r.code, 0, r.err);
    const fixes = JSON.parse(read(fx)).fixes;
    assert.equal(fixes.filter((x) => x.tidy).length, 1);
    assert.equal(fixes.at(-1).tidy, true);
    assert.deepEqual(fixes.at(-1).depends, fixes.slice(0, -1).map((_, i) => `#${i + 1}`));
    assert.ok(fixes.some((x) => !x.tidy && x.touches.includes("test/calc.test.mjs")), "the survivor's fix touches the test");
    r = p.data("sprint", "fix-step", "add", "--input", fx, "--json");
    assert.equal(r.code, 0, r.err);
    const made = JSON.parse(r.out).steps;
    const tidyStep = made.at(-1);
    for (const d of made.slice(0, -1)) assert.match(read(stepFile(tidyStep.id)), new RegExp(d.id));
    r = p.data("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", made.map((x) => x.id).join(","));
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.out, /no fix step yet/);
    // the fixes land: the guard, no debug line, the test checks the remembered sizes, a tidied comment that cites a ticket again
    const FIXED = ["// sizes a number", "export const seen = [];", "export function size(n) {", "  if (n < 0) throw new Error('negative');", "  seen.push(n);", "  // see TICKET-9", "  if (n > 10) return 'big';", "  return 'small';", "}", ""];
    commit({ "src/calc.mjs": FIXED.join("\n") }, `fix(${made[0].id}): guard and no debug output`);
    commit({ "test/calc.test.mjs": read(join(p.repo, "test/calc.test.mjs")).replace("process.exitCode", "import { seen } from '../src/calc.mjs';\ncheck('each size is remembered', seen.includes(11));\nprocess.exitCode") }, `test(${made[1].id}): the remembered sizes are checked`);
    for (const s of made) setDone(s.id);
    r = p.data("mutation", "recheck", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.result().survivors, 0, r.out);
    // 8. round 2 on the fix diff: the fix added one more comment of the same class (a tidy finding)
    r = p.data("story-review", "files", "S001");
    assert.match(r.out, /^Fix diff: /m);
    const R2 = save("r2.md", RET([["patterns", "src/calc.mjs", 6, "comment cites a ticket again", "tidy", "comment-cites-ticket"]], ["src/calc.mjs", "test/calc.test.mjs"]));
    r = p.data("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "1", "--head", head(), "--returns", R2);
    assert.equal(r.code, 0, r.out + r.err);
    const fx2 = join(p.base, "fx2.json");
    r = p.data("story-review", "fixes", "S001", "--probe", "node test/calc.test.mjs", "--out", fx2);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(read(fx2)).fixes.length, 1, read(fx2));
    assert.equal(JSON.parse(read(fx2)).fixes[0].tidy, true, "a tidy-only round writes the tidy step at once");
    r = p.data("sprint", "fix-step", "add", "--input", fx2, "--json");
    assert.equal(r.code, 0, r.err);
    const tidy2 = JSON.parse(r.out).steps[0];
    assert.equal(p.data("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", tidy2.id).code, 0);
    commit({ "src/calc.mjs": FIXED.filter((l) => !l.includes("TICKET")).join("\n") }, `fix(${tidy2.id}): the comment states the rule`);
    setDone(tidy2.id);
    // 9. the confirming round on that fix diff approves: settled
    r = p.data("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", head(), "--returns", save("r3.md", RET([], ["src/calc.mjs"])));
    assert.equal(r.code, 0, r.out + r.err);
    const chk = JSON.parse(p.data("story-review", "check", "--json").out).stories.find((s) => s.story === "S001");
    assert.equal(chk.settled, true);
    // 10. the pack: rounds, defect and tidy counts, the done list, the mutation line, the rule proposal
    // A class counts once per story and round (#34). S001 met it in two rounds; a round of another
    // story is the third sighting that makes it a proposal.
    const lp = join(p.d, "sprints/current/.story-reviews.json");
    const led = JSON.parse(read(lp));
    led.stories.S009 = { rounds: [{ round: 1, verdict: "changes", findings_list: [{ class: "comment-cites-ticket", concern: "patterns", file: "src/other.mjs", line: 2, summary: "comment cites the ticket", finding_class: "tidy" }] }] };
    writeFileSync(lp, JSON.stringify(led));
    const pack = buildReviewPack(p.d, {});
    for (const doc of [renderReviewDocument(pack), renderReviewPack(pack)]) {
      assert.match(doc, /S001: 3 review rounds, findings 5 → 1 → 0; [^\n]*3 defect, 3 tidy/);
      assert.match(doc, /S001: done list: 0 of 1 checked rule failed; 1 by eye/);
      assert.match(doc, /S001: mutation: 2 of 2 mutants run, 0 survived, 2 killed/);
      assert.match(doc, /rp-comment-cites-ticket \(3 review rounds in S001, S009; /);
    }
    // 11. the owner's word, and only then the row
    r = p.data("rubric", "accept", "rp-comment-cites-ticket");
    assert.equal(r.code, 2, r.out + r.err);
    assert.ok(!existsSync(join(p.d, "rubric.md")));
    r = p.data("rubric", "accept", "rp-comment-cites-ticket", "--answer", "yes, add it as a rule");
    assert.equal(r.code, 0, r.err);
    assert.match(read(join(p.d, "rubric.md")), /^- \[code\] rp-comment-cites-ticket: no comment cites ticket/m);
  } finally { p.cleanup(); }
});
