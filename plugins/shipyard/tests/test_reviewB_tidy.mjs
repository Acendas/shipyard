/**
 * Tidying is batched (after 4.1.1, the owner's decision): a review finding is
 * a `defect` or `tidy`, decided by the CLI from the reviewer's concern and its
 * stated KIND. Defect findings become fix steps as before; every tidy finding
 * of a round becomes ONE step per story that runs after that story's defect
 * steps. Nothing is dropped.
 *
 * Why: in a real five-story sprint 49 of 140 review fixes were tidying (spec
 * wording after a fix, test files split or merged, comment wording), each
 * built as its own fix with its own build. Run:
 *   node --test tests/test_reviewB_tidy.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseReturn, findingClass } from "../bin/review-rounds.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";

import { fixture, RET, lines } from "./test_reviewB_fixture.mjs";

// ---------------------------------------------------------------- the reader and the class rule

test("parseReturn keeps each finding's concern, stated kind and class, in text and in a workflow's JSON", () => {
  const r = parseReturn(RET([["patterns", "src/cart.ts", 3, "comment cites the ticket id", "tidy", "Comment-Cites-Ticket"], ["bugs", "src/pay.ts", 4, "total off by one"]]));
  assert.deepEqual(r.findings.map((f) => [f.concern, f.kind, f.class]), [["patterns", "tidy", "comment-cites-ticket"], ["bugs", null, null]]);
  const spec = parseReturn("READ: a.ts\n-----\n[P001][MISSING] AC 2: no cancel path\n  file: no implementation found\n  KIND: tidy\n");
  assert.equal(spec.findings[0].concern, "MISSING", "a spec finding's class tag is its concern");
  assert.equal(spec.findings[0].kind, "tidy");
  const j = parseReturn(JSON.stringify({ read: ["a.ts"], not_read: [], findings: [{ file: "a.ts", line: 2, summary: "split the file", concern: "tests", kind: "tidy", class: "big-test-file" }, "a.ts:3 [kind:tidy] [class:stray-comment] reword"] }));
  assert.deepEqual(j.findings.map((f) => [f.kind, f.class]), [["tidy", "big-test-file"], ["tidy", "stray-comment"]]);
  assert.equal(parseReturn("PERSPECTIVE: tester\nREAD: t.ts\n").perspective, "tester");
});

test("findingClass: tidy only when stated and allowed; anything unclear, and every test that proves nothing, is defect", () => {
  const f = (o) => ({ file: "a.ts", line: 1, summary: "x", concern: "patterns", kind: null, ...o });
  assert.equal(findingClass(f({ kind: "tidy" })), "tidy");
  assert.equal(findingClass(f({ kind: null })), "defect", "unstated is defect, the safe side");
  assert.equal(findingClass(f({ kind: "cosmetic" })), "defect", "an unknown word is defect");
  for (const concern of ["security", "bugs", "silent-failures", "data", "scale", "MISSING"]) assert.equal(findingClass(f({ concern, kind: "tidy" })), "defect", `${concern} is never tidy`);
  for (const id of ["rb-tests-then-asserted", "rb-tests-given-staged", "rb-tests-real-wiring", "rb-tests-no-restating"]) assert.equal(findingClass(f({ concern: "tests", kind: "tidy", summary: `${id}: the Then is not checked` })), "defect", `${id} is never tidy`);
  // After the review of round B: tidy is an allow-list. A [tests] finding is a defect whatever kind was written.
  assert.equal(findingClass(f({ concern: "tests", kind: "tidy", summary: "split the 900-line test file" })), "defect");
  assert.equal(findingClass(f({ concern: "structure", kind: "tidy", summary: "split the 900-line test file" })), "tidy");
  assert.equal(findingClass(f({ kind: "tidy" }), { perspective: "tester" }), "defect", "the tester's findings are defects");
});

// ---------------------------------------------------------------- fixes: defects now, one tidy step after them

const ROUND = [
  ["bugs", "src/cart.ts", 3, "total ignores the discount"],
  ["bugs", "src/pay.ts", 5, "refusal not logged", "tidy"],
  ["patterns", "src/cart.ts", 9, "comment cites the ticket id", "tidy", "comment-cites-ticket"],
  ["structure", "test/cart.test.ts", 2, "two files for one scenario: merge them", "tidy"],
];

test("fixes: one call writes the defect steps, then ONE tidy step that depends on them (joinB); --tidy before any defect step is refused", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "4", "--head", f.p2, "--returns", f.ret("r1.md", RET(ROUND)));
    assert.equal(r.status, 0, r.stderr);
    // --tidy before the defect steps exist would run first: refused, nothing written
    r = f.cli("story-review", "fixes", "S001", "--tidy", "--probe", "npm test -- cart", "--out", join(f.base, "tidy.json"));
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stderr, /fix-step add/);
    const out = join(f.base, "fixes.json");
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out);
    assert.equal(r.status, 0, r.stderr);
    const all = JSON.parse(readFileSync(out, "utf8")).fixes;
    const defects = all.filter((x) => !x.tidy);
    const tidy = all.filter((x) => x.tidy);
    assert.deepEqual(defects.flatMap((x) => x.finding.split(",")).sort(), ["S001-r1-1", "S001-r1-2"], "the bug stated as tidy is still a defect step");
    assert.equal(tidy.length, 1, "one tidy step per story");
    assert.equal(all.at(-1), tidy[0], "the tidy step comes after the defects");
    assert.deepEqual(tidy[0].finding.split(",").sort(), ["S001-r1-3", "S001-r1-4"]);
    assert.deepEqual(tidy[0].depends, defects.map((_, i) => `#${i + 1}`), "it depends on the defect steps of the same file");
    assert.match(tidy[0].what, /comment-cites-ticket.*every instance/i, "a classed finding is fixed everywhere in the story's files");
    r = f.cli("sprint", "fix-step", "add", "--input", out, "--json");
    assert.equal(r.status, 0, r.stderr);
    const made = JSON.parse(r.stdout).steps;
    const ids = made.slice(0, -1).map((s) => s.id);
    const tidyText = readFileSync(join(f.d, "spec/steps", readdirSync(join(f.d, "spec/steps")).find((n) => n.startsWith(`${made.at(-1).id}-`))), "utf8");
    for (const id of ids) assert.match(tidyText, new RegExp(`dependencies:.*${id}`), "the #n depends became the real step ids");
  } finally { f.cleanup(); }
});

test("fixes: a round with tidy findings only writes its one tidy step at once, with no dependency", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret("r1.md", RET(ROUND.slice(2))));
    const out = join(f.base, "fixes.json");
    const r = f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out);
    assert.equal(r.status, 0, r.stderr);
    const fx = JSON.parse(readFileSync(out, "utf8")).fixes;
    assert.equal(fx.length, 1);
    assert.deepEqual(fx[0].depends ?? [], []);
    assert.match(fx[0].title, /tidy/i);
  } finally { f.cleanup(); }
});

test("execution.batch_tidy: false: tidy findings are batched with the defects, as before", () => {
  const f = fixture({ config: "  batch_tidy: false\n" });
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret("r1.md", RET(ROUND)));
    const out = join(f.base, "fixes.json");
    const r = f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /tidy findings wait/);
    const named = JSON.parse(readFileSync(out, "utf8")).fixes.flatMap((x) => x.finding.split(","));
    assert.equal(named.length, 4, "nothing held back");
  } finally { f.cleanup(); }
});

test("disposition names findings of the round that no fix step holds yet (a forgotten --tidy call is seen, never dropped)", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret("r1.md", RET(ROUND)));
    const out = join(f.base, "fixes.json");
    f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out);
    // the tidy entry is dropped from the file by hand: a step the session forgot
    const file = JSON.parse(readFileSync(out, "utf8"));
    writeFileSync(out, JSON.stringify({ fixes: file.fixes.filter((x) => !x.tidy) }));
    const ids = JSON.parse(f.cli("sprint", "fix-step", "add", "--input", out, "--json").stdout).steps.map((s) => s.id);
    const r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", ids.join(","));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout + r.stderr, /2 findings of round 1 have no fix step yet: S001-r1-3, S001-r1-4/);
  } finally { f.cleanup(); }
});

test("a confirming round recorded while a fix step of the story is still open does not settle it", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret("r1.md", RET(ROUND.slice(0, 1))));
    const out = join(f.base, "fixes.json");
    f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out);
    // the tidy entry is dropped from the file by hand: a step the session forgot
    const file = JSON.parse(readFileSync(out, "utf8"));
    writeFileSync(out, JSON.stringify({ fixes: file.fixes.filter((x) => !x.tidy) }));
    const ids = JSON.parse(f.cli("sprint", "fix-step", "add", "--input", out, "--json").stdout).steps.map((s) => s.id);
    f.cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", ids.join(","));
    const h2 = f.commit({ "src/cart.ts": lines(20, "cart") + "fixed\n" }, `fix(${ids[0]}): discount`);
    let r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", h2, "--returns", f.ret("r2.md", RET([])));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout + r.stderr, /still open/);
    assert.equal(storySettled(f.events(), "S001", "sprint-001").settled, false, "the tidy or fix step not done yet: the round confirms nothing");
    // the step is done: a new round on a later head now settles it
    const name = readdirSync(join(f.d, "spec/steps")).find((n) => n.startsWith(ids[0]));
    writeFileSync(join(f.d, "spec/steps", name), readFileSync(join(f.d, "spec/steps", name), "utf8").replace(/^status: .*$/m, "status: done"));
    const h3 = f.commit({ "src/cart.ts": lines(20, "cart") + "fixed again\n" }, `fix(${ids[0]}): tidy`);
    r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", h3, "--returns", f.ret("r3.md", RET([])));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(storySettled(f.events(), "S001", "sprint-001").settled, true);
  } finally { f.cleanup(); }
});

test("record stores each finding's class and counts defects and tidy per round; check and the pack show them", async () => {
  const f = fixture();
  try {
    const r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret("r1.md", RET(ROUND)));
    assert.equal(r.status, 0, r.stderr);
    const e = f.events().filter((x) => x.type === "story_reviewed").pop();
    assert.equal(e.defects, 2);
    assert.equal(e.tidy, 2);
    const led = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8"));
    assert.deepEqual(led.stories.S001.rounds[0].findings_list.map((x) => x.finding_class), ["defect", "defect", "tidy", "tidy"]);
    const { buildReviewPack, renderReviewPack, renderReviewDocument } = await import("../bin/review-pack.mjs");
    const pack = buildReviewPack(f.d, {});
    for (const text of [renderReviewPack(pack), renderReviewDocument(pack)]) assert.match(text, /S001.*2 defect.*2 tidy/);
  } finally { f.cleanup(); }
});
