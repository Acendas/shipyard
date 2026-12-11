/** planB C1 + C4: the unit contract is reviewed against the ticket before the build; `wiring:` names the real entry. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planGateProblems, planScore, stepRecords } from "../bin/plan-score.mjs";
import { renderStep, roundTrip, checkFields } from "../bin/write-steps.mjs";
import { parseContractReturn, contractCheck } from "../bin/contract-review.mjs";
import "../bin/coverage.mjs"; // the plan notes register from the modules the CLI loads

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

const STORY = [
  "## Paths", "",
  "| Trigger | Ending | Covered by |", "|---|---|---|",
  "| Pick an item, then Next | the pay screen shows the total | @AC-1 |", "",
  "## Acceptance Criteria", "", "@AC-1 @e2e", "Scenario: pay", "  Given a cart with one item", "  Then the total shows", "",
  "@AC-2 @unit", "Scenario: price table", "",
].join("\n");

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "planB-con-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\nexecution:\n  overlap_waves: true\n---\n");
  const story = (id, text = STORY) => writeFileSync(join(d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntype: feature\nstatus: approved\n---\n\n${text}\n`);
  const list = (k, v) => (v ? `${k}: [${v.map((x) => JSON.stringify(x)).join(", ")}]\n` : "");
  const step = (id, o = {}) => writeFileSync(join(d, "spec/steps", `${id}-x.md`),
    `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${o.story ?? "S001"}\nstatus: approved\neffort: S\ndependencies: [${(o.deps ?? []).join(", ")}]\n` +
    `${list("touches", o.touches ?? [`src/${id}.ts`])}${o.unit ? "unit: true\n" : ""}${list("proves", o.proves)}${list("proved_by", o.proved_by)}${list("wiring", o.wiring)}---\n`);
  const sprint = (waves, extra = "") => writeFileSync(join(d, "sprints/current/SPRINT.md"),
    `---\nid: sprint-007\nstatus: planned\nexecution_mode: task\nstories: [S001]\n${extra}---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}\n${w.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
  story("S001");
  return { base, d, step, sprint, story };
}
const withF = (fn) => { const f = fixture(); try { fn(f); } finally { rmSync(f.base, { recursive: true, force: true }); } };
const ofKind = (list, k) => list.filter((p) => p.startsWith(`${k}:`));
const run = (d, ...args) => spawnSync("node", [CLI, ...args, "--data-dir", d], { encoding: "utf8" });
const plan2 = (f, o = {}) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"] });
  f.step("P002", { proves: ["AC-1"], deps: ["P001"], wiring: o.wiring });
  f.sprint([["P001"], ["P002"]], o.extra ?? "");
};
const returns = (f, text) => { const p = join(f.base, `ret-${Math.random().toString(36).slice(2)}.md`); writeFileSync(p, text); return p; };

// ---- wiring: field -------------------------------------------------------

test("the writer keeps `wiring:` and the plan reader gives it back, commas and colons included", () => {
  const problems = [];
  const fields = checkFields({ story: "S001", title: "t", kind: "feature", effort: "S", wiring: ["MainActivity builds the screen, via NavHost", "PayHost passes total: cents"] }, "step 1", problems);
  assert.deepEqual(problems, []);
  const s = { id: "P001", story: "S001", created: "2026-12-10", fields, what: "", notes: "" };
  const text = renderStep(s);
  assert.match(text, /^wiring: \[/m);
  assert.deepEqual(roundTrip(text, s, "step 1"), []);
  const base = mkdtempSync(join(tmpdir(), "planB-rt-"));
  try {
    mkdirSync(join(base, "spec/steps"), { recursive: true });
    writeFileSync(join(base, "spec/steps/P001-x.md"), text);
    assert.deepEqual(stepRecords(base, new Set(["P001"])).get("P001").wiring, ["MainActivity builds the screen, via NavHost", "PayHost passes total: cents"]);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("C4: a test step of a journey-level story with no `wiring:` gets one note; with it, none; a started sprint none", () => withF((f) => {
  plan2(f);
  const notes = ofKind(planScore(f.d).notes, "wiring");
  assert.equal(notes.length, 1, notes.join("\n"));
  assert.match(notes[0], /S001: P002 proves AC-1 \(a journey scenario\) but names no `wiring:`/);
  assert.deepEqual(ofKind(planGateProblems(f.d), "wiring"), [], "a note, never a problem");
  plan2(f, { wiring: ["the app's real entry builds the pay screen"] });
  assert.deepEqual(ofKind(planScore(f.d).notes, "wiring"), []);
  plan2(f, { extra: "started_at: 2026-12-10T08:00:00Z\n" });
  assert.deepEqual(ofKind(planScore(f.d).notes, "wiring"), []);
}));

test("C4: a test step that proves only unit-level scenarios is not asked for wiring", () => withF((f) => {
  f.step("P001", { unit: true, proved_by: ["AC-2"] });
  f.step("P002", { proves: ["AC-2"], deps: ["P001"] });
  f.sprint([["P001"], ["P002"]]);
  assert.deepEqual(ofKind(planScore(f.d).notes, "wiring"), []);
}));

// ---- contract review ------------------------------------------------------

test("parseContractReturn: sections per story, gap kinds, NONE, and unreadable lines kept raw", () => {
  const r = parseContractReturn([
    "STORY: S001", "GAP ending: Cancel during payment, no unit claims it", "GAP wiring: which host passes the total", "this line means nothing",
    "STORY: S002", "NONE", "READ: spec/stories/S002.md",
  ].join("\n"));
  assert.deepEqual(r.stories.S001.gaps.map((g) => g.kind), ["ending", "wiring"]);
  assert.equal(r.stories.S001.gaps[0].text, "Cancel during payment, no unit claims it");
  assert.equal(r.stories.S002.none, true);
  assert.deepEqual(r.stories.S002.gaps, []);
  assert.deepEqual(r.unparsed, ["this line means nothing"]);
  const bare = parseContractReturn("GAP done: no step makes the preview\n");
  assert.deepEqual(bare.stories[""].gaps.map((g) => g.kind), ["done"], "no STORY header: the lines belong to the story named on the command line");
});

test("contract: a fresh multi-step story with no review gets a note, never a problem", () => withF((f) => {
  plan2(f, { wiring: ["the real entry"] });
  assert.deepEqual(ofKind(planGateProblems(f.d), "contract"), []);
  assert.ok(ofKind(planScore(f.d).notes, "contract").some((n) => /S001: no contract review on record/.test(n)));
  plan2(f, { wiring: ["the real entry"], extra: "started_at: 2026-12-10T08:00:00Z\n" });
  assert.deepEqual(ofKind(planScore(f.d).notes, "contract"), [], "a started sprint is spared");
}));

test("contract: record writes beside the plan; an open gap refuses through the real gate; a plan change or a reason settles it", () => withF((f) => {
  plan2(f, { wiring: ["the real entry"] });
  assert.equal(run(f.d, "impact", "record", "--story", "S001", "--none", "a test plan reaches nothing else").status, 0);
  let r = run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "STORY: S001\nGAP ending: Cancel during payment\nGAP done: the preview at 800x480\n"));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(f.d, "sprints/current/contract-review/S001.json")));
  assert.match(r.stdout, /2 gaps/);
  r = run(f.d, "sprint", "plan-score", "--check");
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /contract: S001: 2 gaps .*G1 \(ending\) Cancel during payment/);
  r = run(f.d, "sprint", "contract-review", "check");
  assert.equal(r.status, 3);
  // A plan change must name a step of the plan; a reason needs the words.
  r = run(f.d, "sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G1", "--plan", "added a unit for it");
  assert.equal(r.status, 3, "names no step of the plan");
  r = run(f.d, "sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G1", "--plan", "P009 claims the ending");
  assert.equal(r.status, 3, "P009 is not in the plan");
  r = run(f.d, "sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G1", "--plan", "P001 claims the cancel ending");
  assert.equal(r.status, 0, r.stderr);
  r = run(f.d, "sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G2", "--reason", "nope");
  assert.equal(r.status, 2, "a reason needs three words");
  r = run(f.d, "sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G2", "--reason", "previews are not in this story's done list");
  assert.equal(r.status, 0, r.stderr);
  r = run(f.d, "sprint", "plan-score", "--check");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /contract: S001: G2 not planned: previews are not in this story's done list/, "the owner sees each reason");
  assert.equal(run(f.d, "sprint", "contract-review", "check").status, 0);
}));

test("contract: a second round appends; an empty return never clears an open gap; the same gap is not counted twice", () => withF((f) => {
  plan2(f, { wiring: ["e"] });
  run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "GAP wiring: which caller passes the total\n"));
  run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "STORY: S001\nNONE\n"));
  run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "GAP wiring: Which caller passes the total.\nGAP staging: AC-1 does not say how the cart is staged\n"));
  const rec = JSON.parse(readFileSync(join(f.d, "sprints/current/contract-review/S001.json"), "utf8"));
  assert.equal(rec.rounds.length, 3);
  assert.deepEqual(rec.gaps.map((g) => g.id), ["G1", "G2"]);
  assert.equal(contractCheck(f.d).problems.length, 1);
}));

test("contract: a return with no line for the story is still recorded, as unread, with a note", () => withF((f) => {
  plan2(f, { wiring: ["e"] });
  const r = run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "STORY: S002\nNONE\nrandom words\n"));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /no section for S001/);
  assert.ok(ofKind(planScore(f.d).notes, "contract").some((n) => /S001: the contract review's return had no section for it/.test(n)));
}));

test("contract: the owner's word turns open gaps into a note; it is per story; a started sprint only notes", () => withF((f) => {
  plan2(f, { wiring: ["e"] });
  run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "GAP ending: Cancel\n"));
  let r = run(f.d, "sprint", "plan-score", "--accept", "contract", "--answer", "fine as it is planned");
  assert.equal(r.status, 2);
  r = run(f.d, "sprint", "plan-score", "--accept", "contract", "--story", "S001", "--answer", "fine as it is planned");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(ofKind(planGateProblems(f.d), "contract"), []);
  assert.ok(ofKind(planScore(f.d).notes, "contract").some((n) => /accepted by the owner/.test(n)));
}));

test("contract: started sprint turns an open gap into a note", () => withF((f) => {
  plan2(f, { wiring: ["e"] });
  run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "GAP ending: Cancel\n"));
  plan2(f, { wiring: ["e"], extra: "started_at: 2026-12-10T08:00:00Z\n" });
  assert.deepEqual(ofKind(planGateProblems(f.d), "contract"), []);
  assert.ok(ofKind(planScore(f.d).notes, "contract").some((n) => /G1/.test(n)));
}));

test("contract: --draft records beside the draft, not in the running sprint", () => withF((f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"] });
  f.step("P002", { proves: ["AC-1"], deps: ["P001"], wiring: ["e"] });
  writeFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "---\nid: sprint-008\nstatus: draft\n---\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n");
  mkdirSync(join(f.d, "sprints/next"), { recursive: true });
  writeFileSync(join(f.d, "sprints/next/SPRINT-DRAFT.md"), "---\nid: sprint-009\nstatus: draft\n---\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n");
  const r = run(f.d, "sprint", "contract-review", "record", "--next", "--story", "S001", "--returns", returns(f, "GAP ending: Cancel\n"));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(f.d, "sprints/next/contract-review/S001.json")));
  assert.ok(!existsSync(join(f.d, "sprints/current/contract-review/S001.json")));
  assert.equal(contractCheck(f.d, { next: true }).problems.length, 1);
}));

test("contract: the story's status change into the sprint is held by an open gap (the real gate, not only the score)", () => withF((f) => {
  f.story("S001", STORY.split("@AC-2 @unit")[0]);
  plan2(f, { wiring: ["e"] });
  run(f.d, "impact", "record", "--story", "S001", "--none", "a test plan reaches nothing else");
  run(f.d, "sprint", "contract-review", "record", "--story", "S001", "--returns", returns(f, "GAP wiring: which caller passes the total\n"));
  let r = run(f.d, "story", "set-status", "S001", "in-progress");
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /contract: S001/);
  run(f.d, "sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G1", "--plan", "P002 wiring names the caller");
  r = run(f.d, "story", "set-status", "S001", "in-progress");
  assert.doesNotMatch(r.stdout + r.stderr, /contract: S001/);
}));
