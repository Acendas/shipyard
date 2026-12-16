/**
 * Id lists in events: the CLI reads them back to decide whether a story's
 * review settles, so a list is written as an array and is never cut. logEvent
 * caps a text field at 200 characters; a list longer than that, written as
 * text, lost every id after the cut and gained an id "…" nothing could clear.
 * Run: node --test tests/test_event_id_lists.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { logEvent, sanitizeForLog } from "../bin/_hook_lib.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";

const N = 25; // S001-r1-1 … S001-r1-25 joined with commas is 265 characters
const IDS = Array.from({ length: N }, (_, i) => `S001-r1-${i + 1}`);
const FINDINGS = IDS.map((_, i) => ["[bugs]", "src/a.ts", i + 1, `defect ${i + 1}`]);
const READ = ["src/a.ts", "src/b.ts"];
const settledOf = (f) => storySettled(f.events(), "S001", "sprint-001");
const done = (f) => rmSync(f.base, { recursive: true, force: true });
const changes = (f) => f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(READ, FINDINGS)));
const approve = (f, extra = []) => f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r2.md", RET(READ, [], extra)));
const lastOf = (f, type, pred = () => true) => f.events().filter((e) => e.type === type && pred(e)).at(-1);

/** One fix step holding `ids`, committed and set to `status`. */
function fixStep(f, ids, { status = "done" } = {}) {
  const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", `fix ${ids[0]}`, "--from", "review", "--finding", ids.join(","), "--touches", "src/a.ts", "--probe", "node test/a.test.mjs");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const id = r.stdout.match(/^(P\d+)/m)[1];
  commit(f.repo, { "src/a.ts": `fixed by ${id}\n` }, `fix(${id}): ${ids.join(" ")}`);
  f.setStatus(id, status);
  return id;
}
/** Fix steps of at most six findings each, the default `review_fix_batch`. */
function fixInBatches(f, ids) {
  for (let i = 0; i < ids.length; i += 6) fixStep(f, ids.slice(i, i + 6));
}
/** Rewrite the last event of `type` in the live log with `field` cut as logEvent cut text before arrays. */
function cutAsBefore(f, type, field) {
  const p = join(f.d, ".shipyard-events.jsonl");
  const lines = readFileSync(p, "utf8").split("\n").filter(Boolean);
  const at = lines.findLastIndex((l) => JSON.parse(l).type === type);
  const e = JSON.parse(lines[at]);
  e[field] = sanitizeForLog(IDS.join(","), 200);
  lines[at] = JSON.stringify(e);
  writeFileSync(p, lines.join("\n") + "\n");
  return e[field];
}

test("logEvent keeps an array field whole, cleans and caps each item, and still cuts a text field at 200 characters", () => {
  const dir = mkdtempSync(join(tmpdir(), "idlists-"));
  try {
    const many = Array.from({ length: 59 }, (_, i) => `S001-r1-${i + 1}`);
    logEvent(dir, "x", { list: many, text: many.join(","), odd: ["a\x07b", "y".repeat(300), 7, true] });
    const e = JSON.parse(readFileSync(join(dir, ".shipyard-events.jsonl"), "utf8").trim());
    assert.deepEqual(e.list, many);
    assert.equal(e.text, many.join(",").slice(0, 200) + "…");
    assert.deepEqual(e.odd, ["ab", "y".repeat(200) + "…", 7, true]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a disposition to fix steps writes every defect id, and a later round confirms the fix of all of them", () => {
  const f = fixture();
  try {
    assert.equal(changes(f).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    assert.deepEqual(lastOf(f, "story_review_dispositioned").defects, IDS);
    fixInBatches(f, IDS);
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /confirms nothing|has no fix step/, r.stdout);
    assert.equal(settledOf(f).settled, true, r.stdout + JSON.stringify(settledOf(f)));
  } finally { done(f); }
});

test("no_change closes the last defect of a long list", () => {
  const f = fixture();
  try {
    assert.equal(changes(f).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    fixInBatches(f, IDS.slice(0, -1));
    approve(f, [`NOT_REPRODUCED: ${IDS.at(-1)}`]);
    const nc = f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", IDS.at(-1), "--reason", "round two could not reproduce it");
    assert.equal(nc.status, 0, nc.stderr);
    assert.equal(settledOf(f).settled, true, JSON.stringify(settledOf(f)));
  } finally { done(f); }
});

test("a round's waits are written whole: every defect with no fix step is named, and nothing else", () => {
  const f = fixture();
  try {
    assert.equal(changes(f).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    commit(f.repo, { "docs/notes.md": "moved\n" }, "chore: a file outside the story");
    approve(f);
    assert.deepEqual(lastOf(f, "story_reviewed", (e) => e.round === 2).confirm_waits, IDS);
  } finally { done(f); }
});

test("a fix step holding a long list of findings holds every one of them", () => {
  const f = fixture();
  try {
    assert.equal(changes(f).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    fixStep(f, IDS);
    assert.deepEqual(lastOf(f, "patch_step_created").finding, IDS);
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /has no fix step/, r.stdout);
    assert.equal(settledOf(f).settled, true, r.stdout);
  } finally { done(f); }
});

test("a disposition event whose defect list was cut, as written before, is read as unknown: the next confirming round settles from the review ledger", () => {
  const f = fixture();
  try {
    assert.equal(changes(f).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    assert.match(cutAsBefore(f, "story_review_dispositioned", "defects"), /,…$/);
    fixInBatches(f, IDS);
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /confirms nothing|has no fix step/, r.stdout);
    assert.equal(settledOf(f).settled, true, r.stdout + JSON.stringify(settledOf(f)));
  } finally { done(f); }
});

test("a fix step event whose finding list was cut, as written before, is read from the step file: every finding is held", () => {
  const f = fixture();
  try {
    assert.equal(changes(f).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    fixStep(f, IDS);
    assert.match(cutAsBefore(f, "patch_step_created", "finding"), /,…$/);
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /has no fix step/, r.stdout);
    assert.equal(settledOf(f).settled, true, r.stdout);
  } finally { done(f); }
});

test("storySettled: a cut defect list is unknown, so closing every id before the cut does not settle the story", () => {
  const ev = (type, o) => ({ type, story: "S001", sprint: "sprint-001", ...o });
  const cut = IDS.slice(0, 5).join(",") + ",…";
  const events = [
    ev("story_reviewed", { verdict: "changes", head: "aaaaaaa" }),
    ev("story_review_dispositioned", { via: "patch_steps", confirm: "round", defects: cut }),
    // an approving round on the same head: only "every defect excused" could settle it
    ev("story_reviewed", { verdict: "approve", head: "aaaaaaa", confirm_head: "same", confirm_waits: IDS.slice(0, 5) }),
    ...IDS.slice(0, 5).map((id) => ev("story_review_dispositioned", { via: "no_change", finding: id })),
  ];
  assert.equal(storySettled(events, "S001", "sprint-001").settled, false);
});

test("storySettled reads array fields as id lists", () => {
  const ev = (type, o) => ({ type, story: "S001", sprint: "sprint-001", ...o });
  const events = [
    ev("story_reviewed", { verdict: "changes", head: "aaaaaaa" }),
    ev("story_review_dispositioned", { via: "patch_steps", confirm: "round", defects: ["S001-r1-1", "S001-r1-2"] }),
    ev("story_reviewed", { verdict: "approve", head: "bbbbbbb", confirm_head: "moved", confirm_waits: ["S001-r1-2"] }),
  ];
  assert.equal(storySettled(events, "S001", "sprint-001").settled, false, "S001-r1-2 still waits");
  events.push(ev("story_review_dispositioned", { via: "no_change", finding: "S001-r1-2" }));
  assert.equal(storySettled(events, "S001", "sprint-001").settled, true);
});
