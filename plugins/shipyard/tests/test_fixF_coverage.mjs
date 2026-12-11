/**
 * fixF (rev-E F2, F4, F6): the coverage gate reads the whole sprint diff,
 * says "unknown" when it cannot read it or its patterns are too slow, and
 * never lets a project tag that names no sprint story cover a criterion.
 *
 * Run: node --test tests/test_fixF_coverage.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, commit } from "./fixG_fixture.mjs";

const ENFORCE = "---\nexecution:\n  enforce_ac_coverage: true\n---\n";
function story(f, id, ns, extra = {}) {
  const sc = ns.map((n) => `  @AC-${n}${extra[n] ? ` @${extra[n]}` : ""} @e2e\n  Scenario: case ${n}\n    Given a\n`).join("\n");
  writeFileSync(join(f.d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntitle: "story ${id}"\ntype: story\nstatus: in-progress\nstory_points: 3\n---\n\n## Acceptance Criteria\n\n${sc}\n## Notes\n\nn/a\n`);
}
const cover = (f, head = f.head(), base = f.b0) => f.cli("verify-ac-coverage", "--base", base, "--head", head);
const big = (n) => Array.from({ length: n }, (_, i) => `const filler_${i} = "${"x".repeat(60)}";`).join("\n") + "\n";

// ---------------------------------------------------------------- F2: no size cliff

test("F2: a sprint diff over 1 MB is read whole: a marker in it covers its criterion", () => {
  const f = fixture({ config: ENFORCE });
  try {
    story(f, "S001", [1]); story(f, "S002", []);
    commit(f.repo, { "src/big.ts": big(25000), "src/a.test.ts": "// S001-AC-1\ntest('a', () => {});\n" }, "feat(P001): big");
    const r = cover(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /verify-ac-coverage: OK/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F2: a diff that cannot be read is unknown (exit 4, a red line), never orphans and never OK", () => {
  const f = fixture({ config: ENFORCE });
  try {
    story(f, "S001", [1]);
    const r = cover(f, f.head(), "0123456789abcdef0123456789abcdef01234567");
    assert.equal(r.status, 4, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /unknown: could not read the diff/);
    assert.doesNotMatch(r.stdout, /orphan AC/);
    assert.doesNotMatch(r.stdout, /: OK/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F2: unknown also with enforcement off (advisory mode never turns an unread diff into a pass)", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: false\n---\n" });
  try {
    story(f, "S001", [1]);
    const r = cover(f, f.head(), "0123456789abcdef0123456789abcdef01234567");
    assert.equal(r.status, 4, r.stdout + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- F6: one budget, slow is unknown

const HOSTILE_TEXT = ("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ".repeat(40) + "\n").repeat(200);
const SLOW = [String.raw`(?<ref>.*a.*b.*c.*d)`, String.raw`(?<ref>[\s\S]*?x[\s\S]*?y[\s\S]*?z)`];

test("F6: config set refuses a marker pattern that is slow on a fixed hostile text; nothing is written", () => {
  const f = fixture({ config: ENFORCE });
  try {
    for (const p of SLOW) {
      const r = f.cli("config", "set", "ac-marker-patterns", p);
      assert.equal(r.status, 2, `${p}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /too slow/);
    }
    const ok = f.cli("config", "set", "ac-marker-patterns", String.raw`@Tag\("(?<ref>[A-Z]\d+-S\d+)"\)`);
    assert.equal(ok.status, 0, ok.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F6: a slow pattern already in config.md makes the verdict unknown (exit 4), bounded in time, never silent orphans", () => {
  const f = fixture({ config: `---\nexecution:\n  enforce_ac_coverage: true\n  ac_marker_patterns: ${JSON.stringify(SLOW)}\n---\n` });
  try {
    story(f, "S001", [1]); story(f, "S002", []);
    const files = {};
    for (let i = 0; i < 12; i++) files[`src/t${i}.test.ts`] = HOSTILE_TEXT;
    commit(f.repo, files, "feat(P001): tests");
    const t0 = Date.now();
    const r = cover(f);
    const secs = (Date.now() - t0) / 1000;
    assert.equal(r.status, 4, r.stdout + r.stderr);
    assert.match(r.stdout, /unknown: patterns too slow/);
    assert.ok(secs < 25, `took ${secs} s`);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- F4: a project tag naming no sprint story

import { coverage, refsIn } from "../bin/ac-markers.mjs";
import { testSchemeNotes } from "../bin/infra.mjs";

const STORY_GROUP = { patterns: [{ source: "p", re: /@Tag\("(?<story>[A-Z]\d+)-S(?<n>\d+)"\)/g }] };

test("F4: a configured story-group tag whose story is no sprint story maps to nothing and is listed as unknown story", () => {
  const stories = [{ id: "S001", scenarios: [{ n: 3, tags: [] }, { n: 9, tags: [] }], aliases: [] }];
  const files = new Map([["src/a.test.kt", '@Tag("F065-S3")\n@Tag("F065-S9")\n']]);
  const r = coverage({ stories, files, cfg: STORY_GROUP, owners: () => ["S001"] });
  assert.deepEqual([...(r.covered.get("S001") ?? [])], []);
  assert.deepEqual(r.orphans, ["S001 AC-3", "S001 AC-9"]);
  assert.deepEqual(r.unknownStories, ["F065"]);
});

test("F4: the same tag naming a sprint story (id or ticket) still covers; the default AC form stays lenient", () => {
  const stories = [{ id: "S001", scenarios: [{ n: 3, tags: [] }], aliases: ["PROJ-7"] }, { id: "S002", scenarios: [{ n: 4, tags: [] }], aliases: [] }];
  const files = new Map([["src/a.test.kt", '@Tag("S001-S3")\n// X999-AC-4\n']]);
  const r = coverage({ stories, files, cfg: STORY_GROUP, owners: () => null });
  assert.deepEqual([...r.covered.get("S001")], [3]);
  assert.deepEqual([...r.covered.get("S002")], [4]);
  assert.deepEqual(r.unknownStories, []);
});

test("F4: verify-ac-coverage names an unknown story and does not count its tag", () => {
  const f = fixture({ config: `---\nexecution:\n  enforce_ac_coverage: true\n  ac_marker_patterns: ${JSON.stringify([String.raw`@Tag\("(?<story>[A-Z]\d+)-S(?<n>\d+)"\)`])}\n---\n` });
  try {
    story(f, "S001", [3]); story(f, "S002", []);
    const sha = commit(f.repo, { "src/a.test.kt": '@Tag("F065-S3")\nfun t() {}\n' }, "feat(P001): test");
    f.ev({ type: "task_commit_anchored", task: "P001", sha });
    const r = cover(f);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /S001 AC-3/);
    assert.match(r.stdout, /unknown story F065/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

function schemeFixture(storyTags) {
  const f = fixture();
  story(f, "S001", [1, 2], storyTags);
  const files = {};
  for (let i = 1; i <= 3; i++) files[`src/T${i}Test.kt`] = `class T${i}Test {\n  @Tag("F065-S${i}")\n  fun a() {}\n}\n`;
  commit(f.repo, files, "tests");
  return f;
}

test("F4: infra check says what the story group must be, and with spec scenario ids and no tag line in a story file suggests nothing", () => {
  const f = schemeFixture({});
  try {
    const n = testSchemeNotes(f.d, f.repo).join("\n");
    assert.match(n, /scenario tags/);
    assert.doesNotMatch(n, /config set ac-marker-patterns/);
    assert.match(n, /no honest mapping/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("F4: infra check suggests a ref-style pattern when story files carry the spec scenario ids on their tag lines", () => {
  const f = schemeFixture({ 1: "F065-S1", 2: "F065-S2" });
  try {
    const n = testSchemeNotes(f.d, f.repo).join("\n");
    assert.match(n, /config set ac-marker-patterns '[^']*\(\?<ref>/);
    assert.doesNotMatch(n, /\(\?<story>/);
    assert.match(n, /tag line/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
