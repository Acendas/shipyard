/** planB C2: a killed mutant is red by design; it never takes a story's green back, nor a milestone's. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { milestoneGreenFor } from "../bin/milestone.mjs";
import { commandKey } from "../bin/verify-ledger.mjs";

test("a mut- run of the story's probe, red, after its green milestone and own green probe, leaves the story green", () => {
  const base = mkdtempSync(join(tmpdir(), "planB-ms-"));
  const d = join(base, "projects", "abc123abc123");
  try {
    for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
    writeFileSync(join(d, ".project-root"), join(base, "proj") + "\n");
    writeFileSync(join(d, "config.md"), '---\nconfig_version: 5\nexecution:\n  verify: milestone\ntest_commands:\n  unit: "npm test"\n---\n');
    const step = (id, lines) => writeFileSync(join(d, "spec/steps", `${id}-x.md`), ["---", `id: "${id}"`, "type: step", "kind: feature", "story: S001", "status: approved", "effort: S", ...lines, "---", ""].join("\n"));
    writeFileSync(join(d, "spec/stories/S001-x.md"), '---\nid: S001\ntype: feature\nstatus: in-progress\nuser_flow_probe:\n  kind: auto\n  command: "npm test -- s001"\n---\n');
    step("P001", ["unit: true", "proved_by: [AC-1]", "touches: [src/a.ts]"]);
    step("P002", ["proves: [AC-1]", "touches: [test/a.test.ts]"]);
    writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: active\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1 (milestone)\n- P001\n- P002\n\n### Wave 2\n- P009\n");
    let t = Date.parse("2026-12-09T10:00:00Z");
    const ev = (type, f = {}) => ({ ts: new Date((t += 1000)).toISOString(), type, ...f });
    const tick = (stage, next_stage) => ev("pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage, next_stage });
    const list = [tick("(fresh)", "preflight"), ev("task_return_recorded", { task: "P001", status: "complete" }), ev("task_return_recorded", { task: "P002", status: "complete" }),
      tick("wave_1_build", "wave_1_tests"), ev("command_run", { name: "W1-tests-1", exit: 0, seconds: 3, command: "npm test" }), ev("verification_recorded", { key: commandKey("npm test"), exit: 0, tree: "a" }), tick("wave_1_tests", "wave_1_verify"),
      ev("task_return_recorded", { task: "P001", status: "complete" }), ev("command_run", { name: "probe", exit: 0, seconds: 3, command: "npm test -- s001" }), ev("verification_recorded", { key: commandKey("npm test -- s001"), exit: 0, tree: "b" }),
      ev("command_run", { name: "mut-S001-M1", exit: 1, seconds: 3, command: "npm test -- s001" })];
    writeFileSync(join(d, ".shipyard-events.jsonl"), list.map((e) => JSON.stringify(e)).join("\n") + "\n");
    assert.equal(milestoneGreenFor(d, "S001"), true);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
