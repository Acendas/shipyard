/**
 * After 4.1, from a real twelve-hour sprint: fix work gets a verb, the budget
 * is a plan check that records its over-run, old agents of any kind are
 * named at the wake-up, the plan's numbers come from one reader, and the
 * sprint branch is reported (and made only on the owner's word).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { patchBudget, noteBudget, overLevel, budgetLine } from "../bin/patch-budget.mjs";
import { placeFixes, withFixWaves, unledgeredCommits, dispatchedWaves, runningSprint } from "../bin/fix-step.mjs";
import { planNumbers } from "../bin/plan-numbers.mjs";
import { sprintBranch, createBranch, branchLine } from "../bin/sprint-branch.mjs";
import { oldAgents, oldAgentsLines, unnamedHelpers, unnamedHelpersLine } from "../bin/agents.mjs";
import { record } from "../bin/hooks/agent-ledger.mjs";
import { main as wake } from "../bin/wake.mjs";
import { parseWaves } from "../bin/terminal-gate.mjs";
import { readStepProbe } from "../bin/step-probe.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const LOG = ".shipyard-events.jsonl";
const iso = (msAgo = 0) => new Date(Date.now() - msAgo).toISOString().replace(/\.\d{3}Z$/, "+00:00");

function step(d, id, story, touches, extra = "") {
  writeFileSync(join(d, "spec", "steps", `${id}-x.md`), `---\nid: ${id}\ntitle: "step ${id}"\ntype: step\nkind: feature\nstory: ${story}\nstatus: approved\neffort: S\ndependencies: []\ntouches: [${touches.map((t) => `"${t}"`).join(", ")}]\n${extra}created: 2026-12-01\n---\n\n# step ${id}\n`);
}

function fixture({ started = true, waves = "### Wave 1\nTasks: [P001, P002]\n\n### Wave 2\nTasks: [P003]\n\n### Wave 3\nTasks: [P004]\n" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "fixwork-"));
  const d = join(base, "data");
  for (const s of ["sprints/current", "spec/steps", "spec/stories"]) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, "config.md"), "---\nexecution:\n  max_patch_tasks: 2\n  patch_steps_per_story: 1\n---\n");
  writeFileSync(join(d, "sprints", "current", "SPRINT.md"), `---\nid: sprint-001\nstatus: active\ncapacity: 8\nstories: [S001, S002]\n${started ? "started_at: 2026-12-01T10:00:00Z\n" : ""}---\n\n# Sprint 001\n\n## Waves\n\n${waves}\n## Critical Path\n\nP001\n`);
  for (const [s, steps, pts] of [["S001", "P001, P003", 3], ["S002", "P002, P004", 5]]) writeFileSync(join(d, "spec", "stories", `${s}-x.md`), `---\nid: ${s}\ntitle: "story ${s}"\ntype: story\nstatus: in-progress\nstory_points: ${pts}\nsteps: [${steps}]\n---\n\n# ${s}\n`);
  step(d, "P001", "S001", ["src/cart.ts"]); step(d, "P002", "S002", ["src/pay.ts"]); step(d, "P003", "S001", ["src/cart.ts"]); step(d, "P004", "S002", ["src/pay.ts"]);
  writeFileSync(join(d, LOG), JSON.stringify({ ts: iso(3600000), type: "sprint_started", sprint: "sprint-001" }) + "\n");
  const ev = (o) => appendFileSync(join(d, LOG), JSON.stringify({ ts: iso(), sprint: "sprint-001", ...o }) + "\n");
  const events = () => readFileSync(join(d, LOG), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { encoding: "utf8", cwd: base });
  return { base, d, ev, events, cli, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

// ---------------------------------------------------------------- the budget (finding 50)

test("the budget never stops a fix; past it the over-run is logged once per 25% and at 150% a decision is logged", () => {
  const f = fixture();
  try {
    assert.equal(overLevel(10, 10), 0); assert.equal(overLevel(11, 10), 1); assert.equal(overLevel(13, 10), 2); assert.equal(overLevel(15, 10), 3); assert.equal(overLevel(19, 10), 4);
    assert.equal(overLevel(50, Infinity), 0);
    // cap = max(2, 1 × 2 stories) = 2
    for (const id of ["P101", "P102"]) f.ev({ type: "patch_step_created", step: id, source: "review" });
    assert.equal(noteBudget(f.d).level_noted, 0, "at the budget: nothing to note");
    f.ev({ type: "patch_step_created", step: "P103", source: "review" });
    noteBudget(f.d); noteBudget(f.d);
    assert.equal(f.events().filter((e) => e.type === "patch_budget_exceeded").length, 1, "a rerun never logs the same level twice");
    assert.equal(f.events().filter((e) => e.type === "execute_decision").length, 1, "3 of 2 is 150%: one decision for the review");
    f.ev({ type: "patch_step_created", step: "P104", source: "review" });
    noteBudget(f.d);
    const over = f.events().filter((e) => e.type === "patch_budget_exceeded");
    assert.deepEqual(over.map((e) => e.level), [3, 5], "levels come from the numbers, not from how often it ran");
    assert.equal(f.events().filter((e) => e.type === "execute_decision" && e.subject === "patch_budget").length, 1);
    assert.match(f.events().find((e) => e.type === "execute_decision").decision, /fix steps: 3 of 2 planned \(150%\)/);
    const b = patchBudget(f.d);
    assert.equal(budgetLine(b), "fix steps: 4 of 2 planned (200%)");
    // a step made for a red milestone is a fix iteration of planned work: not counted
    f.ev({ type: "patch_step_created", step: "P105", source: "milestone" });
    assert.equal(patchBudget(f.d).used, 4); assert.equal(patchBudget(f.d).milestone_fixes, 1);
    const r = f.cli("patch-budget");
    assert.equal(r.status, 3, "the exit code is kept for old callers");
    assert.match(r.stdout, /fix steps: 4 of 2 planned \(200%\): over the plan\. A fix of a real defect still goes in/);
  } finally { f.cleanup(); }
});

// ---------------------------------------------------------------- placement (findings 50, 52, 56)

test("a fix goes in the earliest wave not yet dispatched where it collides with nothing, else a new wave", () => {
  const f = fixture();
  try {
    const waves = [{ wave: 1, tasks: ["P001", "P002"] }, { wave: 2, tasks: ["P003"] }, { wave: 3, tasks: ["P004"] }];
    const recs = new Map(readdirSync(join(f.d, "spec", "steps")).map((n) => [n.slice(0, 4), { block: readFileSync(join(f.d, "spec", "steps", n), "utf8").split("---")[1] }]));
    const fx = (ref, touches, depends = []) => ({ ref, touches, depends });
    let p = placeFixes({ waves, dispatched: new Set([1]), recs, fixes: [fx("#1", ["src/new.ts"])], cap: 100 });
    assert.equal(p.placed[0].wave, 2, "wave 1 is dispatched; wave 2 is open and has no shared file");
    p = placeFixes({ waves, dispatched: new Set([1]), recs, fixes: [fx("#1", ["src/cart.ts"])], cap: 100 });
    assert.equal(p.placed[0].wave, 3, "wave 2 changes src/cart.ts too");
    p = placeFixes({ waves, dispatched: new Set([1, 2, 3]), recs, fixes: [fx("#1", ["a.ts"]), fx("#2", ["b.ts"]), fx("#3", ["a.ts"])], cap: 100 });
    assert.deepEqual(p.placed.map((x) => x.wave), [4, 4, 5], "fixes of one call share a new wave unless they collide");
    p = placeFixes({ waves, dispatched: new Set([1]), recs, fixes: [fx("#1", [])], cap: 100 });
    assert.equal(p.placed[0].wave, 4, "a fix that names no file shares a wave with nothing");
    p = placeFixes({ waves, dispatched: new Set(), recs, fixes: [fx("#1", ["z.ts"], ["P003"])], cap: 100 });
    assert.equal(p.placed[0].wave, 3, "after its dependency");
    p = placeFixes({ waves, dispatched: new Set([1]), recs, fixes: [fx("#1", ["z.ts"])], cap: 1 });
    assert.equal(p.placed[0].wave, 4, "never wider than execution.max_agents");
  } finally { f.cleanup(); }
});

test("the wave list keeps every other line; new waves come after the last one", () => {
  const text = "---\nid: s\n---\n\n\n\n## Waves\n\n### Wave 1\n<!-- note -->\nTasks: [P001]\n\n### Wave 2\n- P002\n\n## Critical Path\n\nP001\n";
  const out = withFixWaves(text, new Map([[2, ["P010"]], [3, ["P011", "P012"]]]));
  assert.deepEqual(parseWaves(out), [{ wave: 1, tasks: ["P001"] }, { wave: 2, tasks: ["P002", "P010"] }, { wave: 3, tasks: ["P011", "P012"] }]);
  assert.ok(out.startsWith("---\nid: s\n---\n\n\n\n## Waves"), "blank lines outside the inserted ones are kept");
  assert.match(out, /<!-- note -->/); assert.match(out, /## Critical Path\n\nP001/);
  assert.ok(out.indexOf("### Wave 3") < out.indexOf("## Critical Path"));
});

test("dispatched waves come from the ticks of this sprint and the cursor; another sprint's ticks do not count", () => {
  const f = fixture();
  try {
    f.ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_1_dispatch" });
    appendFileSync(join(f.d, LOG), JSON.stringify({ ts: iso(), type: "pipeline_tick_started", pipeline: "ship-execute", sprint: "sprint-000", stage: "wave_3_dispatch" }) + "\n");
    assert.deepEqual([...dispatchedWaves(f.d, runningSprint(f.d))].sort(), [1]);
    writeFileSync(join(f.d, "sprints", "current", "EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nstage: wave_2_build\n---\n");
    assert.deepEqual([...dispatchedWaves(f.d, runningSprint(f.d))].sort(), [1, 2]);
  } finally { f.cleanup(); }
});

test("fix-step add writes the step, places it, lists it on the story and logs patch_step_created", () => {
  const f = fixture();
  try {
    f.ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_1_dispatch" });
    f.ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_2_dispatch" });
    const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "Guard the empty cart", "--from", "review", "--finding", "F-3", "--touches", "src/cart.ts", "--probe", "npm test -- cart.empty", "--json");
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    const id = out.steps[0].id;
    assert.match(id, /^P\d+$/);
    assert.equal(out.steps[0].wave, 3, "waves 1-2 are dispatched; wave 3 holds src/pay.ts only");
    assert.equal(out.steps[0].cross_story, false);
    const file = readdirSync(join(f.d, "spec", "steps")).find((n) => n.startsWith(`${id}-`));
    const text = readFileSync(join(f.d, "spec", "steps", file), "utf8");
    assert.equal(readStepProbe(text), "npm test -- cart.empty", "a fix step proves itself with its regression test");
    assert.match(text, /^story: S001$/m); assert.match(text, /^fix_from: "?review"?$/m); assert.match(text, /^finding: "?F-3"?$/m);
    assert.deepEqual(parseWaves(readFileSync(join(f.d, "sprints", "current", "SPRINT.md"), "utf8")).find((w) => w.wave === 3).tasks, ["P004", id]);
    assert.match(readFileSync(join(f.d, "spec", "stories", "S001-x.md"), "utf8"), new RegExp(`^steps: \\[P001, P003, ${id}\\]`, "m"));
    const ev = f.events().find((e) => e.type === "patch_step_created" && e.step === id);
    assert.equal(ev.source, "review"); assert.equal(ev.story, "S001"); assert.equal(ev.sprint, "sprint-001");
    assert.equal(patchBudget(f.d).used, 1, "the budget counts it");
  } finally { f.cleanup(); }
});

test("a fix whose files belong to two stories is written cross_story", () => {
  const f = fixture();
  try {
    const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "Rename the shared rig", "--from", "review", "--touches", "src/cart.ts,src/pay.ts", "--json");
    assert.equal(r.status, 0, r.stderr);
    const s = JSON.parse(r.stdout).steps[0];
    assert.equal(s.cross_story, true); assert.deepEqual(s.cross_with.sort(), ["S001", "S002"]);
    const text = readFileSync(join(f.d, "spec", "steps", readdirSync(join(f.d, "spec", "steps")).find((n) => n.startsWith(`${s.id}-`))), "utf8");
    assert.match(text, /^cross_story: true$/m);
    const r2 = f.cli("sprint", "fix-step", "add", "--story", "S002", "--title", "One story, said to cross", "--from", "gap", "--touches", "src/other.ts", "--cross-story", "--dry-run", "--json");
    assert.equal(JSON.parse(r2.stdout).steps[0].cross_story, true);
  } finally { f.cleanup(); }
});

test("batch: many fixes in one call share one new wave; a dry run writes nothing", () => {
  const f = fixture();
  try {
    for (const n of [1, 2, 3]) f.ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: `wave_${n}_dispatch` });
    const input = join(f.base, "fixes.json");
    writeFileSync(input, JSON.stringify({ fixes: [
      { story: "S001", title: "fix a", from: "review", touches: ["src/a.ts"] },
      { story: "S002", title: "fix b", from: "journey", touches: ["src/b.ts"] },
    ] }));
    const dry = f.cli("sprint", "fix-step", "add", "--input", input, "--dry-run", "--json");
    assert.equal(dry.status, 0, dry.stderr);
    assert.deepEqual(JSON.parse(dry.stdout).steps.map((s) => s.wave), [4, 4]);
    assert.equal(readdirSync(join(f.d, "spec", "steps")).length, 4, "dry run wrote nothing");
    const r = f.cli("sprint", "fix-step", "add", "--input", input, "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(parseWaves(readFileSync(join(f.d, "sprints", "current", "SPRINT.md"), "utf8")).find((w) => w.wave === 4).tasks, JSON.parse(r.stdout).steps.map((s) => s.id));
  } finally { f.cleanup(); }
});

test("fix-step add refuses what is not a fix of the running sprint, and says the way", () => {
  const f = fixture({ started: false });
  try {
    let r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "x", "--from", "review");
    assert.equal(r.status, 3); assert.match(r.stderr, /has not started: change its plan with `shipyard-data sprint revise-steps`/);
  } finally { f.cleanup(); }
  const g = fixture();
  try {
    let r = g.cli("sprint", "fix-step", "add", "--story", "S009", "--title", "x", "--from", "review");
    assert.equal(r.status, 3); assert.match(r.stderr, /S009 has no story file/);
    r = g.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "x", "--from", "chat");
    assert.equal(r.status, 3); assert.match(r.stderr, /--from: one of review, milestone, gap, journey/);
  } finally { g.cleanup(); }
});

// ---------------------------------------------------------------- outside the step list (findings 51, 52)

test("commits that name no step are counted, merges and Shipyard's residue left out; a warning above the limit", () => {
  const f = fixture();
  try {
    const repo = join(f.base, "repo"); mkdirSync(repo);
    const git = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
    git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "t");
    git("commit", "-q", "--allow-empty", "-m", "base");
    const base = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(f.d, ".project-root"), repo);
    const sp = join(f.d, "sprints", "current", "SPRINT.md");
    writeFileSync(sp, readFileSync(sp, "utf8").replace("started_at:", `base_sha: ${base}\nstarted_at:`));
    git("commit", "-q", "--allow-empty", "-m", "PROJ-12: build cart (P001)");
    git("commit", "-q", "--allow-empty", "-m", "chore(shipyard): pre-sprint residue");
    for (let i = 0; i < 3; i++) git("commit", "-q", "--allow-empty", "-m", `PROJ-12: review package ${i}`);
    let u = unledgeredCommits(f.d);
    assert.equal(u.count, 3); assert.equal(u.warn, false);
    writeFileSync(join(f.d, "config.md"), "---\nexecution:\n  unledgered_commit_warn: 2\n---\n");
    u = unledgeredCommits(f.d);
    assert.equal(u.warn, true); assert.equal(u.line, "work outside the step list: 3 commits");
    writeFileSync(sp, readFileSync(sp, "utf8").replace(/^base_sha:.*\n/m, ""));
    assert.match(unledgeredCommits(f.d).unknown, /no base_sha/, "no base yet: not counted, said");
  } finally { f.cleanup(); }
});

// ---------------------------------------------------------------- old agents (finding 52) and unnamed helpers (26)

test("the wake-up names any agent older than the limit, whatever its type, and what waits on it", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "config.md"), "---\nexecution:\n  presumed_dead_minutes: 30\n---\n");
    writeFileSync(join(f.d, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: "s1", started: iso(120 * 60000) }));
    const at = (min, o) => appendFileSync(join(f.d, LOG), JSON.stringify({ ts: iso(min * 60000), ...o }) + "\n");
    at(68, { type: "agent_spawned", agent: "pkg-7", agent_type: "project-implementer", purpose: "review fix package 7", via: "hook", session: "s1" });
    at(40, { type: "agent_spawned", agent: "builder-P003", step: "P003", wave: 2 });
    at(5, { type: "agent_spawned", agent: "builder-P004", step: "P004", wave: 3 });
    at(45, { type: "agent_spawned", agent: "builder-P002", step: "P002", wave: 1 });
    at(30, { type: "task_return_recorded", task: "P002", status: "complete" });
    for (let i = 0; i < 30; i++) at(50, { type: "helper_started", purpose: i ? "deep dive" : "plan critic", agent_type: "general-purpose", session: "s1" });
    at(150, { type: "helper_started", purpose: "before this lock", session: "s1" });
    at(50, { type: "helper_started", purpose: "another session", session: "s9" });
    const o = oldAgents(f.d);
    assert.deepEqual(o.agents.map((a) => a.name), ["pkg-7", "builder-P003"], "a returned builder kept for warm fixes is waited on by nobody");
    assert.equal(o.unnamed.count, 30, "only this lock's helpers, as one count");
    const lines = oldAgentsLines(o);
    assert.match(lines, /OLDER THAN 30 MIN/);
    assert.match(lines, /pkg-7 \[project-implementer\] 68 min, started for: review fix package 7/);
    assert.match(lines, /builder-P003 \[agent\] 40 min, wave 2 waits for step P003/);
    assert.doesNotMatch(lines, /builder-P004/);
    assert.match(lines, /30 unnamed helpers started since the lock, not seen ending \(oldest 50 min: plan critic; deep dive\)/);
    assert.equal((lines.match(/unnamed/g) || []).length, 1, "one line for all of them");
    let said = "";
    await wake(f.d, ["--minutes", "0.001"], { sleep: async () => {}, out: (s) => { said += s; } });
    assert.match(said, /^WAKE after/); assert.match(said, /pkg-7/);
    said = "";
    await wake(f.d, ["--minutes", "0.001"], { sleep: async () => {}, out: (s) => { said += s; }, old: () => { throw new Error("unreadable"); } });
    assert.doesNotMatch(said, /OLDER/, "a read failure names nothing and the wake-up still ends");
  } finally { f.cleanup(); }
});

test("the hook notes an unnamed helper (never a ledger row), and the lock release line names it", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, ".active-session.json"), JSON.stringify({ skill: "ship-sprint", session_id: "s1" }));
    const r = record(f.d, { tool_name: "Agent", session_id: "s1", tool_input: { description: "plan critic", subagent_type: "general-purpose", run_in_background: true, prompt: "x" } });
    assert.equal(r, null, "no ledger row: it cannot be stopped by name");
    assert.equal(f.events().filter((e) => e.type === "helper_started").length, 1, "but it is noted");
    const named = record(f.d, { tool_name: "Agent", session_id: "s1", tool_input: { name: "critic-1", description: "critic", subagent_type: "general-purpose" } });
    assert.equal(named.type, "agent_spawned");
    assert.equal(f.events().find((e) => e.type === "agent_spawned").agent_type, "general-purpose");
    const h = unnamedHelpers(f.events(), { session: "s1" });
    assert.equal(h.length, 1);
    assert.match(unnamedHelpersLine(h), /^1 unnamed helper started here, not seen ending \(plan critic\)/);
    assert.equal(unnamedHelpersLine(unnamedHelpers(f.events(), { session: "other" })), "");
    record(f.d, { tool_name: "Agent", session_id: "s1", agent_id: "a1", agent_type: "shipyard:shipyard-disciplined-builder", tool_input: { description: "a builder's own helper" } });
    record(f.d, { tool_name: "Agent", session_id: "s2", tool_input: { description: "not ours" } });
    assert.equal(f.events().filter((e) => e.type === "helper_started").length, 1, "a helper's own helper and a session with no lock: nothing noted");
  } finally { f.cleanup(); }
});

// ---------------------------------------------------------------- numbers (27, 30)

test("sprint numbers: waves, steps by kind, files in no wave, points and capacity from one reader", () => {
  const f = fixture();
  try {
    step(f.d, "P005", "S001", ["src/x.ts"], "needs_person: after\nperson_task: \"look\"\n");
    step(f.d, "P006", "S002", ["src/y.ts"]);
    const sp = join(f.d, "sprints", "current", "SPRINT.md");
    writeFileSync(sp, readFileSync(sp, "utf8").replace("### Wave 3\nTasks: [P004]", "### Wave 3\nTasks: [P004, P005]\n\n### Wave 4\nTasks: [P009]"));
    step(f.d, "P009", "S001", ["src/z.ts"]);
    f.ev({ type: "patch_step_created", step: "P009", source: "review" });
    const n = planNumbers(f.d);
    assert.equal(n.waves, 4);
    assert.deepEqual({ total: n.steps.total, planned: n.steps.planned, fix: n.steps.fix, person: n.steps.person }, { total: 6, planned: 5, fix: 1, person: 1 });
    assert.deepEqual(n.files_not_in_waves, ["P006"], "the number a listing shows on top, named");
    assert.equal(n.points.total, 8); assert.equal(n.capacity.sprint, 8); assert.equal(n.capacity.measured, null);
    const r = f.cli("sprint", "numbers");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /steps {3}6 = 5 planned \+ 1 fix {3}\(person 1, units 0\)/);
    assert.match(r.stdout, /files {3}1 step file of these stories in no wave: P006/);
  } finally { f.cleanup(); }
});

// ---------------------------------------------------------------- the sprint branch (25)

test("sprint branch reports; --create needs the owner's word and a clean checkout, and branches from the newest main tip", () => {
  const f = fixture();
  try {
    const repo = join(f.base, "repo"); mkdirSync(repo);
    const git = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
    git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "t");
    writeFileSync(join(repo, "a.txt"), "1"); git("add", "."); git("commit", "-q", "-m", "one");
    writeFileSync(join(f.d, ".project-root"), repo);
    let r = sprintBranch(f.d);
    assert.equal(r.on_main, true); assert.match(branchLine(r), /^sprint branch: main — the main line itself/);
    // origin/main as last fetched is ahead of local main: the newer tip is the base (no fetch is made)
    writeFileSync(join(repo, "a.txt"), "2"); git("commit", "-q", "-am", "two");
    const ahead = git("rev-parse", "HEAD").stdout.trim();
    git("update-ref", "refs/remotes/origin/main", ahead); git("reset", "-q", "--hard", "HEAD~1");
    assert.equal(sprintBranch(f.d).relation, "local behind");
    assert.throws(() => createBranch(f.d, "sprint-001", ""), /only on the owner's word/);
    writeFileSync(join(repo, "a.txt"), "dirty");
    assert.throws(() => createBranch(f.d, "sprint-001", "yes, make it"), /changed tracked files/);
    git("checkout", "-q", "--", "a.txt");
    const c = createBranch(f.d, "sprint-001", "yes, make it");
    assert.equal(c.current, "sprint-001"); assert.equal(git("rev-parse", "HEAD").stdout.trim(), ahead); assert.equal(c.from_ref, "origin/main");
    assert.equal(f.events().find((e) => e.type === "sprint_branch_created").answer, "yes, make it");
    assert.match(branchLine(sprintBranch(f.d)), /^sprint branch: sprint-001 \(main line main\)/);
    assert.throws(() => createBranch(f.d, "sprint-001", "again"), /already exists/);
    f.ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_1_dispatch" });
    assert.throws(() => createBranch(f.d, "sprint-002", "yes"), /dispatched builders on this branch: a sprint branch is made at readiness/, "never mid-sprint");
  } finally { f.cleanup(); }
});

// Review 413 #6: --create switched away from whatever branch was checked out.
function branchRepo(f) {
  const repo = join(f.base, "repo"); mkdirSync(repo);
  const git = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  writeFileSync(join(repo, "a.txt"), "1"); git("add", "."); git("commit", "-q", "-m", "one");
  writeFileSync(join(f.d, ".project-root"), repo);
  return { repo, git };
}

test("413 #6: --create from a feature branch with commits of its own is refused; --from-here branches from HEAD and records the base", () => {
  const f = fixture({ started: false });
  try {
    const { repo, git } = branchRepo(f);
    git("switch", "-q", "-c", "feature/cart");
    writeFileSync(join(repo, "b.txt"), "b"); git("add", "."); git("commit", "-q", "-m", "cart work");
    const head = git("rev-parse", "HEAD").stdout.trim();
    let r = f.cli("sprint", "branch", "--create", "sprint-001", "--answer", "yes, make it");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /feature\/cart/);
    assert.match(r.stderr, /--from-here/, "the way through is named");
    assert.equal(git("symbolic-ref", "--short", "HEAD").stdout.trim(), "feature/cart", "nothing switched");
    assert.equal(f.cli("sprint", "branch", "--create", "sprint-001", "--from-here").status, 3, "--from-here still needs the owner's word");
    r = f.cli("sprint", "branch", "--create", "sprint-001", "--from-here", "--answer", "branch from my cart work");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git("rev-parse", "HEAD").stdout.trim(), head, "the cart work is kept");
    assert.equal(git("symbolic-ref", "--short", "HEAD").stdout.trim(), "sprint-001");
    const e = f.events().find((x) => x.type === "sprint_branch_created");
    assert.equal(e.base, head); assert.equal(e.from, "feature/cart"); assert.equal(String(e.from_here), "true");
  } finally { f.cleanup(); }
});

test("413 #6: --create refuses while a quick run is bound to the branch, and when the sprint's base_sha is not under the new branch", () => {
  const f = fixture({ started: false });
  try {
    const { repo, git } = branchRepo(f);
    git("switch", "-q", "-c", "quick/x");
    git("config", "branch.quick/x.shipyard-quick", "quick-001");
    let r = f.cli("sprint", "branch", "--create", "sprint-001", "--from-here", "--answer", "yes, make it");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /quick run/);
    git("switch", "-q", "main");
    // the sprint was planned on a commit the main tip does not hold
    git("switch", "-q", "-c", "elsewhere"); writeFileSync(join(repo, "c.txt"), "c"); git("add", "."); git("commit", "-q", "-m", "c");
    const planned = git("rev-parse", "HEAD").stdout.trim();
    git("switch", "-q", "main");
    const sp = join(f.d, "sprints", "current", "SPRINT.md");
    writeFileSync(sp, readFileSync(sp, "utf8").replace("---\nid: sprint-001\n", `---\nid: sprint-001\nbase_sha: ${planned}\n`));
    r = f.cli("sprint", "branch", "--create", "sprint-001", "--answer", "yes, make it");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /base_sha/);
    assert.equal(git("symbolic-ref", "--short", "HEAD").stdout.trim(), "main");
  } finally { f.cleanup(); }
});
