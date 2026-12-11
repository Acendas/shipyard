/**
 * planB C2: mutation proves a story's tests, at its review point, on a budget.
 * A real sprint's one mutation pass found one survivor, and it was a real
 * defect; line mutants on changed lines would have exposed about 24 of 67
 * test-quality fixes. The CLI picks the lines, edits one at a time, runs the
 * story's own tests through logcap, and restores the file every time.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mutantsFor, pickTargets, classifyRun, isTestPath, readBudget } from "../bin/mutation.mjs";
import { isMutationRun } from "../bin/milestone.mjs";

const BIN = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin");

// ---- pure parts ------------------------------------------------------------

test("operators: flip a comparison, negate a condition, a number by one, drop a call; never inside a string or a type", () => {
  const ops = (l) => Object.fromEntries(mutantsFor(l).map((m) => [m.op, m.after]));
  assert.equal(ops("  if (n > 10) return 1;").compare, "  if (n <= 10) return 1;");
  assert.equal(ops("  if (n > 10) return 1;").negate, "  if (!(n > 10)) return 1;");
  assert.equal(ops("  if (n > 10) return 1;").number, "  if (n > 11) return 1;");
  assert.equal(ops("x == y").compare, "x != y");
  assert.equal(ops("a !== b").compare, "a === b");
  assert.equal(ops("a <= b").compare, "a > b");
  assert.equal(ops("    while (open) {").negate, "    while (!(open)) {");
  assert.equal(ops("if ok and done:").negate, "if not (ok and done):");
  assert.equal(ops("    save(item);").drop, "    ");
  assert.equal(ops("  logger.flush()").drop, "  ");
  assert.equal(mutantsFor("  val x = save(item);").find((m) => m.op === "drop"), undefined, "an assignment is never dropped");
  assert.equal(mutantsFor("  return save(item);").find((m) => m.op === "drop"), undefined, "a return is never dropped");
  assert.equal(mutantsFor('  log("a < b and 3 cats")').find((m) => m.op === "compare" || m.op === "number"), undefined, "string text is not code");
  assert.equal(mutantsFor("  val xs: List<String> = listOf()").find((m) => m.op === "compare"), undefined, "a type's angle brackets are no comparison");
  assert.equal(mutantsFor("  const f = (a) => a").find((m) => m.op === "compare"), undefined, "an arrow is no comparison");
  assert.equal(mutantsFor("  val id2 = item3").find((m) => m.op === "number"), undefined, "a digit in a name is no number");
  assert.deepEqual(mutantsFor("  // if (n > 10) a comment"), [], "a comment is not code");
  assert.deepEqual(mutantsFor("import { a } from './b2.mjs'"), [], "an import is not code");
});

test("pickTargets: branch and comparison lines first, one mutant per line, at most the budget, deterministic", () => {
  const lines = [
    { file: "src/a.ts", line: 3, text: "  total = 2;" },
    { file: "src/a.ts", line: 5, text: "  if (n > 10) return big;" },
    { file: "src/b.ts", line: 1, text: "  save(item);" },
    { file: "src/b.ts", line: 9, text: "  return a == b;" },
  ];
  const t = pickTargets(lines, 3);
  assert.equal(t.length, 3);
  assert.deepEqual(t.map((m) => `${m.file}:${m.line}`), ["src/a.ts:5", "src/b.ts:9", "src/a.ts:3"]);
  assert.deepEqual(t.map((m) => m.id), ["M1", "M2", "M3"]);
  assert.equal(new Set(t.map((m) => `${m.file}:${m.line}`)).size, 3, "one mutant per line");
  assert.deepEqual(pickTargets(lines, 3), t, "the same input picks the same mutants");
  assert.deepEqual(pickTargets(lines, 0), []);
});

test("isTestPath: test files are never mutated", () => {
  for (const p of ["test/calc.test.mjs", "src/__tests__/a.ts", "app/src/test/kotlin/FooTest.kt", "tests/test_x.py", "x_test.go", "a.spec.ts", "src/FooTests.cs"]) assert.equal(isTestPath(p), true, p);
  for (const p of ["src/calc.mjs", "app/src/main/kotlin/Foo.kt", "src/contest.ts", "lib/testing_tools.c"]) assert.equal(isTestPath(p), false, p);
});

test("classifyRun: green is a survivor; a red run with a failed test is killed; any other red is not a mutant", () => {
  assert.equal(classifyRun(0, "ok 1 - adds"), "survived");
  assert.equal(classifyRun(1, "not ok 1 - adds two\n# pass 0\n# fail 1\n"), "killed");
  assert.equal(classifyRun(2, "src/a.ts(3,1): error TS1005: ';' expected\n"), "not_a_mutant");
  assert.equal(classifyRun(1, "SyntaxError: Unexpected token\n"), "not_a_mutant");
  assert.equal(classifyRun(137, ""), "not_a_mutant");
});

test("isMutationRun: a mutant's run never counts as a run of the story's probe", () => {
  assert.equal(isMutationRun({ type: "command_run", name: "mut-S001-M1" }), true);
  assert.equal(isMutationRun({ type: "command_run", name: "W1-tests-1" }), false);
});

// ---- the CLI on a real repository -------------------------------------------

const CALC = [
  "export function size(n) {",
  "  if (n > 10) return 'big';",
  "  return 'small';",
  "}",
  "export const LIMIT = 3;",
  "",
].join("\n");
const TEST = [
  "import { size } from '../src/calc.mjs';",
  "let bad = 0;",
  "const check = (name, ok) => { console.log(`${ok ? 'ok' : 'not ok'} 1 - ${name}`); if (!ok) bad++; };",
  "check('eleven is big', size(11) === 'big');",
  "check('ten is small', size(10) === 'small');",
  "process.exitCode = bad ? 1 : 0;",
  "",
].join("\n");

function project({ budget = 6, probe = "node test/calc.test.mjs" } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "planB-mut-")));
  const repo = join(base, "repo"), pd = join(base, "pd");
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
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "mut" };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES"]) delete env[k];
  mkdirSync(env.TMPDIR, { recursive: true });
  const d = spawnSync("node", ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), ["---", "config_version: 5", "execution:", "  verify: milestone", "  build_gate: false", budget === null ? null : `  mutants_per_story: ${budget}`, "---", ""].filter((l) => l !== null).join("\n"));
  writeFileSync(join(d, "spec/stories/S001-calc.md"), `---\nid: S001\ntype: feature\nstatus: in-progress\nuser_flow_probe:\n  kind: auto\n  command: ${probe}\n---\n`);
  writeFileSync(join(d, "spec/steps/P001-calc.md"), '---\nid: "P001"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nunit: true\nproved_by: ["AC-1"]\ntouches: ["src/calc.mjs"]\n---\n');
  writeFileSync(join(d, "spec/steps/P002-calc.md"), '---\nid: "P002"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nproves: ["AC-1"]\ntouches: ["test/calc.test.mjs"]\n---\n');
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: active\nbase_sha: ${baseSha}\nstarted_at: 2026-12-10T08:00:00Z\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n`);
  const ev = (o) => JSON.stringify({ ts: new Date().toISOString(), ...o });
  writeFileSync(join(d, ".shipyard-events.jsonl"), [ev({ type: "task_commit_anchored", task: "P001", sha: unitSha }), ev({ type: "task_commit_anchored", task: "P002", sha: testSha })].join("\n") + "\n");
  const data = (...a) => { const r = spawnSync("node", [join(BIN, "shipyard-data.mjs"), ...a], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  const events = (type) => readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !type || e.type === type);
  const result = () => JSON.parse(readFileSync(join(d, "sprints/current/mutation/S001.json"), "utf8"));
  return { base, repo, d, env, git, data, events, result, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("readBudget: execution.mutants_per_story, default 0 (off, fixE), a number turns it on", () => {
  const p = project({ budget: null });
  try {
    assert.equal(readBudget(p.d), 0);
    writeFileSync(join(p.d, "config.md"), "---\nconfig_version: 5\nexecution:\n  mutants_per_story: 0\n---\n");
    assert.equal(readBudget(p.d), 0);
  } finally { p.cleanup(); }
});

test("mutation run: baseline, then each mutant on the story's own code; a survivor is recorded; the file is restored; no proof is taken on a mutant", () => {
  const p = project();
  try {
    const r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    const res = p.result();
    assert.equal(res.baseline, "green");
    assert.ok(res.mutants.length >= 2 && res.mutants.length <= 6, JSON.stringify(res.mutants));
    assert.ok(res.mutants.every((m) => m.file === "src/calc.mjs"), "never a test file");
    assert.ok(res.mutants.every((m) => ["killed", "survived", "not_a_mutant"].includes(m.result)));
    const flip = res.mutants.find((m) => m.line === 2 && m.op === "compare");
    assert.equal(flip?.result, "killed", "n > 10 → n <= 10 turns 'eleven is big' red");
    const limit = res.mutants.find((m) => m.line === 5);
    assert.equal(limit?.result, "survived", "no test reads LIMIT");
    assert.equal(res.survivors, res.mutants.filter((m) => m.result === "survived").length);
    assert.equal(res.runs, res.mutants.length + 1, "N mutants cost N runs of the story's tests, plus the baseline");
    assert.ok(Number.isFinite(res.seconds));
    assert.equal(readFileSync(join(p.repo, "src/calc.mjs"), "utf8"), CALC, "restored byte for byte");
    assert.equal(p.git("status", "--porcelain").stdout.trim(), "", "the tree is clean");
    const runs = p.events("command_run").filter((e) => /^mut-/.test(e.name));
    assert.equal(runs.length, res.runs, "every run is a mut- run");
    const proofs = p.events("verification_recorded").filter((e) => Number(e.exit) === 0);
    assert.ok(proofs.length <= 1, "only the clean baseline may leave a proof");
    assert.ok(existsSync(join(p.d, "sprints/current/mutation/S001.json")));
    assert.match(r.out, /survived/);
    // Done: running again runs nothing.
    const again = p.data("mutation", "run", "--story", "S001");
    assert.equal(again.code, 0);
    assert.equal(p.result().runs, res.runs);
    // The survivors become one fix step for the test.
    const out = join(p.base, "fixes.json");
    const f = p.data("mutation", "fixes", "--story", "S001", "--out", out);
    assert.equal(f.code, 0, f.err);
    const fx = JSON.parse(readFileSync(out, "utf8")).fixes;
    assert.equal(fx.length, 1);
    assert.equal(fx[0].from, "mutation");
    assert.deepEqual(fx[0].touches, ["test/calc.test.mjs"], "the fix is to the test");
    assert.match(fx[0].what, /src\/calc\.mjs:5/);
    const add = p.data("sprint", "fix-step", "add", "--input", out, "--dry-run");
    assert.equal(add.code, 0, add.out + add.err);
  } finally { p.cleanup(); }
});

test("mutation recheck: after the test is strengthened, the recorded survivor is run again and killed", () => {
  const p = project({ budget: 6 });
  try {
    assert.equal(p.data("mutation", "run", "--story", "S001").code, 0);
    assert.ok(p.result().survivors >= 1);
    writeFileSync(join(p.repo, "test", "calc.test.mjs"), TEST.replace("process.exitCode", "import { LIMIT } from '../src/calc.mjs';\ncheck('limit is three', LIMIT === 3);\nprocess.exitCode"));
    p.git("add", "-A"); p.git("commit", "-q", "-m", "P003 test LIMIT");
    const r = p.data("mutation", "recheck", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    const limit = p.result().mutants.find((m) => m.line === 5);
    assert.equal(limit.result, "killed");
    assert.equal(limit.rechecked, true);
    assert.equal(readFileSync(join(p.repo, "src/calc.mjs"), "utf8"), CALC);
  } finally { p.cleanup(); }
});

test("mutation run: budget 0 is off; a red baseline runs no mutant; a dirty target file is refused and left alone", () => {
  let p = project({ budget: 0 });
  try {
    const r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0);
    assert.match(r.out, /off/);
    assert.equal(p.events("command_run").length, 0);
  } finally { p.cleanup(); }
  p = project({ probe: "node test/missing.mjs" });
  try {
    const r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0, r.err);
    const res = p.result();
    assert.equal(res.baseline, "red");
    assert.match(res.skipped_reason, /fail without a mutant/);
    assert.equal(p.events("command_run").length, 1);
  } finally { p.cleanup(); }
  p = project();
  try {
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC + "// local edit\n");
    const r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /src\/calc\.mjs.*uncommitted/);
    assert.equal(readFileSync(join(p.repo, "src/calc.mjs"), "utf8"), CALC + "// local edit\n");
  } finally { p.cleanup(); }
});

test("mutation run: a journal left by a killed run is restored before anything else", () => {
  const p = project();
  try {
    mkdirSync(join(p.d, "sprints/current/mutation"), { recursive: true });
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("n > 10", "n <= 10"));
    const mutant = CALC.replace("n > 10", "n <= 10");
    writeFileSync(join(p.d, "sprints/current/mutation/S001.journal.json"), JSON.stringify({ v: 2, pid: 999999, host: hostname(), repo: p.repo, file: "src/calc.mjs", original_b64: Buffer.from(CALC).toString("base64"), mutated_sha256: createHash("sha256").update(mutant).digest("hex"), mutant: "M1" }));
    const r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out + r.err, /restored/);
    assert.equal(readFileSync(join(p.repo, "src/calc.mjs"), "utf8"), CALC);
    assert.ok(!existsSync(join(p.d, "sprints/current/mutation/S001.journal.json")));
  } finally { p.cleanup(); }
});

test("mutation run: a probe ending in the whole suite runs only the story's part", () => {
  const p = project({ probe: "node test/calc.test.mjs && node -e process.exit(0)" });
  try {
    writeFileSync(join(p.d, "config.md"), "---\nconfig_version: 5\nexecution:\n  verify: milestone\n  build_gate: false\n  mutants_per_story: 1\ntest_commands:\n  unit: \"node -e process.exit(0)\"\n---\n");
    const r = p.data("mutation", "run", "--story", "S001");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.result().command, "node test/calc.test.mjs");
  } finally { p.cleanup(); }
});
