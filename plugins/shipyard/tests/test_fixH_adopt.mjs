/**
 * fixH (rev-F G1): `sprint fix-step adopt --finding` holds a finding only with
 * a commit on the finding's own file (through spellings()), never on another
 * file whose path merely ends the same way. A finding that names a bare file
 * name (no '/') is held only by a file of the story's sweep list with exactly
 * that name.
 *
 * Run: node --test tests/test_fixH_adopt.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";

const r1 = (f, file) => {
  let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [["[bugs]", file, 3, "the cart total ignores a refund"]])));
  assert.equal(r.status, 0, r.stderr);
  r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
  assert.equal(r.status, 0, r.stderr);
};
const approve = (f) => f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r2.md", RET(["src/a.ts", "src/b.ts"], [])));
const adopt = (f, sha) => f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", sha.slice(0, 10), "--finding", "S001-r1-1");

test("G1: a commit on vendor/src/a.ts does not hold a finding on src/a.ts, and the story does not settle", () => {
  const f = fixture();
  try {
    r1(f, "src/a.ts");
    const r = adopt(f, commit(f.repo, { "vendor/src/a.ts": "x\n" }, "chore: vendor"));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /S001-r1-1 is not held/);
    approve(f);
    assert.equal(storySettled(f.events(), "S001", "sprint-001").settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("G1: a finding naming a bare a.ts is not held by lib/other/a.ts, a file outside the story's sweep list", () => {
  const f = fixture();
  try {
    r1(f, "a.ts");
    const r = adopt(f, commit(f.repo, { "lib/other/a.ts": "x\n" }, "chore: other a"));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /S001-r1-1 is not held/);
    assert.doesNotMatch(r.stdout, /holds S001-r1-1/);
    approve(f);
    assert.equal(storySettled(f.events(), "S001", "sprint-001").settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("G1 control: a bare a.ts is held by src/a.ts, the story's own file with that name", () => {
  const f = fixture();
  try {
    r1(f, "a.ts");
    const r = adopt(f, commit(f.repo, { "src/a.ts": "refund counted\n" }, "fix: cart refund"));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /holds S001-r1-1/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("G1: a finding with no file is not held by vendor/src/b.ts, a file outside the story's sweep list that ends like one in it", () => {
  const f = fixture();
  try {
    let r0 = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", "STATUS: FINDINGS\nFINDINGS: 1\nREAD: src/a.ts, src/b.ts\nNOT_READ: none\n-----\n[bugs] the cart flow misses a refund\n"));
    assert.equal(r0.status, 0, r0.stderr);
    r0 = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    assert.equal(r0.status, 0, r0.stderr);
    const r = adopt(f, commit(f.repo, { "vendor/src/b.ts": "x\n" }, "chore: vendor"));
    assert.match(r.stdout, /S001-r1-1 is not held/, r.stdout + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
