/** fixG: the review pack prints an unparsed round as "not parsed" and lists a no-change close as a decision. Run: node --test tests/test_fixG_review_pack.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { fixture, RET } from "./fixG_fixture.mjs";

test("(e) the pack says a round's findings were not parsed, never 0", () => {
  const f = fixture();
  try {
    const ret = f.ret("odd.md", "STATUS: FINDINGS\nFINDINGS: 3\nREAD: src/a.ts, src/b.ts\nNOT_READ: none\n1. src/a.ts:3 wrong total\n");
    assert.equal(f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "3", "--returns", ret).status, 0);
    const r = f.cli("review-pack");
    assert.match(r.stdout, /S001[^\n]*findings not parsed/);
    assert.doesNotMatch(r.stdout, /S001[^\n]*review round, findings 0/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("(b) a finding closed with no change is listed under decisions made without asking", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [["[bugs][confidence:90]", "src/a.ts", 4, "off by one"]])));
    f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r2.md", RET(["src/a.ts"], [], ["NOT_REPRODUCED: S001-r1-1"])));
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1", "--reason", "the loop bound was right all along").status, 0);
    const r = f.cli("review-pack");
    assert.match(r.stdout, /story_review_no_change[^\n]*S001-r1-1/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
