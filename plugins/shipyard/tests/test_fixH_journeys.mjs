/**
 * fixH (rev-F G5): a milestone stage is judged by what its run recorded. A
 * stage whose journeys ran (`milestone_run` with `journeys: "ran"`) and were
 * red stays red when `execution.milestone_journeys` is set to false later:
 * the switch decides only whether a future run includes the journeys. The
 * owner's way through stays `milestone accept --answer`. A stage recorded by
 * 4.1.1 (no `journeys` field) reads as before.
 *
 * Run: node --test tests/test_fixH_journeys.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { milestoneGreenFor } from "../bin/milestone.mjs";
import { commandKey } from "../bin/verify-ledger.mjs";

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin", "shipyard-data.mjs");

function greenFixture() {
  const base = mkdtempSync(join(tmpdir(), "fixh-ms-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), join(base, "proj") + "\n");
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  verify: milestone\ntest_commands:\n  unit: "npm test"\n  e2e: "npm run e2e"\n  rerun_failed: "npm test -- --lf"\n---\n`);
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
    ms: (journeys) => ev("milestone_run", { sprint: "sprint-001", label: "W1", wave: 1, result: "green", ...(journeys ? { journeys } : {}) }),
  };
  const events = (list) => writeFileSync(join(d, ".shipyard-events.jsonl"), list.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const journeysOff = () => { const cfg = join(d, "config.md"); writeFileSync(cfg, readFileSync(cfg, "utf8").replace("  verify: milestone\n", "  verify: milestone\n  milestone_journeys: false\n")); };
  const cli = (...a) => spawnSync(process.execPath, [CLI, ...a, "--data-dir", d], { encoding: "utf8" });
  return { base, d, L, events, journeysOff, cli };
}
const RED_JOURNEY = (L, extra = []) => [L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(0, "npm test"), L.proof("npm test"), L.run(1, "npm run e2e"), L.run(0, "npm test -- --lf"), L.proof("npm test -- --lf"), L.ms("ran"), ...extra, L.tick("wave_1_tests", "wave_1_verify")];

test("G5: a stage whose journeys ran red stays red after milestone_journeys is set to false", () => {
  const f = greenFixture();
  try {
    f.events(RED_JOURNEY(f.L));
    assert.equal(milestoneGreenFor(f.d, "S001"), false);
    f.journeysOff();
    assert.equal(milestoneGreenFor(f.d, "S001"), false, "the switch does not change a recorded stage");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("G5: a failed-only rerun after the switch (journeys off) does not clear the red journey of the same stage", () => {
  const f = greenFixture();
  try {
    f.journeysOff();
    f.events(RED_JOURNEY(f.L, [f.L.run(0, "npm test -- --lf"), f.L.proof("npm test -- --lf"), f.L.ms("off")]));
    assert.equal(milestoneGreenFor(f.d, "S001"), false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("G5 control: the owner's `milestone accept --answer` lets that red stage through", () => {
  const f = greenFixture();
  try {
    f.events(RED_JOURNEY(f.L));
    f.journeysOff();
    const r = f.cli("milestone", "accept", "--answer", "owner: the journey is flaky on this machine, take it");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(milestoneGreenFor(f.d, "S001"), true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("G5 control: a stage recorded by 4.1.1 (no journeys field) reads as before: the confirming rerun clears it", () => {
  const f = greenFixture();
  try {
    const L = f.L;
    f.events([L.open(), L.ret("P001"), L.ret("P002"), L.tick("wave_1_build", "wave_1_tests"), L.run(0, "npm test"), L.proof("npm test"), L.run(1, "npm run e2e"), L.run(0, "npm test -- --lf"), L.proof("npm test -- --lf"), L.tick("wave_1_tests", "wave_1_verify")]);
    assert.equal(milestoneGreenFor(f.d, "S001"), true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
