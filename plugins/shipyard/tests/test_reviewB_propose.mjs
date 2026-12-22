/**
 * A finding class that repeats becomes a rule proposal (after 4.1.1).
 * Reviewers name a short class per finding (`class: <slug>`); the CLI counts
 * classes over a sprint's recorded rounds, and a class seen in 3 or more rounds is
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
/** One round per finding: a class counts once per story and round (#34). */
const each = (fs) => fs.map((f, i) => ({ round: i + 1, findings_list: [f] }));

test("proposeRules: a class seen in 3 rounds is proposed; several findings of one round count once; 2 rounds are not enough", () => {
  assert.equal(PROPOSE_AT, 3);
  const r1 = { round: 1, findings_list: [F("src/a.ts", 3, "comment cites TICKET-1", "comment-cites-ticket", "// TICKET-1 fix"), F("src/b.ts", 9, "comment cites TICKET-2", "comment-cites-ticket", "// TICKET-2 cart"), F("src/c.ts", 1, "magic number", "magic-number")] };
  const r2 = { round: 2, findings_list: [F("src/a.ts", 3, "comment cites TICKET-1", "comment-cites-ticket", "// TICKET-1 fix"), F("src/d.ts", 4, "comment cites TICKET-3", "comment-cites-ticket", "x = 1 // TICKET-3"), F("src/e.ts", 2, "magic number", "magic-number")] };
  assert.deepEqual(proposeRules({ ledger: ledger([r1, r2]) }), [], "four findings in two rounds are two sightings");
  const r3 = { round: 3, findings_list: [F("src/f.ts", 8, "comment cites TICKET-4", "comment-cites-ticket", "// TICKET-4 pay")] };
  const p = proposeRules({ ledger: ledger([r1, r2, r3]) });
  assert.deepEqual(p.map((x) => [x.id, x.count]), [["rp-comment-cites-ticket", 3]], "magic-number has 2: not proposed");
  assert.equal(p[0].kind, "code");
  assert.match(p[0].row, /^- \[code\] rp-comment-cites-ticket: .+ \(seen in 3 review rounds; fix every instance\) \(draft\)$/);
  assert.equal(p[0].done_rule, "absent:// TICKET-", "the shared literal of every finding's snippet, as a done rule");
  // The same class in another story's round is a sighting of its own.
  const two = { stories: { S001: { rounds: [r1, r2] }, S002: { rounds: [{ round: 1, findings_list: [F("src/g.ts", 1, "comment cites TICKET-9", "comment-cites-ticket", "// TICKET-9")] }] } } };
  assert.deepEqual(proposeRules({ ledger: two }).map((x) => [x.count, x.stories]), [[3, ["S001", "S002"]]]);
});

test("proposeRules: no shared literal, no done rule; a test file's class is a tests row; accepted ids are marked", () => {
  const fs = [1, 2, 3].map((i) => F(`test/t${i}.test.ts`, i, `a scenario in two files ${i}`, "split-scenario", ["ab", "cd", "ef"][i - 1]));
  const p = proposeRules({ ledger: ledger(each(fs)), accepted: new Set(["rp-split-scenario"]) });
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
  let p = proposeRules({ ledger: ledger(each([T("tests/test_money.py:11", "old tests repeat rows", fm), T("tests/test_invoice.py", "no scenario marker", undefined), T("tests/test_money.py", "re-proves a row", pa)])) })[0];
  assert.ok(p, "the class is still proposed as a rule");
  assert.equal(p.done_rule, null, "a finding gave no snippet: no done rule");
  p = proposeRules({ ledger: ledger(each([T("tests/a.py", "a", fm), T("tests/b.py", "b", pa), T("tests/c.py", "c", 'def test_c():  /  assert c("x") == 1')])) })[0];
  if (p.done_rule) {
    const re = new RegExp(p.done_rule.slice("absent:".length));
    for (const l of [fm, pa]) assert.ok(l.split("  /  ").some((x) => re.test(x)), `${p.done_rule} matches a line of ${l}`);
  }
  assert.doesNotMatch(String(p.done_rule), / \/ /, "never a literal across the joiner");
  // A literal inside one line of each joined snippet is kept.
  p = proposeRules({ ledger: ledger(each([T("tests/a.py", "a", "def test_a():  /  caplog.set_level(logging.WARNING)"), T("tests/b.py", "b", "x = 1  /  caplog.set_level(logging.WARNING)  /  y = 2"), T("tests/c.py", "c", "caplog.set_level(logging.WARNING)")])) })[0];
  assert.equal(p.done_rule, "absent:caplog\\.set_level\\(logging\\.WARNING\\)");
});

test("proposeRules: a done rule is checked against every snippet, past the first 20", () => {
  const fs = Array.from({ length: 21 }, (_, i) => F(`src/f${i}.ts`, i + 1, `cites ticket ${i}`, "cites-ticket", i < 20 ? `// TICKET-${i} fix` : "x = 1"));
  const p = proposeRules({ ledger: ledger(each(fs)) })[0];
  assert.equal(p.count, 21);
  assert.equal(p.done_rule, null, "the 21st snippet does not hold the literal of the first 20");
});

function seeded() {
  const f = fixture();
  const led = ledger(each([F("src/a.ts", 3, "comment cites TICKET-1", "comment-cites-ticket", "// TICKET-1"), F("src/b.ts", 9, "comment cites TICKET-2", "comment-cites-ticket", "// TICKET-2"), F("src/d.ts", 4, "comment cites TICKET-3", "comment-cites-ticket", "// TICKET-3")]));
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
  let p = proposeRules({ ledger: ledger(each(fl)) });
  assert.ok(p[0].rule.includes(s), `the whole summary, its rule id included; got: ${p[0].rule}`);
  const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
  p = proposeRules({ ledger: ledger(each([long, "b", "c"].map((summary, i) => F(`src/l${i}.ts`, i, summary, "long-one")))) });
  const text = p[0].rule.slice("no long one: ".length, p[0].rule.indexOf(" (seen"));
  assert.ok(text.length <= 301 && text.endsWith("…"), text);
  assert.match(text, /word\d+…$/, "ends at a whole word");
});

test("rubric: an unknown verb is refused with the verbs, never answered with the rubric (#35)", () => {
  const f = seeded();
  try {
    let r = f.cli("rubric", "frobnicate", "own-x");
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, /frobnicate is not a verb/);
    assert.equal(r.stdout, "");
    r = f.cli("rubric", "--for", "code");
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("rubric");
    assert.equal(r.status, 0, r.stderr);
  } finally { f.cleanup(); }
});

test("proposeRules: one defect reported several times counts once (#34)", () => {
  // Two reviewers, one round: the spec reviewer cites the source line once per criterion, the code reviewer cites the test.
  const cls = "caplog-blind-below-warning";
  const fl = [
    { class: cls, concern: "PARTIAL", file: "/repo/kit/money.py:24", summary: "AC 3: no log record is asserted only at WARNING and above" },
    { class: cls, concern: "PARTIAL", file: "/repo/kit/money.py:24", summary: "AC 4: no log record is asserted only at WARNING and above" },
    { class: cls, concern: "inline-fix", file: "/repo/tests/test_money.py:78", summary: "the Then of AC-3 and AC-4 is asserted only at WARNING and above" },
  ];
  const led = { stories: { S002: { rounds: [{ round: 2, findings_list: fl }] } } };
  // Without the fix step: the two reports of one line are one defect, so 2 defects, under the threshold.
  assert.deepEqual(proposeRules({ ledger: led }), []);
  // One fix step holds all three: one defect.
  const fixes = new Map(["S002-r2-1", "S002-r2-2", "S002-r2-3"].map((id) => [id, { step: "P009", touches: ["tests/test_money.py"] }]));
  assert.deepEqual(proposeRules({ ledger: led, fixes }), []);
});

test("proposeRules: the kind follows the files the fix steps change; a rejected proposal is marked (#34, #35)", () => {
  // Three defects in three stories; the spec reviewer cites source files, each fix changes only a test.
  const stories = Object.fromEntries([1, 2, 3].map((i) => [`S00${i}`, { rounds: [{ round: 1, findings_list: [{ class: "weak-then", concern: "PARTIAL", file: `src/m${i}.py:${i}`, summary: `a weak Then ${i}` }] }] }]));
  let p = proposeRules({ ledger: { stories } });
  assert.deepEqual([p[0].count, p[0].kind], [3, "code"], "no fix step known: the finding's own file");
  const fixes = new Map([1, 2, 3].map((i) => [`S00${i}-r1-1`, { step: `P10${i}`, touches: [`tests/test_m${i}.py`] }]));
  p = proposeRules({ ledger: { stories }, fixes, rejected: new Set(["rp-weak-then"]) });
  assert.deepEqual([p[0].count, p[0].kind, p[0].rejected, p[0].accepted], [3, "tests", true, false]);
  assert.match(p[0].row, /^- \[tests\] rp-weak-then: /);
});

test("rubric set, remove and reject change what is there, each only with the owner's words (#35)", () => {
  const f = seeded();
  try {
    let r = f.cli("rubric", "add", "--kind", "code", "--id", "own-x", "--rule", "Rule X.", "--answer", "owner");
    assert.equal(r.status, 0, r.stderr);
    const rub = () => readFileSync(join(f.d, "rubric.md"), "utf8");
    assert.match(rub(), /- \[code\] own-x: Rule X\. \(draft\)/);
    // The same row again is no change; asking for must is refused and names the verb.
    assert.equal(f.cli("rubric", "add", "--kind", "code", "--id", "own-x", "--rule", "Rule X.", "--answer", "owner").status, 0);
    r = f.cli("rubric", "add", "--kind", "code", "--id", "own-x", "--rule", "Rule X.", "--answer", "owner", "--must");
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stderr, /rubric set own-x/);
    assert.match(rub(), /own-x: Rule X\. \(draft\)/, "nothing changed");
    // set
    assert.equal(f.cli("rubric", "set", "own-x", "--must").status, 2, "no --answer");
    r = f.cli("rubric", "set", "own-x", "--must", "--answer", "make it a must");
    assert.equal(r.status, 0, r.stderr);
    assert.match(rub(), /^- \[code\] own-x: Rule X\.$/m);
    let e = f.events().filter((x) => x.type === "rubric_rule_changed").pop();
    assert.deepEqual([e.id, e.status, e.answer], ["own-x", "must", "make it a must"]);
    r = f.cli("rubric", "set", "own-x", "--draft", "--kind", "tests", "--rule", "Rule Y.", "--answer", "tests, and softer");
    assert.equal(r.status, 0, r.stderr);
    assert.match(rub(), /^- \[tests\] own-x: Rule Y\. \(draft\)$/m);
    assert.equal(f.cli("rubric", "set", "own-none", "--must", "--answer", "x").status, 3, "not a row");
    // accept --must on a proposal that is already a draft row
    assert.equal(f.cli("rubric", "accept", "rp-comment-cites-ticket", "--answer", "yes").status, 0);
    r = f.cli("rubric", "accept", "rp-comment-cites-ticket", "--answer", "yes", "--must");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /rubric set rp-comment-cites-ticket/);
    // reject: refused for an accepted proposal; remove takes the row out and the proposal is open again
    r = f.cli("rubric", "reject", "rp-comment-cites-ticket", "--answer", "no");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /rubric remove rp-comment-cites-ticket/);
    assert.equal(f.cli("rubric", "remove", "rp-comment-cites-ticket").status, 2, "no --answer");
    r = f.cli("rubric", "remove", "rp-comment-cites-ticket", "--answer", "not a rule after all");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(rub(), /rp-comment-cites-ticket/);
    assert.match(rub(), /own-x: Rule Y\./, "the other row stays");
    assert.doesNotMatch(f.cli("rubric", "propose").stdout, /accepted/);
    r = f.cli("rubric", "reject", "rp-comment-cites-ticket", "--answer", "Reject");
    assert.equal(r.status, 0, r.stderr);
    e = f.events().filter((x) => x.type === "rubric_proposal_rejected").pop();
    assert.deepEqual([e.id, e.answer], ["rp-comment-cites-ticket", "Reject"]);
    assert.match(f.cli("rubric", "propose").stdout, /rp-comment-cites-ticket[^\n]*: rejected/);
    assert.equal(f.cli("rubric", "reject", "rp-nothing", "--answer", "no").status, 3);
    // a later accept wins over the rejection
    assert.equal(f.cli("rubric", "accept", "rp-comment-cites-ticket", "--answer", "yes after all", "--kind", "tests", "--must").status, 0);
    assert.match(rub(), /^- \[tests\] rp-comment-cites-ticket: .+[^)]$/m);
    assert.match(f.cli("rubric", "propose").stdout, /: accepted/);
  } finally { f.cleanup(); }
});

test("rubric done-rule remove takes a line out of done.md with the owner's words (#35)", () => {
  const f = seeded();
  try {
    assert.equal(f.cli("rubric", "done-rule", "add", "no console.log `absent:console\\.log`", "--answer", "yes").status, 0);
    const done = () => readFileSync(join(f.d, "done.md"), "utf8");
    assert.match(done(), /absent:console/);
    assert.equal(f.cli("rubric", "done-rule", "remove", "no console.log `absent:console\\.log`").status, 2);
    assert.equal(f.cli("rubric", "done-rule", "remove", "not there", "--answer", "x").status, 3);
    const r = f.cli("rubric", "done-rule", "remove", "no console.log `absent:console\\.log`", "--answer", "too noisy");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(done(), /absent:console/);
    assert.equal(f.events().filter((x) => x.type === "done_rule_removed").length, 1);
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
    for (const t of [renderReviewPack(pack), renderReviewDocument(pack)]) assert.match(t, /rp-comment-cites-ticket \(3 review rounds/);
    const doc = renderReviewDocument(pack);
    assert.ok(doc.indexOf("rp-comment-cites-ticket") > doc.indexOf("## 11."), "in section 11");
  } finally { f.cleanup(); }
});

test("a finding's snippet is kept by the reader (the proposal's done rule is made from snippets)", async () => {
  const { parseReturn } = await import("../bin/review-rounds.mjs");
  const r = parseReturn("READ: a.ts\n-----\n[patterns][confidence:85] cites a ticket\n  file: a.ts:3\n  snippet: // TICKET-1 fix\n  class: comment-cites-ticket\n");
  assert.equal(r.findings[0].snippet, "// TICKET-1 fix");
});

test("rubric set and remove touch one line only, in a file with Windows line ends, blank lines or a fenced example", () => {
  const f = fixture();
  try {
    const path = join(f.d, "rubric.md");
    writeFileSync(path, "# R\r\n\r\n- [code] r1: one\r\n- [code] r2: two\r\n- [code] r3: three\r\n");
    let r = f.cli("rubric", "set", "r2", "--draft", "--answer", "ok");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(path, "utf8"), "# R\r\n\r\n- [code] r1: one\r\n- [code] r2: two (draft)\r\n- [code] r3: three\r\n");
    r = f.cli("rubric", "remove", "r2", "--answer", "ok");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(path, "utf8"), "# R\r\n\r\n- [code] r1: one\r\n- [code] r3: three\r\n");
    // A row inside a code fence is an example: the real row below it is the one removed.
    writeFileSync(path, "# R\n\n```\n- [code] ex: an example\n```\n\n\n- [code] ex: the real row\n- [code] keep: stays\n");
    r = f.cli("rubric", "remove", "ex", "--answer", "ok");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(path, "utf8"), "# R\n\n```\n- [code] ex: an example\n```\n\n\n- [code] keep: stays\n");
    // The reader and the writer agree on which line is the row: an example of the same id is not it.
    writeFileSync(path, "# R\n\n```\n- [tests] keep: an example (draft)\n```\n\n- [code] keep: stays\n");
    r = f.cli("rubric", "set", "keep", "--draft", "--answer", "ok");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(path, "utf8"), "# R\n\n```\n- [tests] keep: an example (draft)\n```\n\n- [code] keep: stays (draft)\n");
    assert.deepEqual(JSON.parse(f.cli("rubric", "--for", "tests", "--json").stdout).rules.filter((x) => x.id === "keep"), [], "the example is no rule");
    writeFileSync(path, "# R\n\n- [code] keep: stays\n");
    // Must was asked: a "(draft)" typed at the end of the new text does not make it a draft.
    r = f.cli("rubric", "set", "keep", "--rule", "never do x (draft)", "--must", "--answer", "ok");
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(path, "utf8"), /^- \[code\] keep: never do x$/m);
  } finally { f.cleanup(); }
});

test("the owner's words are never a flag: --answer followed by a flag is a missing answer", () => {
  const f = seeded();
  try {
    writeFileSync(join(f.d, "rubric.md"), "# R\n\n- [code] r1: one (draft)\n");
    writeFileSync(join(f.d, "done.md"), "# Done\n\n- no leftovers\n");
    for (const args of [["set", "r1", "--answer", "--must"], ["remove", "r1", "--answer", "--json"], ["reject", "rp-comment-cites-ticket", "--answer", "--sprint"], ["accept", "rp-comment-cites-ticket", "--answer", "--done-rule"], ["done-rule", "remove", "no leftovers", "--answer", "--json"]]) {
      const r = f.cli("rubric", ...args);
      assert.equal(r.status, 2, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    }
    assert.equal(readFileSync(join(f.d, "rubric.md"), "utf8"), "# R\n\n- [code] r1: one (draft)\n");
    assert.equal(f.events().filter((e) => /^rubric_|^done_rule/.test(e.type)).length, 0, "nothing was recorded");
  } finally { f.cleanup(); }
});

test("a rejected proposal stays rejected when a row of the same id is added and removed later", () => {
  const f = seeded();
  try {
    assert.equal(f.cli("rubric", "reject", "rp-comment-cites-ticket", "--answer", "no, too noisy").status, 0);
    assert.equal(f.cli("rubric", "add", "--id", "rp-comment-cites-ticket", "--kind", "code", "--rule", "a rule of my own", "--answer", "add it").status, 0);
    assert.equal(f.cli("rubric", "remove", "rp-comment-cites-ticket", "--answer", "take it out").status, 0);
    assert.match(f.cli("rubric", "propose").stdout, /rp-comment-cites-ticket[^\n]*: rejected/);
  } finally { f.cleanup(); }
});
