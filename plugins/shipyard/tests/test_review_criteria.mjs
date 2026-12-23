/**
 * A review finding that asks for one more test on code that is right is a criterion the story does
 * not have, not a defect: no fix step, no further round, listed for the story's next discussion.
 * Run: node --test tests/test_review_criteria.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, readFileSync } from "node:fs";
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";
import { findingClass, isCriterionFinding, parseReturn } from "../bin/review-rounds.mjs";
import { isStepSpawn } from "../bin/vocab.mjs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const settledOf = (f) => storySettled(f.events(), "S001", "sprint-001");
const CRIT = ["[S001][PARTIAL]", "src/a.ts", 4, "AC 1: no test lists the same month of the previous year", ["  reason: The code is correct by reading. No source change is needed.", "  kind: criterion"]];
const CRIT2 = ["[tests][confidence:85]", "tests/a.test.ts", 9, "S001-AC-2: no test checks a line number in a CRLF file", ["  kind: criterion"]];
const BUG = ["[bugs][confidence:90]", "src/a.ts", 4, "off by one", ["  kind: defect"]];

test("class: a criterion only on the reviewer's explicit kind, never read from its prose", () => {
  const pr = parseReturn(RET(["src/a.ts"], [CRIT, CRIT2, BUG]));
  assert.deepEqual(pr.findings.map((f) => findingClass(f)), ["criterion", "criterion", "defect"]);
  // the independent review's probes: each of these was a criterion when the prose was read
  const prose = [
    ["[observability]", "src/a.ts", 4, "the caller drops the parser's error", ["  reason: The parser code is correct but the caller drops the error.", "  kind: defect"]],
    ["[S001][PARTIAL]", "src/a.ts", 4, "AC 2: the test asserts on a stub", ["  reason: The implementation is correct as far as I read it, but the test mocks the store and asserts on the mock.", "  kind: defect"]],
    ["[S001][PARTIAL]", "src/a.ts", 4, "AC 1: weak test", ["  reason: the code is correct, but expect(true).toBe(true) can never fail", "  kind: criterion"]],
    ["[S001][PARTIAL]", "src/a.ts", 4, "AC 2: the mock store is checked", ["  reason: the test asserts on the mock, so the criterion is not proven", "  kind: criterion"]],
    ["[tests]", "tests/a.test.ts", 4, "rb-tests-then-asserted: the Then of AC 1 has no check", ["  kind: criterion"]],
  ];
  assert.deepEqual(parseReturn(RET(["src/a.ts"], prose)).findings.map((f) => findingClass(f)), ["defect", "defect", "defect", "defect", "defect"]);
  const tester = "PERSPECTIVE: tester\n" + RET(["tests/a.test.ts"], [["[S001][PARTIAL]", "tests/a.test.ts", 3, "AC 1: only the page load is checked", ["  kind: criterion"]]]);
  assert.deepEqual(parseReturn(tester).findings.map((f) => findingClass(f)), ["defect"], "the tester's findings are about proof: never a criterion");
});

test("class: nothing that says the product is wrong, and no test that cannot fail, is ever a criterion", () => {
  const no = [
    { kind: "criterion", concern: "MISSING", summary: "AC 2 is not implemented" },
    { kind: "criterion", concern: "OVER-BUILT", summary: "an export nobody asked for" },
    { kind: "criterion", concern: "bugs", summary: "off by one" },
    { kind: "criterion", concern: "security", summary: "no check of the path" },
    { kind: "criterion", concern: "tests", summary: "this test can never fail" },
    { kind: "criterion", concern: "tests", summary: "weak", class: "asserts-nothing" },
    { kind: "criterion", concern: "PARTIAL", summary: "the Then is not asserted", item: "1" },
    { kind: "criterion", concern: "done", source: "done-rule", summary: "done rule: changelog" },
    { kind: "criterion", concern: "mutation", mutant: "m1", summary: "survivor" },
    { kind: "defect", concern: "tests", summary: "no test for the empty file" },
    { kind: null, concern: "PARTIAL", summary: "no edge case" },
    { kind: "tidy", concern: "PARTIAL", item: "4", summary: "one scenario, two tests" },
    // an allow-list: unknown, misspelt or missing concern is a defect
    { kind: "criterion", concern: null, summary: "refund path returns the wrong sign" },
    { kind: "criterion", concern: "silent-failure", summary: "catch swallows the write error" },
    { kind: "criterion", concern: "bugs: logic", summary: "off by one" },
    { kind: "criterion", concern: "performance", summary: "N+1 query per row" },
    { kind: "criterion", concern: "design", summary: "button is off-screen" },
    { kind: "criterion", concern: "inline-fix", summary: "off by one in page count" },
    { kind: "criterion", concern: "patch-task", summary: "scenario 'export empty month' has no implementation and no test" },
    { kind: "criterion", concern: "PARTIAL", perspective: "tester", summary: "the Then is weak" },
  ];
  for (const f of no) assert.equal(isCriterionFinding(f), false, JSON.stringify(f));
  assert.equal(findingClass({ kind: "tidy", concern: "PARTIAL", item: "4", perspective: "tester", summary: "two tests" }), "tidy");
  const json = parseReturn(JSON.stringify({ read: ["src/a.ts"], findings: ["src/a.ts:4 [kind:criterion] off by one"], gaps: ["src/a.ts:9 [kind:criterion] scenario 'refund' is not implemented"] }));
  assert.deepEqual(json.findings.map((f) => findingClass(f)), ["defect", "defect"], "a JSON string with no concern is a defect");
  assert.equal(findingClass(parseReturn(JSON.stringify({ read: ["a"], findings: ["tests/a.test.ts:4 [kind:criterion] [concern:tests] no test for a CRLF file"] })).findings[0]), "criterion");
  assert.equal(isCriterionFinding({ kind: "criterion", concern: "patch-task", summary: "No test covers month 00" }), true);
});

test("a round that holds only criteria is recorded as approve, settles, and gets no fix step", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--spec", "FINDINGS", "--code", "FINDINGS", "--code-findings", "1", "--returns", [f.ret("spec.md", RET(["src/a.ts", "src/b.ts"], [CRIT])), f.ret("code.md", RET(["src/a.ts", "src/b.ts"], [CRIT2]))].join(","));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /recorded as approve, not changes/);
    assert.match(r.stdout, /0 defect, 0 tidy, 2 criteria the story does not have/);
    assert.equal(settledOf(f).settled, true, r.stdout + r.stderr);
    const ev = f.events().filter((e) => e.type === "story_reviewed").pop();
    assert.equal(ev.verdict, "approve");
    assert.equal(ev.criteria, 2);
    assert.equal(ev.criteria_only, true);
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /holds no defect: nothing to fix/);
    r = f.cli("story-review", "criteria", "S001");
    assert.match(r.stdout, /S001-r1-1 .*previous year/);
    assert.match(r.stdout, /S001-r1-2 .*CRLF/);
    r = f.cli("story-review", "criteria", "--json");
    assert.equal(JSON.parse(r.stdout).criteria.length, 2);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a round with a defect and a criterion stays changes: the defect gets the fix step, the criterion none", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [BUG, CRIT])));
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /recorded as approve/);
    assert.match(r.stdout, /1 defect, 0 tidy, 1 criterion the story does not have/);
    assert.equal(settledOf(f).settled, false);
    const out = join(f.base, "fixes.json");
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test", "--out", out);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const fixes = JSON.parse(readFileSync(out, "utf8")).fixes;
    assert.equal(fixes.length, 1);
    assert.equal(fixes[0].finding, "S001-r1-1");
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    assert.doesNotMatch(r.stdout + r.stderr, /S001-r1-2/, "a criterion is not a finding left without a fix step");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a confirming round that holds only criteria confirms the fix; it does not open another round", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [BUG])));
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix off by one", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "npm test");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const id = r.stdout.match(/^(P\d+)/m)[1];
    commit(f.repo, { "src/a.ts": "fixed\n" }, `fix(${id}): off by one`);
    f.setStatus(id, "done");
    r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r2.md", RET(["src/a.ts"], [CRIT2])));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /recorded as approve, not changes/);
    assert.equal(f.events().filter((e) => e.type === "story_reviewed").pop().criteria_only, true);
    assert.equal(settledOf(f).settled, true, r.stdout + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a criteria-only round stays changes while a reviewer's return may be missing, and cannot be sent to fix steps", () => {
  const spec2 = (f) => f.ret("spec.md", RET(["src/a.ts", "src/b.ts"], [CRIT, CRIT]));
  const cases = [
    ["the code reviewer's return not saved", (f) => ["--spec", "FINDINGS", "--code", "FINDINGS", "--code-findings", "2", "--returns", spec2(f)], /2 reviewer returns were expected/],
    ["the spec return not saved, no counts", (f) => ["--spec", "FINDINGS", "--code", "FINDINGS", "--returns", f.ret("code.md", RET(["src/a.ts", "src/b.ts"], [CRIT2]))], /2 reviewer returns were expected/],
    ["a return path that cannot be read", (f) => ["--code", "FINDINGS", "--returns", `${f.ret("code.md", RET(["src/a.ts", "src/b.ts"], [CRIT2]))},${join(f.base, "typo.md")}`], /could not be read/],
    ["the gap return not saved", (f) => ["--spec", "FINDINGS", "--gaps", "1", "--code", "CLEAN", "--returns", `${f.ret("spec.md", RET(["src/a.ts", "src/b.ts"], [CRIT]))},${f.ret("code.md", RET(["src/a.ts"], []))}`], /gap analysis was counted/],
    ["more code findings counted than saved", (f) => ["--code", "FINDINGS", "--code-findings", "3", "--returns", f.ret("code.md", RET(["src/a.ts", "src/b.ts"], [CRIT2]))], /--code-findings 3 is more/],
    ["a return that says 3 and holds 1", (f) => ["--code", "FINDINGS", "--returns", f.ret("code.md", RET(["src/a.ts", "src/b.ts"], [CRIT2]).replace("FINDINGS: 1", "FINDINGS: 3") + "bugs: src/a.ts:4 off by one\n")], /says it holds 3 findings and 1 could be read/],
  ];
  for (const [name, args, why] of cases) {
    const f = fixture();
    try {
      let r = f.cli("story-review", "record", "S001", "--verdict", "changes", ...args(f));
      assert.equal(r.status, 0, name + r.stderr);
      assert.doesNotMatch(r.stdout, /was recorded as approve, not changes/, name);
      assert.match(r.stdout, why, name);
      assert.equal(settledOf(f).settled, false, name);
      r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
      assert.equal(r.status, 3, name + ": nothing to send to fix steps");
      assert.match(r.stderr, /holds only criteria/, name);
      commit(f.repo, { "src/z.ts": "unrelated\n" }, "chore: unrelated");
      assert.equal(settledOf(f).settled, false, name + ": an unrelated commit confirms nothing");
    } finally { rmSync(f.base, { recursive: true, force: true }); }
  }
});

test("builder runs: a reviewer or a wave check recorded beside a step is not a builder run", () => {
  const sp = (agent) => ({ type: "agent_spawned", agent, step: "P001" });
  assert.equal(isStepSpawn(sp("builder-P001")), true);
  assert.equal(isStepSpawn(sp("fix-S002-P008")), true);
  for (const a of ["spec-review-P002", "tester-S002", "wave-verify-1", "r-S003-gap", "refactor-sprint", "cross-story-code", ""]) assert.equal(isStepSpawn(sp(a)), false, a);
});

test("texts: reviewers are told what a finding is; the discussion's critic looks for unstated cases; the review reads files with Read", () => {
  const rd = (p) => readFileSync(join(ROOT, p), "utf8");
  for (const a of ["agents/shipyard-spec-reviewer.md", "agents/shipyard-code-reviewer.md", "agents/shipyard-gap-analyst.md"]) {
    const t = rd(a);
    assert.match(t, /\*\*What a finding is\.\*\*/, a);
    assert.match(t, /One more test on code that is right is not a defect/, a);
    assert.match(t, /request-contradicted/, a);
    assert.match(t, /Every finding names its consequence/, a);
    assert.match(t, /Zero findings is a valid result/, a);
    assert.match(t, /the tests\s+agreeing with the code does not clear it/, a);
    assert.match(t, /kind: defect\|tidy\|criterion/, a);
  }
  const c = rd("skills/ship-discuss/references/phase-quality-and-critique.md");
  assert.match(c, /UNSTATED_CASES:/);
  assert.match(c, /REQUEST_CONTRADICTED:/);
  assert.match(rd("skills/ship-discuss/references/question-design.md"), /11\. \*\*A question the person's own words already answer\.\*\*/);
  assert.match(rd("skills/ship-review/SKILL.md"), /Reference files are read with the Read tool, one call per file/);
});
