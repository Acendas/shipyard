/** P3 (plan61): a fix step added after a story's green milestone does not push the story's review to the sprint's end. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stepVerify, milestoneGreenFor } from "../bin/milestone.mjs";
import { commandKey } from "../bin/verify-ledger.mjs";

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "plan61-ms-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), join(base, "proj") + "\n");
  writeFileSync(join(d, "config.md"), '---\nconfig_version: 5\nexecution:\n  verify: milestone\ntest_commands:\n  unit: "npm test"\n---\n');
  const step = (id, lines) => writeFileSync(join(d, "spec/steps", `${id}-x.md`), ["---", `id: "${id}"`, "type: step", "kind: feature", "story: S001", "status: approved", "effort: S", ...lines, "---", ""].join("\n"));
  for (const s of ["S001", "S002"]) writeFileSync(join(d, "spec/stories", `${s}-x.md`), `---\nid: ${s}\ntype: feature\nstatus: in-progress\nuser_flow_probe:\n  kind: auto\n  command: "npm test -- ${s.toLowerCase()}"\n---\n`);
  const sprint = (waves) => writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: active\nstories: [S001, S002]\n---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}${w.m ? " (milestone)" : ""}\n${w.s.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
  const events = (list) => writeFileSync(join(d, ".shipyard-events.jsonl"), list.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return { base, d, step, sprint, events };
}
function log() {
  let t = Date.parse("2026-12-09T10:00:00Z");
  const ev = (type, f = {}) => ({ ts: new Date((t += 1000)).toISOString(), type, ...f });
  return {
    open: () => ev("pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage: "(fresh)", next_stage: "preflight" }),
    ret: (task) => ev("task_return_recorded", { task, status: "complete" }),
    tick: (stage, next_stage, x = {}) => ev("pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage, next_stage, ...x }),
    run: (exit, command = "npm test") => ev("command_run", { name: "tests", exit, seconds: 3, command }),
    proof: (command = "npm test") => ev("verification_recorded", { key: commandKey(command), exit: 0, tree: "abc" }),
  };
}

test("P3 pin: a fix step as fix-step add writes it proves itself, so it is not one of the story's deferred steps", () => {
  const f = fixture();
  try {
    f.step("P003", ["fix_from: review", 'finding: "R1"', "touches: [src/a.ts]"]);
    assert.equal(stepVerify(f.d, "P003"), "step");
    f.step("P004", ["fix_from: review", "touches: [src/a.ts]", 'acceptance_probe: "npm test -- a"']);
    assert.equal(stepVerify(f.d, "P004"), "step");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("P3 pin: green at a mid-sprint milestone stays green after a fix step lands in a later wave; the sprint end is not needed", () => {
  const f = fixture();
  try {
    f.step("P001", ["unit: true", "proved_by: [AC-1]", "touches: [src/a.ts]"]);
    f.step("P002", ["proves: [AC-1]", "touches: [test/a.test.ts]"]);
    f.step("P003", ["fix_from: review", "touches: [src/a.ts]"]);
    f.sprint([{ s: ["P001", "P002"], m: true }, { s: ["P003"] }]);
    const L = log();
    const green = [L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(0), L.proof(), L.tick("wave_1_tests", "wave_1_verify")];
    f.events(green);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "green at the wave 1 milestone");
    // the fix step returns in wave 2, a code-only wave, and no sprint-end suite has run
    f.events([...green, L.tick("wave_2_build", "wave_2_tests", { collapsed: true }), L.ret("P003"), L.tick("wave_2_tests", "wave_2_verify", { collapsed: true })]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "the fix step does not take the green back");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("P3 pin: a red milestone stays not green after its fix steps return; only a later green milestone or the sprint end clears it", () => {
  const f = fixture();
  try {
    f.step("P001", ["unit: true", "proved_by: [AC-1]", "touches: [src/a.ts]"]);
    f.step("P002", ["proves: [AC-1]", "touches: [test/a.test.ts]"]);
    f.step("P003", ["fix_from: milestone", "touches: [src/a.ts]", 'acceptance_probe: "npm test -- a"']);
    f.sprint([{ s: ["P001", "P002"], m: true }, { s: ["P003"] }]);
    const L = log();
    // "a green with known reds is not green": the wave 1 run ended red
    const red = [L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(1), L.tick("wave_1_tests", "wave_1_verify")];
    f.events([...red, L.ret("P003"), L.run(0, "npm test -- a"), L.proof("npm test -- a")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "the fix step's own probe is not a milestone run");
    f.events([...red, L.ret("P003"), L.tick("sprint_full_build", "sprint_full_tests"), L.run(0), L.proof(), L.tick("sprint_full_tests", "sprint_code_review")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "the sprint's full suite clears it");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("P3: a unit sent back after its story's green milestone needs only a green run of the story's own probe, not the sprint end", () => {
  const f = fixture();
  try {
    f.step("P001", ["unit: true", "proved_by: [AC-1]", "touches: [src/a.ts]"]);
    f.step("P002", ["proves: [AC-1]", "touches: [test/a.test.ts]"]);
    f.sprint([{ s: ["P001", "P002"], m: true }, { s: ["P009"] }]);
    const L = log();
    const green = [L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(0), L.proof(), L.tick("wave_1_tests", "wave_1_verify")];
    // a warm fix of the unit after the review: the step returns again
    f.events([...green, L.ret("P001")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "changed code with no run on it is not green");
    f.events([...green, L.ret("P001"), L.run(0, "npm test -- s001"), L.proof("npm test -- s001")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true, "the story's own probe passed on the changed code");
    f.events([...green, L.ret("P001"), L.run(0, "npm test -- s001"), L.proof("npm test -- s001"), L.run(1, "npm test -- s001")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a later red run of the probe takes it back");
    f.events([...green, L.ret("P001"), L.run(0, "npm test -- s002"), L.proof("npm test -- s002")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "another story's probe proves nothing here");
    // never green before: the probe alone is not a milestone
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(1), L.tick("wave_1_tests", "wave_1_verify"), L.ret("P001"), L.run(0, "npm test -- s001"), L.proof("npm test -- s001")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "a story that was never green at a milestone still waits for one");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
