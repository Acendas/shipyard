/**
 * gapD D1: acceptance coverage understands a project's own scenario tags,
 * tells two stories' AC-1 apart, and is checked when a step returns.
 *
 * Run: node --test tests/test_gapD_ac_markers.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, commit } from "./fixG_fixture.mjs";
import { coverage, readMarkerConfig, refsIn, storyScenarios } from "../bin/ac-markers.mjs";

/** A story file with tagged scenarios; `extra` adds the project's own tags per AC number. */
function story(f, id, ns, extra = {}) {
  const sc = ns.map((n) => `  @AC-${n}${extra[n] ? ` @${extra[n]}` : ""} @e2e\n  Scenario: case ${n}\n    Given a\n`).join("\n");
  writeFileSync(join(f.d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntitle: "story ${id}"\ntype: story\nstatus: in-progress\nstory_points: 3\n---\n\n## Acceptance Criteria\n\n${sc}\n## Notes\n\nn/a\n`);
}
const cover = (f, head = f.head()) => f.cli("verify-ac-coverage", "--base", f.b0, "--head", head);
const anchor = (f, step, sha) => f.ev({ type: "task_commit_anchored", task: step, sha });

// ---------------------------------------------------------------- (a) the setting

test("D1a: config set ac-marker-patterns keeps a pattern with quotes, backslashes, brackets and # exactly", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: true\n---\n" });
  try {
    const p = String.raw`@Tag\("(?<ref>[A-Z]\d+-S\d+)"\)`;
    let r = f.cli("config", "set", "ac-marker-patterns", p);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(readMarkerConfig(f.d).patterns.map((x) => x.source), [p]);
    const hash = String.raw`#\s*scenario:\s*(\w+-S\d+)`;
    r = f.cli("config", "set", "ac-marker-patterns", JSON.stringify([p, hash]));
    assert.equal(r.status, 0, r.stderr);
    const cfg = readMarkerConfig(f.d);
    assert.deepEqual(cfg.patterns.map((x) => x.source), [p, hash]);
    assert.deepEqual(cfg.problems, []);
    r = f.cli("config", "set", "ac-marker-example", '@Tag("F012-S3")');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readMarkerConfig(f.d).example, '@Tag("F012-S3")');
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D1a: an unsafe pattern or one with no group is refused and nothing is written", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: true\n---\n" });
  try {
    for (const bad of ["(a+)+b", "AC-\\d+", "[unclosed"]) {
      const r = f.cli("config", "set", "ac-marker-patterns", bad);
      assert.equal(r.status, 2, `${bad}: ${r.stdout}${r.stderr}`);
    }
    assert.doesNotMatch(readFileSync(join(f.d, "config.md"), "utf8"), /ac_marker_patterns/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D1a: refsIn reads the default form, a story-qualified form and a project pattern", () => {
  const cfg = { patterns: [{ source: "x", re: /@Tag\("(?<ref>[A-Z]\d+-S\d+)"\)/g }] };
  const { refs } = refsIn('// AC-1\n// S002-AC-3\n@Tag("F012-S4")\n', cfg);
  assert.deepEqual(refs, [{ story: null, n: 1, tag: null }, { story: "S002", n: 3, tag: null }, { story: null, n: null, tag: "F012-S4" }]);
  assert.deepEqual(storyScenarios("## Acceptance Criteria\n\n  @AC-1 @F012-S1 @e2e\n  Scenario: a\n"), [{ n: 1, tags: ["F012-S1", "e2e"] }]);
});

test("D1a: verify-ac-coverage counts the project's own tags once the pattern is set; the default form is unchanged", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: true\n---\n" });
  try {
    story(f, "S001", [1, 2], { 1: "F012-S1", 2: "F012-S2" });
    story(f, "S002", [1], { 1: "F013-S1" });
    const h = commit(f.repo, { "test/CartTest.kt": '@Tag("F012-S1")\nfun a() {}\n@Tag("F012-S2")\nfun b() {}\n', "test/PayTest.kt": "// S002-AC-1\nfun c() {}\n" }, "test(P001): tagged");
    let r = cover(f, h);
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stdout, /S001 AC-1/);
    assert.match(r.stdout, /orphan test file/);
    r = f.cli("config", "set", "ac-marker-patterns", String.raw`@Tag\("(?<ref>[A-Z]\d+-S\d+)"\)`);
    assert.equal(r.status, 0, r.stderr);
    r = cover(f, h);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /verify-ac-coverage: OK/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- (b) two stories' AC-1

test("D1b: an AC-1 in a file only story A's steps changed does not cover story B's AC-1", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: true\n---\n" });
  try {
    story(f, "S001", [1]);
    story(f, "S002", [1]);
    f.step("P003", "S001");
    const h = commit(f.repo, { "src/a.ts": "// AC-1\nexport const a = 1;\n" }, "feat(P003): marker");
    anchor(f, "P003", h);
    let r = cover(f, h);
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stdout, /S002 AC-1/);
    assert.doesNotMatch(r.stdout, /S001 AC-1/);
    // a story-qualified marker names its story wherever it is
    f.step("P004", "S001");
    const h2 = commit(f.repo, { "src/a.ts": "// AC-1\n// S002-AC-1\nexport const a = 1;\n" }, "feat(P004): qualified");
    anchor(f, "P004", h2);
    r = cover(f, h2);
    assert.equal(r.status, 0, r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D1b: with no attribution on record an unqualified marker counts for every story as before", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: true\n---\n" });
  try {
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), JSON.stringify({ type: "sprint_started", sprint: "sprint-001" }) + "\n");
    story(f, "S001", [1]);
    story(f, "S002", [1]);
    const h = commit(f.repo, { "src/z.ts": "// AC-1\n" }, "feat: no step");
    const r = cover(f, h);
    assert.equal(r.status, 0, r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- (c) early: at the step's return

function testStep(f, id, storyId, proves) {
  writeFileSync(join(f.d, "spec/steps", `${id}-t.md`), `---\nid: ${id}\ntype: step\nkind: feature\nstory: ${storyId}\nstatus: in-progress\nproves: [${proves.join(", ")}]\n---\n`);
}

test("D1c: accept-return names a claimed scenario with no marker in the step's own files, and still accepts", () => {
  const f = fixture();
  try {
    story(f, "S001", [1, 2]);
    testStep(f, "P003", "S001", ["AC-1", "AC-2"]);
    const h = commit(f.repo, { "test/cart.test.ts": "// AC-1\ntest('a', () => {});\n" }, "test(P003): cart");
    const r = f.cli("step", "accept-return", "P003", "sprint=sprint-001", "wave=1", `commit=${h}`, `base=${f.p2}`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /accepted complete return/);
    assert.match(r.stdout, /note: P003 claims AC-2 with no marker in its own files/);
    assert.match(r.stdout, /S001-AC-2/);
    assert.ok(f.events().some((e) => e.type === "step_ac_markers_missing" && e.step === "P003" && e.missing === "AC-2"));
    // the warm fix the note asks for: the same builder adds the marker and its return is accepted again
    const h2 = commit(f.repo, { "test/cart.test.ts": "// AC-1\ntest('a', () => {});\n// S001-AC-2\ntest('b', () => {});\n" }, "test(P003): mark AC-2");
    const r2 = f.cli("step", "accept-return", "P003", "sprint=sprint-001", "wave=1", `commit=${h2}`, `base=${f.p2}`);
    assert.equal(r2.status, 0, r2.stderr + r2.stdout);
    assert.doesNotMatch(r2.stdout, /no marker/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D1c: a step whose claims are all marked gets no note", () => {
  const f = fixture();
  try {
    story(f, "S001", [1]);
    testStep(f, "P003", "S001", ["AC-1"]);
    const h = commit(f.repo, { "test/cart.test.ts": "// AC-1\n" }, "test(P003): cart");
    const r = f.cli("step", "accept-return", "P003", "sprint=sprint-001", "wave=1", `commit=${h}`, `base=${f.p2}`);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /no marker/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- (d) the suggestion, (e) the brief line

test("D1d: infra check suggests the setting when the tests carry a scenario-tag scheme, and sets nothing", () => {
  const f = fixture({ config: "---\ntest_commands:\n  unit: node t.mjs\n---\n" });
  try {
    // rev-E F4: the story group is suggested only when the tags' first part names stories (here S001, S002).
    commit(f.repo, { "test/ATest.kt": '@Tag("S001-S1")\n@Tag("S001-S2")\n', "test/BTest.kt": '@Tag("S002-S1")\n', "test/CTest.kt": '@Tag("S002-S2")\n' }, "tests");
    const r = f.cli("infra", "check");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /scenario tags/);
    assert.match(r.stdout, /config set ac-marker-patterns/);
    assert.doesNotMatch(readFileSync(join(f.d, "config.md"), "utf8"), /ac_marker_patterns/);
    // the suggested pattern reads every one of those tags
    const re = new RegExp(r.stdout.match(/ac-marker-patterns '([^']+)'/)[1], "g");
    assert.equal([...'@Tag("S001-S1")\n@Tag("S002-S2")'.matchAll(re)].map((m) => `${m.groups.story}:${m.groups.n}`).join(","), "S001:1,S002:2");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D1e: the rubric's JSON carries the marker line, from the setting", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: true\n---\n" });
  try {
    let r = f.cli("rubric", "--step", "P001", "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.match(JSON.parse(r.stdout).markers, /S001-AC-<n>/);
    f.cli("config", "set", "ac-marker-patterns", String.raw`@Tag\("(?<ref>[A-Z]\d+-S\d+)"\)`);
    f.cli("config", "set", "ac-marker-example", '@Tag("F012-S3")');
    r = f.cli("rubric", "--step", "P001", "--json");
    assert.match(JSON.parse(r.stdout).markers, /project's own scenario tag, written like @Tag\("F012-S3"\)/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D1: the risk score reads the same markers: a project tag counts, so no_ac_markers is not raised", async () => {
  const { technicalSignals } = await import("../bin/risk.mjs");
  const f = fixture();
  try {
    const h = commit(f.repo, { "src/pay.ts": "export const pay = 1;\n", "test/PayTest.kt": '@Tag("F013-S1")\nfun p() {}\n' }, "feat: pay");
    const cfg = { patterns: [{ source: "x", re: /@Tag\("(?<ref>[A-Z]\d+-S\d+)"\)/g }] };
    assert.equal(technicalSignals({ base: f.p2, head: h, cwd: f.repo }).ac_markers, 0, "the default form alone sees none");
    assert.equal(technicalSignals({ base: f.p2, head: h, cwd: f.repo, markerCfg: cfg }).ac_markers, 1);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- story files that tag only @AC-<n>

test("D1a: a pattern with story and n groups maps a project tag to @AC-<n> of the story it names, by id or ticket", () => {
  const f = fixture({ config: "---\nexecution:\n  enforce_ac_coverage: true\n---\n" });
  try {
    story(f, "S001", [1, 2]);
    story(f, "S002", [1]);
    // S002 is known to its tests by its ticket
    const p2 = join(f.d, "spec/stories", "S002-x.md");
    writeFileSync(p2, readFileSync(p2, "utf8").replace("type: story", "type: story\nticket: F013"));
    const h = commit(f.repo, { "test/CartTest.kt": '@Tag("S001-S1")\n@Tag("S001-S2")\n', "test/PayTest.kt": '@Tag("F013-S1")\n' }, "test(P001): tagged");
    let r = f.cli("config", "set", "ac-marker-patterns", String.raw`@Tag\("(?<story>[A-Z]\d+)-S(?<n>\d+)"\)`);
    assert.equal(r.status, 0, r.stderr);
    r = cover(f, h);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /verify-ac-coverage: OK/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D1b: a qualifier that names no sprint story is read as unqualified, never lost", () => {
  const cfg = { patterns: [] };
  const stories = [{ id: "S001", scenarios: [{ n: 2, tags: [] }] }];
  const r = coverage({ stories, files: new Map([["src/a.ts", "// F007-AC-2\n"]]), cfg });
  assert.deepEqual(r.orphans, []);
});
