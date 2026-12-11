/**
 * gapD D3: journey tests run at every milestone.
 *
 * In a real sprint the only defect a test run would have caught early sat in
 * a journey (end-to-end) suite that was not part of the unit command and first
 * ran at the sprint's end. A wave's milestone run now includes the journey
 * tier (test_commands.e2e) through the build gate and the proof ledger, and a
 * story is not green at its milestone until its journeys ran green.
 *
 * Run: node --test tests/test_gapD_journeys.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { milestoneGreenFor } from "../bin/milestone.mjs";
import { commandKey } from "../bin/verify-ledger.mjs";
import { plan } from "../bin/milestone-run.mjs";

const BIN = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin");

function project({ build = true, unit = true, rerun = false, gate = false, buildCmd = null, unitCmd = null, e2e = true, e2eCmd = null, journeys = null } = {}) {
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
  const cmds = { build: tool("build"), unit: tool("unit"), rerun: tool("rerun"), e2e: tool("e2e") };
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
    "---", "config_version: 5", "execution:", "  verify: milestone", gate ? "  build_slots: 1" : "  build_gate: false", journeys === null ? null : `  milestone_journeys: ${journeys}`,
    o.build ? `build_commands:\n  full: "${buildCmd ? buildCmd(cmds) : cmds.build}"` : null,
    o.unit || o.rerun || e2e ? "test_commands:" : null,
    o.unit ? `  unit: "${unitCmd ? unitCmd(cmds) : cmds.unit}"` : null,
    o.rerun ? `  rerun_failed: "${cmds.rerun}"` : null,
    e2e ? `  e2e: "${e2eCmd ? e2eCmd(cmds) : cmds.e2e}"` : null,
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


test("D3: a wave's milestone runs the journey tier after the unit tier, through logcap, and says so on its event", () => {
  const p = project();
  try {
    const r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.count("unit"), 1);
    assert.equal(p.count("e2e"), 1, "the journeys ran at the wave's milestone");
    const ev = p.events("milestone_run").pop();
    assert.equal(ev.journeys, "ran");
    assert.ok(p.events("command_run").some((e) => String(e.command).includes("e2e.mjs")), "through logcap: a command_run");
    // unchanged code: the journeys' proof is reused like any tier
    const again = p.data("milestone", "run", "--wave", "1", "--only", "tests");
    assert.equal(again.code, 0, again.out + again.err);
    assert.equal(p.count("e2e"), 1, "proven earlier, not run again");
  } finally { p.cleanup(); }
});

test("D3: a red journey makes the milestone red", () => {
  const p = project();
  try {
    p.fail("e2e");
    const r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /MILESTONE RED/);
  } finally { p.cleanup(); }
});

test("D3: execution.milestone_journeys false leaves the journeys to the sprint's end; no journey tier means none", () => {
  let p = project({ journeys: false });
  try {
    const r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.count("e2e"), 0);
    assert.equal(p.events("milestone_run").pop().journeys, "off");
  } finally { p.cleanup(); }
  p = project({ e2e: false });
  try {
    const r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.events("milestone_run").pop().journeys, "none");
  } finally { p.cleanup(); }
});

test("D3: a journey command that cannot run at a wave does not stop the milestone: the unit tier runs, the journeys are skipped with a note", () => {
  const p = project({ e2eCmd: (c) => `${c.e2e} --only {files}` });
  try {
    const r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.count("unit"), 1);
    assert.equal(p.count("e2e"), 0);
    assert.match(r.out, /journeys skipped/);
    assert.equal(p.events("milestone_run").pop().journeys, "skipped");
  } finally { p.cleanup(); }
});

test("D3: --failed-only also runs the journeys again; --only build runs none", () => {
  const p = project({ rerun: true });
  try {
    const steps = plan(p.d, { wave: 1, sprintEnd: false, only: null, failedOnly: true }).steps.map((s) => s.tier);
    assert.deepEqual(steps, ["rerun_failed", "e2e"]);
    assert.deepEqual(plan(p.d, { wave: 1, sprintEnd: false, only: "build", failedOnly: false }).steps.map((s) => s.tier), ["full"]);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- green for the review

function greenFixture({ e2e = "npm run e2e" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "gapd-ms-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), join(base, "proj") + "\n");
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  verify: milestone\ntest_commands:\n  unit: "npm test"\n  e2e: "${e2e}"\n  rerun_failed: "npm test -- --lf"\n---\n`);
  const step = (id, lines) => writeFileSync(join(d, "spec/steps", `${id}-x.md`), ["---", `id: "${id}"`, "type: step", "kind: feature", "story: S001", "status: approved", "effort: S", ...lines, "---", ""].join("\n"));
  writeFileSync(join(d, "spec/stories/S001-x.md"), "---\nid: S001\ntype: feature\nstatus: in-progress\n---\n");
  step("P001", ["unit: true", "proved_by: [AC-1]", "touches: [src/a.ts]"]);
  step("P002", ["proves: [AC-1]", "touches: [test/a.test.ts]"]);
  writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: active\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1 (milestone)\n- P001\n- P002\n");
  let t = Date.parse("2026-12-09T10:00:00Z");
  const ev = (type, f = {}) => ({ ts: new Date((t += 1000)).toISOString(), type, ...f });
  const L = {
    open: () => ev("pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage: "(fresh)", next_stage: "preflight" }),
    ret: (task) => ev("task_return_recorded", { task, status: "complete" }),
    tick: (stage, next_stage) => ev("pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage, next_stage }),
    run: (exit, command) => ev("command_run", { name: "tests", exit, seconds: 3, command }),
    proof: (command) => ev("verification_recorded", { key: commandKey(command), exit: 0, tree: "abc" }),
    ms: (journeys) => ev("milestone_run", { sprint: "sprint-001", label: "W1", wave: 1, result: "green", journeys }),
  };
  const events = (list) => writeFileSync(join(d, ".shipyard-events.jsonl"), list.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return { base, d, L, events };
}

test("D3: a story is not green at its milestone while its journeys are red, and a green rerun of failed units does not clear them", () => {
  const f = greenFixture();
  const { L } = f;
  try {
    const head = [L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests")];
    f.events([...head, L.run(0, "npm test"), L.proof("npm test"), L.run(1, "npm run e2e"), L.run(0, "npm test -- --lf"), L.proof("npm test -- --lf"), L.ms("ran"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a red journey is cleared only by a green journey run");
    f.events([...head, L.run(0, "npm test"), L.proof("npm test"), L.run(0, "npm run e2e"), L.proof("npm run e2e"), L.ms("ran"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true);
    // a run that said it ran journeys and has no journey result is not green
    f.events([...head, L.run(0, "npm test"), L.proof("npm test"), L.ms("ran"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D3: a stage recorded before this change (no journeys field) is read as before", () => {
  const f = greenFixture();
  const { L } = f;
  try {
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(0, "npm test"), L.proof("npm test"), L.run(1, "npm run e2e"), L.run(0, "npm test -- --lf"), L.proof("npm test -- --lf"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "4.1.1 data: the confirming rerun still clears it, as before");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("rev-F G5: a stage recorded with journeys \"ran\" is judged by what it recorded, also once milestone_journeys is false", () => {
  const f = greenFixture();
  const { L } = f;
  try {
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(0, "npm test"), L.proof("npm test"), L.run(1, "npm run e2e"), L.run(0, "npm test -- --lf"), L.proof("npm test -- --lf"), L.ms("ran"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "journeys on: the red journey holds the stage");
    const cfg = join(f.d, "config.md");
    writeFileSync(cfg, readFileSync(cfg, "utf8").replace("  verify: milestone\n", "  verify: milestone\n  milestone_journeys: false\n"));
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "the switch decides only whether a future run includes the journeys; the recorded red journey still holds the stage");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D3: the sprint's end runs the journeys as before, and marks them, also on --failed-only", () => {
  const p = project({ rerun: true });
  try {
    assert.deepEqual(plan(p.d, { wave: null, sprintEnd: true, only: null, failedOnly: false }).steps.map((s) => s.tier), ["full", "unit", "e2e"]);
    assert.equal(plan(p.d, { wave: null, sprintEnd: true, only: null, failedOnly: false }).journeys, "ran");
    assert.deepEqual(plan(p.d, { wave: null, sprintEnd: true, only: null, failedOnly: true }).steps.map((s) => s.tier), ["rerun_failed", "e2e"]);
  } finally { p.cleanup(); }
});

test("D3: journeys that are the unit command are not required apart: green at a wave and at the sprint's end", () => {
  const p = project({ e2eCmd: (c) => c.unit });
  try {
    let r = p.data("milestone", "run", "--wave", "1");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(p.events("milestone_run").pop().journeys, "same");
    assert.equal(p.count("e2e"), 0);
    r = p.data("milestone", "run", "--sprint-end");
    assert.equal(r.code, 0, r.out + r.err);
  } finally { p.cleanup(); }
  const f = greenFixture({ e2e: "npm test" });
  const { L } = f;
  try {
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(0, "npm test"), L.proof("npm test"), L.ms("ran"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "one command, one proof: green");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
