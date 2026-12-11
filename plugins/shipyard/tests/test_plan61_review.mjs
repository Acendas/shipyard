/** P2 (plan61): in a 2+ story milestone sprint, at least one story can be reviewed before the sprint's end. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planGateProblems, planScore } from "../bin/plan-score.mjs";
import { reviewPointCheck } from "../bin/coverage.mjs";

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin", "shipyard-data.mjs");
const run = (d, ...args) => spawnSync("node", [CLI, ...args, "--data-dir", d], { encoding: "utf8" });

function fixture({ verify = "milestone" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "plan61-rev-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  verify: ${verify}\ntest_commands:\n  unit: "npm test"\n---\n`);
  for (const s of ["S001", "S002", "S003"]) writeFileSync(join(d, "spec/stories", `${s}-x.md`), `---\nid: ${s}\ntype: feature\nstatus: approved\n---\n`);
  const step = (id, story, o = {}) => writeFileSync(join(d, "spec/steps", `${id}-x.md`),
    `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${story}\nstatus: approved\neffort: S\ndependencies: [${(o.deps ?? []).join(", ")}]\ntouches: ["src/${id}.ts"]\n` +
    `${o.unit ? "unit: true\nproved_by: [AC-1]\n" : ""}${o.test ? "proves: [AC-1]\n" : ""}${o.person ? 'needs_person: after\nperson_task: "walk it"\n' : ""}${o.probe ? 'acceptance_probe: "npm test"\n' : ""}---\n`);
  const sprint = (waves, extra = "") => writeFileSync(join(d, "sprints/current/SPRINT.md"),
    `---\nid: sprint-009\nstatus: planned\nexecution_mode: task\nstories: [S001, S002]\n${extra}---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}${w.m ? " (milestone)" : ""}\n${w.s.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
  return { base, d, step, sprint };
}
const withF = (o, fn) => { const f = fixture(o); try { fn(f); } finally { rmSync(f.base, { recursive: true, force: true }); } };
const ofKind = (list, k) => list.filter((p) => p.startsWith(`${k}:`));

// S001: unit wave 1, test wave 2. S002: unit wave 1, unit wave 2, test wave 3.
const twoStories = (f, { mark2 = false, person = false } = {}) => {
  f.step("P001", "S001", { unit: true }); f.step("P002", "S001", { test: true, deps: ["P001"] });
  f.step("P003", "S002", { unit: true }); f.step("P004", "S002", { unit: true, deps: ["P003"] }); f.step("P005", "S002", { test: true, deps: ["P004"] });
  const waves = [{ s: ["P001", "P003"] }, { s: ["P002", "P004"], m: mark2 }, { s: ["P005"] }];
  if (person) { f.step("P006", "S001", { person: true }); waves.push({ s: ["P006"] }); }
  f.sprint(waves);
};

test("review: no milestone before the last code wave in a 2-story sprint is a problem, and it names the wave to mark", () => withF({}, (f) => {
  twoStories(f);
  const p = ofKind(planGateProblems(f.d), "review");
  assert.equal(p.length, 1, p.join("\n"));
  assert.match(p[0], /no story can be reviewed before the sprint's end/);
  assert.match(p[0], /mark wave 2 `\(milestone\)`.*S001/);
  assert.match(p[0], /one build and one suite run/);
  assert.match(p[0], /--accept review --answer/);
}));

test("review: a milestone wave after a story's last code and before the end clears it; the stories left get a note", () => withF({}, (f) => {
  twoStories(f, { mark2: true });
  assert.deepEqual(ofKind(planGateProblems(f.d), "review"), []);
  const n = ofKind(planScore(f.d).notes, "review");
  assert.equal(n.length, 1, n.join("\n"));
  assert.match(n[0], /S002 can be reviewed only at the sprint's end/);
  assert.doesNotMatch(n[0], /S001/);
}));

test("review: a step a person does after the build is not a code wave", () => withF({}, (f) => {
  twoStories(f, { mark2: true, person: true });
  // the last code wave is still 3; wave 4 holds only the person's check
  assert.deepEqual(ofKind(planGateProblems(f.d), "review"), []);
  const r = reviewPointCheck(f.d, {}, { started: false });
  assert.equal(r.last_code_wave, 3);
}));

test("review: every story ending in the last code wave says so; no wave to mark", () => withF({}, (f) => {
  f.step("P001", "S001", { unit: true }); f.step("P002", "S001", { test: true, deps: ["P001"] });
  f.step("P003", "S002", { unit: true }); f.step("P004", "S002", { test: true, deps: ["P003"] });
  f.sprint([{ s: ["P001", "P003"], m: true }, { s: ["P002", "P004"] }]);
  const p = ofKind(planGateProblems(f.d), "review");
  assert.equal(p.length, 1);
  assert.match(p[0], /every story has code in wave 2, the last code wave/);
}));

test("review: not checked for one story, for step mode, for steps that prove themselves, or for a started sprint", () => {
  withF({}, (f) => {
    f.step("P001", "S001", { unit: true }); f.step("P002", "S001", { test: true, deps: ["P001"] });
    f.sprint([{ s: ["P001"] }, { s: ["P002"] }]);
    assert.deepEqual(ofKind(planGateProblems(f.d), "review"), [], "one story");
  });
  withF({ verify: "step" }, (f) => { twoStories(f); assert.deepEqual(ofKind(planGateProblems(f.d), "review"), [], "step mode"); });
  withF({}, (f) => {
    f.step("P001", "S001", { probe: true }); f.step("P002", "S002", { probe: true });
    f.sprint([{ s: ["P001", "P002"] }]);
    assert.deepEqual(ofKind(planGateProblems(f.d), "review"), [], "a 4.0.8 plan: every step proves itself");
  });
  withF({}, (f) => {
    twoStories(f);
    f.sprint([{ s: ["P001", "P003"] }, { s: ["P002", "P004"] }, { s: ["P005"] }], "started_at: 2026-12-10T08:00:00Z\n");
    assert.deepEqual(ofKind(planGateProblems(f.d), "review"), [], "a started sprint is spared");
    assert.deepEqual(ofKind(planScore(f.d).notes, "review"), []);
    assert.equal(reviewPointCheck(f.d, {}, { started: false }).problems.length, 1, "a fresh score of the same plan still says it");
  });
});

test("review: the owner's word, through the CLI, turns the problem into a note", () => withF({}, (f) => {
  twoStories(f);
  let r = run(f.d, "sprint", "plan-score", "--check");
  assert.equal(r.status, 3);
  assert.match(r.stdout, /review: no story can be reviewed/);
  r = run(f.d, "sprint", "plan-score", "--accept", "review", "--answer", "one review at the end is fine");
  assert.equal(r.status, 0, r.stderr);
  r = run(f.d, "sprint", "plan-score", "--check");
  assert.doesNotMatch(r.stdout.split("note")[0], /review: no story/);
  assert.match(r.stdout, /review: no story.*accepted by the owner/);
}));

test("review: a story whose steps prove themselves and end before the last code wave is reviewed early at its own boundary", () => withF({}, (f) => {
  f.step("P001", "S001", { probe: true });
  f.step("P003", "S002", { unit: true }); f.step("P004", "S002", { unit: true, deps: ["P003"] }); f.step("P005", "S002", { test: true, deps: ["P004"] });
  f.sprint([{ s: ["P001", "P003"] }, { s: ["P004"] }, { s: ["P005"] }]);
  assert.deepEqual(ofKind(planGateProblems(f.d), "review"), []);
  assert.match(ofKind(planScore(f.d).notes, "review").join("\n"), /S002 can be reviewed only at the sprint's end/);
}));

test("review and endings: the owner's word applies when the plan's id line carries a comment", () => withF({}, (f) => {
  twoStories(f);
  f.sprint([{ s: ["P001", "P003"] }, { s: ["P002", "P004"] }, { s: ["P005"] }]);
  const plan = join(f.d, "sprints/current/SPRINT.md");
  writeFileSync(plan, readFileSync(plan, "utf8").replace("id: sprint-009", "id: sprint-009 # the second one"));
  assert.equal(run(f.d, "sprint", "plan-score", "--accept", "review", "--answer", "one review at the end is fine").status, 0);
  assert.deepEqual(ofKind(planGateProblems(f.d), "review"), []);
}));
