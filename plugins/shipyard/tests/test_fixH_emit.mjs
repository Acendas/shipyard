/**
 * fixH (rev-F G12): `events emit` reads the type trimmed and in lower case
 * before the gate-event check, so a case or space variant of a gate type is
 * refused too. Narrative events still emit, written as given.
 *
 * Run: node --test tests/test_fixH_emit.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { fixture } from "./fixG_fixture.mjs";

test("G12: case and space variants of a gate type are refused and write nothing", () => {
  const f = fixture();
  try {
    const before = f.events().length;
    for (const [t, ...fields] of [["Story_Review_Dispositioned", "story=S001", "via=accepted"], [" story_review_dispositioned", "story=S001", "via=accepted"], ["MILESTONE_GREEN_ACCEPTED "], ["Feature_Reviewed", "story=S001"], ["Patch_Step_Created", "step=P009", "finding=S001-r1-1"]]) {
      const r = f.cli("events", "emit", t, ...fields);
      assert.equal(r.status, 3, `${JSON.stringify(t)}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /written only by its verb: shipyard-/, t);
    }
    assert.equal(f.events().length, before);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("G12 control: a narrative event still emits, with its type as written", () => {
  const f = fixture();
  try {
    const r = f.cli("events", "emit", "Session_Note", "text=hello");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(f.events().some((e) => e.type === "Session_Note"));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
