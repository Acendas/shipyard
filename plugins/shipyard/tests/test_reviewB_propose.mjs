/**
 * A finding class that repeats becomes a rule proposal (after 4.1.1).
 * Reviewers name a short class per finding (`class: <slug>`); the CLI counts
 * classes over a sprint's recorded rounds, and a class seen 3 or more times is
 * proposed as a rubric row (draft), plus a done rule when its snippets share
 * a literal. Nothing is added without the owner's recorded word; never a gate.
 *
 * Why: the same kinds of finding came back round after round in a real
 * sprint (the outside reviews agree: flag the class, so the author fixes
 * every instance, and turn a repeated class into a rule). Run:
 *   node --test tests/test_reviewB_propose.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fixture } from "./test_reviewB_fixture.mjs";
import { proposeRules, PROPOSE_AT } from "../bin/rubric.mjs";

const F = (file, line, summary, cls, snippet) => ({ file, line, summary, class: cls, snippet, concern: "patterns" });
const ledger = (rounds) => ({ stories: { S001: { rounds } } });

test("proposeRules: a class seen 3 times is proposed; a re-report of the same finding counts once; 2 is not enough", () => {
  assert.equal(PROPOSE_AT, 3);
  const r1 = { round: 1, findings_list: [F("src/a.ts", 3, "comment cites TICKET-1", "comment-cites-ticket", "// TICKET-1 fix"), F("src/b.ts", 9, "comment cites TICKET-2", "comment-cites-ticket", "// TICKET-2 cart"), F("src/c.ts", 1, "magic number", "magic-number")] };
  const r2 = { round: 2, findings_list: [F("src/a.ts", 3, "comment cites TICKET-1", "comment-cites-ticket", "// TICKET-1 fix"), F("src/d.ts", 4, "comment cites TICKET-3", "comment-cites-ticket", "x = 1 // TICKET-3"), F("src/e.ts", 2, "magic number", "magic-number")] };
  const p = proposeRules({ ledger: ledger([r1, r2]) });
  assert.deepEqual(p.map((x) => [x.id, x.count]), [["rp-comment-cites-ticket", 3]], "magic-number has 2: not proposed");
  assert.equal(p[0].kind, "code");
  assert.match(p[0].row, /^- \[code\] rp-comment-cites-ticket: .+ \(draft\)$/);
  assert.equal(p[0].done_rule, "absent:// TICKET-", "the shared literal of the snippets, as a done rule");
});

test("proposeRules: no shared literal, no done rule; a test file's class is a tests row; accepted ids are marked", () => {
  const fs = [1, 2, 3].map((i) => F(`test/t${i}.test.ts`, i, `a scenario in two files ${i}`, "split-scenario", ["ab", "cd", "ef"][i - 1]));
  const p = proposeRules({ ledger: ledger([{ round: 1, findings_list: fs }]), accepted: new Set(["rp-split-scenario"]) });
  assert.equal(p[0].kind, "tests");
  assert.equal(p[0].done_rule, null);
  assert.equal(p[0].accepted, true);
});

test("proposeRules: a done rule's literal lies inside one code line of every snippet, and every finding must give one (#33)", () => {
  const cls = "touched-feature-unmigrated";
  const fm = 'def test_format_cents():  /  assert format_cents(1250) == "$12.50"  /  assert format_cents(0) == "$0.00"';
  const pa = 'def test_parse_amount():  /  assert parse_amount("-0.50") == -50';
  const T = (file, summary, snippet) => ({ class: cls, concern: "tests", file, summary, snippet });
  // Two snippets joined with "  /  " share "():  /  assert" only across the joiner: no file line holds it.
  let p = proposeRules({ ledger: ledger([{ round: 1, findings_list: [T("tests/test_money.py:11", "old tests repeat rows", fm), T("tests/test_invoice.py", "no scenario marker", undefined), T("tests/test_money.py", "re-proves a row", pa)] }]) })[0];
  assert.ok(p, "the class is still proposed as a rule");
  assert.equal(p.done_rule, null, "a finding gave no snippet: no done rule");
  p = proposeRules({ ledger: ledger([{ round: 1, findings_list: [T("tests/a.py", "a", fm), T("tests/b.py", "b", pa), T("tests/c.py", "c", 'def test_c():  /  assert c("x") == 1')] }]) })[0];
  if (p.done_rule) {
    const re = new RegExp(p.done_rule.slice("absent:".length));
    for (const l of [fm, pa]) assert.ok(l.split("  /  ").some((x) => re.test(x)), `${p.done_rule} matches a line of ${l}`);
  }
  assert.doesNotMatch(String(p.done_rule), / \/ /, "never a literal across the joiner");
  // A literal inside one line of each joined snippet is kept.
  p = proposeRules({ ledger: ledger([{ round: 1, findings_list: [T("tests/a.py", "a", "def test_a():  /  caplog.set_level(logging.WARNING)"), T("tests/b.py", "b", "x = 1  /  caplog.set_level(logging.WARNING)  /  y = 2"), T("tests/c.py", "c", "caplog.set_level(logging.WARNING)")] }]) })[0];
  assert.equal(p.done_rule, "absent:caplog\\.set_level\\(logging\\.WARNING\\)");
});

test("proposeRules: a done rule is checked against every snippet, past the first 20", () => {
  const fs = Array.from({ length: 21 }, (_, i) => F(`src/f${i}.ts`, i + 1, `cites ticket ${i}`, "cites-ticket", i < 20 ? `// TICKET-${i} fix` : "x = 1"));
  const p = proposeRules({ ledger: ledger([{ round: 1, findings_list: fs }]) })[0];
  assert.equal(p.count, 21);
  assert.equal(p.done_rule, null, "the 21st snippet does not hold the literal of the first 20");
});

function seeded() {
  const f = fixture();
  const led = ledger([{ round: 1, findings_list: [F("src/a.ts", 3, "comment cites TICKET-1", "comment-cites-ticket", "// TICKET-1"), F("src/b.ts", 9, "comment cites TICKET-2", "comment-cites-ticket", "// TICKET-2"), F("src/d.ts", 4, "comment cites TICKET-3", "comment-cites-ticket", "// TICKET-3")] }]);
  writeFileSync(join(f.d, "sprints/current/.story-reviews.json"), JSON.stringify({ version: 1, ...led }));
  return f;
}

test("rubric propose prints the proposals and exits 0; accept needs the owner's words and writes the row and the done rule", () => {
  const f = seeded();
  try {
    let r = f.cli("rubric", "propose");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /rp-comment-cites-ticket.*3/);
    r = f.cli("rubric", "accept", "rp-comment-cites-ticket");
    assert.equal(r.status, 2, "no --answer, nothing added");
    assert.equal(existsSync(join(f.d, "rubric.md")), false);
    writeFileSync(join(f.d, "rubric.md"), "# Project rules\n\n- [code] own-1: keep this row\n");
    r = f.cli("rubric", "accept", "rp-comment-cites-ticket", "--answer", "yes, make it a rule", "--done-rule");
    assert.equal(r.status, 0, r.stderr);
    const rub = readFileSync(join(f.d, "rubric.md"), "utf8");
    assert.match(rub, /- \[code\] own-1: keep this row/, "the owner's rows are kept");
    assert.match(rub, /- \[code\] rp-comment-cites-ticket: .+\(draft\)/);
    assert.match(readFileSync(join(f.d, "done.md"), "utf8"), /`absent:\/\/ TICKET-`/);
    const e = f.events().filter((x) => x.type === "rubric_rule_accepted").pop();
    assert.equal(e.answer, "yes, make it a rule");
    r = f.cli("rubric", "--for", "code", "--json");
    assert.ok(JSON.parse(r.stdout).rules.some((x) => x.id === "rp-comment-cites-ticket"), "the builders see it");
    r = f.cli("rubric", "propose");
    assert.match(r.stdout, /accepted/);
    r = f.cli("rubric", "accept", "rp-comment-cites-ticket", "--answer", "again");
    assert.equal(r.status, 0);
    assert.equal(readFileSync(join(f.d, "rubric.md"), "utf8").match(/rp-comment-cites-ticket/g).length, 1, "never written twice");
  } finally { f.cleanup(); }
});

test("proposeRules: the rule text is the first finding's summary, whole; a very long one ends at a word (#34)", () => {
  const s = "Touched feature left unmigrated: the old format tests repeat rows of the new S001-AC-8 table and are not grouped into it (rb-tests-one-scenario-once)";
  assert.ok(s.length > 140);
  const fl = [s, "b finding", "c finding"].map((summary, i) => F(`test/t${i}.test.ts`, i, summary, "touched-feature-unmigrated"));
  let p = proposeRules({ ledger: ledger([{ round: 1, findings_list: fl }]) });
  assert.ok(p[0].rule.includes(s), `the whole summary, its rule id included; got: ${p[0].rule}`);
  const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
  p = proposeRules({ ledger: ledger([{ round: 1, findings_list: [long, "b", "c"].map((summary, i) => F(`src/l${i}.ts`, i, summary, "long-one")) }]) });
  const text = p[0].rule.slice("no long one: ".length, p[0].rule.indexOf(" (seen"));
  assert.ok(text.length <= 301 && text.endsWith("…"), text);
  assert.match(text, /word\d+…$/, "ends at a whole word");
});

test("rubric: an unknown verb is refused with the verbs, never answered with the rubric (#35)", () => {
  const f = seeded();
  try {
    let r = f.cli("rubric", "remove", "own-x");
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, /remove is not a verb/);
    assert.equal(r.stdout, "");
    r = f.cli("rubric", "--for", "code");
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("rubric");
    assert.equal(r.status, 0, r.stderr);
  } finally { f.cleanup(); }
});

test("rubric accept says when the row lands over the project cap", () => {
  const f = seeded();
  try {
    writeFileSync(join(f.d, "rubric.md"), [1, 2, 3, 4].map((i) => `- [code] own-${i}: rule ${i}`).join("\n") + "\n");
    const r = f.cli("rubric", "accept", "rp-comment-cites-ticket", "--answer", "yes");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout + r.stderr, /over the cap/);
  } finally { f.cleanup(); }
});

test("the review pack lists the proposals under what to improve", async () => {
  const f = seeded();
  try {
    const { buildReviewPack, renderReviewPack, renderReviewDocument } = await import("../bin/review-pack.mjs");
    const pack = buildReviewPack(f.d, {});
    for (const t of [renderReviewPack(pack), renderReviewDocument(pack)]) assert.match(t, /rp-comment-cites-ticket \(3 findings/);
    const doc = renderReviewDocument(pack);
    assert.ok(doc.indexOf("rp-comment-cites-ticket") > doc.indexOf("## 11."), "in section 11");
  } finally { f.cleanup(); }
});

test("a finding's snippet is kept by the reader (the proposal's done rule is made from snippets)", async () => {
  const { parseReturn } = await import("../bin/review-rounds.mjs");
  const r = parseReturn("READ: a.ts\n-----\n[patterns][confidence:85] cites a ticket\n  file: a.ts:3\n  snippet: // TICKET-1 fix\n  class: comment-cites-ticket\n");
  assert.equal(r.findings[0].snippet, "// TICKET-1 fix");
});
