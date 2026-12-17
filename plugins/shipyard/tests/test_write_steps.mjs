// `sprint write-steps` / `sprint revise-steps` (after 4.1): an agreed draft becomes step files, ids,
// the wave list and the stories' step lists in one call, all or nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter, parseWaves } from "../bin/terminal-gate.mjs";
import { parseFrontmatterList } from "../bin/frontmatter-list.mjs";
import { readStepProbe } from "../bin/step-probe.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "writesteps-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\nexecution:\n  overlap_waves: true\n---\n");
  const story = (id) => writeFileSync(join(d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntitle: "Story ${id}"\ntype: feature\nstatus: approved\nstory_points: 3\nsteps: []\n---\n\n# Story ${id}\n`);
  const env = { ...process.env };
  delete env.SHIPYARD_DATA; delete env.CLAUDE_PLUGIN_DATA;
  const run = (args, input) => {
    if (input !== undefined) writeFileSync(join(base, "in.json"), typeof input === "string" ? input : JSON.stringify(input));
    const r = spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { cwd: base, env, encoding: "utf8" });
    return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
  const ws = (input, ...more) => run(["sprint", "write-steps", "--input", join(base, "in.json"), ...more], input);
  const rs = (input, ...more) => run(["sprint", "revise-steps", "--input", join(base, "in.json"), ...more], input);
  const steps = () => readdirSync(join(d, "spec/steps")).filter((n) => n.endsWith(".md")).sort();
  const stepText = (id) => readFileSync(join(d, "spec/steps", steps().find((n) => n.startsWith(`${id}-`))), "utf8");
  const storySteps = (id) => parseFrontmatterList(readFileSync(join(d, "spec/stories", `${id}-x.md`), "utf8"), "steps").items;
  const seq = () => (existsSync(join(d, "spec/steps/.id-seq")) ? readFileSync(join(d, "spec/steps/.id-seq"), "utf8").trim() : null);
  return { base, d, story, run, ws, rs, steps, stepText, storySteps, seq };
}
const withFixture = (fn) => { const f = fixture(); try { fn(f); } finally { rmSync(f.base, { recursive: true, force: true }); } };

// Two stories on one shared base: a foundation step, units, and one test step per story.
const TWO_STORIES = {
  goal: "Carts and prices",
  steps: [
    { key: "base", story: "S001", title: "Money type", kind: "feature", effort: "M", foundation: true, touches: ["src/money.ts"], gives: ["src/money.ts#add(a: Money, b: Money): Money"], what: "The money type both stories use.", notes: "Integer cents." },
    { key: "cart", story: "S001", title: "Cart add item", kind: "feature", effort: "S", unit: true, dependencies: ["base"], touches: ["src/cart.ts"], uses: ["src/money.ts#add(a: Money, b: Money): Money"], proved_by: ["AC-1"] },
    { key: "cart-test", story: "S001", title: "Cart tests", kind: "feature", effort: "S", dependencies: ["base"], touches: ["tests/cart.test.ts"], proves: ["AC-1"] },
    { key: "price", story: "S002", title: "Price total", kind: "feature", effort: "S", unit: true, dependencies: ["base"], touches: ["src/price.ts"], proved_by: ["AC-1"] },
    { key: "price-test", story: "S002", title: "Price tests", kind: "feature", effort: "S", dependencies: ["base"], touches: ["tests/price.test.ts"], proves: ["AC-1"] },
  ],
};

test("a two-story draft: files, ids in input order, waves, story lists; plan-score and milestone status read it", () => withFixture((f) => {
  f.story("S001"); f.story("S002");
  const r = f.ws(TWO_STORIES);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^S001: 3 steps, P001\.\.P003$/m);
  assert.match(r.out, /^S002: 2 steps, P004\.\.P005$/m);
  assert.match(r.out, /waves: 1:1 · 2:4/);
  assert.match(r.out, /base → P001/);
  assert.equal(f.steps().length, 5);
  assert.ok(f.steps().includes("P002-cart-add-item.md"));
  // the step file: template order, only the fields given, status approved, created today, dependencies mapped
  const t = f.stepText("P002");
  const fm = parseFrontmatter(t);
  assert.deepEqual([fm.id, fm.type, fm.kind, fm.story, fm.status, fm.effort, fm.unit], ["P002", "step", "feature", "S001", "approved", "S", "true"]);
  assert.equal(fm.created, new Date().toISOString().slice(0, 10));
  assert.deepEqual(parseFrontmatterList(t, "dependencies").items, ["P001"]);
  assert.deepEqual(parseFrontmatterList(t, "uses").items, ["src/money.ts#add(a: Money, b: Money): Money"]);
  assert.equal(fm.foundation, undefined);
  assert.doesNotMatch(t, /^#\s*(needs_person|unit|gives|acceptance_probe|verify_command):/m); // no commented-out examples
  assert.match(t, /\n# Cart add item\n\n## What\n/);
  assert.match(t, /See parent story acceptance scenarios: S001/);
  assert.ok(t.indexOf("effort:") < t.indexOf("dependencies:") && t.indexOf("dependencies:") < t.indexOf("unit:") && t.indexOf("unit:") < t.indexOf("touches:"));
  // stories and the plan
  assert.deepEqual(f.storySteps("S001"), ["P001", "P002", "P003"]);
  assert.deepEqual(f.storySteps("S002"), ["P004", "P005"]);
  const draft = readFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "utf8");
  assert.deepEqual(parseWaves(draft), [{ wave: 1, tasks: ["P001"] }, { wave: 2, tasks: ["P002", "P003", "P004", "P005"] }]);
  const dfm = parseFrontmatter(draft);
  assert.deepEqual([dfm.id, dfm.status, dfm.execution_mode, dfm.stories, dfm.goal], ["sprint-001", "draft", "task", "[S001, S002]", "Carts and prices"]);
  // the readers every gate uses
  const ps = f.run(["sprint", "plan-score", "--draft", "--json"]);
  assert.equal(ps.code, 0, ps.err);
  const score = JSON.parse(ps.out);
  // the whole list, pinned: a misread proves/proved_by/gives/uses would show up here as unproved:, no test: or uses:
  assert.equal(score.problems.length, 1, score.problems.join("\n"));
  assert.match(score.problems[0], /^impact: S001, S002 have no impact map/);
  assert.equal(score.units, 2);
  assert.equal(score.test_steps, 2);
  // the health check finds nothing wrong with the step files
  const doc = f.run(["doctor", "--full"]);
  assert.doesNotMatch(doc.out + doc.err, /spec\/steps|P00\d/);
  const ms = f.run(["milestone", "status", "--json"]);
  assert.equal(ms.code, 0, ms.err);
  const m = JSON.parse(ms.out);
  assert.equal(m.waves.find((w) => w.wave === 1).foundation, true);
  assert.equal(m.waves.find((w) => w.wave === 2).foundation, false);
  // one event
  const ev = readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => (e.type ?? e.event) === "steps_written");
  assert.equal(ev.length, 1); assert.equal(ev[0].count, 5); assert.equal(ev[0].stories, "S001,S002");
  // a second run over the same stories is refused: it would write every step again
  const again = f.ws(TWO_STORIES);
  assert.equal(again.code, 3);
  assert.match(again.err, /story S001: already planned in this plan \(P001, P002, P003 not started\).*revise-steps/);
}));

test("all or nothing: one bad step writes nothing, allocates nothing, and every problem names its key and field", () => withFixture((f) => {
  f.story("S001");
  const r = f.ws({ steps: [
    { key: "a", story: "S001", title: "Fine", kind: "feature", effort: "S", touches: ["src/a.ts"] },
    { key: "b", story: "S009", title: "Ghost story", kind: "feature", effort: "S" },
    { key: "c", story: "S001", title: "No effort", kind: "feature", colour: "blue" },
    { key: "d", story: "S001", title: "Bad dep", kind: "feature", effort: "S", dependencies: ["nope"] },
    { key: "e", story: "S001", title: "Loop one", kind: "feature", effort: "S", dependencies: ["f"] },
    { key: "f", story: "S001", title: "Loop two", kind: "feature", effort: "S", dependencies: ["e"] },
    { key: "g", story: "S001", title: "Too early", kind: "feature", effort: "S", dependencies: ["a"], wave: 1 },
    { key: "h", story: "S001", title: "Two\nlines", kind: "feature", effort: "S" },
    { key: "a", story: "S001", title: "Duplicate", kind: "feature", effort: "S" },
    { key: "P123", story: "S001", title: "Id-like key", kind: "feature", effort: "S" },
    { key: "i", story: "S001", title: "Fix #12 crash", kind: "feature", effort: "S" },
    { key: "j", story: "S001", title: "Probe that reads as a field", kind: "feature", effort: "S", acceptance_probe: "true\nunit: true" },
  ] });
  assert.equal(r.code, 3);
  for (const re of [
    /step "b": story: S009 has no story file/,
    /step "c": effort: missing/,
    /step "c": colour: not a step field/,
    /step "d": dependencies: "nope" names neither a key/,
    /step "e": dependencies: part of a loop/,
    /step "g": wave: 1 is not later than its dependency step "a"/,
    /step "h": title: has a line break/,
    /step "a": key: used twice/,
    /step "P123": key: looks like a step id/,
    /step "i": title: would be read back as .*instead of "Fix #12 crash".*" #"/,
    /step "j": unit: a line of another field reads as `unit: true`/,
  ]) assert.match(r.err, re);
  assert.match(r.err, /nothing was written/);
  assert.deepEqual(f.steps(), []);
  assert.equal(f.seq(), null);
  assert.equal(existsSync(join(f.d, "sprints/current/SPRINT-DRAFT.md")), false);
  assert.deepEqual(f.storySteps("S001"), []);
}));

test("--dry-run validates and prints the plan, writes nothing and allocates nothing", () => withFixture((f) => {
  f.story("S001"); f.story("S002");
  const r = f.ws(TWO_STORIES, "--dry-run");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /dry run: nothing written, no id allocated/);
  assert.match(r.out, /^S001: 3 steps$/m);
  assert.match(r.out, /waves: 1:1 · 2:4/);
  assert.match(r.out, /cart → #2/);
  assert.deepEqual(f.steps(), []);
  assert.equal(f.seq(), null);
  assert.equal(existsSync(join(f.d, "sprints/current/SPRINT-DRAFT.md")), false);
  const j = JSON.parse(f.ws(TWO_STORIES, "--dry-run", "--json").out);
  assert.equal(j.dry_run, true);
  assert.deepEqual(j.waves.map((w) => w.steps.length), [1, 4]);
}));

test("a probe with quotes, colons and several lines survives the round trip through the step-probe reader", () => withFixture((f) => {
  f.story("S001");
  const probe = `node -e 'const r = require("./dist"); if (r.total({a: 1}) !== 1) process.exit(1)' &&\n  curl -fsS -H "Content-Type: application/json" localhost:3000/api/x | jq -e '.id'\n\n\necho "done: ok"`;
  const r = f.ws({ steps: [{ key: "p", story: "S001", title: "Probe step", kind: "feature", effort: "S", acceptance_probe: probe, probe_passes_at_base: "a refactor: the existing check guards it" }] });
  assert.equal(r.code, 0, r.err);
  const t = f.stepText("P001");
  assert.equal(readStepProbe(t), probe);
  assert.match(t, /^acceptance_probe: \|$/m);
  assert.equal(parseFrontmatter(t).probe_passes_at_base, "a refactor: the existing check guards it");
  assert.equal(parseFrontmatter(t).status, "approved");
}));

test("drafting ahead: with a sprint running, the plan lands in sprints/next and the existing draft keeps the rest", () => withFixture((f) => {
  f.story("S001"); f.story("S002");
  writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-004\nstatus: in-progress\nstories: [S009]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P900]\n");
  mkdirSync(join(f.d, "sprints/next"), { recursive: true });
  writeFileSync(join(f.d, "sprints/next/SPRINT-DRAFT.md"), "---\nid: sprint-005\nstatus: draft\ngoal: \"keep me\"\nstories: [S001]\n---\n\n# Sprint 005\n\n## Goal\n\nkeep me\n\n## Waves\n\n### Wave 1\n<!-- Task IDs only -->\n\n## Critical Path\n\nhand-written\n\n## Risks\n\n- one\n");
  const r = f.ws(TWO_STORIES);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /sprints\/next\/SPRINT-DRAFT\.md \(wave list replaced, the rest kept\)/);
  assert.match(r.out, /plan-score --next/);
  assert.equal(existsSync(join(f.d, "sprints/current/SPRINT-DRAFT.md")), false);
  const draft = readFileSync(join(f.d, "sprints/next/SPRINT-DRAFT.md"), "utf8");
  assert.deepEqual(parseWaves(draft).map((w) => w.tasks.length), [1, 4]);
  assert.match(draft, /## Critical Path\n\nhand-written/);
  assert.match(draft, /## Risks\n\n- one/);
  assert.equal(parseFrontmatter(draft).goal, "keep me");
  assert.equal(parseFrontmatter(draft).stories, "[S001, S002]");
  assert.doesNotMatch(readFileSync(join(f.d, "sprints/current/SPRINT.md"), "utf8"), /P001/);
  const ps = f.run(["sprint", "plan-score", "--next", "--json"]);
  assert.equal(ps.code, 0, ps.err);
  assert.deepEqual(JSON.parse(ps.out).problems.filter((p) => /no step file|order:|late:/.test(p)), []);
}));

test("next-id --count hands out one block in order; without it one id, as before", () => withFixture((f) => {
  assert.equal(f.run(["next-id", "steps"]).out, "001\n");
  assert.equal(f.run(["next-id", "steps", "--count", "3"]).out, "002\n003\n004\n");
  assert.equal(f.run(["next-id", "steps"]).out, "005\n");
  assert.equal(f.run(["next-id", "steps", "--count", "0"]).code, 2);
}));

test("revise-steps: change, add and drop in one patch; waves re-derived; story lists follow", () => withFixture((f) => {
  f.story("S001"); f.story("S002");
  assert.equal(f.ws(TWO_STORIES).code, 0);
  // P003 (cart tests) now waits for P002; a new step for S002 after P004; P005 dropped
  const r = f.rs({
    steps: [{ id: "P003", dependencies: ["P001", "P002"], title: "Cart tests, end to end", notes: "Journey test." }, { id: "P002", acceptance_probe: "npm test -- cart" }],
    add: [{ key: "price-ui", story: "S002", title: "Price label", kind: "feature", effort: "S", dependencies: ["P004"], touches: ["src/label.ts"] }],
    drop: ["P005"],
  });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /price-ui → P006/);
  const draft = readFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "utf8");
  assert.deepEqual(parseWaves(draft), [{ wave: 1, tasks: ["P001"] }, { wave: 2, tasks: ["P002", "P004"] }, { wave: 3, tasks: ["P003", "P006"] }]);
  const t3 = f.stepText("P003");
  assert.deepEqual(parseFrontmatterList(t3, "dependencies").items, ["P001", "P002"]);
  assert.equal(parseFrontmatter(t3).title, "Cart tests, end to end");
  assert.match(t3, /\n# Cart tests, end to end\n/);
  assert.match(t3, /## Technical Notes\n\nJourney test\.\n/);
  assert.deepEqual(parseFrontmatterList(t3, "proves").items, ["AC-1"]); // untouched fields stay
  assert.equal(readStepProbe(f.stepText("P002")), "npm test -- cart");
  assert.ok(!f.steps().some((n) => n.startsWith("P005-")));
  assert.deepEqual(f.storySteps("S002"), ["P004", "P006"]);
  assert.deepEqual(f.storySteps("S001"), ["P001", "P002", "P003"]);
  const ps = JSON.parse(f.run(["sprint", "plan-score", "--draft", "--json"]).out);
  assert.deepEqual(ps.problems.filter((p) => /no step file|order:|late:/.test(p)), []);
}));

test("revise-steps: notes that carry their own ## Test Strategy replace the old one; no copy is kept (#19)", () => withFixture((f) => {
  f.story("S001");
  const notes = (n) => `Fix in src/money.ts.\n\n### Implementation Context\n\nv${n}\n\n## Test Strategy\n\nVersion ${n}: ${n + 1} tests.`;
  assert.equal(f.ws({ goal: "g", steps: [{ key: "a", story: "S001", title: "Money", kind: "feature", effort: "S", touches: ["src/money.ts"], what: "w", notes: notes(1) }] }).code, 0);
  for (const n of [2, 3]) { const r = f.rs({ steps: [{ id: "P001", notes: notes(n) }] }); assert.equal(r.code, 0, r.err); }
  let t = f.stepText("P001");
  assert.equal(t.match(/^## Test Strategy$/gm).length, 1);
  assert.match(t, /## Technical Notes\n\nFix in src\/money\.ts\.\n\n### Implementation Context\n\nv3\n\n## Test Strategy\n\nVersion 3: 4 tests\.\n$/);
  // a change to What alone keeps the notes and their Test Strategy whole
  assert.equal(f.rs({ steps: [{ id: "P001", what: "new what" }] }).code, 0);
  t = f.stepText("P001");
  assert.match(t, /## What\n\nnew what\n\n## Acceptance Criteria\n/);
  assert.match(t, /## Test Strategy\n\nVersion 3: 4 tests\.\n$/);
}));

test("revise-steps refuses a started step and a drop something still waits for, and writes nothing", () => withFixture((f) => {
  f.story("S001"); f.story("S002");
  assert.equal(f.ws(TWO_STORIES).code, 0);
  const p2 = f.stepText("P002");
  writeFileSync(join(f.d, "spec/steps", f.steps().find((n) => n.startsWith("P002-"))), p2.replace("status: approved", "status: in-progress"));
  const before = f.steps().map((n) => readFileSync(join(f.d, "spec/steps", n), "utf8"));
  const draftBefore = readFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "utf8");
  const r = f.rs({ steps: [{ id: "P002", title: "Renamed" }, { id: "P004", bogus: 1 }], drop: ["P001"] });
  assert.equal(r.code, 3);
  assert.match(r.err, /step P002: P002 is "in-progress"; only a step not started yet/);
  assert.match(r.err, /step P004: bogus: not a step field/);
  assert.match(r.err, /drop P001: .*still depends on it/);
  assert.deepEqual(f.steps().map((n) => readFileSync(join(f.d, "spec/steps", n), "utf8")), before);
  assert.equal(readFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "utf8"), draftBefore);
}));

test("a running sprint is read-only: write-steps refuses its stories, revise-steps refuses steps outside the plan", () => withFixture((f) => {
  f.story("S001"); f.story("S002"); f.story("S003");
  // plan S001 and S002 now, then start that sprint and draft S003 ahead of it
  assert.equal(f.ws(TWO_STORIES).code, 0);
  writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nstories: [S001, S002]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001]\n\n### Wave 2\nTasks: [P002, P003, P004, P005]\n");
  let r = f.ws({ steps: [{ key: "more-cart", story: "S001", title: "More cart", kind: "feature", effort: "S" }] });
  assert.equal(r.code, 3);
  assert.match(r.err, /story S001: is in the running sprint .*extend mode/);
  r = f.ws({ steps: [{ key: "s3", story: "S003", title: "Third", kind: "feature", effort: "S", touches: ["src/c.ts"] }] });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /sprints\/next\/SPRINT-DRAFT\.md \(created/);
  // the running sprint's undispatched steps are approved, but they are not this plan's
  r = f.rs({ steps: [{ id: "P002", title: "Hijacked" }], drop: ["P003"] });
  assert.equal(r.code, 3);
  assert.match(r.err, /step P002: P002 is not in this plan's wave list .*extend mode/);
  assert.match(r.err, /drop P003: P003 is not in this plan's wave list/);
  assert.equal(parseFrontmatter(f.stepText("P002")).title, "Cart add item");
  assert.deepEqual(f.storySteps("S001"), ["P001", "P002", "P003"]);
}));

test("a run that stopped before the story lists were set is not written twice", () => withFixture((f) => {
  f.story("S001");
  // a step file of S001 exists but the story lists nothing (set-steps never ran)
  writeFileSync(join(f.d, "spec/steps", "P001-a.md"), "---\nid: P001\ntitle: \"A\"\ntype: step\nkind: feature\nstory: S001\nstatus: approved\neffort: S\ndependencies: []\ntouches: []\n---\n");
  const r = f.ws({ steps: [{ key: "a", story: "S001", title: "A", kind: "feature", effort: "S" }] });
  assert.equal(r.code, 3);
  assert.match(r.err, /story S001: has steps not started that no sprint planned \(P001\)/);
  assert.deepEqual(f.steps(), ["P001-a.md"]);
}));

// Review 411 finding 4: a story carried over from an earlier sprint keeps its unstarted steps in spec/steps as
// `approved` (archive-sprint moves only `done` steps), and both verbs refused it. Now write-steps adopts those
// steps into the new plan: they get a wave by their dependencies, the output marks them "carried", and `drop`
// removes the ones not wanted. Adopted only on proof that an earlier sprint planned them (an archived wave list).
function carriedFixture(f) {
  f.story("S007");
  const step = (id, deps = []) => writeFileSync(join(f.d, "spec/steps", `${id}-x.md`), `---\nid: ${id}\ntitle: "Step ${id}"\ntype: step\nkind: feature\nstory: S007\nstatus: ${id === "P040" ? "done" : "approved"}\neffort: S\ndependencies: [${deps.join(", ")}]\ntouches: ["src/${id}.ts"]\n---\n\n# Step ${id}\n`);
  step("P040"); step("P041", ["P040"]); step("P042", ["P041"]);
  // what archive-sprint leaves: the done step moved to spec/archive/tasks, the unstarted ones in spec/steps
  mkdirSync(join(f.d, "spec/archive/tasks"), { recursive: true });
  renameSync(join(f.d, "spec/steps/P040-x.md"), join(f.d, "spec/archive/tasks/P040-x.md"));
  writeFileSync(join(f.d, "spec/stories", "S007-x.md"), `---\nid: S007\ntitle: "Story S007"\ntype: feature\nstatus: approved\nstory_points: 3\nsteps: [P040, P041, P042]\n---\n\n# Story S007\n`);
  mkdirSync(join(f.d, "sprints/sprint-003"), { recursive: true });
  writeFileSync(join(f.d, "sprints/sprint-003/SPRINT.md"), "---\nid: sprint-003\nstatus: completed\nstories: [S007]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P040]\n\n### Wave 2\nTasks: [P041]\n\n### Wave 3\nTasks: [P042]\n");
  writeFileSync(join(f.d, "spec/steps/.id-seq"), "42\n");
}

test("a carried-over story: its unstarted steps are adopted into the plan with waves by their dependencies, marked carried", () => withFixture((f) => {
  carriedFixture(f);
  let r = f.ws({ steps: [{ key: "polish", story: "S007", title: "Polish", kind: "feature", effort: "S", dependencies: ["P042"], touches: ["src/polish.ts"] }] });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^S007: .*carried P041, P042/m);
  const draft = readFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "utf8");
  assert.deepEqual(parseWaves(draft), [{ wave: 1, tasks: ["P041"] }, { wave: 2, tasks: ["P042"] }, { wave: 3, tasks: ["P043"] }]);
  // `story set-steps` takes only step files under spec/steps, so the archived done step leaves the list
  assert.deepEqual(f.storySteps("S007"), ["P041", "P042", "P043"]);
  // the plan gate reads the adopted steps: a dependency on a step outside the plan (done, archived) is fine
  const ps = JSON.parse(f.run(["sprint", "plan-score", "--draft", "--json"]).out);
  assert.deepEqual(ps.problems.filter((p) => /no step file|order:|late:|P040/.test(p)), [], JSON.stringify(ps.problems));
  // the same input again is a second run: refused, nothing written, no id allocated
  const before = f.steps(); const seq = f.seq();
  r = f.ws({ steps: [{ key: "polish", story: "S007", title: "Polish", kind: "feature", effort: "S", dependencies: ["P042"], touches: ["src/polish.ts"] }] });
  assert.equal(r.code, 3, r.out);
  assert.match(r.err, /story S007: already planned in this plan/);
  assert.deepEqual(f.steps(), before); assert.equal(f.seq(), seq);
}));

test("a carried-over story with nothing new is named under carry; drop removes a carried step and its file", () => withFixture((f) => {
  carriedFixture(f);
  let r = f.ws({ carry: ["S007"], drop: ["P042"], steps: [] });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /carried P041/);
  assert.match(r.out, /removed P042/);
  assert.deepEqual(parseWaves(readFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "utf8")), [{ wave: 1, tasks: ["P041"] }]);
  assert.deepEqual(f.storySteps("S007"), ["P041"]);
  assert.ok(!f.steps().some((n) => n.startsWith("P042-")));
}));

test("drop refuses what is not a carried step, and a dropped step something still waits for", () => withFixture((f) => {
  carriedFixture(f);
  const before = f.steps();
  const r = f.ws({ carry: ["S007"], drop: ["P041", "P099"], steps: [] });
  assert.equal(r.code, 3);
  assert.match(r.err, /drop P099: not a carried step/);
  assert.match(r.err, /drop P041: P042 still depends on it/);
  assert.deepEqual(f.steps(), before);
}));

test("a step left by an unfinished run (in no sprint's wave list) is never adopted: the run is refused, nothing allocated", () => withFixture((f) => {
  carriedFixture(f);
  writeFileSync(join(f.d, "spec/steps", "P043-a.md"), "---\nid: P043\ntitle: \"A\"\ntype: step\nkind: feature\nstory: S007\nstatus: approved\neffort: S\ndependencies: []\ntouches: []\n---\n");
  writeFileSync(join(f.d, "spec/steps/.id-seq"), "43\n");
  const r = f.ws({ steps: [{ key: "a", story: "S007", title: "A", kind: "feature", effort: "S" }] });
  assert.equal(r.code, 3);
  assert.match(r.err, /story S007: has steps not started that no sprint planned \(P043\)/);
  assert.equal(f.seq(), "43");
}));

// Review 411 finding 9: `String.replace` read `$&`, `$$` and `` $` `` in a replacement built from data as patterns.
test("a title or a goal holding $& and $$ is written as typed", () => withFixture((f) => {
  f.story("S001"); f.story("S002");
  const goal = "Save $$ and $& and $' now";
  assert.equal(f.ws({ goal, steps: [TWO_STORIES.steps[0]] }).code, 0);
  // a second story joins the existing draft: its frontmatter is rewritten around the goal
  let r = f.ws({ steps: [{ key: "price", story: "S002", title: "Price total", kind: "feature", effort: "S", touches: ["src/price.ts"] }] });
  assert.equal(r.code, 0, r.err);
  assert.equal(parseFrontmatter(readFileSync(join(f.d, "sprints/current/SPRINT-DRAFT.md"), "utf8")).goal, goal);
  const title = "Cost $& in $$ cents";
  r = f.rs({ steps: [{ id: "P001", title }] });
  assert.equal(r.code, 0, r.err);
  assert.ok(f.stepText("P001").includes(`\n# ${title}\n`), f.stepText("P001"));
}));

test("a wave heading marked (milestone) keeps its mark when revise-steps rewrites the wave list", () => withFixture((f) => {
  f.story("S001"); f.story("S002");
  assert.equal(f.ws(TWO_STORIES).code, 0);
  const file = join(f.d, "sprints/current/SPRINT-DRAFT.md");
  writeFileSync(file, readFileSync(file, "utf8").replace("### Wave 2\n", "### Wave 2 (milestone)\n"));
  const r = f.rs({ steps: [{ id: "P002", title: "Renamed" }] });
  assert.equal(r.code, 0, r.err);
  const waves = parseWaves(readFileSync(file, "utf8"));
  assert.equal(waves.find((w) => w.wave === 2).milestone, true);
  assert.equal(waves.find((w) => w.wave === 1).milestone, undefined);
}));

test("after 4.1 (finding 59): uses_resources is written and read back, names with a colon included", async () => {
  const { renderStep, roundTrip } = await import("../bin/write-steps.mjs");
  const { stepResources } = await import("../bin/build-gate.mjs");
  const s = { id: "P003", story: "S001", created: "2026-12-10", fields: { title: "Cart total", kind: "feature", effort: "S", uses_resources: ["port:3000", "emulator"] }, what: "", notes: "" };
  const text = renderStep(s);
  assert.match(text, /^uses_resources: \[?.*port:3000.*emulator/m);
  assert.deepEqual(roundTrip(text, s, "P003"), []);
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const d = mkdtempSync(join(tmpdir(), "ws-res-"));
  try {
    mkdirSync(join(d, "spec", "steps"), { recursive: true });
    writeFileSync(join(d, "spec", "steps", "P003-cart-total.md"), text);
    assert.deepEqual(stepResources(d, "P003"), ["port:3000", "emulator"]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
