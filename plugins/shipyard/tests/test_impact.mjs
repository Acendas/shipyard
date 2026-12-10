/** 4.1.0: the impact map is recorded by the CLI and read by the plan gate. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { impactProblems, buildEntry, readImpact, RECORD_BASENAME } from "../bin/impact.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const IMPACT = pathToFileURL(join(ROOT, "bin", "impact.mjs")).href;

function fixture(execution = "") {
  const base = mkdtempSync(join(tmpdir(), "impact-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n${execution}  overlap_waves: true\n---\n`);
  const step = (id, story, touches) => writeFileSync(join(d, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${story}\nstatus: approved\neffort: S\ndependencies: []\ntouches: [${touches.join(", ")}]\n---\n`);
  const sprint = (ids, extra = "") => writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-007\nstatus: planned\nexecution_mode: task\n${extra}---\n\n## Waves\n\n### Wave 1\n${ids.map((s) => `- ${s}`).join("\n")}\n`);
  return { base, d, step, sprint };
}
const input = (f, obj) => { const p = join(f.base, "in.json"); writeFileSync(p, JSON.stringify(obj)); return p; };
const run = (f, ...args) => spawnSync("node", ["--input-type=module", "-e", `import { main } from ${JSON.stringify(IMPACT)}; main(${JSON.stringify(f.d)}, ${JSON.stringify(args)});`], { encoding: "utf8" });
const GOOD = { searched: ["grepped src for cartTotal: 3 readers"], reaches: [{ path: "src/cart.ts", why: "checkout reads the total", owner: "existing code", risk: "high", action: "covered by P002" }] };

test("buildEntry: a map needs a search, a reach, a path and an action", () => {
  assert.match(buildEntry({ searched: [], reaches: GOOD.reaches }).error, /`searched` is empty/);
  assert.match(buildEntry({ searched: ["  "], reaches: GOOD.reaches }).error, /`searched` is empty/);
  assert.match(buildEntry({ searched: ["x"], reaches: [] }).error, /--none/);
  assert.match(buildEntry({ searched: ["x"], reaches: [{ action: "a" }] }).error, /no path/);
  assert.match(buildEntry({ searched: ["x"], reaches: [{ path: "a.ts" }] }).error, /no action/);
  assert.match(buildEntry({ searched: ["x"], reaches: [{ path: "a.ts", action: "a", risk: "huge" }] }).error, /use low, medium or high/);
  assert.match(buildEntry([]).error, /must be an object/);
  const ok = buildEntry({ searched: ["x"], reaches: [{ path: ".\\src\\a.ts", action: "no change needed: read only" }] });
  assert.equal(ok.entry.reaches[0].path, "src/a.ts");
  assert.equal(ok.entry.reaches[0].risk, "medium", "an unscored reach counts as medium");
});

test("record: writes .impact.json and the event; refuses bad input with exit 2", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/a.ts"]); f.sprint(["P001"]);
    let r = run(f, "record", "--story", "S001", "--input", input(f, GOOD));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /impact recorded for S001: 1 reach, 1 high risk/);
    const rec = JSON.parse(readFileSync(join(f.d, "sprints/current", RECORD_BASENAME), "utf8"));
    assert.equal(rec.stories.S001.reaches[0].path, "src/cart.ts");
    assert.ok(rec.stories.S001.recorded_at);
    assert.match(readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8"), /"impact_recorded"/);
    // a second record for the same story replaces it
    assert.equal(run(f, "record", "--story", "S001", "--none", "touches only its own screen").status, 0);
    assert.equal(readImpact(f.d).stories.S001.none, "touches only its own screen");
    // refusals
    assert.equal(run(f, "record", "--story", "S001", "--input", input(f, { searched: [], reaches: GOOD.reaches })).status, 2);
    assert.equal(run(f, "record", "--story", "S001", "--input", input(f, { searched: ["x"], reaches: [{ path: "a.ts" }] })).status, 2);
    assert.equal(run(f, "record", "--story", "S001", "--input", join(f.base, "missing.json")).status, 2);
    writeFileSync(join(f.base, "bad.json"), "{nope");
    assert.equal(run(f, "record", "--story", "S001", "--input", join(f.base, "bad.json")).status, 2);
    assert.equal(run(f, "record", "--story", "S001").status, 2, "neither input nor none");
    assert.equal(run(f, "record", "--story", "S001", "--none", "  ").status, 2, "an empty reason");
    assert.equal(run(f, "record", "--story", "nope", "--none", "own screen only").status, 2);
    assert.equal(run(f, "record", "--story", "S001", "--none", "own screen only", "--bogus").status, 2);
    assert.equal(run(f, "frobnicate").status, 2);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("check (a): a sprint story with no record is a problem; recording it clears it", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/a.ts"]); f.step("P002", "S002", ["src/b.ts"]); f.sprint(["P001", "P002"]);
    const p = impactProblems(f.d);
    assert.equal(p.length, 1);
    assert.match(p[0], /^impact: S001, S002 have no impact map/);
    let r = run(f, "check");
    assert.equal(r.status, 3);
    assert.match(r.stdout, /^impact: S001, S002/);
    run(f, "record", "--story", "S001", "--none", "own screen only");
    assert.match(impactProblems(f.d)[0], /^impact: S002 has no impact map/);
    run(f, "record", "--story", "S002", "--input", input(f, GOOD));
    assert.deepEqual(impactProblems(f.d), []);
    r = run(f, "check");
    assert.equal(r.status, 0); assert.match(r.stdout, /impact: ok/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("check (b): two stories touching one file need that path in a map", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/cart.ts"]); f.step("P002", "S002", ["src/cart.ts#totals"]); f.step("P003", "S003", ["src/other.ts"]);
    f.sprint(["P001", "P002", "P003"]);
    for (const s of ["S001", "S002", "S003"]) run(f, "record", "--story", s, "--none", "nothing else reaches it");
    const p = impactProblems(f.d);
    assert.equal(p.length, 1, p.join("\n"));
    assert.match(p[0], /^impact: S001 and S002 both change src\/cart\.ts \(P001, P002\) and neither impact map lists it/);
    assert.equal(run(f, "check").status, 3);
    // listing the path in either map clears it
    run(f, "record", "--story", "S002", "--input", input(f, GOOD));
    assert.deepEqual(impactProblems(f.d), []);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a step of the same story touching the same file is not a cross-story collision", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/cart.ts"]); f.step("P002", "S001", ["src/cart.ts"]); f.sprint(["P001", "P002"]);
    run(f, "record", "--story", "S001", "--none", "own screen only");
    assert.deepEqual(impactProblems(f.d), []);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a sprint that already started is never held by impact:, with or without a record file", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/a.ts"]); f.step("P002", "S002", ["src/b.ts"]);
    f.sprint(["P001", "P002"], "started_at: 2026-12-01T10:00:00Z\n");
    assert.deepEqual(impactProblems(f.d), [], "planned before 4.1");
    // the same by an execute cursor
    f.sprint(["P001", "P002"]);
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\nstage: wave_1_build\n---\n");
    assert.deepEqual(impactProblems(f.d), []);
    // one record must not turn the gate on for the rest of a running sprint
    assert.equal(run(f, "record", "--story", "S001", "--none", "own screen only").status, 0);
    assert.deepEqual(impactProblems(f.d), []);
    assert.equal(run(f, "check").status, 0);
    // a null started_at is not started
    rmSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md")); rmSync(join(f.d, "sprints/current", RECORD_BASENAME));
    f.sprint(["P001", "P002"], "started_at: null\n");
    assert.equal(impactProblems(f.d).length, 1);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("record takes every story id spelling the other commands take", () => {
  const f = fixture();
  try {
    const ids = ["S012a", "F012a", "B-HOT-001", "B003"];
    ids.forEach((id, i) => f.step(`P00${i + 1}`, id, [`src/${i}.ts`]));
    f.sprint(["P001", "P002", "P003", "P004"]);
    for (const id of ids) assert.equal(run(f, "record", "--story", id, "--none", "own screen only").status, 0, id);
    assert.deepEqual(impactProblems(f.d), []);
    for (const id of ["P001", "T001", "E001", "S01x"]) assert.equal(run(f, "record", "--story", id, "--none", "own screen only").status, 2, id);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("record refuses a story the target plan does not name, and writes nothing into that plan", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/a.ts"]); f.sprint(["P001"], "stories: [S001, S002]\nstarted_at: 2026-12-01T10:00:00Z\n");
    const r = run(f, "record", "--story", "S999", "--none", "own screen only");
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stderr, /does not name S999/); assert.match(r.stderr, /--next/);
    assert.equal(existsSync(join(f.d, "sprints/current", RECORD_BASENAME)), false);
    // named in `stories:` with no step yet is named
    assert.equal(run(f, "record", "--story", "S002", "--none", "own screen only").status, 0);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("record works before the plan file is written and says the story check was skipped; no folder is made", () => {
  const f = fixture();
  try {
    const r = run(f, "record", "--story", "S001", "--none", "own screen only");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /not checked against/);
    assert.equal(readImpact(f.d).stories.S001.none, "own screen only");
    const n = run(f, "record", "--story", "S001", "--none", "own screen only", "--next");
    assert.equal(n.status, 3); assert.match(n.stderr, /sprint plan-dir/);
    assert.equal(existsSync(join(f.d, "sprints/next")), false);
    mkdirSync(join(f.d, "sprints/next"));
    assert.equal(run(f, "record", "--story", "S001", "--none", "own screen only", "--next").status, 0);
    assert.ok(existsSync(join(f.d, "sprints/next", RECORD_BASENAME)));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("a map that says everything, or a reason of a word or two, is not a look", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/a.ts"]); f.sprint(["P001"]);
    for (const path of ["**", "**/*", "*", "*.*", "./**"]) assert.match(buildEntry({ searched: ["x"], reaches: [{ path, action: "a" }] }).error ?? "", /names every file/, path);
    assert.equal(buildEntry({ searched: ["x"], reaches: [{ path: "src/**", action: "a" }] }).error, undefined);
    for (const why of ["x", "none", "nothing else"]) assert.equal(run(f, "record", "--story", "S001", "--none", why).status, 2, why);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("the approval refusal names the switch that turns that check off", () => {
  const f = fixture();
  try {
    const CLI = join(ROOT, "bin", "shipyard-data.mjs");
    const enter = () => spawnSync("node", [CLI, "story", "set-status", "S001", "in-progress", "--data-dir", f.d], { encoding: "utf8" });
    const config = (execution) => writeFileSync(join(f.d, "config.md"), `---\nconfig_version: 5\nspec:\n  behaviour_first: false\nexecution:\n${execution}  overlap_waves: true\n---\n`);
    writeFileSync(join(f.d, "spec/stories/S001-x.md"), "---\nid: S001\ntitle: \"t\"\ntype: feature\nstatus: approved\nstory_points: 2\n---\n");
    f.step("P001", "S001", ["src/a.ts"]); f.sprint(["P001"], "stories: [S001]\n");
    config("  parallel_plan: false\n");
    let r = enter();
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /execution\.impact_map: false/);
    assert.doesNotMatch(r.stderr, /parallel_plan/);
    config("");
    f.step("P002", "S001", ["src/a.ts"]); f.sprint(["P001", "P002"], "stories: [S001]\n");
    r = enter();
    assert.match(r.stderr, /execution\.impact_map: false/);
    assert.match(r.stderr, /execution\.parallel_plan: false/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("execution.impact_map: false turns the check off", () => {
  const f = fixture("  impact_map: false\n");
  try {
    f.step("P001", "S001", ["src/a.ts"]); f.sprint(["P001"]);
    assert.deepEqual(impactProblems(f.d), []);
    assert.equal(run(f, "check").status, 0);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("an unreadable record counts as no record, never as a pass; show prints a table per story", () => {
  const f = fixture();
  try {
    f.step("P001", "S001", ["src/a.ts"]); f.sprint(["P001"]);
    writeFileSync(join(f.d, "sprints/current", RECORD_BASENAME), "{broken");
    assert.match(impactProblems(f.d)[0], /S001 has no impact map/);
    run(f, "record", "--story", "S001", "--input", input(f, GOOD));
    const r = run(f, "show");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^S001/);
    assert.match(r.stdout, /path \| why \| owner \| risk \| action/);
    assert.match(r.stdout, /src\/cart\.ts \| checkout reads the total \| existing code \| high \| covered by P002/);
    assert.deepEqual(Object.keys(JSON.parse(run(f, "show", "--json").stdout).stories), ["S001"]);
    assert.ok(existsSync(join(f.d, "sprints/current", RECORD_BASENAME)));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
