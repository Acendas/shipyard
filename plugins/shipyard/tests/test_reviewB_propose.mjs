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
