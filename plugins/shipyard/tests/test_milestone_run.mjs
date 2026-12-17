/**
 * `shipyard-data milestone run`: the milestone's build and suite as one verb
 * the orchestrator starts itself. Why: on a real sprint the milestone build
 * and suite had no verb; the operational agent refused it (no step file) and
 * the orchestrator ran the build tool raw in its own foreground, outside the
 * capture, the build gate and the proof ledger.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin");

/**
 * A git project with one committed source file, a sprint with one step that
 * touches it, and a fake build and test tool that live outside the repository
 * (a file inside it would make the tree dirty and no proof could be taken).
 */
function project({ build = true, unit = true, rerun = false, gate = false, buildCmd = null, unitCmd = null } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ms-run-")));
  const repo = join(base, "repo"), pd = join(base, "pd"), tools = join(base, "tools");
  for (const p of [repo, pd, tools, join(repo, "src")]) mkdirSync(p, { recursive: true });
  // The fake tools count their runs and read pass/fail from a file, all outside the repository.
  const tool = (name) => {
    const file = join(tools, `${name}.mjs`);
    writeFileSync(file, [
      "import { appendFileSync, readFileSync, existsSync } from 'node:fs';",
      `appendFileSync(${JSON.stringify(join(tools, `${name}.count`))}, 'x');`,
      `appendFileSync(${JSON.stringify(join(tools, `${name}.args`))}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\\n');`,
      `const fail = existsSync(${JSON.stringify(join(tools, `${name}.fail`))});`,
      `console.log(fail ? 'not ok 1 - totals\\nsrc/cart.ts:3: expected 3, got 2' : 'ok 1 - totals');`,
      `if (existsSync(${JSON.stringify(join(tools, `${name}.exit75`))})) process.exit(75);`,
      "process.exitCode = fail ? 1 : 0;",
    ].join("\n"));
    return `node ${file}`;
  };
  const cmds = { build: tool("build"), unit: tool("unit"), rerun: tool("rerun") };
  writeFileSync(join(repo, "src", "cart.ts"), "export const total = 2;\n");
  const git = (...a) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" });
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "init");
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "ms", SHIPYARD_GATE_WAIT_MS: "800", SHIPYARD_GATE_POLL_MS: "100" };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES"]) delete env[k];
  mkdirSync(env.TMPDIR, { recursive: true });
  const d = spawnSync("node", ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  const config = (o) => writeFileSync(join(d, "config.md"), [
    "---", "config_version: 5", "execution:", "  verify: milestone", gate ? "  build_slots: 1" : "  build_gate: false",
    o.build ? `build_commands:\n  full: "${buildCmd ? buildCmd(cmds) : cmds.build}"` : null,
    o.unit || o.rerun ? "test_commands:" : null,
    o.unit ? `  unit: "${unitCmd ? unitCmd(cmds) : cmds.unit}"` : null,
    o.rerun ? `  rerun_failed: "${cmds.rerun}"` : null,
    "---", "",
  ].filter((l) => l !== null).join("\n"));
  config({ build, unit, rerun });
  writeFileSync(join(d, "spec/stories/S001-cart.md"), "---\nid: S001\ntype: feature\nstatus: in-progress\n---\n");
  writeFileSync(join(d, "spec/steps/P001-cart.md"), '---\nid: "P001"\ntype: step\nkind: feature\nstory: S001\nstatus: approved\neffort: S\nunit: true\ntouches: ["src/cart.ts"]\n---\n');
  writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: active\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\n- P001\n");
  const data = (...a) => { const r = spawnSync("node", [join(BIN, "shipyard-data.mjs"), ...a], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  const events = (type) => (existsSync(join(d, ".shipyard-events.jsonl")) ? readFileSync(join(d, ".shipyard-events.jsonl"), "utf8") : "")
    .split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !type || e.type === type);
  const count = (name) => { try { return readFileSync(join(tools, `${name}.count`), "utf8").length; } catch { return 0; } };
  const fail = (name) => writeFileSync(join(tools, `${name}.fail`), "");
  const pass = (name) => rmSync(join(tools, `${name}.fail`), { force: true });
  const exitFileOf = (out) => (out.match(/exit file: (\S+)/) ?? [])[1];
  return { base, repo, d, env, tools, cmds, config, data, events, count, fail, pass, exitFileOf, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("green: build then tests through logcap, recorded as command_run, milestone_run and a proof; the exit file says 0", () => {
  const p = project();
  try {
    const r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out.split("\n")[0], /exit file: /, "the exit file's path is printed first, so a wake can be started at once");
    const exitFile = p.exitFileOf(r.out);
    assert.equal(readFileSync(exitFile, "utf8").trim(), "0");
    assert.equal(p.count("build"), 1); assert.equal(p.count("unit"), 1);
    const runs = p.events("command_run");
    assert.deepEqual(runs.map((e) => e.name), ["SPRINT-build-1", "SPRINT-tests-1"]);
    assert.equal(runs[1].command, p.cmds.unit, "the command text is the config's: the proof key and the tier match it");
    const m = p.events("milestone_run").pop();
    assert.equal(m.result, "green"); assert.equal(m.sprint_end, true); assert.equal(m.sprint, "sprint-001");
    assert.equal(m.build_exit, 0); assert.equal(m.tests_exit, 0); assert.equal(m.reused, false);
    assert.equal(m.tests_capture, "SPRINT-tests-1");
    assert.equal(p.data("verify", "check", "--key", "test_commands.unit", "--command", p.cmds.unit).code, 0, "the green suite is a proof of the unit tier");
  } finally { p.cleanup(); }
});

test("a second green run on unchanged code reuses the suite's proof: PROVEN, not run again", () => {
  const p = project();
  try {
    assert.equal(p.data("milestone", "run", "--sprint-end").code, 0);
    const r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /PROVEN, not run again/);
    assert.equal(p.count("unit"), 1, "the suite did not run a second time");
    assert.equal(p.count("build"), 2, "a build is never reused");
    const m = p.events("milestone_run").pop();
    assert.equal(m.reused, true); assert.equal(m.tests_capture, "SPRINT-tests-2");
  } finally { p.cleanup(); }
});

test("red: exit 1, the mapped steps are printed, and the exit file says 1", () => {
  const p = project();
  try {
    p.fail("unit");
    const r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /S001/); assert.match(r.out, /steps: P001/);
    assert.equal(readFileSync(p.exitFileOf(r.out), "utf8").trim(), "1");
    const m = p.events("milestone_run").pop();
    assert.equal(m.result, "red"); assert.equal(m.wave, 1); assert.equal(m.tests_exit, 1); assert.equal(m.tests_capture, "W1-tests-1");
  } finally { p.cleanup(); }
});

test("a red build stops before the tests and is mapped too", () => {
  const p = project();
  try {
    p.fail("build");
    const r = p.data("milestone", "run", "--sprint-end", "--json");
    assert.equal(r.code, 1, r.out + r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.result, "red"); assert.equal(j.build.exit, 1); assert.equal(j.tests, null);
    assert.deepEqual(j.map.mapped.map((g) => g.steps), [["P001"]]);
    assert.equal(p.count("unit"), 0);
  } finally { p.cleanup(); }
});

test("--only build runs the build alone", () => {
  const p = project();
  try {
    const r = p.data("milestone", "run", "--wave", "1", "--only", "build");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.count("build"), 1); assert.equal(p.count("unit"), 0);
    const m = p.events("milestone_run").pop();
    assert.equal(m.build_exit, 0); assert.equal(m.tests_exit, undefined); assert.equal(m.only, "build");
  } finally { p.cleanup(); }
});

test("no build command: the build is skipped, the tests run", () => {
  const p = project({ build: false });
  try {
    const r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /no build_commands\.full/);
    assert.equal(p.count("unit"), 1);
  } finally { p.cleanup(); }
});

test("a missing command is a config problem: exit 3 naming the key", () => {
  const p = project({ unit: false });
  try {
    const r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.out + r.err, /test_commands\.unit/);
    assert.equal(p.count("build"), 0, "nothing runs before the config is complete");
    const b = project({ build: false });
    try {
      const rb = b.data("milestone", "run", "--wave", "1", "--only", "build");
      assert.equal(rb.code, 3); assert.match(rb.out + rb.err, /build_commands\.full/);
    } finally { b.cleanup(); }
    const f = p.data("milestone", "run", "--sprint-end", "--failed-only");
    assert.equal(f.code, 3); assert.match(f.out + f.err, /test_commands\.rerun_failed/);
  } finally { p.cleanup(); }
});

test("--failed-only runs test_commands.rerun_failed, with no build", () => {
  const p = project({ rerun: true });
  try {
    const r = p.data("milestone", "run", "--sprint-end", "--failed-only");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.count("rerun"), 1); assert.equal(p.count("build"), 0); assert.equal(p.count("unit"), 0);
    assert.equal(p.events("command_run").pop().name, "SPRINT-rerun-1");
  } finally { p.cleanup(); }
});

test("needs exactly one of --wave and --sprint-end", () => {
  const p = project();
  try {
    assert.equal(p.data("milestone", "run").code, 2);
    assert.equal(p.data("milestone", "run", "--wave", "1", "--sprint-end").code, 2);
    assert.equal(p.data("milestone", "run", "--wave", "x").code, 2);
  } finally { p.cleanup(); }
});

test("a data folder that is not the one logcap writes to is refused, so the records never split", () => {
  const p = project();
  try {
    const other = mkdtempSync(join(p.base, "other-"));
    writeFileSync(join(other, "config.md"), readFileSync(join(p.d, "config.md")));
    writeFileSync(join(other, ".project-root"), p.repo + "\n"); // same project, another folder: logcap would write elsewhere
    const r = p.data("milestone", "run", "--sprint-end", "--data-dir", other);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.out + r.err, /shipyard-logcap would record this run in .*without --data-dir/);
    assert.equal(p.count("unit"), 0);
  } finally { p.cleanup(); }
});

test("milestone status shows the last run per wave and at the sprint end", () => {
  const p = project();
  try {
    assert.match(p.data("milestone", "status").out, /wave  1 .*last run: none/);
    p.fail("unit");
    p.data("milestone", "run", "--wave", "1");
    p.pass("unit");
    p.data("milestone", "run", "--sprint-end");
    const s = p.data("milestone", "status");
    assert.match(s.out, /wave  1 .*last run: red .*W1-tests-1/);
    assert.match(s.out, /sprint end .*last run: green .*SPRINT-tests-1/);
    const j = JSON.parse(p.data("milestone", "status", "--json").out);
    assert.equal(j.waves[0].last_run.result, "red");
    assert.equal(j.sprint_end_run.result, "green");
  } finally { p.cleanup(); }
});

test("queued at the build gate: exit 75, the command to run again, and no finished run in status", async () => {
  const p = project({ gate: true });
  try {
    const slow = join(p.tools, "slow.mjs");
    writeFileSync(slow, "setTimeout(() => {}, 5000);\n");
    const holder = spawn("node", [join(BIN, "shipyard-logcap.mjs"), "run", "holder", "--gate", "--", "node", slow], { cwd: p.repo, env: p.env, stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 1200));
    const r = p.data("milestone", "run", "--sprint-end");
    holder.kill();
    assert.equal(r.code, 75, r.out + r.err);
    assert.match(r.out, /Run again: shipyard-data milestone run --sprint-end/);
    assert.equal(readFileSync(p.exitFileOf(r.out), "utf8").trim(), "75");
    assert.equal(p.count("build"), 0);
    assert.equal(p.events("milestone_run").pop().result, "queued");
    assert.match(p.data("milestone", "status").out, /sprint end +last run: none/);
  } finally { p.cleanup(); }
});

test("a build chain runs through the shell, and a test tier inside it is proven by it", () => {
  const p = project({ buildCmd: (c) => `${c.build} && ${c.unit}` });
  try {
    const r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.count("build"), 1);
    assert.equal(p.count("unit"), 1, "the unit tier ran once, inside the build chain; the tests step reused that proof");
    assert.match(r.out, /PROVEN, not run again/);
  } finally { p.cleanup(); }
});

// Review 411 finding 5: a test tier with shell syntax (a project in a subfolder, a quoted filter) got exit 3 at every
// milestone while the skill forbids every other route. It runs through the platform shell, as a build does, and its
// proof and its runs are recorded under the config's own text, so `--reuse` and the tier match still work.
const args = (p, name) => readFileSync(join(p.tools, `${name}.args`), "utf8").trim().split("\n").map((l) => JSON.parse(l));
test("a test tier with shell syntax runs through the shell; its proof is under the config's text, so the next run reuses it", async () => {
  const { commandKey } = await import("../bin/verify-ledger.mjs");
  const p = project({ unitCmd: (c) => `cd src && ${c.unit} --tests '*Cart*' -k 'not slow'` });
  try {
    const tier = `cd src && ${p.cmds.unit} --tests '*Cart*' -k 'not slow'`;
    let r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 0, r.out + r.err);
    const a = args(p, "unit")[0];
    assert.deepEqual(a.argv, ["--tests", "*Cart*", "-k", "not slow"], "quoted arguments reach the tool as written");
    assert.equal(realpathSync(a.cwd), realpathSync(join(p.repo, "src")), "cd ran");
    const run = p.events("command_run").find((e) => e.name === "SPRINT-tests-1");
    assert.equal(run.command, tier, "the run is named by the config's text: the tier match reads it");
    assert.ok(p.events("verification_recorded").some((e) => e.key === commandKey(tier)), "the proof is under the config text's key");
    r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /PROVEN, not run again/);
    assert.equal(p.count("unit"), 1, "reused, not run again");
    // red: the failing run is recorded under the same text, so the tier is seen red
    p.fail("unit");
    writeFileSync(join(p.repo, "src", "cart.ts"), "export const total = 3;\n");
    spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qam", "change"], { cwd: p.repo });
    r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 1, r.out + r.err);
    const red = p.events("command_run").find((e) => e.name === "W1-tests-1");
    assert.deepEqual([red.command, red.exit], [tier, 1]);
  } finally { p.cleanup(); }
});

test("a test tier's {placeholder} is still a config problem: exit 3 naming the key", () => {
  const p = project({ unitCmd: (c) => `${c.unit} {files}` });
  try {
    const r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.out + r.err, /test_commands\.unit has a \{placeholder\}/);
    assert.equal(p.count("unit"), 0);
  } finally { p.cleanup(); }
});

// Review 411 finding 10: 75 is "queued" only when logcap says the command did not finish. A test tool that itself
// exits 75 (EX_TEMPFAIL) ran and failed; "run again" would loop on it forever.
test("a test tool's own exit 75 is red, never queued", () => {
  const p = project();
  try {
    writeFileSync(join(p.tools, "unit.exit75"), "");
    const r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /MILESTONE RED/);
    assert.doesNotMatch(r.out, /NOT FINISHED/);
    assert.equal(p.events("milestone_run").pop().result, "red");
  } finally { p.cleanup(); }
});

test("issue 39: a green run with a changed tracked file says it was not recorded as proof, and why", () => {
  const p = project({ build: false });
  try {
    writeFileSync(join(p.repo, "src", "cart.ts"), "export const total = 2; // edited, not committed\n");
    // logcap alone: green, but the refusal is printed and logged, never silent
    const l = spawnSync("node", [join(BIN, "shipyard-logcap.mjs"), "run", "dirty-run", "--", "sh", "-c", "echo ok"], { cwd: p.repo, env: p.env, encoding: "utf8" });
    assert.equal(l.status, 0, l.stderr);
    assert.match(l.stderr, /logcap: passed, but not recorded as proof: a tracked file is changed \(src\/cart\.ts\)/);
    assert.equal(p.events("verification_recorded").length, 0);
    assert.match(p.events("verification_not_recorded").pop()?.reason ?? "", /src\/cart\.ts/);
    // milestone run: still green (the tests passed), but it says the run releases no held story
    const r = p.data("milestone", "run", "--sprint-end", "--only", "tests");
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /MILESTONE GREEN/);
    assert.match(r.out, /NOT RECORDED AS PROOF: SPRINT-tests-1: a tracked file is changed \(src\/cart\.ts\)/);
    assert.match(r.out, /stays held/);
    assert.match(p.events("milestone_run").pop().not_proved ?? "", /src\/cart\.ts/);
    // committed: the same run is a proof, and nothing is said
    spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-qam", "edit"], { cwd: p.repo });
    const g = p.data("milestone", "run", "--sprint-end", "--only", "tests");
    assert.equal(g.code, 0, g.out + g.err);
    assert.doesNotMatch(g.out + g.err, /not recorded as proof|NOT RECORDED AS PROOF/i);
    assert.ok(p.events("verification_recorded").length > 0);
  } finally { p.cleanup(); }
});
