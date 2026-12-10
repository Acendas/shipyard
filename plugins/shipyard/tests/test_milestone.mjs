/** 4.1 (owner): code first, test at milestones. Which steps defer their proof, which waves skip, and where a red run belongs. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stepVerify, isMilestoneWave, milestoneSkips, sprintFullyDeferred, milestoneGreenFor, mapFailures, main } from "../bin/milestone.mjs";
import { commandKey } from "../bin/verify-ledger.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

function fixture({ verify = "milestone", testCommand = "npm test" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "milestone-"));
  const d = join(base, "projects", "abc123abc123");
  const proj = join(base, "proj");
  for (const sub of ["spec/steps", "spec/tasks", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(d, ".project-root"), proj + "\n");
  const config = (v, cmd) => writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  verify: ${v}\n${cmd ? `test_commands:\n  unit: "${cmd}"\n` : ""}---\n`);
  config(verify, testCommand);
  const step = (id, { story = "S001", kind = "feature", unit = false, foundation = false, proves = [], provedBy = [], probe = null, touches = null, lane = null, sub = "steps" } = {}) =>
    writeFileSync(join(d, "spec", sub, `${id}-x.md`), [
      "---", `id: "${id}"`, "type: step", `kind: ${kind}`, `story: ${story}`, "status: approved", "effort: S",
      unit ? "unit: true" : null, foundation ? "foundation: true" : null, lane ? `lane: ${lane}` : null,
      proves.length ? `proves: [${proves.join(", ")}]` : null, provedBy.length ? `proved_by: [${provedBy.join(", ")}]` : null,
      probe ? `acceptance_probe: "${probe}"` : null, touches ? `touches: [${touches.map((t) => JSON.stringify(t)).join(", ")}]` : null,
      "---", "",
    ].filter((l) => l !== null).join("\n"));
  const sprint = (waves) =>
    writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: active\nstories: [S001, S002]\n---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}\n${w.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
  const events = (list) => writeFileSync(join(d, ".shipyard-events.jsonl"), list.map((e) => JSON.stringify(e)).join("\n") + "\n");
  // The lane is the story's: a step's verify reads its story file, and an unreadable story is "step".
  const story = (id, { lane = null } = {}) =>
    writeFileSync(join(d, "spec/stories", `${id}-x.md`), ["---", `id: ${id}`, "type: feature", "status: in-progress", lane ? `lane: ${lane}` : null, "---", ""].filter((l) => l !== null).join("\n"));
  story("S001"); story("S002");
  return { base, d, proj, config, step, sprint, events, story };
}
const clean = (f) => rmSync(f.base, { recursive: true, force: true });
const run = (d, ...args) => spawnSync("node", [CLI, ...args, "--data-dir", d], { encoding: "utf8" });
/** Run main() in a child so its process.exit does not end the test runner. */
const runMain = (d, args, cwd) => spawnSync("node", ["--input-type=module", "-e",
  `import { main } from ${JSON.stringify(join(ROOT, "bin", "milestone.mjs"))}; main(${JSON.stringify(d)}, ${JSON.stringify(args)});`], { encoding: "utf8", cwd });
const git = (cwd, ...args) => spawnSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

test("a marked feature step with no probe defers its proof; everything else proves itself", () => {
  const f = fixture();
  try {
    f.step("P001", { unit: true, provedBy: ["AC-1"] });
    f.step("P002", { proves: ["AC-1"] });
    f.step("P003", { foundation: true });
    f.step("P004", { unit: true, probe: "npm test -- cart" }); // a probe keeps the old cycle
    f.step("P005", { kind: "research", unit: true });
    f.step("P006"); // no marker: a 4.0.8 step
    f.step("P007", { unit: true, lane: "hotfix" });
    f.step("P008", { unit: true }); // not in the plan
    f.step("T001", { unit: true, sub: "tasks" });
    f.sprint([["P001", "P002", "P003", "P004", "P005", "P006", "P007", "T001", "P009"]]);
    const v = (id) => stepVerify(f.d, id);
    assert.deepEqual(["P001", "P002", "P003"].map(v), ["deferred", "deferred", "deferred"]);
    assert.equal(v("P004"), "step", "a step with an acceptance_probe is never deferred");
    assert.equal(v("P005"), "step", "only kind: feature defers");
    assert.equal(v("P006"), "step", "no positive marker");
    assert.equal(v("P007"), "step", "a hotfix proves itself");
    assert.equal(v("P008"), "step", "an id no wave lists");
    assert.equal(v("T001"), "step", "a task is never deferred");
    assert.equal(v("P009"), "step", "listed but no step file: unreadable is the safe side");
    assert.equal(v(""), "step");
  } finally { clean(f); }
});

test("milestone mode is needed in force: the step setting, or no test command, keeps every step on the old cycle", () => {
  const f = fixture({ verify: "step" });
  try {
    f.step("P001", { unit: true }); f.sprint([["P001"]]);
    assert.equal(stepVerify(f.d, "P001"), "step");
    f.config("milestone", null);
    assert.equal(stepVerify(f.d, "P001"), "step", "no test command: nothing would prove the code");
    f.config("milestone", "npm test");
    assert.equal(stepVerify(f.d, "P001"), "deferred");
    rmSync(join(f.d, "config.md"));
    assert.equal(stepVerify(f.d, "P001"), "step", "no config: step");
  } finally { clean(f); }
});

test("a wave skips its build and tests only when it is not a foundation wave and every step defers", () => {
  const f = fixture();
  try {
    f.step("P001", { foundation: true }); f.step("P002", { unit: true });
    f.step("P003", { unit: true }); f.step("P004", { unit: true });
    f.step("P005", { unit: true, probe: "npm test" });
    f.sprint([["P001", "P002"], ["P003", "P004"], ["P005"]]);
    assert.equal(isMilestoneWave(f.d, 1), true);
    assert.equal(isMilestoneWave(f.d, 2), false);
    assert.deepEqual([1, 2, 3].map((n) => milestoneSkips(f.d, n)), [false, true, false]);
    assert.equal(milestoneSkips(f.d, 9), false, "a wave the plan does not have");
    assert.equal(isMilestoneWave(f.d, 9), true, "unknown wave: the stage runs");
    f.config("step", "npm test");
    assert.equal(milestoneSkips(f.d, 2), false, "step mode never skips");
  } finally { clean(f); }
});

test("a read failure never skips: no plan, or an unreadable step in the wave", () => {
  const f = fixture();
  try {
    assert.equal(milestoneSkips(f.d, 1), false);
    assert.equal(sprintFullyDeferred(f.d), false);
    f.step("P001", { unit: true }); f.sprint([["P001", "P002"]]); // P002 has no file
    assert.equal(isMilestoneWave(f.d, 1), true, "an unreadable step may be the foundation");
    assert.equal(milestoneSkips(f.d, 1), false);
  } finally { clean(f); }
});

test("sprintFullyDeferred is true only when every step of every wave defers", () => {
  const f = fixture();
  try {
    f.step("P001", { foundation: true }); f.step("P002", { unit: true }); f.step("P003", { unit: true, probe: "npm test" });
    f.sprint([["P001"], ["P002"]]);
    assert.equal(sprintFullyDeferred(f.d), true);
    f.sprint([["P001"], ["P002", "P003"]]);
    assert.equal(sprintFullyDeferred(f.d), false);
    f.sprint([]);
    assert.equal(sprintFullyDeferred(f.d), false, "an empty plan is not deferred");
  } finally { clean(f); }
});

/** Events the way the CLI writes them: a ts on each, the sprint only on ticks (returns and runs carry none). */
function log() {
  let t = Date.parse("2026-12-09T10:00:00Z");
  const at = () => new Date((t += 1000)).toISOString();
  const ev = (type, fields = {}) => ({ ts: at(), type, ...fields });
  return {
    open: () => ev("pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage: "(fresh)", next_stage: "preflight" }),
    ret: (task) => ev("task_return_recorded", { task, status: "complete", verify: "deferred" }),
    tick: (stage, next_stage, extra = {}) => ev("pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage, next_stage, ...extra }),
    run: (exit, command = "npm test") => ev("command_run", { name: "tests", exit, seconds: 3, command }),
    proof: (command = "npm test") => ev("verification_recorded", { key: commandKey(command), exit: 0, tree: "abc" }),
    reused: (command = "npm test") => ev("verification_reused", { key: commandKey(command), tree: "abc", via: "logcap" }),
    accept: () => ev("milestone_green_accepted", { sprint: "sprint-001", reason: "our runner does not go through logcap" }),
  };
}
/** A green run of the configured tier inside a stage, as logcap leaves it. */
const greenRun = (L, command) => [L.run(0, command), L.proof(command)];

test("milestoneGreenFor: the stage must be green on record and hold the story's code", () => {
  const f = fixture();
  try {
    f.step("P001", { unit: true }); f.step("P002", { proves: ["AC-1"] });
    f.step("P003", { story: "S002", probe: "npm test" });
    f.step("P004", { story: "S002", foundation: true, probe: "npm test" });
    f.sprint([["P004", "P001", "P002", "P003"]]); // wave 1 is a milestone wave (P004 is a foundation)
    const L = log();
    const enter = () => L.tick("wave_1_build", "wave_1_tests");
    f.events([L.open()]);
    assert.equal(milestoneGreenFor(f.d, "S002"), true, "a story with no deferred step proved itself");
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "its units have not come back");
    f.events([L.open(), L.ret("P001"), enter(), ...greenRun(L), L.tick("wave_1_tests", "wave_1_verify"), L.ret("P002")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "the run went green before the last unit came back");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests", { collapsed: true }), ...greenRun(L), L.tick("wave_1_tests", "wave_1_verify", { collapsed: true })]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a collapsed hop is not a run");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), ...greenRun(L), L.tick("wave_1_tests", "wave_1_tests")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a self-loop on tests is a red run being fixed");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "an advance with no green run on record is not green");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), L.run(1), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a red run advanced to verify (wave_tests_failed) is not green");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), ...greenRun(L), L.run(1), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a later red run of the same tier takes the green back");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), L.run(0), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a green command_run with no proof (a builder's worktree) is not the milestone's run");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), ...greenRun(L, "npm run lint"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a green run of something that is not a test tier");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), L.run(1), L.tick("wave_1_tests", "wave_1_tests_fix_iter_1"), ...greenRun(L), L.tick("wave_1_tests_fix_iter_1", "wave_1_tests"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "red, fixed, green inside the stage's span");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), enter(), ...greenRun(L), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true);
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("sprint_full_build", "sprint_full_tests"), L.reused(), L.tick("sprint_full_tests", "sprint_code_review")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "a proof reused on unchanged code is a green run");
    // the sprint's last stages name the tier, not the command: `verify check --key test_commands.unit` skips a tier
    // that is already proven for this tree, and that skip must not hold the review forever
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("sprint_full_build", "sprint_full_tests"), { ts: "2026-12-09T10:30:00.000Z", type: "verification_reused", key: "test_commands.unit", tree: "abc" }, L.tick("sprint_full_tests", "sprint_code_review")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "a proof reused under the tier's name counts too");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("sprint_full_build", "sprint_full_tests"), { ts: "2026-12-09T10:30:00.000Z", type: "verification_reused", key: "build_commands.full", tree: "abc" }, L.tick("sprint_full_tests", "sprint_code_review")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a build proof is not a test run");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("sprint_full_build", "sprint_full_tests"), L.run(1), L.tick("sprint_full_tests", "sprint_tests_fix_iter_1"), ...greenRun(L), L.tick("sprint_tests_fix_iter_1", "sprint_demo_probes")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "green after the fix loop counts on either way out");
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("sprint_full_build", "sprint_full_tests"), ...greenRun(L), L.tick("sprint_full_tests", "sprint_demo_probes", { pipeline: "ship-review" })]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "only the execute pipeline's stage counts");
    rmSync(join(f.d, "sprints/current/SPRINT.md"));
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "no plan in milestone mode: the review waits");
  } finally { clean(f); }
});

test("milestoneGreenFor: every configured tier must end the stage green; a confirming rerun clears the reds; a {files} tier is matched", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "config.md"), '---\nconfig_version: 5\nexecution:\n  verify: milestone\ntest_commands:\n  unit: "npm test"\n  integration: "npm run it"\n  scoped: "vitest related {files} --run"\n---\n');
    f.step("P001", { unit: true }); f.sprint([["P001"]]);
    const L = log();
    const enter = () => L.tick("sprint_full_build", "sprint_full_tests");
    const done = () => L.tick("sprint_full_tests", "sprint_code_review");
    f.events([L.open(), L.ret("P001"), enter(), ...greenRun(L), L.run(1, "npm run it"), done()]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "unit green, integration red after it");
    f.events([L.open(), L.ret("P001"), enter(), L.run(1, "npm run it"), ...greenRun(L), done()]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "integration red, unit green after it: still red");
    f.events([L.open(), L.ret("P001"), enter(), L.run(1, "npm run it"), ...greenRun(L, "npm run it"), done()]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "the red tier passed again");
    const scoped = "vitest related src/cart.ts --run";
    f.events([L.open(), L.ret("P001"), enter(), L.run(1), L.run(0, scoped), { ts: "2026-12-09T10:05:00.000Z", type: "verification_reused", key: "command:other" }, L.proof(scoped), done()]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "a green {files} rerun (matched by its command's key, not by adjacency) confirms the fix");
    f.events([L.open(), L.ret("P001"), enter(), L.run(1), L.run(0, "vitest related x --run"), L.proof(scoped), done()]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a proof whose command was never run in the stage names no tier");
  } finally { clean(f); }
});

test("milestoneGreenFor: a milestone wave's fix loop leaving straight to verify is a milestone tick", () => {
  const f = fixture();
  try {
    f.step("P001", { foundation: true }); f.sprint([["P001"]]);
    const L = log();
    f.events([L.open(), L.ret("P001"), L.tick("wave_1_build", "wave_1_tests"), L.run(1), L.tick("wave_1_tests", "wave_1_tests_fix_iter_1"), ...greenRun(L), L.tick("wave_1_tests_fix_iter_1", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true);
    f.events([L.open(), L.ret("P001"), ...greenRun(L), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "no tick entered the stage: no run can be read as its own");
  } finally { clean(f); }
});

test("milestoneGreenFor (R1 #1): an earlier wave's run never counts for a later code-only wave", () => {
  const f = fixture();
  try {
    f.step("P001", { foundation: true, probe: "npm test" });
    f.step("P002", { story: "S002", unit: true });
    f.step("P003", { story: "S002", foundation: true });
    f.sprint([["P001"], ["P002"], ["P003"]]);
    const L = log();
    // Overlap: wave 2's unit returns before wave 1's suite runs; wave 1's run never saw it.
    f.events([L.open(), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), ...greenRun(L), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S002"), false, "wave 1 is below the story's last deferred wave");
    // P003 is S002's too and still building: wave 3 is the earliest wave that can hold all of it.
    f.events([L.open(), L.ret("P002"), L.ret("P003"), L.tick("wave_2_build", "wave_2_tests"), ...greenRun(L), L.tick("wave_2_tests", "wave_2_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S002"), false, "wave 2 is not a milestone wave and is below wave 3");
    f.events([L.open(), L.ret("P002"), L.ret("P003"), L.tick("wave_3_build", "wave_3_tests"), ...greenRun(L), L.tick("wave_3_tests", "wave_3_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S002"), true, "a milestone wave at the story's last wave");
  } finally { clean(f); }
});

test("milestoneGreenFor (R1 #2): a parked or blocked deferred step holds nothing and does not lock the review", () => {
  const f = fixture();
  try {
    f.step("P001", { unit: true }); f.step("P002", { unit: true });
    writeFileSync(join(f.d, "spec/steps/P001-x.md"), readFileSync(join(f.d, "spec/steps/P001-x.md"), "utf8").replace("status: approved", "status: done"));
    writeFileSync(join(f.d, "spec/steps/P002-x.md"), readFileSync(join(f.d, "spec/steps/P002-x.md"), "utf8").replace("status: approved", "status: blocked"));
    f.sprint([["P001", "P002"]]);
    const L = log();
    f.events([L.open(), L.ret("P001"), L.tick("sprint_full_build", "sprint_full_tests"), ...greenRun(L), L.tick("sprint_full_tests", "sprint_code_review")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "P002 never returned and never will: it holds no code");
    writeFileSync(join(f.d, "spec/steps/P002-x.md"), readFileSync(join(f.d, "spec/steps/P002-x.md"), "utf8").replace("status: blocked", "status: in-progress"));
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a step still building does hold code: the review waits for it");
  } finally { clean(f); }
});

test("milestoneGreenFor (R1 #3): a return rotated into the event archive is still read", async () => {
  const f = fixture();
  try {
    f.step("P001", { unit: true }); f.sprint([["P001"]]);
    const L = log();
    const { logEvent } = await import("../bin/_hook_lib.mjs");
    const old = [L.open(), L.ret("P001")];
    f.events(old);
    // Rotate for real: small limits push the return out of the live log.
    for (let i = 0; i < 40; i++) logEvent(f.d, "filler", { n: i, pad: "x".repeat(150) }, { maxLines: 10, maxBytes: 2000 });
    for (const e of [L.tick("sprint_full_build", "sprint_full_tests"), ...greenRun(L), L.tick("sprint_full_tests", "sprint_code_review")]) {
      writeFileSync(join(f.d, ".shipyard-events.jsonl"), readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8") + JSON.stringify(e) + "\n");
    }
    assert.ok(!readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8").includes("task_return_recorded"), "the return left the live log");
    assert.equal(milestoneGreenFor(f.d, "S001"), true);
  } finally { clean(f); }
});

test("milestoneGreenFor: the owner's recorded word stands in for a run that is not recorded, only after the returns", () => {
  const f = fixture();
  try {
    f.step("P001", { unit: true }); f.sprint([["P001"]]);
    const L = log();
    f.events([L.open(), L.accept(), L.ret("P001"), L.tick("sprint_full_build", "sprint_full_tests"), L.tick("sprint_full_tests", "sprint_code_review")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "an acceptance before the code came back says nothing about it");
    f.events([L.open(), L.ret("P001"), L.tick("sprint_full_build", "sprint_full_tests"), L.tick("sprint_full_tests", "sprint_code_review"), L.accept()]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true);
    f.events([L.open(), L.ret("P001"), L.accept()]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "the word replaces the record of the run, never the run's stage");
  } finally { clean(f); }
});

test("stepVerify (R1 #4, #5; R2 #12): hotfix stories, nested markers and a `none` probe", () => {
  const f = fixture();
  try {
    f.story("S009", { lane: "hotfix" });
    f.step("P001", { story: "S009", unit: true, provedBy: ["AC-1"] });
    f.step("P002", { story: "S404", unit: true }); // no story file
    writeFileSync(join(f.d, "spec/steps/P003-x.md"), "---\nid: \"P003\"\nkind: feature\nstory: S001\ndesign:\n  unit: true\n---\n");
    writeFileSync(join(f.d, "spec/steps/P004-x.md"), "---\nid: \"P004\"\nkind: feature\nstory: S001\nunit: true\nacceptance_probe: none\n---\n");
    writeFileSync(join(f.d, "spec/steps/P005-x.md"), "---\nid: \"P005\"\r\nkind: feature\r\nstory: S001\r\nunit: true\r\nacceptance_probe: |\r\n  npm test -- cart\r\n---\r\n");
    f.sprint([["P001", "P002", "P003", "P004", "P005"]]);
    assert.equal(stepVerify(f.d, "P001"), "step", "the hotfix lane lives on the story");
    assert.equal(stepVerify(f.d, "P002"), "step", "an unreadable story may be a hotfix");
    assert.equal(stepVerify(f.d, "P003"), "step", "a nested `unit:` is not a marker");
    assert.equal(stepVerify(f.d, "P004"), "deferred", "`acceptance_probe: none` is no probe (the one reader plan-score uses)");
    assert.equal(stepVerify(f.d, "P005"), "step", "a block-scalar probe with CRLF is a probe");
  } finally { clean(f); }
});

test("map: a file named in a capture goes to the step whose touches cover it, grouped by story, with evidence", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.proj, "src"), { recursive: true });
    writeFileSync(join(f.proj, "src/cart.ts"), "x\n"); writeFileSync(join(f.proj, "src/price.ts"), "y\n"); writeFileSync(join(f.proj, "README.md"), "z\n");
    f.step("P001", { unit: true, touches: ["src/cart.ts"] });
    f.step("P002", { story: "S002", unit: true, touches: ["src/price.ts#round"] });
    f.sprint([["P001", "P002"]]);
    const text = [
      "src/cart.ts:12:5 - error TS2345: Argument of type 'string' is not assignable",
      `    at total (${join(f.proj, "src", "price.ts")}:40:3)`,
      "README.md(3,1): warning",
      "src/missing.ts:1 not a project file",
    ].join("\r\n");
    const r = mapFailures(f.d, { text });
    assert.deepEqual(r.mapped.map((g) => [g.story, g.steps, g.files]), [["S001", ["P001"], ["src/cart.ts"]], ["S002", ["P002"], ["src/price.ts"]]]);
    assert.match(r.mapped[0].evidence[0], /TS2345/);
    assert.deepEqual(r.unmapped, ["README.md"]);
  } finally { clean(f); }
});

test("map: a file no step declares goes to the step named in the newest commit that changed it", () => {
  const f = fixture();
  try {
    git(f.proj, "init", "-q"); git(f.proj, "config", "user.email", "t@example.com"); git(f.proj, "config", "user.name", "t");
    mkdirSync(join(f.proj, "src"), { recursive: true });
    writeFileSync(join(f.proj, "src/a.ts"), "1\n"); git(f.proj, "add", "."); git(f.proj, "commit", "-qm", "base");
    const base = git(f.proj, "rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(f.proj, "src/a.ts"), "2\n"); git(f.proj, "commit", "-qam", "P001: first cut");
    writeFileSync(join(f.proj, "src/a.ts"), "3\n"); git(f.proj, "commit", "-qam", "P002: change a");
    f.step("P001", { unit: true, touches: ["src/other.ts"] }); f.step("P002", { story: "S002", unit: true });
    f.sprint([["P001"], ["P002"]]);
    const r = mapFailures(f.d, { files: ["src/a.ts"], base, head: "HEAD" });
    assert.deepEqual(r.mapped.map((g) => [g.story, g.steps]), [["S002", ["P002"]]]);
    assert.deepEqual(r.unmapped, []);
  } finally { clean(f); }
});

test("map: an AC id goes to the steps that prove it; held by two stories it is ambiguous and both are listed", () => {
  const f = fixture();
  try {
    f.step("P001", { unit: true, provedBy: ["AC-2"] }); f.step("P002", { proves: ["AC-2"] });
    f.step("P003", { story: "S002", proves: ["AC-2"] }); f.step("P004", { story: "S002", proves: ["AC-5"] });
    f.sprint([["P001", "P002", "P003", "P004"]]);
    let r = mapFailures(f.d, { text: "FAIL checkout total @AC-5 rounds to cents\n" });
    assert.deepEqual(r.mapped.map((g) => [g.story, g.steps, g.acs, g.ambiguous]), [["S002", ["P004"], ["AC-5"], false]]);
    r = mapFailures(f.d, { text: "FAIL AC-2 empty cart\nFAIL AC-9 nobody\n" });
    assert.deepEqual(r.mapped.map((g) => [g.story, g.steps, g.ambiguous]), [["S001", ["P001", "P002"], true], ["S002", ["P003"], true]]);
    assert.deepEqual(r.unmapped_acs, ["AC-9"]);
  } finally { clean(f); }
});

test("map CLI: exit 0 when something is found (mapped, or unmapped files only), 3 only when nothing at all is found, 2 on a bad call; the event is logged", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.proj, "src"), { recursive: true }); writeFileSync(join(f.proj, "src/cart.ts"), "x\n"); writeFileSync(join(f.proj, "notes.txt"), "n\n");
    f.step("P001", { unit: true, touches: ["src/cart.ts"] }); f.sprint([["P001"]]);
    const cap = join(f.base, "cap.log");
    writeFileSync(cap, "error in src/cart.ts:3\n");
    let r = runMain(f.d, ["map", "--capture", cap, "--json"], f.base);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).mapped[0].steps, ["P001"]);
    const ev = readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "milestone_failures_mapped");
    assert.deepEqual([ev.at(-1).stories, ev.at(-1).steps, ev.at(-1).unmapped], [1, 1, 0]);
    writeFileSync(cap, "error in notes.txt:1\n");
    r = runMain(f.d, ["map", "--capture", cap], f.base);
    assert.equal(r.status, 0, "R4 #6: a red file no step touched is fixed (fix-unmapped), not escalated");
    assert.match(r.stdout, /unmapped: notes\.txt/); assert.match(r.stdout, /unmapped only/);
    assert.equal(JSON.parse(runMain(f.d, ["map", "--capture", cap, "--json"], f.base).stdout).found, "unmapped_only");
    writeFileSync(cap, "Segmentation fault\n");
    r = runMain(f.d, ["map", "--capture", cap], f.base);
    assert.equal(r.status, 3, "a red run that names nothing is not 'nothing failed'");
    assert.equal(JSON.parse(runMain(f.d, ["map", "--capture", cap, "--json"], f.base).stdout).found, "nothing");
    assert.match(r.stdout, /cannot be mapped/);
    writeFileSync(cap, "\n");
    r = runMain(f.d, ["map", "--capture", cap], f.base);
    assert.equal(r.status, 0); assert.match(r.stdout, /nothing failed/);
    assert.equal(runMain(f.d, ["map"], f.base).status, 2);
    assert.equal(runMain(f.d, ["map", "--capture", join(f.base, "nope.log")], f.base).status, 2);
    assert.equal(runMain(f.d, ["map", "--files", "a", "--bogus", "x"], f.base).status, 2);
    assert.equal(runMain(f.d, ["nope"], f.base).status, 2);
  } finally { clean(f); }
});

test("map (R1 #6, #7): a long `:n:n:n` token is linear, and a path that climbs out of the project is never probed", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.proj, "src"), { recursive: true }); writeFileSync(join(f.proj, "src/cart.ts"), "x\n");
    writeFileSync(join(f.base, "secret.txt"), "s\n");
    f.step("P001", { unit: true, touches: ["src/cart.ts"] }); f.sprint([["P001"]]);
    const t0 = Date.now();
    let r = mapFailures(f.d, { text: "a/b" + ":1".repeat(40000) + "x" });
    assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
    r = mapFailures(f.d, { text: "at src/../../secret.txt:1\nat src/cart.ts:3:4:\nat ./src/./cart.ts:9" });
    assert.deepEqual(r.unmapped, [], "outside the project: not a project file");
    assert.deepEqual(r.mapped.map((g) => g.files), [["src/cart.ts"]]);
  } finally { clean(f); }
});

test("status: the setting, the mode in force and why, and each wave as milestone or code only with its counts", () => {
  const f = fixture();
  try {
    f.step("P001", { foundation: true }); f.step("P002", { unit: true }); f.step("P003", { unit: true, probe: "npm test" });
    f.sprint([["P001"], ["P002"], ["P003"]]);
    let r = runMain(f.d, ["status", "--json"], f.base);
    assert.equal(r.status, 0, r.stderr);
    const s = JSON.parse(r.stdout);
    assert.deepEqual([s.setting, s.effective], ["milestone", "milestone"]);
    assert.deepEqual(s.waves.map((w) => [w.wave, w.kind, w.deferred, w.self_proving]), [[1, "milestone", 1, 0], [2, "code only", 1, 0], [3, "milestone", 0, 1]]);
    assert.deepEqual(s.waves.flatMap((w) => w.steps_verify), [{ id: "P001", verify: "deferred" }, { id: "P002", verify: "deferred" }, { id: "P003", verify: "step" }], "R4 style 1: the wrapper copies each step's value");
    f.config("milestone", null);
    r = runMain(f.d, ["status"], f.base);
    assert.match(r.stdout, /verify: milestone \(setting\) -> step \(in force\)/);
    assert.match(r.stdout, /why: step: no test command is configured/);
    assert.equal(runMain(f.d, ["status", "--bogus"], f.base).status, 2);
  } finally { clean(f); }
});

test("the verb is reachable from shipyard-data once it is wired (skipped until then)", (t) => {
  const f = fixture();
  try {
    const r = run(f.d, "milestone", "status", "--json");
    if (r.status !== 0 && /unknown|usage/i.test(r.stderr)) { t.skip("milestone is not wired into shipyard-data yet (package G1)"); return; }
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(f.d, "config.md")));
    assert.equal(typeof main, "function");
  } finally { clean(f); }
});
