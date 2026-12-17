/** F028: per-story review records and the settled rule. Run: node --test tests/test_story_review.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { storySettled, computeStoryReviewStatus } from "../bin/story-review.mjs";
import { commandKey } from "../bin/verify-ledger.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

test("storySettled: approve settles; changes settles only after a disposition; other sprints are ignored", () => {
  const ev = (type, extra) => ({ type, ts: "2026-11-13T00:00:00Z", sprint: "sprint-001", ...extra });
  assert.deepEqual(storySettled([ev("story_reviewed", { story: "S001", verdict: "approve" })], "S001", "sprint-001"), { verdict: "approve", settled: true });
  assert.deepEqual(storySettled([ev("story_reviewed", { story: "S001", verdict: "changes" })], "S001", "sprint-001"), { verdict: "changes", settled: false });
  assert.deepEqual(storySettled([ev("story_reviewed", { story: "S001", verdict: "changes" }), ev("story_review_dispositioned", { story: "S001", via: "patch_steps" })], "S001", "sprint-001"), { verdict: "changes", settled: true });
  assert.deepEqual(storySettled([ev("story_reviewed", { story: "S001", verdict: "approve", sprint: "sprint-000" })], "S001", "sprint-001"), { verdict: null, settled: false });
  assert.deepEqual(storySettled([], "S009"), { verdict: null, settled: false });
});

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "story-review-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/stories", "spec/steps", "spec/tasks", "sprints/current", "templates"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nstories: [S001, S002]\n---\n\n## Waves\n\n### Wave 1\n- P001\n- P002\n- P003\n");
  const step = (id, story, status) => writeFileSync(join(d, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${story}\nstatus: ${status}\n---\n`);
  step("P001", "S001", "done"); step("P002", "S001", "done"); step("P003", "S002", "in-progress");
  return { base, d };
}
const run = (d, ...args) => spawnSync("node", [CLI, "story-review", ...args, "--data-dir", d], { encoding: "utf8" });

test("check: a story whose steps are all done is complete and unsettled until recorded; record/disposition settle it; the ledger is CLI-owned JSON", () => {
  const { base, d } = fixture();
  try {
    let r = run(d, "check");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /S001/);
    assert.doesNotMatch(r.stderr, /S002/, "a story with a step still in progress is not complete");
    assert.match(r.stdout, /S001: steps 2\/2 complete; review none/);
    assert.match(r.stdout, /S002: steps 0\/1; review none/);

    r = run(d, "record", "S001", "--verdict", "changes", "--spec", "FINDINGS", "--gaps", "2", "--code", "FINDINGS", "--code-findings", "1", "--head", "0123456789ab");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /settle it with/);
    assert.equal(run(d, "check").status, 3, "changes is not settled yet");
    assert.equal(run(d, "disposition", "S009", "--via", "accepted").status, 3, "no record yet");
    r = run(d, "disposition", "S001", "--via", "patch_steps", "--ids", "P010");
    assert.equal(r.status, 0, r.stderr);
    // After 4.1.1 a fix made in the sprint is confirmed by a later round on the fixed head.
    assert.equal(run(d, "check").status, 3, "fix steps: waits for a confirming round");
    r = run(d, "record", "S001", "--verdict", "approve", "--spec", "PASS", "--gaps", "0", "--code", "CLEAN", "--head", "0123456789ac");
    assert.equal(r.status, 0, r.stderr);
    // After the review of round B: with no repository to read, a head cannot be shown to be the fix: it confirms nothing.
    assert.equal(run(d, "check").status, 3, "a head no repository can show confirms nothing");
    r = run(d, "disposition", "S001", "--via", "accepted", "--answer", "the owner looked at the fix and accepts it");
    assert.equal(r.status, 0, r.stderr);
    r = run(d, "check", "--json");
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.deepEqual(j.unsettled, []);
    assert.equal(j.stories.find((s) => s.story === "S001").settled, true);

    const ledger = JSON.parse(readFileSync(join(d, "sprints/current/.story-reviews.json"), "utf8"));
    assert.equal(ledger.stories.S001.verdict, "approve", "the top holds the latest round");
    assert.equal(ledger.stories.S001.rounds[1].confirm_head, "unknown");
    assert.equal(ledger.stories.S001.rounds[0].verdict, "changes");
    assert.equal(ledger.stories.S001.rounds[0].gaps, 2);
    assert.equal(ledger.stories.S001.rounds[0].disposition.via, "patch_steps");
    const events = readFileSync(join(d, ".shipyard-events.jsonl"), "utf8");
    assert.match(events, /"story_reviewed".*"story":"S001".*"verdict":"changes"/);
    assert.match(events, /"story_review_dispositioned".*"via":"patch_steps"/);

    assert.equal(run(d, "record", "S002", "--verdict", "maybe").status, 2);
    assert.equal(run(d, "record", "nope", "--verdict", "approve").status, 2);
    assert.equal(run(d, "bogus").status, 2);
    const status = computeStoryReviewStatus(d);
    assert.equal(status.sprint, "sprint-001");
    assert.equal(status.stories.length, 2);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("check: legacy builder records under spec/tasks (feature: key) count as the story's steps", () => {
  const { base, d } = fixture();
  try {
    writeFileSync(join(d, "spec/tasks", "T020-legacy.md"), "---\nid: \"T020\"\ntype: task\nkind: feature\nfeature: S002\nstatus: done\n---\n");
    writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nfeatures: [S002]\n---\n\n## Waves\n\n### Wave 1\n- T020\n");
    const r = run(d, "check", "--json");
    const j = JSON.parse(r.stdout);
    assert.deepEqual(j.stories.map((s) => [s.story, s.steps, s.done, s.complete]), [["S002", 1, 1, true]]);
    assert.ok(!existsSync(join(d, "sprints/current/.story-reviews.json")), "check never writes");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// 4.1 review after green: a story whose steps were deferred (code only) is reviewed after a milestone test run is green.
function deferredFixture({ foundation = false } = {}) {
  const { base, d } = fixture();
  writeFileSync(join(d, "config.md"), '---\ntest_commands:\n  unit: "npm test"\nexecution:\n  verify: milestone\n---\n');
  const step = (id, story, status) => writeFileSync(join(d, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${story}\nstatus: ${status}\neffort: S\nunit: true\nproved_by: ["AC-1"]\n${foundation && id === "P001" ? "foundation: true\n" : ""}---\n`);
  step("P001", "S001", "done"); step("P002", "S001", "done");
  // The lane is the story's: an unreadable story file keeps its steps on the per-step cycle.
  for (const id of ["S001", "S002"]) writeFileSync(join(d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntype: feature\nstatus: in-progress\n---\n`);
  const at = (secondsAgo) => new Date(Date.now() - secondsAgo * 1000).toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const event = (secondsAgo, type, fields) => JSON.stringify({ ...fields, ts: at(secondsAgo), type }) + "\n";
  const append = (text) => writeFileSync(join(d, ".shipyard-events.jsonl"), readFileSync(join(d, ".shipyard-events.jsonl"), "utf8") + text);
  // As the CLI writes them: ticks carry the sprint, returns and test runs do not.
  writeFileSync(join(d, ".shipyard-events.jsonl"),
    event(200, "pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage: "load", outcome: "advanced", next_stage: "readiness" }) +
    event(120, "task_return_recorded", { task: "P001", status: "complete", probe_exit_code: null, verify: "deferred" }) +
    event(110, "task_return_recorded", { task: "P002", status: "complete", probe_exit_code: null, verify: "deferred" }));
  const tick = (secondsAgo, stage, next_stage) => event(secondsAgo, "pipeline_tick_completed", { pipeline: "ship-execute", sprint: "sprint-001", stage, outcome: "advanced", next_stage });
  /** The sprint's full suite: entered, a run of the unit tier with its proof (or a red run), then on to the review. */
  const fullSuite = (exit) => append(
    tick(50, "sprint_full_build", "sprint_full_tests") +
    event(40, "command_run", { name: "full-tests", exit, seconds: 3, command: "npm test" }) +
    (exit === 0 ? event(39, "verification_recorded", { key: commandKey("npm test"), exit: 0, tree: "abc" }) : "") +
    tick(30, "sprint_full_tests", "sprint_code_review"));
  const green = () => fullSuite(0);
  const red = () => fullSuite(1);
  /** Issue #39: the suite passed, but the proof ledger refused it (a tracked file changed), as logcap records it. */
  const unproved = () => append(
    tick(50, "sprint_full_build", "sprint_full_tests") +
    event(40, "command_run", { name: "SPRINT-tests-3", exit: 0, seconds: 3, command: "npm test" }) +
    event(39, "verification_not_recorded", { name: "SPRINT-tests-3", command: "npm test", reason: "a tracked file is changed (CHANGELOG.md) — refusing to record" }) +
    tick(30, "sprint_full_tests", "sprint_code_review"));
  return { base, d, green, red, unproved };
}

test("issue 39: check names why a story is held when its green run was not recorded as proof", () => {
  const { base, d, unproved, green } = deferredFixture();
  try {
    let r = run(d, "check");
    assert.match(r.stdout, /S001: [^\n]*\(held until the next milestone\)/, "nothing ran yet: held, with no reason to give");
    unproved();
    r = run(d, "check");
    assert.match(r.stdout, /S001: [^\n]*held until the next milestone; SPRINT-tests-3 passed but was not recorded as proof: a tracked file is changed \(CHANGELOG\.md\)/, r.stdout);
    assert.equal(JSON.parse(run(d, "check", "--json").stdout).stories.find((s) => s.story === "S001").held_why.includes("CHANGELOG.md"), true);
    green();
    r = run(d, "check");
    assert.doesNotMatch(r.stdout, /not recorded as proof/, "a recorded green run after it: the reason is gone with the hold");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("record is refused while a deferred story's code has not been built and tested, and accepted after the milestone is green", () => {
  const { base, d, green } = deferredFixture();
  try {
    const args = ["record", "S001", "--verdict", "approve", "--code", "CLEAN"];
    let r = run(d, ...args);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /S001's code has not been built and tested yet/);
    assert.match(r.stderr, /sprint_full_tests/, "wave 1 is not a milestone wave, so the next milestone is the sprint's full suite");
    assert.ok(!existsSync(join(d, "sprints/current/.story-reviews.json")), "a refusal writes nothing");
    green();
    r = run(d, ...args);
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("record (R4 #1): an advance after a red suite is not green; the refusal names the owner's way through, which works", () => {
  const { base, d, red } = deferredFixture();
  try {
    red();
    const args = ["record", "S001", "--verdict", "approve", "--code", "CLEAN"];
    let r = run(d, ...args);
    assert.equal(r.status, 3, "a red sprint_full_tests advanced to code review must not open the review");
    assert.match(r.stderr, /milestone accept --answer/);
    // The owner's word, through the real verb the refusal names (rev-E F7: no longer an events emit).
    const e = spawnSync("node", [CLI, "milestone", "accept", "--answer", "the runner is remote", "--data-dir", d], { encoding: "utf8" });
    assert.equal(e.status, 0, e.stderr);
    r = run(d, ...args);
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("record before green names the wave's tests when the story's wave is a milestone wave", () => {
  const { base, d } = deferredFixture({ foundation: true });
  try {
    const r = run(d, "record", "S001", "--verdict", "approve", "--code", "CLEAN");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /wave_1_tests/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("check: a complete deferred story before green is held, not unsettled, and does not fail the check", () => {
  const { base, d, green } = deferredFixture();
  try {
    let r = run(d, "check");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /S001: steps 2\/2 complete; review none \(held until the next milestone\)/);
    const j = computeStoryReviewStatus(d);
    assert.deepEqual(j.held, ["S001"]);
    assert.deepEqual(j.unsettled, []);
    green();
    r = run(d, "check", "--json");
    assert.equal(r.status, 3, "after green the story owes its review");
    assert.deepEqual(JSON.parse(r.stdout).unsettled, ["S001"]);
    assert.deepEqual(JSON.parse(r.stdout).held, []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
