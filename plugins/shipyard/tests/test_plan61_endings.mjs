/** P1 (plan61): a unit and a test step name the endings of the story's path map they carry (`endings:`). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planGateProblems, planScore, stepRecords } from "../bin/plan-score.mjs";
import { pathMapRows, endingsCheck, UI_STATE_WORDS } from "../bin/coverage.mjs";
import { renderStep, roundTrip, checkFields } from "../bin/write-steps.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

const MAP = [
  "## Paths", "",
  "| Trigger | Ending | Covered by |", "|---|---|---|",
  "| Pick an item, then Next | the pay screen shows the total | @AC-1 |",
  "| Pick an item, then Cancel | the visit ends, cart empty | @AC-2 |",
  "| Count at the limit | plus is greyed, reason spoken | @AC-3 |",
  "| A long name | the audit fails the screen | covered by S009 @AC-6 |",
  "| Network down | — | out of scope |", "",
  "## Acceptance Criteria", "", "@AC-1 @e2e", "Scenario: pay", "",
].join("\n");

function fixture({ ui = false, map = MAP } = {}) {
  const base = mkdtempSync(join(tmpdir(), "plan61-end-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\nexecution:\n  overlap_waves: true\n---\n");
  const story = (id, o = {}) => writeFileSync(join(d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntype: feature\nstatus: approved\n${o.ui ?? ui ? "ui: true\n" : ""}---\n\n${o.map ?? map}\n`);
  const list = (k, v) => (v ? `${k}: [${v.map((x) => JSON.stringify(x)).join(", ")}]\n` : "");
  const step = (id, o = {}) => writeFileSync(join(d, "spec/steps", `${id}-x.md`),
    `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${o.story ?? "S001"}\nstatus: approved\neffort: S\ndependencies: [${(o.deps ?? []).join(", ")}]\n` +
    `${list("touches", o.touches ?? [`src/${id}.ts`])}${o.unit ? "unit: true\n" : ""}${list("proves", o.proves)}${list("proved_by", o.proved_by)}${list("endings", o.endings)}${o.probe ? `acceptance_probe: "${o.probe}"\n` : ""}---\n`);
  const sprint = (waves, extra = "") => writeFileSync(join(d, "sprints/current/SPRINT.md"),
    `---\nid: sprint-007\nstatus: planned\nexecution_mode: task\nstories: [S001]\n${extra}---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}\n${w.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
  story("S001");
  return { base, d, step, sprint, story };
}
const withF = (o, fn) => { const f = fixture(o); try { fn(f); } finally { rmSync(f.base, { recursive: true, force: true }); } };
const ofKind = (list, k) => list.filter((p) => p.startsWith(`${k}:`));
const run = (d, ...args) => spawnSync("node", [CLI, ...args, "--data-dir", d], { encoding: "utf8" });

test("the writer writes `endings:` and the plan reader gives it back, commas, colons and braces included", () => {
  const problems = [];
  const fields = checkFields({ story: "S001", title: "t", kind: "feature", effort: "S", endings: ["Pick an item, then Cancel: AC-2", "the {total} line: shown"] }, "step 1", problems);
  assert.deepEqual(problems, []);
  const s = { id: "P001", story: "S001", created: "2026-12-10", fields, what: "", notes: "" };
  const text = renderStep(s);
  assert.match(text, /^endings: \[/m);
  assert.deepEqual(roundTrip(text, s, "step 1"), []);
  const base = mkdtempSync(join(tmpdir(), "plan61-rt-"));
  try {
    mkdirSync(join(base, "spec/steps"), { recursive: true });
    writeFileSync(join(base, "spec/steps/P001-x.md"), text);
    assert.deepEqual(stepRecords(base, new Set(["P001"])).get("P001").endings, ["Pick an item, then Cancel: AC-2", "the {total} line: shown"]);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("pathMapRows: one row per ending; a reason row or an open row needs no claim; no map is null", () => {
  const rows = pathMapRows(MAP);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.ac), ["AC-1", "AC-2", "AC-3", null, null], "covered by another story's @AC-6 is a reason, not this story's AC-6");
  assert.deepEqual(rows.map((r) => r.claimable), [true, true, true, false, false]);
  assert.equal(rows[1].ending, "the visit ends, cart empty");
  assert.equal(pathMapRows("# no map here\n"), null);
});

test("endings: a named ending must be in the story's map; an ambiguous name must say which; a wrong AC is caught", () => withF({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"], endings: ["the pay screen shows the total", "no such ending"] });
  f.step("P002", { unit: true, proved_by: ["AC-2"], endings: ["Pick an item"] });
  f.step("P003", { unit: true, proved_by: ["AC-3"], endings: ["Count at the limit: AC-1"] });
  f.sprint([["P001", "P002", "P003"]]);
  const p = ofKind(planGateProblems(f.d), "endings");
  assert.ok(p.some((x) => /P001 names "no such ending"/.test(x)), p.join("\n"));
  assert.ok(p.some((x) => /P002 names "Pick an item", which matches 2 endings/.test(x)), p.join("\n"));
  assert.ok(p.some((x) => /P003 names "Count at the limit: AC-1"/.test(x)), p.join("\n"));
}));

test("endings: once a story's steps carry the field, every ending needs a code step and a test step", () => withF({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"], endings: ["the pay screen shows the total", "Pick an item, then Cancel"] });
  f.step("P002", { proves: ["AC-1", "AC-2"], endings: ["Pick an item, then Next", "the visit ends, cart empty: AC-2"] });
  f.sprint([["P001"], ["P002"]]);
  const p = ofKind(planGateProblems(f.d), "endings");
  assert.equal(p.length, 1, p.join("\n"));
  assert.match(p[0], /^endings: S001: .*Count at the limit.*no code step and no test step/);
  assert.doesNotMatch(p[0], /A long name|Network down/, "reason rows need no claim");
  f.step("P003", { unit: true, proved_by: ["AC-3"], endings: ["Count at the limit"] });
  f.step("P004", { proves: ["AC-3"], endings: ["plus is greyed, reason spoken"] });
  f.sprint([["P001", "P003"], ["P002", "P004"]]);
  assert.deepEqual(ofKind(planGateProblems(f.d), "endings"), []);
}));

test("endings: a story whose steps carry none gets one note with its count, never a problem", () => withF({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"] }); f.step("P002", { proves: ["AC-1"] });
  f.sprint([["P001"], ["P002"]]);
  assert.deepEqual(ofKind(planGateProblems(f.d), "endings"), []);
  const notes = ofKind(planScore(f.d).notes, "endings");
  assert.equal(notes.length, 1);
  assert.match(notes[0], /S001: its path map has 3 endings and no step claims them/);
}));

test("endings: a UI story whose map has no loading, empty or error ending gets a note", () => withF({ ui: true }, (f) => {
  assert.deepEqual(UI_STATE_WORDS.slice(0, 3), ["loading", "empty", "error"]);
  f.step("P001", { unit: true, proved_by: ["AC-1"] }); f.sprint([["P001"]]);
  f.story("S001", { ui: true, map: MAP.replace("the visit ends, cart empty", "the visit ends").replace("the audit fails the screen", "the audit marks the screen").replace("Network down", "Network slow") });
  assert.ok(ofKind(planScore(f.d).notes, "endings").some((n) => /S001 is a UI story.*no loading, empty or error ending/.test(n)));
  f.story("S001", { ui: true });
  assert.ok(!ofKind(planScore(f.d).notes, "endings").some((n) => /UI story/.test(n)), "\"cart empty\" is an empty ending");
}));

test("endings: a started sprint is spared (note only); the owner's word turns the problem into a note", () => withF({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"], endings: ["the pay screen shows the total"] });
  f.step("P002", { proves: ["AC-1"], deps: ["P001"] });
  f.sprint([["P001"], ["P002"]]);
  assert.equal(run(f.d, "impact", "record", "--story", "S001", "--none", "a test plan reaches nothing else").status, 0);
  let r = run(f.d, "sprint", "plan-score", "--check");
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /endings: S001/);
  r = run(f.d, "sprint", "plan-score", "--accept", "endings", "--answer", "endings are fine as planned");
  assert.equal(r.status, 2, "endings is accepted per story");
  r = run(f.d, "sprint", "plan-score", "--accept", "endings", "--story", "S001", "--answer", "endings are fine as planned");
  assert.equal(r.status, 0, r.stderr);
  r = run(f.d, "sprint", "plan-score", "--check");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /accepted by the owner/);
  f.sprint([["P001"], ["P002"]], "started_at: 2026-12-10T08:00:00Z\n");
  const s = planGateProblems(f.d);
  assert.deepEqual(ofKind(s, "endings"), []);
}));

test("endings: a plan with no story map and no field adds nothing", () => withF({ map: "no map" }, (f) => {
  f.step("P001"); f.step("P002"); f.sprint([["P001", "P002"]]);
  assert.deepEqual(ofKind(planGateProblems(f.d), "endings"), []);
  assert.deepEqual(ofKind(planScore(f.d).notes, "endings"), []);
}));

test("endings: a step that proves itself (its own probe, not a unit) claims the code and the test of an ending", () => withF({}, (f) => {
  f.step("P001", { probe: "npm test -- pay", endings: ["Pick an item, then Next", "Pick an item, then Cancel", "Count at the limit"] });
  f.sprint([["P001"]]);
  assert.deepEqual(ofKind(planGateProblems(f.d), "endings"), []);
}));

test("endings: a `## Paths` section with no row it can read is one note, never a problem per entry", () => withF({ map: "## Paths\n\nEvery way it ends is in the table of the epic.\n" }, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"], endings: ["anything", "something else"] });
  f.sprint([["P001"]]);
  assert.deepEqual(ofKind(planGateProblems(f.d), "endings"), []);
  assert.ok(ofKind(planScore(f.d).notes, "endings").some((n) => /S001: its `## Paths` map has no row the plan can read/.test(n)));
}));
