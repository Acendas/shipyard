/**
 * fixI (rev-F2 N-A): `sprint fix-step adopt` works when the project's folder
 * (`.project-root`) is a sub-folder of its git repository. The repository is
 * found the way `story-review files` finds it; file matching keeps the
 * project folder's prefix, so a commit on the finding's own file holds it and
 * a commit on vendor/<same suffix> does not. `repoFor` itself is unchanged.
 *
 * Run: node --test tests/test_fixI_adopt_subfolder.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { repoFor } from "../bin/branches.mjs";

function sub(findFile) {
  const f = fixture();
  const p = commit(f.repo, { "app/src/a.ts": "a\n".repeat(20), "app/README.md": "x\n" }, "feat(P001): app cart");
  f.ev({ type: "task_commit_anchored", task: "P001", sha: p });
  writeFileSync(join(f.d, ".project-root"), join(f.repo, "app") + "\n");
  let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts"], [["[bugs]", findFile, 3, "the cart total ignores a refund"]])));
  assert.equal(r.status, 0, r.stderr);
  r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
  assert.equal(r.status, 0, r.stderr);
  return f;
}
const adopt = (f, sha) => f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", sha.slice(0, 10), "--finding", "S001-r1-1");

test("N-A: sub-folder project, finding src/a.ts (project-relative): a commit on app/src/a.ts holds it", () => {
  const f = sub("src/a.ts");
  try {
    const r = adopt(f, commit(f.repo, { "app/src/a.ts": "refund counted\n" }, "fix: cart refund"));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /holds S001-r1-1/, r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("N-A: sub-folder project, finding app/src/a.ts (repository-relative): a commit on app/src/a.ts holds it", () => {
  const f = sub("app/src/a.ts");
  try {
    const r = adopt(f, commit(f.repo, { "app/src/a.ts": "refund counted\n" }, "fix: cart refund"));
    assert.match(r.stdout, /holds S001-r1-1/, r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("N-A: sub-folder project: a commit on app/vendor/src/a.ts does not hold a finding on src/a.ts", () => {
  const f = sub("src/a.ts");
  try {
    const r = adopt(f, commit(f.repo, { "app/vendor/src/a.ts": "x\n" }, "chore: vendor"));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /adopted 1 commit/, r.stdout);
    assert.match(r.stdout, /S001-r1-1 is not held/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("N-A control: repoFor still names no repository for a sub-folder breadcrumb (branch sweeps stay off)", () => {
  const f = sub("src/a.ts");
  try {
    assert.equal(repoFor(f.d), null);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
