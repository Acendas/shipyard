/**
 * fixF (rev-E F7): `events emit` refuses an event a gate reads as a decision
 * or a proof, and names the verb that writes it. No override flag. The
 * owner's way through a held milestone is a verb with `--answer`. Events a
 * gate reads that 4.1.1 wrote stay read as before.
 *
 * Run: node --test tests/test_fixF_emit.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { fixture, RET } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";
import { GATE_EVENTS } from "../bin/vocab.mjs";

const r1 = (f) => f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts"], [["[bugs]", "src/a.ts", 3, "refund ignored"]])));

test("F7: events emit story_review_dispositioned is refused, names its verb, writes nothing, and the story stays open", () => {
  const f = fixture();
  try {
    r1(f);
    const before = f.events().length;
    const r = f.cli("events", "emit", "story_review_dispositioned", "story=S001", "via=accepted", "sprint=sprint-001");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /story-review disposition/);
    assert.equal(f.events().length, before);
    assert.equal(storySettled(f.events(), "S001", "sprint-001").settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F7: every listed type is refused, an old alias too, and --force is no way around it", () => {
  const f = fixture();
  try {
    for (const t of [...Object.keys(GATE_EVENTS), "feature_reviewed"]) {
      const r = f.cli("events", "emit", t, "story=S001", "--force");
      assert.equal(r.status, 3, `${t}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /shipyard-data |shipyard-logcap /, t);
    }
    for (const t of ["story_reviewed", "story_review_dispositioned", "fix_outside_adopted", "milestone_green_accepted", "verification_recorded", "task_commit_anchored"]) assert.ok(GATE_EVENTS[t], t);
    // A fix step that holds a finding is a decision (it closes the finding); the plain form is /ship-review's record.
    for (const t of ["patch_step_created", "patch_task_created"]) {
      let r = f.cli("events", "emit", t, "step=P001", "story=S001", "finding=S001-r1-1");
      assert.equal(r.status, 3, `${t} with finding: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /fix-step add/);
      r = f.cli("events", "emit", t, "task=P009");
      assert.equal(r.status, 0, `${t} plain: ${r.stderr}`);
    }
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F7: a narrative event still emits", () => {
  const f = fixture();
  try {
    const r = f.cli("events", "emit", "execute_decision", "stage=wave_1_boundary", "subject=S001", "source=rule", "decision=x");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(f.events().some((e) => e.type === "execute_decision"));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F7: milestone accept needs the owner's words and records them for the running sprint", () => {
  const f = fixture();
  try {
    let r = f.cli("milestone", "accept");
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.ok(!f.events().some((e) => e.type === "milestone_green_accepted"));
    r = f.cli("milestone", "accept", "--answer", "owner: the device run passed by hand");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const ev = f.events().find((e) => e.type === "milestone_green_accepted");
    assert.equal(ev.sprint, "sprint-001");
    assert.equal(ev.answer, "owner: the device run passed by hand");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F7: a disposition 4.1.1 wrote into the log (no confirm marker) still settles the story", () => {
  const f = fixture();
  try {
    r1(f);
    f.ev({ type: "story_review_dispositioned", story: "S001", via: "patch_steps", ids: "P009" });
    assert.equal(storySettled(f.events(), "S001", "sprint-001").settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
