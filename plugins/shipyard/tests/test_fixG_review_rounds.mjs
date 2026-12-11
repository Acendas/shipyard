/** fixG: a finding's class, MET lines, the tester view, unparsed returns. Run: node --test tests/test_fixG_review_rounds.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReturn, findingClass, roundsLine } from "../bin/review-rounds.mjs";

// The reviewer's table: 14 wordings of a real defect a reviewer marked `kind: tidy`. Each stays a defect.
const DEFECT_WORDINGS = [
  ["spec PARTIAL, kind tidy", "[P001][PARTIAL] AC 2: the empty cart still shows the Pay button\n  file: src/a.ts:4\n  kind: tidy"],
  ["spec OVER-BUILT, kind tidy", "[P001][OVER-BUILT] AC 3: adds an unasked retry that charges twice\n  file: src/a.ts:5\n  kind: tidy"],
  ["code [bug] singular", "[bug][confidence:90] off-by-one drops the last item\n  file: src/a.ts:4\n  kind: tidy"],
  ["code [silent-failure] singular", "[silent-failure][confidence:85] catch swallows the refund error\n  file: src/a.ts:6\n  kind: tidy"],
  ["code [tests] weak check", "[tests][confidence:85] the test checks the wrong field, so a wrong total passes\n  file: src/a.test.ts:9\n  kind: tidy"],
  ["code [tests] missing error-path test", "[tests][confidence:85] no test for the declined-card path\n  file: src/a.test.ts:9\n  kind: tidy"],
  ["code [patterns] wrong behaviour, kind defect", "[patterns][confidence:85] uses the cached price, so a changed price is charged at the old one\n  file: src/a.ts:7\n  kind: defect"],
  ["gap [patch-task] missing behaviour", "[patch-task] the timeout ending has no code\n  file: src/a.ts:8\n  kind: tidy"],
  ["gap [inline-fix]", "[inline-fix] the null check is inverted\n  file: src/a.ts:8\n  kind: tidy"],
  ["tester, PERSPECTIVE lower-case", "Perspective: tester\n[P001][PARTIAL] S1: Then not asserted\n  file: t.ts:1\n  kind: tidy"],
  ["tester, PERSPECTIVE after a finding", "[P001][PARTIAL] S1: Then not asserted\n  file: t.ts:1\n  kind: tidy\nPERSPECTIVE: tester"],
  ["code [ui] accessibility", "[ui][confidence:85] the Pay button has no accessible name\n  file: src/a.tsx:3\n  kind: tidy"],
  ["code [Security] capital", "[Security][confidence:85] token logged\n  file: src/a.ts:1\n  kind: tidy"],
  ["JSON finding, no concern", '{"read":["src/a.ts"],"findings":[{"file":"src/a.ts","line":4,"summary":"null deref on empty cart","kind":"tidy"}]}'],
];

test("a defect stays a defect whatever kind the reviewer wrote: the 14 wordings", () => {
  for (const [label, text] of DEFECT_WORDINGS) {
    const r = parseReturn(text);
    assert.equal(r.findings.length, 1, label);
    assert.equal(findingClass(r.findings[0]), "defect", label);
  }
});

test("tidy only on the allow-list and only when the reviewer wrote kind tidy", () => {
  const one = (t) => findingClass(parseReturn(t).findings[0]);
  assert.equal(one("[patterns][confidence:85] rename x to total\n  file: src/a.ts:9\n  kind: tidy"), "tidy");
  assert.equal(one("[naming][confidence:85] rename x\n  file: src/a.ts:9\n  kind: tidy"), "tidy");
  assert.equal(one("[comments][confidence:85] the comment cites the wrong id form\n  file: src/a.ts:9\n  kind: tidy"), "tidy");
  assert.equal(one("[patterns][confidence:85] rename x\n  file: src/a.ts:9"), "defect", "no kind written: defect");
  assert.equal(one("[unknown-thing][confidence:85] whatever\n  file: src/a.ts:9\n  kind: tidy"), "defect", "unknown concern: defect");
  // the tester's items 4 and 5 (one scenario one test; outline rows are data) may be tidy
  assert.equal(one("PERSPECTIVE: tester\n[P001][PARTIAL] S1: two tests for one scenario\n  file: t.ts:1\n  kind: tidy\n  item: 4"), "tidy");
  assert.equal(one("PERSPECTIVE: tester\n[P001][PARTIAL] S1: rows copy the test\n  file: t.ts:1\n  kind: tidy\n  item: 5"), "tidy");
  assert.equal(one("PERSPECTIVE: tester\n[P001][PARTIAL] S1: Then not asserted\n  file: t.ts:1\n  kind: tidy\n  item: 1"), "defect");
  // a done rule marked (tidy) stays tidy; a reviewer cannot borrow that by writing [done]
  assert.equal(findingClass({ concern: "done", kind: "tidy", source: "done-rule" }), "tidy");
  assert.equal(findingClass({ concern: "done", kind: "tidy" }), "defect");
});

test("MET blocks are not findings, and their lines do not attach to the finding before them", () => {
  const r = parseReturn([
    "STATUS: FINDINGS", "FINDINGS: 1", "READ: src/a.ts", "NOT_READ: none", "-----",
    "[P091][MET] AC 1: rail shows Step n of 3", "  file: src/a.ts:1", "  kind: defect",
    "[P092][PARTIAL] AC 2: the empty state is missing", "  file: src/a.ts:9", "  kind: defect",
    "[P091][met] AC 3: the title", "  file: src/a.ts:20",
  ].join("\n"));
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].line, 9);
  assert.equal(r.findings[0].concern, "PARTIAL");
});

test("a return says how many findings it holds; NOT_REPRODUCED lines are kept", () => {
  const r = parseReturn("STATUS: FINDINGS\nFINDINGS: 9\nREAD: a.ts\n1. a.ts:3 something wrong\n2. b.ts:4 other\nNOT_REPRODUCED: S001-r1-2, S001-r1-3\n");
  assert.equal(r.findings.length, 0);
  assert.equal(r.claimed, 9);
  assert.deepEqual(r.notReproduced, ["S001-r1-2", "S001-r1-3"]);
  assert.equal(parseReturn("STATUS: CLEAN\nFINDINGS: 0\n").claimed, 0);
  assert.equal(parseReturn("STATUS: GAPS\nREAD: a.ts\n").claimed, null, "says it has gaps, no count");
  assert.equal(parseReturn("STATUS: GAPS\nREAD: a.ts\n").says_findings, true);
  assert.equal(parseReturn("STATUS: GAPS\nGAP_COUNT: 4\nREAD: a.ts\n").claimed, 4, "the gap analyst's own count");
});

test("roundsLine prints an unparsed round as not parsed, never 0", () => {
  const line = roundsLine([{ round: 1, findings: null, findings_unparsed: 9, coverage: "full" }]);
  assert.match(line, /findings not parsed/);
  assert.doesNotMatch(line, /findings 0/);
});
