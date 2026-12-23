// A choice the story does not make: decided once, written into the story, never built on a pick.
// From a three-story run where one story took five review rounds, each fix reversing the last.
// Run: node --test tests/test_review_choices.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url));
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";
import { findingClass, isChoiceFinding, isDefectClass } from "../bin/review-rounds.mjs";

const settledOf = (f) => storySettled(f.events(), "S001", "sprint-001");
const CHOICE = ["[S001][PARTIAL]", "src/a.ts", 4, "AC 4: where reading resumes after a refused record that spans lines", ["  reason: one error per record says skip it whole; good rows are still returned says read on", "  kind: choice", "  class: resume-after-refused-record"]];
const CHOICE2 = ["[bugs][confidence:85]", "src/a.ts", 9, "which message an unclosed quote gets when the count is also wrong", ["  kind: choice"]];
const BUG = ["[bugs][confidence:90]", "src/a.ts", 4, "off by one", ["  kind: defect"]];
const CRIT = ["[tests][confidence:85]", "tests/a.test.ts", 9, "S001-AC-2: no test checks a line number in a CRLF file", ["  kind: criterion"]];
const storyFile = (f) => { const dir = join(f.d, "spec/stories"); return join(dir, readdirSync(dir).find((x) => x.startsWith("S001-"))); };
const rec = (f, name, read, findings, verdict = "changes") => f.cli("story-review", "record", "S001", "--verdict", verdict, "--code", findings.length && verdict !== "approve" ? "FINDINGS" : "CLEAN", "--returns", f.ret(name, RET(read, findings)));
const decide = (f, ...a) => f.cli("story-review", "decide", "S001", ...a);
const RULE = "a refused record that spans lines is skipped whole and nothing inside it is imported";

test("class: a choice only on the reviewer's explicit kind, and never a finding about proof", () => {
  const base = { summary: "where reading resumes", concern: "bugs" };
  assert.equal(findingClass({ ...base, kind: "choice" }), "choice");
  assert.equal(findingClass({ ...base, kind: null }), "defect");
  assert.equal(findingClass({ ...base, kind: "choice", perspective: "tester" }), "defect");
  assert.equal(findingClass({ ...base, kind: "choice", item: "2" }), "defect");
  assert.equal(findingClass({ ...base, kind: "choice", mutant: "M1" }), "defect");
  assert.equal(findingClass({ ...base, kind: "choice", source: "done-rule" }), "defect");
  assert.equal(findingClass({ ...base, kind: "choice", class: "vacuous-test" }), "defect");
  assert.equal(isChoiceFinding({ kind: "tidy" }), false);
  assert.equal(isDefectClass({ finding_class: "choice" }), false);
  assert.equal(isDefectClass({ finding_class: "defect" }), true);
});

test("a round with only choices waits for the decisions, then reads as approve with no further round", () => {
  const f = fixture();
  try {
    writeFileSync(storyFile(f), readFileSync(storyFile(f), "utf8") + "\n# Story\n\nOne error per record with the field count checked first.\n\n## Decision Log\nDECIDED: names are those of the request.\n\n## Notes\nlast\n");
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE, CHOICE2, CRIT], "approve");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /0 defect, 0 tidy, 1 criterion the story does not have, 2 choices the story does not make/);
    assert.match(r.stdout, /Recorded as changes, not approve: a choice is open/);
    assert.match(r.stdout, /reads as approve with no further round/);
    assert.equal(settledOf(f).settled, false, "an open choice is not settled");
    // nothing is routed while a choice is open
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /S001-r1-1, S001-r1-2.*Decide each first/s);
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "pick a side", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "npm test");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /is a choice the story does not make/);
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test");
    assert.match(r.stdout, /2 findings are choices.*no fix step/s);
    assert.match(r.stdout, /holds no defect: nothing to fix/);
    // a source is checked: a pick cannot be recorded as a decision
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "quick");
    assert.equal(r.status, 3); assert.match(r.stderr, /no quick decision that decided names S001-r1-1/);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult");
    assert.equal(r.status, 3); assert.match(r.stderr, /no consult came back/);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "story", "--quote", "skip every refused record whole");
    assert.equal(r.status, 3); assert.match(r.stderr, /word for word/);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "owner");
    assert.equal(r.status, 2);
    r = decide(f, "--finding", "S001-r1-3", "--text", RULE, "--source", "owner", "--answer", "skip it");
    assert.equal(r.status, 3); assert.match(r.stderr, /is a criterion, not a choice/);
    // the story's own line decides the first one
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "story", "--quote", "One error per record with the field count checked first.");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /still open: S001-r1-2/);
    assert.equal(settledOf(f).settled, false);
    // a consult that came back low keeps what is built, provisionally
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-2" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-2", confidence: "LOW " });
    r = decide(f, "--finding", "S001-r1-2", "--text", "an unclosed quote says bad quoting whatever its field count", "--source", "consult", "--change");
    assert.equal(r.status, 3); assert.match(r.stderr, /low confidence, so it cannot change the code/);
    r = decide(f, "--finding", "S001-r1-2", "--text", "an unclosed quote says bad quoting whatever its field count", "--source", "consult", "--provisional");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /provisional: kept as built/);
    assert.match(r.stdout, /round 1 held nothing to fix: it reads as approve; settled/);
    assert.equal(settledOf(f).settled, true);
    const story = readFileSync(storyFile(f), "utf8");
    assert.match(story, /## Decision Log\nDECIDED: names are those of the request\.\nDECIDED \(build, story, sprint-001, S001-r1-1\): a refused record[^\n]*\nDECIDED \(build, consult, provisional: the owner's to change at the review, sprint-001, S001-r1-2\): an unclosed quote[^\n]*\n\n## Notes\nlast\n$/);
    const evs = f.events();
    assert.equal(evs.filter((e) => e.type === "story_decided").length, 2);
    assert.match(evs.filter((e) => e.type === "execute_decision").pop().decision, /kept as built, yours to change/);
    const last = evs.filter((e) => e.type === "story_reviewed").pop();
    assert.equal(last.verdict, "approve"); assert.equal(last.choices_decided, true);
    r = f.cli("story-review", "choices", "S001");
    assert.match(r.stdout, /S001-r1-2 {2}decided \(consult, provisional: the owner's to change, as built\)/);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "owner", "--answer", "x");
    assert.equal(r.status, 3); assert.match(r.stderr, /decided already/);
    // a provisional line is the owner's to change: only their word replaces it
    r = decide(f, "--finding", "S001-r1-2", "--text", RULE, "--source", "story", "--quote", "One error per record with the field count checked first.");
    assert.equal(r.status, 3); assert.match(r.stderr, /only the owner's word changes it/);
    r = decide(f, "--finding", "S001-r1-2", "--text", "an unclosed quote says the count is wrong when it is", "--source", "owner", "--answer", "count first", "--change");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /the code does not do this yet.*file the change as new work/s);
    assert.match(f.events().filter((e) => e.type === "execute_decision").pop().rationale, /the code does not do this yet/);
    assert.equal(f.events().filter((e) => e.type === "story_decided").pop().code_differs, true);
    const story2 = readFileSync(storyFile(f), "utf8");
    assert.doesNotMatch(story2, /provisional/);
    assert.match(story2, /DECIDED: an unclosed quote says the count is wrong when it is \(owner, sprint-001 review finding S001-r1-2: "count first"\) \(not built yet: new work, not a defect of this story\)\n\n## Notes/);
    assert.equal(settledOf(f).settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a decision that changes the code becomes a defect that carries the rule; the defect beside it is fixed as usual", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [BUG, CHOICE]);
    assert.match(r.stdout, /1 defect, 0 tidy, 1 choice the story does not make/);
    assert.match(r.stdout, /Its defects go to fix steps as usual, after the choices are decided/);
    f.ev({ type: "quick_decision", stage: "wave_1_verify", subject: "S001-r1-2", story: "S001", decided: true, choice: "skip whole", confidence: "high" });
    r = decide(f, "--finding", "S001-r1-2", "--text", RULE, "--source", "quick", "--change");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /now a defect that carries the rule/);
    assert.match(readFileSync(storyFile(f), "utf8"), /\n## Decision Log\nDECIDED \(build, quick, sprint-001, S001-r1-2\): a refused record/);
    const out = join(f.base, "fixes.json");
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test", "--out", out);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const fixes = JSON.parse(readFileSync(out, "utf8")).fixes;
    assert.deepEqual(fixes.flatMap((x) => x.finding.split(",")).sort(), ["S001-r1-1", "S001-r1-2"]);
    assert.match(fixes.map((x) => x.what).join("\n"), /DECIDED, build exactly this: a refused record that spans lines is skipped whole/);
    r = f.cli("sprint", "fix-step", "add", "--input", out);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).awaiting, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a confirming round that finds only a choice confirms the fix once the choice is decided; the owner's word is written as theirs", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [BUG]);
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix off by one", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "npm test");
    const id = r.stdout.match(/^(P\d+)/m)[1];
    commit(f.repo, { "src/a.ts": "fixed\n" }, `fix(${id}): off by one`);
    f.setStatus(id, "done");
    r = rec(f, "r2.md", ["src/a.ts"], [CHOICE]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, false);
    r = decide(f, "--finding", "S001-r2-1", "--text", RULE, "--source", "owner", "--answer", "skip the whole record");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true, r.stdout + r.stderr);
    assert.match(readFileSync(storyFile(f), "utf8"), /DECIDED: a refused record[^\n]*\(owner, sprint-001 review finding S001-r2-1: "skip the whole record"\)/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("with no consult possible, a quick decision that could not decide allows only a provisional record", () => {
  const f = fixture({ config: "---\nescalation:\n  enabled: false\n---\n" });
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE]);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3); assert.match(r.stderr, /try the quick decision first/);
    f.ev({ type: "quick_decision", subject: "P001", story: "S001", decided: false, confidence: "low" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3, "a quick decision about something else of the story is not a try on this choice");
    f.ev({ type: "quick_decision", subject: "S001-r1-1", story: "S001", decided: false, confidence: "low" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult");
    assert.equal(r.status, 3); assert.match(r.stderr, /record what is built with --provisional/);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(storyFile(f), "utf8"), /DECIDED \(build, no decider could settle it, provisional/);
    assert.equal(settledOf(f).settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a tidy step a builder tried and could not build waits for nothing; one nobody tried still waits", () => {
  const TIDY = ["[patterns][confidence:80]", "src/b.ts", 2, "two copies of one helper", ["  kind: tidy"]];
  for (const tried of [false, true]) {
    const f = fixture();
    try {
      let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [BUG, TIDY]);
      const out = join(f.base, "fixes.json");
      r = f.cli("story-review", "fixes", "S001", "--probe", "npm test", "--out", out);
      assert.equal(r.status, 0, r.stderr + r.stdout);
      r = f.cli("sprint", "fix-step", "add", "--input", out);
      assert.equal(r.status, 0, r.stderr + r.stdout);
      const ids = [...r.stdout.matchAll(/^(P\d+)/gm)].map((m) => m[1]);
      assert.equal(ids.length, 2, r.stdout);
      r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", ids.join(","));
      assert.equal(r.status, 0, r.stderr);
      commit(f.repo, { "src/a.ts": "fixed\n" }, `fix(${ids[0]}): off by one`);
      f.setStatus(ids[0], "done");
      f.setStatus(ids[1], "needs-attention");
      if (tried) f.ev({ type: "task_dispatch_returned", pipeline: "ship-execute", task: ids[1], status: "blocked", escalation_code: "permission_declined" });
      r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r2.md", RET(["src/a.ts"], [])));
      assert.equal(r.status, 0, r.stderr);
      assert.equal(settledOf(f).settled, tried, r.stdout + r.stderr);
    } finally { rmSync(f.base, { recursive: true, force: true }); }
  }
});

test("the three reviewers know the choice kind and the DECIDED rule", () => {
  for (const a of ["shipyard-spec-reviewer", "shipyard-code-reviewer", "shipyard-gap-analyst"]) {
    const t = readFileSync(join(HERE, "..", "agents", `${a}.md`), "utf8");
    assert.match(t, /\*\*A choice is not a defect\.\*\*/, a);
    assert.match(t, /kind: defect\|tidy\|criterion\|choice/, a);
    assert.match(t, /code that\s+follows it is not a finding/, a);
    assert.match(t, /At most three per story/, a);
  }
});

test("class: kind choice never lowers a test that proves nothing, something not built, or a security hole", () => {
  assert.equal(findingClass({ kind: "choice", concern: "tests", summary: "this test can never fail: it asserts nothing" }), "defect");
  assert.equal(findingClass({ kind: "choice", concern: "bugs", summary: "the check asserts nothing" }), "defect");
  assert.equal(findingClass({ kind: "choice", concern: "MISSING", summary: "AC 2 is not implemented" }), "defect");
  assert.equal(findingClass({ kind: "choice", concern: "PARTIAL", summary: "AC 2: the export is not implemented" }), "defect");
  assert.equal(findingClass({ kind: "choice", concern: "security", summary: "SQL injection in the search input" }), "defect");
  assert.equal(findingClass({ kind: "choice", concern: "PARTIAL", summary: "AC 4: where reading resumes" }), "choice");
  assert.equal(findingClass({ kind: "choice", concern: "bugs", summary: "a bad row does not fail the import: it is skipped and counted" }), "choice", "ordinary wording about behaviour");
});

test("an open choice holds its story: an approve cannot be recorded over it, and deciding it settles with no new round", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE]);
    assert.equal(r.status, 0, r.stderr);
    r = rec(f, "r2.md", ["src/a.ts", "src/b.ts"], [], "approve");
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stderr, /nobody decided \(S001-r1-1\).*Nothing was recorded/s);
    assert.equal(settledOf(f).settled, false);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "owner", "--answer", "skip it whole");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true, r.stdout);
    // the owner's later word on a settled story is recorded as new work, and nothing is reopened
    r = rec(f, "r2.md", ["src/a.ts", "src/b.ts"], [CHOICE2]);
    r = f.cli("story-review", "disposition", "S001", "--via", "accepted", "--answer", "fine as is");
    assert.equal(r.status, 0, r.stderr);
    commit(f.repo, { "src/b.ts": "other\n" }, "chore: unrelated");
    r = rec(f, "r3.md", ["src/a.ts", "src/b.ts"], [], "approve");
    assert.equal(r.status, 0, "what the owner accepted is not open again: " + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("decide: the consult, the quick decision and the story's line must be this choice's own", () => {
  const f = fixture();
  try {
    writeFileSync(storyFile(f), readFileSync(storyFile(f), "utf8") + "\n# Story\n\nOne error per record with the field count checked first.\n");
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE, CHOICE2]);
    assert.equal(r.status, 0, r.stderr);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S002" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S002", confidence: "high" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult");
    assert.equal(r.status, 3, "a consult about another story decides nothing here"); assert.match(r.stderr, /no consult came back/);
    f.ev({ type: "quick_decision", stage: "wave_1_verify", subject: "P001", story: "S001", decided: true, choice: "which wave the step goes in" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "quick");
    assert.equal(r.status, 3, "a quick decision about something else in the story"); assert.match(r.stderr, /names S001-r1-1/);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "story", "--quote", "status: in-progress");
    assert.equal(r.status, 3, "frontmatter is not the story's words");
    f.ev({ type: "quick_decision", stage: "wave_1_verify", subject: "S001-r1-1,S001-r1-2", story: "S001", decided: true, choice: "skip whole" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "quick");
    assert.equal(r.status, 3, "one quick decision is one choice: a list of ids is not its subject");
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001", confidence: "high" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult");
    assert.equal(r.status, 3, "a consult that names only the story is not about this choice");
    f.ev({ type: "quick_decision", stage: "wave_1_verify", subject: "S001-r1-1", story: "S001", decided: true, choice: "skip whole" });
    r = decide(f, "--finding", "S001-r1-1,S001-r1-1", "--text", RULE, "--source", "quick");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(f.events().filter((e) => e.type === "execute_decision").length, 0, "the quick decision logs its own line; decide adds no second one");
    r = decide(f, "--finding", "S001-r1-2", "--text", RULE, "--source", "story", "--quote", RULE);
    assert.equal(r.status, 3, "a line the build's own decide wrote is not the story deciding");
    r = decide(f, "--finding", "S001-r1-1,S001-r1-2", "--text", RULE, "--source", "quick");
    assert.equal(r.status, 3);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---- third review ----
test("class: 'the spec is silent' is the story being silent, not a word about a test", () => {
  const c = (summary) => findingClass({ summary, concern: "bugs", kind: "choice" });
  assert.equal(c("a bad row does not fail the import; the spec is silent"), "choice");
  assert.equal(c("a file over the limit will not fail the size check; the story says nothing"), "choice");
  assert.equal(c("the test cannot fail: its assert compares a value with itself"), "defect");
});

test("a decided choice round that could not flip is recorded again, never sent to fix steps", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--spec", "PASS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [CHOICE])));
    assert.equal(r.status, 0, r.stderr);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "owner", "--answer", "skip it whole");
    assert.equal(r.status, 0, r.stderr);
    if (/stays changes/.test(r.stdout)) {
      assert.match(r.stdout, /record the round again with every reviewer's saved return/);
      r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
      assert.equal(r.status, 3, r.stdout);
      assert.match(r.stderr, /choices that are decided as built: there is nothing to fix/);
      r = rec(f, "r2.md", ["src/a.ts", "src/b.ts"], [], "approve");
      assert.equal(r.status, 0, r.stderr);
    }
    assert.equal(settledOf(f).settled, true, r.stdout + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("the last consult died: once that is on record the choice is kept as built, provisionally", () => {
  const f = fixture({ config: "---\nescalation:\n  max_consults_per_sprint: 1\n---\n" });
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE]);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-1" });
    f.ev({ type: "quick_decision", subject: "S001-r1-1", story: "S001", decided: false, confidence: "low" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3, r.stdout); assert.match(r.stderr, /when its agent died, record that/);
    f.ev({ type: "escalation_consult_failed", pipeline: "ship-execute", subject: "S001-r1-1", reason: "agent_died" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("the owner's change over a provisional and an undecided choice: the undecided one is a defect, the decided one is new work", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE, CHOICE2]);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-1" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-1", confidence: "low" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 0, r.stderr);
    const NEW = "a refused record is reported once and the rows inside it are read as rows";
    r = decide(f, "--finding", "S001-r1-1,S001-r1-2", "--text", NEW, "--source", "owner", "--answer", "read the rows inside it", "--change");
    assert.equal(r.status, 3, r.stdout); assert.match(r.stderr, /record them in two commands/);
    r = decide(f, "--finding", "S001-r1-2", "--text", NEW, "--source", "owner", "--answer", "read the rows inside it", "--change");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /S001-r1-2 is now a defect that carries the rule/);
    r = decide(f, "--finding", "S001-r1-1", "--text", NEW, "--source", "owner", "--answer", "read the rows inside it", "--change");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /S001-r1-1: the code does not do this yet/);
    assert.equal(settledOf(f).settled, false, "the undecided one's change is owed: " + r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("the owner's change on a provisional line of a waiting story is new work: closing the other finding settles nothing unbuilt as built", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [BUG, CHOICE]);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-2" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-2", confidence: "low" });
    r = decide(f, "--finding", "S001-r1-2", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    assert.equal(r.status, 0, r.stderr);
    r = decide(f, "--finding", "S001-r1-2", "--text", "a refused record is reported once and the rows inside it are read as rows", "--source", "owner", "--answer", "read the rows", "--change");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /now a defect/);
    assert.match(r.stdout, /file the change as new work/);
    r = f.cli("story-review", "choices", "S001");
    assert.match(r.stdout, /S001-r1-2\s+decided \(owner, not built yet: new work\)/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a sure consult's answer is not thrown away in a provisional record of several; a dead consult with others left is kept as built", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE, CHOICE2]);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-1" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-1", confidence: "high" });
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-2" });
    f.ev({ type: "quick_decision", subject: "S001-r1-2", story: "S001", decided: false });
    r = decide(f, "--finding", "S001-r1-1,S001-r1-2", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3, r.stdout); assert.match(r.stderr, /S001-r1-1 has a consult that came back sure/);
    r = decide(f, "--finding", "S001-r1-2", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3, r.stdout); assert.match(r.stderr, /when its agent died, record that/);
    f.ev({ type: "escalation_consult_failed", pipeline: "ship-execute", subject: "S001-r1-2", reason: "agent_died" });
    r = decide(f, "--finding", "S001-r1-2", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a round with nothing to fix is not sent to fix steps while the story already waits on an earlier round", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [BUG]);
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix off by one", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "npm test");
    const id = r.stdout.match(/^(P\d+)/m)[1];
    commit(f.repo, { "src/a.ts": "fixed\n" }, `fix(${id}): off by one`);
    f.setStatus(id, "done");
    r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--spec", "PASS", "--returns", f.ret("r2.md", RET(["src/a.ts"], [CHOICE])));
    assert.equal(r.status, 0, r.stderr);
    r = decide(f, "--finding", "S001-r2-1", "--text", RULE, "--source", "owner", "--answer", "skip the whole record");
    assert.equal(r.status, 0, r.stderr);
    if (!settledOf(f).settled) {
      r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
      assert.equal(r.status, 3, r.stdout);
      assert.match(r.stderr, /there is nothing to fix/);
    }
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("the owner's change on a settled story is new work, and every place says so", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE]);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-1" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-1", confidence: "low" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(settledOf(f).settled, true, r.stdout + r.stderr);
    r = decide(f, "--finding", "S001-r1-1", "--text", "a refused record is reported once and the rows inside it are read as rows", "--source", "owner", "--answer", "read the rows inside it", "--change");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /is not reopened: file the change as new work/);
    assert.match(readFileSync(storyFile(f), "utf8"), /DECIDED: a refused record is reported once[^\n]*\(not built yet: new work, not a defect of this story\)/);
    r = f.cli("story-review", "choices", "S001");
    assert.match(r.stdout, /S001-r1-1\s+decided \(owner, not built yet: new work\)/);
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "read rows", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "npm test");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /the change is new work, not a fix of this review/);
    assert.equal(settledOf(f).settled, true, "nothing settled is reopened");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a consult logged in the same second as its round is that round's", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE]);
    const at = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8")).stories.S001.rounds[0].at;
    const ts = new Date(Math.floor(Date.parse(at) / 1000) * 1000).toISOString().replace(".000Z", "Z");
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-1", ts });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-1", confidence: "high", ts });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult");
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---- fifth review ----
test("after a consult died: a quick decision that decided is the decision, and one never tried on the choice is not a try", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE]);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-1" });
    f.ev({ type: "escalation_consult_failed", pipeline: "ship-execute", subject: "S001-r1-1", reason: "agent_died" });
    f.ev({ type: "quick_decision", subject: "P001", story: "S001", decided: false });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3, "nothing was tried on this choice: " + r.stdout);
    f.ev({ type: "quick_decision", subject: "S001-r1-1", story: "S001", decided: true, choice: "skip whole", confidence: "high" });
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3, r.stdout); assert.match(r.stderr, /that is the decision \(record it with --source quick/);
    r = decide(f, "--finding", "S001-r1-1", "--text", RULE, "--source", "quick");
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("the owner's word on one finding by id does not settle a defect it did not name", () => {
  const f = fixture();
  try {
    const BUG2 = ["[bugs][confidence:90]", "src/b.ts", 2, "wrong total when empty", ["  kind: defect"]];
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [BUG, BUG2]);
    r = f.cli("story-review", "disposition", "S001", "--via", "accepted", "--ids", "S001-r1-1", "--answer", "leave the off by one");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /still owed and not named: S001-r1-2/);
    assert.equal(settledOf(f).settled, false, "the other defect is still owed");
    r = f.cli("story-review", "disposition", "S001", "--via", "accepted", "--ids", "S001-r1-2", "--answer", "leave that one too");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true, r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a sure consult's answer is not thrown away beside a low one", () => {
  const f = fixture();
  try {
    let r = rec(f, "r1.md", ["src/a.ts", "src/b.ts"], [CHOICE, CHOICE2]);
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-1" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-1", confidence: "high" });
    f.ev({ type: "escalation_consult_dispatched", pipeline: "ship-execute", subject: "S001-r1-2" });
    f.ev({ type: "escalation_consult_returned", pipeline: "ship-execute", subject: "S001-r1-2", confidence: "low" });
    r = decide(f, "--finding", "S001-r1-1,S001-r1-2", "--text", RULE, "--source", "consult", "--provisional");
    assert.equal(r.status, 3, r.stdout); assert.match(r.stderr, /S001-r1-1 has a consult that came back sure/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
