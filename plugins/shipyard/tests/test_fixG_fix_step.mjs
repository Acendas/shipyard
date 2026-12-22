/** fixG: fix steps are never written twice, depend only on planned steps, and tidy has its own count. Run: node --test tests/test_fixG_fix_step.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, RET } from "./fixG_fixture.mjs";

const ROUND1 = [
  ["[bugs][confidence:90]", "src/a.ts", 4, "off by one", ["  kind: defect"]],
  ["[bugs][confidence:90]", "src/b.ts", 5, "null deref", ["  kind: defect"]],
  ["[patterns][confidence:85]", "src/b.ts", 9, "rename x", ["  kind: tidy", "  class: naming"]],
];
const created = (f) => f.events().filter((e) => e.type === "patch_step_created");

test("#7 a second `fixes` call writes no step for findings already held, and fix-step add refuses them by name", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], ROUND1)));
    assert.equal(r.status, 0, r.stderr);
    const out1 = join(f.base, "fx1.json");
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out1);
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("sprint", "fix-step", "add", "--input", out1);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(created(f).length, 3);
    const out2 = join(f.base, "fx2.json");
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out2);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout + r.stderr, /already held|already in step/);
    // replay the first file: every finding in it is held, so nothing is written
    r = f.cli("sprint", "fix-step", "add", "--input", out1);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /S001-r1-1 is held by P\d+/);
    assert.equal(created(f).length, 3, "no duplicate steps");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#7 a finding whose step is blocked or parked may get a new step (never a dead end)", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts"], [ROUND1[0]])));
    const add = () => f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix off by one", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "npm test");
    let r = add();
    assert.equal(r.status, 0, r.stderr);
    const id = r.stdout.match(/^(P\d+)/m)[1];
    assert.equal(add().status, 3, "held by a live step");
    f.setStatus(id, "blocked");
    r = add();
    assert.equal(r.status, 0, r.stderr + r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#12 a dependency must be a step of the plan's waves", () => {
  const f = fixture();
  try {
    f.step("P009", "S001", "pending");
    const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix x", "--from", "review", "--touches", "src/a.ts", "--probe", "npm test", "--depends", "P009", "--dry-run");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /P009 is in no wave/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#14 the tidy step is judged against its own round, not the last one", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], ROUND1)));
    const out1 = join(f.base, "fx1.json");
    f.cli("story-review", "fixes", "S001", "--probe", "npm test", "--out", out1);
    // add only the defect steps of round 1
    const j = JSON.parse(readFileSync(out1, "utf8"));
    const defects = join(f.base, "d.json");
    writeFileSync(defects, JSON.stringify({ fixes: j.fixes.filter((x) => !x.tidy) }));
    assert.equal(f.cli("sprint", "fix-step", "add", "--input", defects).status, 0);
    // round 2 finds a new defect, not yet in a step
    f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r2.md", RET(["src/c.ts"], [["[bugs][confidence:90]", "src/c.ts", 2, "new bug"]])));
    // round 1's tidy step: its own round's defects are all held
    const tidy = join(f.base, "t.json");
    writeFileSync(tidy, JSON.stringify({ fixes: j.fixes.filter((x) => x.tidy).map((x) => ({ ...x, depends: [] })) }));
    const r = f.cli("sprint", "fix-step", "add", "--input", tidy, "--dry-run");
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#11 tidy steps are counted apart from the fix budget and shown", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], ROUND1)));
    const out1 = join(f.base, "fx1.json");
    f.cli("story-review", "fixes", "S001", "--probe", "npm test", "--out", out1);
    const r = f.cli("sprint", "fix-step", "add", "--input", out1);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /fix steps: 2 of \d+ planned/);
    assert.match(r.stdout, /1 tidy step/);
    const b = JSON.parse(f.cli("patch-budget", "--json").stdout);
    assert.equal(b.used, 2);
    assert.equal(b.tidy_steps, 1);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("(j) the probe hint can be pasted: no double quotes inside double quotes", () => {
  const f = fixture();
  try {
    const p = join(f.d, "spec/stories/S001-x.md");
    writeFileSync(p, readFileSync(p, "utf8").replace("story_points: 3\n", 'story_points: 3\nuser_flow_probe: ./gradlew test --tests "*Band*"\n'));
    const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix x", "--from", "review", "--touches", "src/a.ts", "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /--probe '\.\/gradlew test --tests "\*Band\*"'/);
    assert.doesNotMatch(r.stdout, /--probe "[^"]*"\*Band/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#20 an absolute path inside the project becomes relative in `fixes` and `fix-step add`; the overlap check then sees it", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts"], [["[bugs][confidence:90]", join(f.repo, "src/a.ts"), 4, "off by one", ["  kind: defect"]]])));
    assert.equal(r.status, 0, r.stderr);
    const out1 = join(f.base, "fx1.json");
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test", "--out", out1);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(out1, "utf8")).fixes[0].touches, ["src/a.ts"]);
    // one step names src/a.ts; a second names it by absolute path: one file, so not one wave
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix a", "--from", "review", "--touches", "src/a.ts", "--probe", "npm test", "--json");
    assert.equal(r.status, 0, r.stderr);
    const w1 = JSON.parse(r.stdout).steps[0].wave;
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix a again", "--from", "review", "--touches", join(f.repo, "src/a.ts"), "--probe", "npm test", "--json");
    assert.equal(r.status, 0, r.stderr);
    const s2 = JSON.parse(r.stdout).steps[0];
    assert.ok(s2.wave > w1, `same file, later wave (got ${s2.wave} after ${w1})`);
    const p = readFileSync(join(f.d, "spec/steps", readdirSync(join(f.d, "spec/steps")).find((n) => n.startsWith(`${s2.id}-`))), "utf8");
    assert.match(p, /touches: \["src\/a\.ts"\]/);
    // a path outside the project is kept as written, and named (a file of the data folder is refused: #21)
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix a shared note", "--from", "review", "--touches", join(f.base, "elsewhere/notes.md"), "--probe", "npm test", "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /notes\.md is outside the project folder/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
