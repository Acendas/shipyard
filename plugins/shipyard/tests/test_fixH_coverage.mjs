/**
 * fixH (rev-F G9): with no tagged acceptance criterion in any sprint story
 * (the pre-adoption valve), an unreadable sprint diff is not exit 4: the
 * result stays the old advisory one (exit 0). A project with tagged criteria
 * still gets exit 4.
 *
 * Run: node --test tests/test_fixH_coverage.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture } from "./fixG_fixture.mjs";

const BAD = "0123456789abcdef0123456789abcdef01234567";
const cover = (f) => f.cli("verify-ac-coverage", "--base", BAD, "--head", f.head());

for (const [name, cfg] of [["enforce default", ""], ["enforce off", "---\nexecution:\n  enforce_ac_coverage: false\n---\n"]]) {
  test(`G9: no tagged criteria (${name}), an unreadable range stays advisory: exit 0`, () => {
    const f = fixture({ config: cfg });
    try {
      const r = cover(f);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /no @AC-<n> tags/);
      assert.doesNotMatch(r.stdout + r.stderr, /unknown: could not read/);
    } finally { rmSync(f.base, { recursive: true, force: true }); }
  });
}

test("G9 control: with a tagged criterion, an unreadable range is still unknown (exit 4)", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "spec/stories/S001-x.md"), "---\nid: S001\ntitle: \"story S001\"\ntype: story\nstatus: in-progress\nstory_points: 3\n---\n\n## Acceptance Criteria\n\n  @AC-1 @e2e\n  Scenario: case 1\n    Given a\n");
    const r = cover(f);
    assert.equal(r.status, 4, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /unknown: could not read the diff/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
