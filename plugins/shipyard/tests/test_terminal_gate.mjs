/**
 * Tests for bin/terminal-gate.mjs — the "claim of success" cursor gate.
 *
 * Run via:
 *   node --test plugins/shipyard/tests/test_terminal_gate.mjs
 *
 * The gate's job is to refuse terminal-cursor writes that claim sprint
 * success (execute: terminal + status complete; review: terminal +
 * stage terminal/terminal_approved/changes/issues) without the supporting event-log
 * evidence. Escalation/paused cursors bypass the gate (different meaning).
 *
 * Each test sets up an isolated $SHIPYARD_DATA tree with a SPRINT.md, an
 * optional events log, optional verdicts, then evaluates the gate.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  evaluateExecuteTerminal,
  evaluateReviewTerminal,
  evaluateTerminalGate,
  evaluateLoopLeakGuard,
  parseFrontmatter,
  parseWaves,
} from "../bin/terminal-gate.mjs";
import { FULL_SUITE_KEY, recordVerification } from "../bin/verify-ledger.mjs";

function withTempDataDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "terminal-gate-test-"));
  try {
    mkdirSync(join(dir, "sprints", "current"), { recursive: true });
    mkdirSync(join(dir, "verify"), { recursive: true });
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeSprint(dataDir, opts) {
  const features = opts.features ?? ["F001", "F002"];
  const waves = opts.waves ?? [
    { wave: 1, tasks: ["T001", "T002"] },
    { wave: 2, tasks: ["T003"] },
  ];
  // opts.rawFeatures: verbatim frontmatter value for `features:` (any spelling).
  const fmFeatures = opts.rawFeatures ?? `[${features.join(", ")}]`;
  const waveBlock = waves
    .map((w) => `### Wave ${w.wave}\nTasks: [${w.tasks.join(", ")}]\n`)
    .join("\n");
  const content = `---
id: sprint-001
status: in-progress
goal: "test goal"
capacity: 20
features: ${fmFeatures}
branch: main
created: 2026-05-19
started_at: 2026-05-19T00:00:00Z
---

# Sprint 001

## Waves

${waveBlock}

## Critical Path
T001 → T003
`;
  writeFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), content);
}

// F028: settled per-story reviews for the default fixture stories (F001, F002).
const reviewed = (story, verdict = "approve") => ({ type: "story_reviewed", story, sprint: "sprint-001", verdict });
const REVIEWED_DEFAULT = [reviewed("F001"), reviewed("F002")];

function writeEvents(dataDir, events) {
  const lines = events.map((e) => JSON.stringify({ ts: new Date().toISOString(), ...e })).join("\n") + "\n";
  writeFileSync(join(dataDir, ".shipyard-events.jsonl"), lines);
}

function writeVerdict(dataDir, featureId, recommendation) {
  const content = `---
feature: ${featureId}
recommendation: ${recommendation}
---

Body.
`;
  writeFileSync(join(dataDir, "verify", `${featureId}-verdict.md`), content);
}

/**
 * Build a fresh, ledger-recorded full-suite proof for `evaluateReviewTerminal`'s
 * new P1 requirement. Sets up a real git repo (the ledger's freshness
 * predicate genuinely shells to git) as the data dir's project root, then
 * calls recordVerification the same way `shipyard-data verify record` would.
 */
function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
}

function makeFreshFullSuiteProof(dataDir) {
  const repo = join(dataDir, "_test-repo");
  mkdirSync(repo, { recursive: true });
  git(["init", "-q"], repo);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "config", "commit.gpgsign", "false"], repo);
  writeFileSync(join(repo, "a.txt"), "content\n");
  git(["add", "-A"], repo);
  git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"], repo);
  writeFileSync(join(dataDir, ".project-root"), repo + "\n");

  // Deliberately OUTSIDE the repo — a capture file living inside the repo
  // would itself be untracked-and-dirty and defeat the clean-tree check.
  const capturePath = join(dataDir, "capture.log");
  writeFileSync(capturePath, "all green\n");
  const result = recordVerification(dataDir, {
    key: FULL_SUITE_KEY,
    command: "full test suite",
    exitCode: 0,
    capturePath,
  });
  assert.equal(result.ok, true, `test setup: expected recordVerification to succeed: ${result.message}`);
}

// --- Frontmatter parser -------------------------------------------------

test("parseFrontmatter extracts flat key/value pairs", () => {
  const fm = parseFrontmatter(`---
id: sprint-007
terminal: true
stage: terminal_handoff_to_review
status: complete
---

body`);
  assert.equal(fm.id, "sprint-007");
  assert.equal(fm.terminal, "true");
  assert.equal(fm.stage, "terminal_handoff_to_review");
  assert.equal(fm.status, "complete");
});

test("parseFrontmatter handles quoted values + inline comments", () => {
  const fm = parseFrontmatter(`---
goal: "stand up the slice"
created: 2026-05-19  # date the sprint was approved
---
`);
  assert.equal(fm.goal, "stand up the slice");
  assert.equal(fm.created, "2026-05-19");
});

test("parseFrontmatter returns empty when no frontmatter block", () => {
  assert.deepEqual(parseFrontmatter("# just a heading\n"), {});
  assert.deepEqual(parseFrontmatter(""), {});
  assert.deepEqual(parseFrontmatter(null), {});
});

// --- Wave parser --------------------------------------------------------

test("parseWaves extracts wave numbers and task IDs", () => {
  const waves = parseWaves(`# Sprint

## Waves

### Wave 1
Tasks: [T001, T002, T003]

### Wave 2
Tasks: [T004, T005]

### Wave 3
Tasks: [T006]

## Critical Path
T001 → T004
`);
  assert.deepEqual(waves, [
    { wave: 1, tasks: ["T001", "T002", "T003"] },
    { wave: 2, tasks: ["T004", "T005"] },
    { wave: 3, tasks: ["T006"] },
  ]);
});

test("parseWaves handles unbracketed task lists", () => {
  const waves = parseWaves(`### Wave 1
Tasks: T001, T002

### Wave 2
Tasks: T003
`);
  assert.deepEqual(waves, [
    { wave: 1, tasks: ["T001", "T002"] },
    { wave: 2, tasks: ["T003"] },
  ]);
});

test("parseWaves handles bullet-point task lists", () => {
  const waves = parseWaves(`## Waves

### Wave 1 (Foundation — parallel)
- T015
- T020

### Wave 2 (Core Behavior — parallel)
- T016
- T021

### Wave 3 (Integration — parallel)
- T017
- T018

## Critical Path
T015 → T016
`);
  assert.deepEqual(waves, [
    { wave: 1, tasks: ["T015", "T020"] },
    { wave: 2, tasks: ["T016", "T021"] },
    { wave: 3, tasks: ["T017", "T018"] },
  ]);
});

// --- Execute terminal gate ----------------------------------------------

test("execute terminal: allows when all evidence present", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001", commit_sha: "abc1" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T002", commit_sha: "abc2" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003", commit_sha: "abc3" },
      { type: "sprint_complete_passed", sprint_id: "sprint-001" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, true, `expected allow; got reasons: ${v.reasons.join("; ")}`);
    assert.deepEqual(v.reasons, []);
  });
});

test("execute terminal: one-of-three parked is below default ratio → allowed", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {}); // 3 tasks: T001, T002, T003
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001", commit_sha: "a" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T002", commit_sha: "b" },
      { type: "task_blocked", task_id: "T003", reason: "persistent_failure" },
      { type: "sprint_complete_passed", sprint_id: "sprint-001" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, true, `expected allow (1/3 = 0.33 < 0.34); got: ${v.reasons.join("; ")}`);
  });
});

test("execute terminal: parked ratio over cap → denied with ratio reason", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {}); // 3 tasks
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001", commit_sha: "a" },
      { type: "task_blocked", task_id: "T002", reason: "persistent_failure" },
      { type: "task_blocked", task_id: "T003", reason: "salvage_failed" },
      { type: "sprint_complete_passed", sprint_id: "sprint-001" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false, "2/3 parked = 0.67 > 0.34 must block");
    assert.ok(v.reasons.some((r) => r.includes("Parked ratio")), `expected ratio reason; got: ${v.reasons.join("; ")}`);
  });
});

test("execute terminal: over-cap parked allowed once terminal_parked_accepted is recorded", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001", commit_sha: "a" },
      { type: "task_blocked", task_id: "T002", reason: "persistent_failure" },
      { type: "task_blocked", task_id: "T003", reason: "salvage_failed" },
      { type: "terminal_parked_accepted", sprint: "sprint-001", accepted_by: "user" },
      { type: "sprint_complete_passed", sprint_id: "sprint-001" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, true, `explicit acceptance must open the hatch; got: ${v.reasons.join("; ")}`);
  });
});

test("execute terminal: a sprint with no id is refused with a command that opens the hatch", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    const p = join(dataDir, "sprints", "current", "SPRINT.md");
    writeFileSync(p, readFileSync(p, "utf8").replace(/^id: .*\n/m, ""));
    const evs = [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001", commit_sha: "a" },
      { type: "task_blocked", task_id: "T002", reason: "persistent_failure" },
      { type: "task_blocked", task_id: "T003", reason: "salvage_failed" },
      { type: "sprint_complete_passed", sprint_id: "sprint-001" },
      ...REVIEWED_DEFAULT,
    ];
    writeEvents(dataDir, evs);
    const v = evaluateExecuteTerminal({ dataDir });
    const reason = v.reasons.find((r) => r.includes("Parked ratio")) ?? "";
    assert.match(reason, /events emit terminal_parked_accepted\`/, `no sprint= for a sprint that has no id; got: ${reason}`);
    const held = (acceptance) => { writeEvents(dataDir, [...evs, acceptance]); return evaluateExecuteTerminal({ dataDir }).reasons.some((r) => r.includes("Parked ratio")); };
    assert.equal(held({ type: "terminal_parked_accepted", sprint: "sprint-000", accepted_by: "user" }), true, "an acceptance made for another sprint is not this one's");
    assert.equal(held({ type: "terminal_parked_accepted", accepted_by: "user", ts: "2026-05-18T00:00:00Z" }), true, "nor is one made before this sprint started");
    assert.equal(held({ type: "terminal_parked_accepted", accepted_by: "user", ts: "2026-05-20T00:00:00Z" }), false, "the printed command opens the hatch");
    assert.equal(held({ type: "terminal_parked_accepted", accepted_by: "user" }), false, "nor is one made now");
  });
});

test("execute terminal: an acceptance for another sprint, or for no sprint, leaves over-cap parked denied", () => {
  for (const acceptance of [
    { type: "terminal_parked_accepted", sprint: "sprint-000", accepted_by: "user" },
    { type: "terminal_parked_accepted", accepted_by: "user" },
  ]) {
    withTempDataDir((dataDir) => {
      writeSprint(dataDir, {});
      writeEvents(dataDir, [
        acceptance,
        { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
        { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
        { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001", commit_sha: "a" },
        { type: "task_blocked", task_id: "T002", reason: "persistent_failure" },
        { type: "task_blocked", task_id: "T003", reason: "salvage_failed" },
        { type: "sprint_complete_passed", sprint_id: "sprint-001" },
        ...REVIEWED_DEFAULT,
      ]);
      const v = evaluateExecuteTerminal({ dataDir });
      assert.equal(v.allowed, false, `${JSON.stringify(acceptance)} must not open the hatch for sprint-001`);
      assert.ok(v.reasons.some((r) => r.includes("events emit terminal_parked_accepted sprint=sprint-001")), `the reason names the sprint; got: ${v.reasons.join("; ")}`);
    });
  }
});

test("execute terminal (F028): a story without a settled review blocks; changes settles only with a disposition; execution.story_review: false restores the old behavior", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    const base = [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001", commit_sha: "abc1" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T002", commit_sha: "abc2" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003", commit_sha: "abc3" },
      { type: "sprint_complete_passed", sprint_id: "sprint-001" },
    ];
    writeEvents(dataDir, [...base, reviewed("F001")]);
    let v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => /Missing per-story review for F002/.test(r)), v.reasons.join("; "));
    writeEvents(dataDir, [...base, reviewed("F001"), reviewed("F002", "changes")]);
    v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => /F002 review verdict is 'changes' with no disposition/.test(r)), v.reasons.join("; "));
    writeEvents(dataDir, [...base, reviewed("F001"), reviewed("F002", "changes"), { type: "story_review_dispositioned", story: "F002", sprint: "sprint-001", via: "patch_steps" }]);
    assert.equal(evaluateExecuteTerminal({ dataDir }).allowed, true);
    // switch off: no per-story requirement at all
    writeFileSync(join(dataDir, "config.md"), "---\nexecution:\n  story_review: false\n---\n");
    writeEvents(dataDir, base);
    assert.equal(evaluateExecuteTerminal({ dataDir }).allowed, true);
  });
});

test("execute terminal: denies when SPRINT.md missing", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("SPRINT.md not found")));
  });
});

test("execute terminal: denies when no events log", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false);
    // Every wave gate, every task, and sprint_complete_passed are all missing
    assert.ok(v.reasons.some((r) => r.includes("wave_1_gate")));
    assert.ok(v.reasons.some((r) => r.includes("wave_2_gate")));
    assert.ok(v.reasons.some((r) => r.includes("T001")));
    assert.ok(v.reasons.some((r) => r.includes("T003")));
    assert.ok(v.reasons.some((r) => r.includes("sprint_complete_passed")));
  });
});

test("execute terminal: denies when one wave gate event missing", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      // wave_2_gate missing
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T002" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003" },
      { type: "sprint_complete_passed" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("wave_2_gate")));
    assert.equal(v.reasons.filter((r) => r.includes("wave_1_gate")).length, 0);
  });
});

test("execute terminal: denies when a task lacks task_dispatch_returned", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001" },
      // T002 missing
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003" },
      { type: "sprint_complete_passed" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("T002")));
  });
});

test("execute terminal: status=blocked counts as PARKED evidence (v3.1.0), not completion", () => {
  // Pre-v3.1 the gate demanded status=complete for every task, which made
  // a sprint with any parked (needs-attention) task structurally unable to
  // terminate — the park flow is a designed outcome handed to /ship-review.
  // Parking evidence (task_dispatch_returned status=blocked, or a
  // task_blocked event) now satisfies the per-task requirement.
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "blocked", task_id: "T002" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003" },
      { type: "sprint_complete_passed" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, true, "a parked task with a blocked event must not brick the terminal");
  });
});

test("execute terminal: a task with NO evidence at all still blocks the terminal", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001" },
      // T002: nothing. T003: complete.
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003" },
      { type: "sprint_complete_passed" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("T002")));
  });
});

test("execute terminal: task_blocked event alone is valid parking evidence", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001" },
      { type: "task_blocked", task: "T002", reason: "persistent_failure" },
      { type: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003" },
      { type: "sprint_complete_passed" },
      ...REVIEWED_DEFAULT,
    ]);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, true);
  });
});

// --- Review terminal gate -----------------------------------------------

test("review terminal_approved: allows when every feature verdict approves AND a fresh full-suite proof exists", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001", "F002"] });
    writeVerdict(dataDir, "F001", "approve");
    writeVerdict(dataDir, "F002", "approve");
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    makeFreshFullSuiteProof(dataDir);
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" });
    assert.equal(v.allowed, true, `expected allow; got: ${v.reasons.join("; ")}`);
  });
});

// --- P1: release approval requires a fresh full-suite verification proof (fixes 5.1) ---

test("review terminal_approved: denies release without a fresh full-suite verification proof", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeVerdict(dataDir, "F001", "approve");
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    // No verify-ledger entry recorded at all.
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes(FULL_SUITE_KEY)), `expected a full-suite reason; got: ${v.reasons.join("; ")}`);
  });
});

test("review terminal_approved: every configured tier proven on this code is the full-suite proof; one tier of two is not (after 4.1.2)", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeVerdict(dataDir, "F001", "approve");
    writeEvents(dataDir, [{ type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" }]);
    const repo = join(dataDir, "_test-repo");
    mkdirSync(repo, { recursive: true });
    git(["init", "-q"], repo);
    git(["config", "commit.gpgsign", "false"], repo);
    writeFileSync(join(repo, "a.txt"), "content\n");
    git(["add", "-A"], repo);
    git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"], repo);
    writeFileSync(join(dataDir, ".project-root"), repo + "\n");
    writeFileSync(join(dataDir, "config.md"), '---\ntest_commands:\n  unit: "npm test"\n  e2e: "npm run e2e"\n---\n');
    const capturePath = join(dataDir, "capture.log");
    writeFileSync(capturePath, "all green\n");
    const suiteReason = () => evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" }).reasons.some((r) => r.includes(FULL_SUITE_KEY));
    assert.equal(recordVerification(dataDir, { key: "sprint-end-unit", command: "npm test", exitCode: 0, capturePath }).ok, true);
    assert.equal(suiteReason(), true, "the journeys never ran on this code");
    assert.equal(recordVerification(dataDir, { key: "sprint-end-e2e", command: "npm run e2e", exitCode: 0, capturePath }).ok, true);
    assert.equal(suiteReason(), false, "both tiers passed on this code");
  });
});

test("review terminal_approved: denies release when the recorded full-suite proof is stale (tree changed)", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeVerdict(dataDir, "F001", "approve");
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    makeFreshFullSuiteProof(dataDir);

    // A fixer commits after the proof was recorded — the tree moves on.
    const repo = join(dataDir, "_test-repo");
    writeFileSync(join(repo, "b.txt"), "fix\n");
    git(["add", "-A"], repo);
    git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "fix"], repo);

    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes(FULL_SUITE_KEY)));
  });
});

test("review terminal_approved: allows release once a fresh full-suite verification proof is recorded", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeVerdict(dataDir, "F001", "approve");
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    makeFreshFullSuiteProof(dataDir);
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" });
    assert.equal(v.allowed, true, `expected allow; got: ${v.reasons.join("; ")}`);
  });
});

test("evaluateTerminalGate: review stage terminal requires demo_user evidence", () => {
  withTempDataDir((dataDir) => {
    const content = `---
pipeline: ship-review
terminal: true
stage: terminal
---

body`;
    const v = evaluateTerminalGate({ dataDir, proposedContent: content });
    assert.equal(v.allowed, false);
    assert.match(v.reasons.join("\n"), /stage=demo_user/);
  });
});

test("review terminal_approved: denies when a feature verdict is missing", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001", "F002"] });
    writeVerdict(dataDir, "F001", "approve");
    // F002 verdict missing
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("F002")));
  });
});

test("review terminal_approved: denies when a verdict recommends changes", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeVerdict(dataDir, "F001", "changes");
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("F001") && r.includes("changes")));
  });
});

test("review terminal_changes: allows when a patch task event exists", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
      { type: "patch_task_created", task_id: "T-P001" },
    ]);
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_changes" });
    assert.equal(v.allowed, true);
  });
});

test("review terminal_changes: denies when no patch or bug events recorded", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_changes" });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("patch_step_created or story_created")));
  });
});

test("review terminal: denies when demo_user tick missing for all stages", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { features: ["F001"] });
    writeVerdict(dataDir, "F001", "approve");
    // No events at all
    const v = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("demo_user")));
  });
});

// --- Top-level gate routing --------------------------------------------

test("evaluateTerminalGate: non-terminal write skips evaluation", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateTerminalGate({
      dataDir,
      proposedContent: `---
pipeline: ship-execute
stage: wave_1_dispatch
terminal: false
status: in_progress
---

body`,
    });
    assert.equal(v.allowed, true);
    assert.deepEqual(v.reasons, []);
  });
});

test("evaluateTerminalGate: escalation cursor bypasses execute gate", () => {
  withTempDataDir((dataDir) => {
    // No SPRINT.md, no events — bare data dir. If this were a success
    // claim it would deny; escalation should sail through.
    const v = evaluateTerminalGate({
      dataDir,
      proposedContent: `---
pipeline: ship-execute
stage: wave_2_redispatch_iter_1
terminal: true
status: escalated
---

body`,
    });
    assert.equal(v.allowed, true);
  });
});

test("evaluateTerminalGate: success terminal evaluates execute gate", () => {
  withTempDataDir((dataDir) => {
    // No SPRINT.md → gate denies for missing sprint context
    const v = evaluateTerminalGate({
      dataDir,
      proposedContent: `---
pipeline: ship-execute
stage: terminal_handoff_to_review
terminal: true
status: complete
---

Body.
`,
    });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("SPRINT.md")));
  });
});

test("evaluateTerminalGate: terminal_changes routes to review gate", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateTerminalGate({
      dataDir,
      proposedContent: `---
pipeline: ship-review
stage: terminal_changes
terminal: true
status: escalated
---

body`,
    });
    assert.equal(v.allowed, false);
    assert.ok(v.reasons.some((r) => r.includes("demo_user")));
  });
});

test("execute terminal: allows when events use 'event' key instead of 'type'", () => {
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, {});
    // Simulate events emitted via raw bash (using "event" key, no "type")
    const events = [
      { event: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" },
      { event: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" },
      { event: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T001" },
      { event: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T002" },
      { event: "task_dispatch_returned", pipeline: "ship-execute", status: "complete", task_id: "T003" },
      { event: "sprint_complete_passed" },
      { event: "story_reviewed", story: "F001", sprint: "sprint-001", verdict: "approve" },
      { event: "story_reviewed", story: "F002", sprint: "sprint-001", verdict: "approve" },
    ];
    const lines = events.map((e) => JSON.stringify({ ts: new Date().toISOString(), ...e })).join("\n") + "\n";
    writeFileSync(join(dataDir, ".shipyard-events.jsonl"), lines);
    const v = evaluateExecuteTerminal({ dataDir });
    assert.equal(v.allowed, true, `expected allow with 'event' key; got reasons: ${v.reasons.join("; ")}`);
  });
});

test("evaluateTerminalGate: unknown pipeline allows", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateTerminalGate({
      dataDir,
      proposedContent: `---
pipeline: ship-something-else
terminal: true
status: complete
---

body`,
    });
    assert.equal(v.allowed, true);
  });
});

// --- Stale-cycle guard (v2.8.2) ------------------------------------------
//
// A leaked /goal wakeup fires /ship-execute (or /ship-review) after the
// sprint already completed/archived and tries to write a NON-terminal
// cursor (phantom start). The guard denies that write structurally.

function writeSprintWithStatus(dataDir, status) {
  const content = `---
id: sprint-001
status: ${status}
features: [F001]
started_at: 2026-05-19T00:00:00Z
---

## Waves

### Wave 1
Tasks: [T001]
`;
  writeFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), content);
}

const EXECUTE_ACTIVE_CURSOR = `---
pipeline: ship-execute
stage: wave_1_dispatch
terminal: false
status: in_progress
---

body`;

const REVIEW_ACTIVE_CURSOR = `---
pipeline: ship-review
stage: code_review_iter_1
terminal: false
status: in_progress
---

body`;

test("stale-cycle guard: execute non-terminal write with no SPRINT.md (archived) is denied", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: EXECUTE_ACTIVE_CURSOR,
      cursorBasename: "EXECUTE-CURSOR.md",
    });
    assert.equal(v.allowed, false);
    assert.equal(v.kind, "stale_cycle");
    assert.ok(v.reasons.some((r) => r.includes("archived")));
  });
});

test("stale-cycle guard: execute non-terminal write with SPRINT.md status completed is denied", () => {
  withTempDataDir((dataDir) => {
    writeSprintWithStatus(dataDir, "completed");
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: EXECUTE_ACTIVE_CURSOR,
      cursorBasename: "EXECUTE-CURSOR.md",
    });
    assert.equal(v.allowed, false);
    assert.equal(v.kind, "stale_cycle");
    assert.ok(v.reasons.some((r) => r.includes("status: completed")));
  });
});

test("stale-cycle guard: execute non-terminal write with an active sprint is allowed", () => {
  withTempDataDir((dataDir) => {
    writeSprintWithStatus(dataDir, "in-progress");
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: EXECUTE_ACTIVE_CURSOR,
      cursorBasename: "EXECUTE-CURSOR.md",
    });
    assert.equal(v.allowed, true);
    assert.deepEqual(v.reasons, []);
  });
});

test("stale-cycle guard: terminal cursor write bypasses the guard even with no SPRINT.md", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: `---
pipeline: ship-execute
stage: terminal_handoff_to_review
terminal: true
status: complete
---

body`,
      cursorBasename: "EXECUTE-CURSOR.md",
    });
    assert.equal(v.allowed, true);
  });
});

test("stale-cycle guard: review non-terminal write with no SPRINT.md (archived) is denied", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: REVIEW_ACTIVE_CURSOR,
      cursorBasename: "REVIEW-CURSOR.md",
    });
    assert.equal(v.allowed, false);
    assert.equal(v.kind, "stale_cycle");
  });
});

test("stale-cycle guard: review non-terminal write on a status: completed sprint is allowed", () => {
  // Review legitimately runs ON a completed-but-not-yet-archived sprint —
  // only the archived/absent case is a review leak.
  withTempDataDir((dataDir) => {
    writeSprintWithStatus(dataDir, "completed");
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: REVIEW_ACTIVE_CURSOR,
      cursorBasename: "REVIEW-CURSOR.md",
    });
    assert.equal(v.allowed, true);
    assert.deepEqual(v.reasons, []);
  });
});

test("stale-cycle guard: pipeline inferred from basename when frontmatter omits it", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: `---
stage: wave_1_dispatch
terminal: false
status: in_progress
---

body`,
      cursorBasename: "EXECUTE-CURSOR.md",
    });
    assert.equal(v.allowed, false);
    assert.equal(v.kind, "stale_cycle");
  });
});

test("stale-cycle guard: hotfix-mode non-terminal write with no SPRINT.md is allowed (sprint-bypass)", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: `---
pipeline: ship-execute
stage: hotfix
terminal: false
status: in_progress
---

body`,
      cursorBasename: "EXECUTE-CURSOR.md",
    });
    assert.equal(v.allowed, true);
    assert.deepEqual(v.reasons, []);
  });
});

test("stale-cycle guard: unknown pipeline fails open (allowed)", () => {
  withTempDataDir((dataDir) => {
    const v = evaluateLoopLeakGuard({
      dataDir,
      proposedContent: `---
pipeline: ship-something-else
terminal: false
---

body`,
      cursorBasename: "OTHER.md",
    });
    assert.equal(v.allowed, true);
  });
});

// --- Pins of CURRENT features-parsing behavior (F002 T011) ---------------
// T012 flipped the old pins: the gate now uses parseFrontmatterList.

function missingVerdictReasons(rawFeatures) {
  let reasons;
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { rawFeatures });
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    reasons = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" }).reasons;
  });
  return reasons.filter((r) => r.startsWith("Missing verdict file"));
}

function reviewReasons(rawFeatures, opts = {}) {
  let reasons;
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { rawFeatures });
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    if (opts.setup) opts.setup(dataDir);
    reasons = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" }).reasons;
    reasons = reasons.map((r) => r.split(dataDir).join("<DATA>"));
  });
  return reasons;
}

test("F002 AC-3/4: bare, inline and quoted features resolve to plain ids; message names id + absolute path", () => {
  for (const raw of ["[F001, F002]", "F001, F002", '["F001", "F002"]', "['F001', 'F002']"]) {
    assert.deepEqual(
      reviewReasons(raw).filter((r) => r.startsWith("Missing verdict file")),
      [
        "Missing verdict file for feature F001: <DATA>/verify/F001-verdict.md",
        "Missing verdict file for feature F002: <DATA>/verify/F002-verdict.md",
      ],
      raw,
    );
  }
});

test("F002 AC-3: quoted id with approve verdict is not denied on verdict", () => {
  const reasons = reviewReasons('["F003"]', {
    setup: (d) =>
      writeFileSync(join(d, "verify", "F003-verdict.md"), "---\nrecommendation: approve\n---\n"),
  });
  assert.deepEqual(reasons.filter((r) => /verdict|features/i.test(r)), []);
});

test("F002 AC-5: zero parsed ids deny and name the raw value", () => {
  for (const raw of ["[]", '""', "[ , ]"]) {
    const r = reviewReasons(raw).filter((x) => /features/.test(x));
    assert.equal(r.length, 1, raw);
    assert.match(r[0], /zero feature ids/);
    assert.ok(r[0].includes(raw === '""' ? '""' : raw), `raw value named: ${r[0]}`);
  }
});

test("F002 AC-6 (revised 4.3.0 review): a block-list features/stories key resolves like every other sprint reader — verdicts are demanded per id, never 'block lists unsupported'", () => {
  let reasons;
  withTempDataDir((dataDir) => {
    writeSprint(dataDir, { rawFeatures: "\n  - F001\n  - F002" });
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    reasons = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" }).reasons;
  });
  assert.ok(!reasons.some((r) => /block lists unsupported/.test(r)), reasons.join("|"));
  assert.ok(reasons.some((r) => /F001/.test(r) && /verdict/i.test(r)), reasons.join("|"));
  assert.ok(reasons.some((r) => /F002/.test(r) && /verdict/i.test(r)), reasons.join("|"));
});

test("F002 AC-7: BOM + CRLF SPRINT.md and verdict still parse", () => {
  let reasons;
  withTempDataDir((dataDir) => {
    const sprint = `\uFEFF---\r\nid: s\r\nstatus: in-progress\r\nfeatures: ["F003"] # note\r\n---\r\n\r\n## Waves\r\n`;
    writeFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), sprint);
    writeFileSync(join(dataDir, "verify", "F003-verdict.md"), "\uFEFF---\r\nrecommendation: approve\r\n---\r\n");
    writeEvents(dataDir, [
      { type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" },
    ]);
    reasons = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" }).reasons;
  });
  assert.deepEqual(reasons.filter((r) => /verdict|features/i.test(r)), []);
  // BOM sprint must still resolve its ids (missing verdict is named, not silently skipped).
  withTempDataDir((dataDir) => {
    writeFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), `\uFEFF---\r\nstatus: in-progress\r\nfeatures: [F009]\r\n---\r\n`);
    writeEvents(dataDir, [{ type: "pipeline_tick_completed", pipeline: "ship-review", stage: "demo_user" }]);
    const r = evaluateReviewTerminal({ dataDir, terminalStage: "terminal_approved" }).reasons;
    assert.ok(r.some((x) => x.startsWith("Missing verdict file for feature F009")), r.join("|"));
  });
});

test("F002 AC-10: hotfix / single_task terminal stages add no new deny reason", () => {
  for (const stage of ["terminal_hotfix", "terminal_single_task"]) {
    withTempDataDir((dataDir) => {
      writeSprint(dataDir, { rawFeatures: "[]" });
      const v = evaluateLoopLeakGuard({
        dataDir,
        proposedContent: `---\npipeline: ship-execute\nstage: ${stage}\nterminal: false\n---\n`,
        cursorBasename: "EXECUTE-CURSOR.md",
      });
      assert.equal(v.allowed, true, stage);
    });
  }
});
