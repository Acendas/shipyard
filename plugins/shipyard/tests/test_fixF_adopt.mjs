/**
 * fixF (rev-E F1): `sprint fix-step adopt --finding` holds a finding only when
 * an adopted commit is after that finding's round head AND changes the
 * finding's file (no file named: a file of the story's sweep list). Anything
 * else is not held, and the call says so; adopting the commits still works.
 * The owner's `--answer` is the only override, and it is recorded. The review
 * pack lists every finding closed by adoption.
 *
 * Run: node --test tests/test_fixF_adopt.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";

const settled = (f) => storySettled(f.events(), "S001", "sprint-001");
const FINDING = [["[bugs]", "src/a.ts", 3, "the cart total ignores a refund"]];
const r1 = (f, findings = FINDING) => {
  let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], findings)));
  assert.equal(r.status, 0, r.stderr);
  r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
  assert.equal(r.status, 0, r.stderr);
};
const approve = (f) => f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r2.md", RET(["src/a.ts", "src/b.ts"], [])));
const adopt = (f, sha, ...more) => f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", sha.slice(0, 10), "--finding", "S001-r1-1", ...more);

for (const variant of ["other-story-file", "empty-commit", "old-commit-before-round"]) {
  test(`F1: adopt with ${variant} does not hold the finding, and the story does not settle`, () => {
    const f = fixture();
    try {
      r1(f);
      let sha;
      if (variant === "other-story-file") sha = commit(f.repo, { "src/c.ts": "unrelated\n" }, "chore: tidy c");
      else if (variant === "empty-commit") sha = commit(f.repo, {}, "chore: nothing");
      else { sha = f.p2; commit(f.repo, {}, "chore: move head"); }
      const r = adopt(f, sha);
      assert.equal(r.status, 0, r.stderr + r.stdout);
      assert.match(r.stdout, /S001-r1-1 is not held/);
      assert.doesNotMatch(r.stdout, /holds S001-r1-1/);
      assert.ok(!f.events().some((e) => e.type === "patch_step_created" && String(e.finding ?? "").includes("S001-r1-1")));
      approve(f);
      assert.equal(settled(f).settled, false, JSON.stringify(settled(f)));
    } finally { rmSync(f.base, { recursive: true, force: true }); }
  });
}

test("F1: a commit after the round that changes the finding's file holds it, and the pack lists the adoption", () => {
  const f = fixture();
  try {
    r1(f);
    const sha = commit(f.repo, { "src/a.ts": "refund counted\n" }, "fix: cart refund");
    const r = adopt(f, sha);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /holds S001-r1-1/);
    approve(f);
    assert.equal(settled(f).settled, true, JSON.stringify(settled(f)));
    f.cli("review-pack", "--write");
    const pack = readFileSync(join(f.d, "sprints/current/REVIEW-PACK.md"), "utf8");
    assert.match(pack, /Closed by adoption/);
    assert.match(pack, /S001-r1-1/);
    assert.match(pack, new RegExp(sha.slice(0, 10)));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F1: a finding with no file is held by a commit on a file of the story's sweep list", () => {
  const f = fixture();
  try {
    // A return whose finding names no file at all.
    let r0 = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", "STATUS: FINDINGS\nFINDINGS: 1\nREAD: src/a.ts, src/b.ts\nNOT_READ: none\n-----\n[bugs] the cart flow misses a refund\n"));
    assert.equal(r0.status, 0, r0.stderr);
    r0 = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    assert.equal(r0.status, 0, r0.stderr);
    const sha = commit(f.repo, { "src/b.ts": "refund\n" }, "fix: refund");
    const r = adopt(f, sha);
    assert.match(r.stdout, /holds S001-r1-1/, r.stdout + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F1: the owner's --answer holds the finding whatever the commit, and is recorded", () => {
  const f = fixture();
  try {
    r1(f);
    const sha = commit(f.repo, {}, "chore: nothing");
    const r = adopt(f, sha, "--answer", "owner: fixed in the other branch, take it");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /holds S001-r1-1/);
    const ev = f.events().find((e) => e.type === "fix_outside_adopted");
    assert.deepEqual(ev.findings, ["S001-r1-1"]);
    assert.equal(ev.answer, "owner: fixed in the other branch, take it");
    f.cli("review-pack", "--write");
    assert.match(readFileSync(join(f.d, "sprints/current/REVIEW-PACK.md"), "utf8"), /owner: fixed in the other branch/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
