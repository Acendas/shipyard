/**
 * A mechanical done list (after 4.1.1). A story's Definition of Done lines and
 * the project's done rules each name a check the CLI runs itself on the
 * story's own files: `exists:<glob>`, `absent:<regex>`, `present:<regex> in
 * <glob>`, `decided:<id>`. A line with no check is "by eye" for the reviewer.
 *
 * Why: on a real sprint six late review fixes were checklist items no reader
 * caught though the rule was in the brief (a required preview missing,
 * comments citing the wrong id form, a promised spec note never written).
 * A list a machine can walk is walked every time. Run:
 *   node --test tests/test_reviewB_done.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fixture } from "./test_reviewB_fixture.mjs";
import { parseDoneRules, unsafePattern, globRe } from "../bin/done-list.mjs";

const DOD = [
  "- [ ] every new screen has a preview `exists:src/**/*.preview.ts`",
  "- [ ] no debug print left `absent:console\\.log`",
  "- [ ] the cart total is formatted by the money helper `present:formatMoney in src/*.ts`",
  "- [ ] the decision on rounding is carried out `decided:DEC-7`",
  "- [ ] comments name scenarios, not ticket numbers (tidy) `absent:TICKET-\\d+`",
  "- [ ] reads well to a new person",
].join("\n") + "\n";

test("parseDoneRules: each line's check and class; a line with no check is by eye", () => {
  const r = parseDoneRules(`## Definition of Done\n\n${DOD}\n## Notes\n- not a rule\n`, "story");
  assert.equal(r.length, 6, "only the section's lines");
  assert.deepEqual(r.map((x) => x.check?.kind ?? null), ["exists", "absent", "present", "decided", "absent", null]);
  assert.equal(r[2].check.pattern, "formatMoney");
  assert.equal(r[2].check.glob, "src/*.ts");
  assert.equal(r[4].class, "tidy");
  assert.equal(r[0].class, "defect");
  assert.equal(parseDoneRules("- a rule `absent:x`\n", "project").length, 1, "a rules file is all bullets");
});

test("unsafePattern: nested or repeated groups, back references and long patterns are refused; plain ones pass", () => {
  for (const p of ["(a+)+$", "(a|aa)+$", "(x*)*", "(ab){2,}", "(a)\\1", "x".repeat(201)]) assert.ok(unsafePattern(p), p);
  for (const p of ["console\\.log", "TICKET-\\d+", "\\bTODO\\b", "foo(bar)?baz", "[A-Z]{3}-\\d{2,5}"]) assert.equal(unsafePattern(p), null, p);
  const t0 = Date.now();
  assert.equal(globRe("src/**/*.preview.ts").test("src/ui/cart.preview.ts"), true);
  assert.equal(globRe("src/*.ts").test("src/ui/cart.ts"), false);
  assert.ok(Date.now() - t0 < 200);
});

test("done-list: each rule checked on the story's own files; failures name the place; never refuses", () => {
  const f = fixture({ dod: DOD });
  try {
    f.commit({ "src/cart.ts": "const t = 1;\nconsole.log(t); // TICKET-12\n", "src/pay.ts": "export const formatMoney = 1;\n" }, "feat(P001): debug");
    appendFileSync(join(f.d, "sprints/current/SPRINT.md"), "\n## Decisions\n\n| Id | Decision |\n|---|---|\n| DEC-7 | round half up |\n");
    const r = f.cli("story-review", "done-list", "S001", "--json");
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    const by = (k) => j.rules.find((x) => x.check?.startsWith(k));
    assert.equal(by("exists:").state, "fail", "no preview file");
    assert.equal(by("absent:console").state, "fail");
    assert.match(by("absent:console").detail, /src\/cart\.ts:2/);
    assert.equal(by("present:").state, "pass");
    assert.equal(by("decided:").state, "fail", "decided, but no commit or added line names DEC-7");
    assert.equal(j.rules.find((x) => !x.check).state, "by eye");
    const text = f.cli("story-review", "done-list", "S001").stdout;
    assert.match(text, /by eye.*reads well/);
  } finally { f.cleanup(); }
});

test("done-list: decided with no decision on record is by eye, never a fail; an unsafe pattern is listed, never run", () => {
  const f = fixture({ dod: "- [ ] carried out `decided:DEC-9`\n- [ ] bad `absent:(a+)+$`\n" });
  try {
    const j = JSON.parse(f.cli("story-review", "done-list", "S001", "--json").stdout);
    assert.equal(j.rules[0].state, "by eye");
    assert.equal(j.rules[1].state, "invalid");
  } finally { f.cleanup(); }
});

test("done-list: the project's own rules come from <data>/done.md and execution.done_rules", () => {
  const f = fixture({ config: "  done_rules: rules/done.md\n" });
  try {
    writeFileSync(join(f.d, "done.md"), "# Done\n\n- no stray TODO `absent:TODO`\n");
    mkdirSync(join(f.repo, "rules"), { recursive: true });
    writeFileSync(join(f.repo, "rules/done.md"), "- tests live in test/ `exists:test/*.test.ts`\n");
    const j = JSON.parse(f.cli("story-review", "done-list", "S001", "--json").stdout);
    assert.deepEqual(j.rules.map((x) => [x.source, x.state]), [["project", "pass"], ["config", "pass"]]);
  } finally { f.cleanup(); }
});

test("record: failing rules are findings of the round (class by rule), the round keeps the results, the pack prints them", async () => {
  const f = fixture({ dod: DOD });
  try {
    const h = f.commit({ "src/cart.ts": "console.log(1); // TICKET-12\n", "src/pay.ts": "export const formatMoney = 1;\n" }, "feat(P001): debug");
    const r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "CLEAN", "--head", h, "--returns", f.ret("r.md", "STATUS: CLEAN\nFINDINGS: 0\nREAD: src/cart.ts\nNOT_READ: none\n"));
    assert.equal(r.status, 0, r.stderr);
    const round = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8")).stories.S001.rounds[0];
    assert.equal(round.done.fail, 3);
    const done = round.findings_list.filter((x) => x.concern === "done");
    assert.equal(done.length, 3);
    assert.deepEqual(done.map((x) => x.finding_class).sort(), ["defect", "defect", "tidy"]);
    const { buildReviewPack, renderReviewPack, renderReviewDocument } = await import("../bin/review-pack.mjs");
    const pack = buildReviewPack(f.d, {});
    for (const t of [renderReviewPack(pack), renderReviewDocument(pack)]) assert.match(t, /S001: done list: 3 of 4 checked rules failed/);
    const files = f.cli("story-review", "files", "S001").stdout;
    assert.match(files, /^Done by eye: reads well to a new person$/m);
  } finally { f.cleanup(); }
});

test("record never refuses on a done list it cannot read", () => {
  const f = fixture({ dod: "- [ ] x `present:[ in src/*.ts`\n" });
  try {
    const r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", f.p2);
    assert.equal(r.status, 0, r.stderr);
  } finally { f.cleanup(); }
});
