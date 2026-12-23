// `shipyard-data nav`: one read for a navigator pane (spec tree, backlog order, sprint waves, releases).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, statSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildNav, ticketUrl, NAV_SCHEMA } from "../bin/nav.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "shipyard-data.mjs");

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "nav-"));
  const d = join(base, "data");
  for (const sub of ["spec/stories", "spec/epics", "spec/ideas", "spec/steps", "spec/tasks", "backlog", "sprints/current", "releases/versions", "memory"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\nproject_name: \"shop\"\n---\n");
  const w = (rel, text) => writeFileSync(join(d, rel), text);
  w("spec/epics/E001-x.md", "---\nid: E001\ntitle: \"Checkout\"\nstatus: in-progress\nfix_version: 2.4.0\nticket: PROJ-10\nupstream:\n  key: PROJ-10\n  url: https://tracker.example.com/browse/PROJ-10\n---\n");
  w("spec/stories/S001-x.md", "---\nid: S001\ntitle: \"Card payments\"\ntype: feature\nstatus: in-progress\nepic: E001\nstory_points: 5\nticket: PROJ-11\nupstream:\n  key: PROJ-11\n  url: \"https://tracker.example.com/browse/PROJ-11\"\nsteps: [P001, P002]\nupdated: 2026-11-10\n---\n\n## User Story\n**As a** shopper, **I want** to pay by card, **so that** I need no cash.\n\n" +
    "@AC-1 @e2e\nScenario: A card sale is taken\n  Given a basket\n\n@AC-2 @component\nScenario: A declined card gives the basket back\n  Given a basket\n");
  w("spec/stories/S002-x.md", "---\nid: S002\ntitle: \"Refunds\"\ntype: feature\nstatus: approved\nepic: E001\nstory_points: 8\nrefined: false\ndependencies: [S001]\nupdated: 2026-11-10\n---\n");
  w("spec/stories/S003-x.md", "---\nid: S003\ntitle: \"Receipt shows the wrong date\"\ntype: bug\nstatus: done\nstory_points: 2\nupstream:\n  key: PROJ-13\n  url: javascript:alert(1)\nupdated: 2026-11-10\n---\n");
  w("spec/steps/P001-x.md", "---\nid: \"P001\"\ntitle: \"Take the payment\"\nstory: S001\nstatus: done\neffort: S\n---\n");
  w("spec/steps/P002-x.md", "---\nid: \"P002\"\ntitle: \"Show the receipt\"\nstory: S001\nstatus: approved\ndependencies: [P001]\nneeds_person: after\n---\n");
  w("spec/tasks/T001-x.md", "---\nid: T001\ntitle: \"Rotate the test key\"\nkind: chore\nstatus: approved\n---\n");
  w("spec/ideas/IDEA-001-x.md", "---\nid: IDEA-001\ntitle: \"Gift cards\"\nstatus: captured\ncreated: 2026-11-12\n---\n");
  w("backlog/BACKLOG.md", "---\nlast_groomed: null\n---\n\n| Rank | ID |\n|------|----|\n| 1 | S002 |\n");
  w("backlog/order.json", JSON.stringify({ ordered_by: "owner", why: { S002: { text: "shops refund by hand every day" } } }));
  w("sprints/current/SPRINT.md", "---\nid: sprint-003\nstatus: in-progress\ngoal: \"Pay by card\"\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001]\n\n### Wave 2 (milestone)\nTasks: [P002]\n");
  w("releases/versions/2.4.0.md", "---\ntitle: \"Spring\"\ntarget_date: 2027-03-01\nstatus: planned\n---\n\n- [x] Notes written\n- [ ] Store listing checked\n");
  return { base, d, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

function snapshot(dir) {
  const out = [];
  const walk = (p) => { for (const n of readdirSync(p).sort()) { const q = join(p, n); const s = statSync(q); if (s.isDirectory()) walk(q); else out.push(q + ":" + s.size + ":" + s.mtimeMs); } };
  walk(dir);
  return out.join("\n");
}

test("nav answers the spec tree, the backlog in its order, the sprint's waves and each release in one read", () => {
  const f = fixture();
  try {
    const n = buildNav(f.d);
    assert.equal(n.schema, NAV_SCHEMA);
    assert.equal(n.project, "shop");
    const epic = n.epics.find((e) => e.id === "E001");
    assert.deepEqual(epic.stories, ["S001", "S002"]);
    assert.equal(epic.ticket, "PROJ-10");
    assert.equal(epic.url, "https://tracker.example.com/browse/PROJ-10");
    const s1 = n.stories.find((s) => s.id === "S001");
    assert.deepEqual(s1.steps, ["P001", "P002"]);
    assert.equal(s1.steps_done, 1);
    assert.equal(s1.in_sprint, true);
    assert.equal(s1.version, "2.4.0", "a story takes its epic's release");
    assert.equal(s1.url, "https://tracker.example.com/browse/PROJ-11", "a quoted address is read without its quotes");
    assert.match(s1.summary, /^As a shopper, I want to pay by card/);
    assert.deepEqual(s1.acs.map((a) => a.id + " " + a.name), ["AC-1 A card sale is taken", "AC-2 A declined card gives the basket back"], "one plain line per criterion, never the Given/When/Then text");
    const s2 = n.stories.find((s) => s.id === "S002");
    assert.equal(s2.refined, false);
    assert.equal(s2.rank, 1);
    assert.equal(s2.why, "shops refund by hand every day");
    assert.deepEqual(s2.waits_for, ["S001"]);
    assert.deepEqual(n.backlog, { owner_order: true, ranked: ["S002"], unranked: [], proposed: [] });
    assert.deepEqual(n.sprint.waves, [{ wave: 1, milestone: false, steps: ["P001"] }, { wave: 2, milestone: true, steps: ["P002"] }]);
    assert.equal(n.sprint.steps_done, 1);
    assert.equal(n.steps.find((p) => p.id === "P002").wave, 2);
    assert.equal(n.steps.find((p) => p.id === "P002").needs_person, "after");
    assert.deepEqual(n.tasks.map((t) => t.id), ["T001"], "a task is not a step");
    const v = n.versions.find((x) => x.name === "2.4.0");
    assert.equal(v.total, 2);
    assert.equal(v.checks.filter((c) => !c.done).length, 1);
    assert.ok(v.items.includes("E001") && v.items.includes("S001"));
    assert.equal(n.you.now, false);
    assert.deepEqual(n.you.checks.map((c) => c.id + " " + c.when), ["P002 review"], "a check of the person's is listed until they answer");
    assert.equal(n.next, "/ship-execute");
    assert.deepEqual(n.agents, []);
    assert.deepEqual(n.decisions, []);
  } finally { f.cleanup(); }
});

test("nav shows where the build is, who is working, what was decided without asking, and what to run next", () => {
  const f = fixture();
  try {
    const ev = (o) => JSON.stringify({ ts: "2026-11-10T10:00:00.000Z", sprint: "sprint-003", ...o });
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), [
      ev({ type: "agent_spawned", agent: "builder-P002", step: "P002", wave: 2 }),
      ev({ type: "execute_decision", stage: "wave_1_gate", subject: "P001", source: "rule", decision: "kept the retry at 3", rationale: "the story says three" }),
    ].join("\n") + "\n");
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-003\nstage: wave_2_build\nstatus: in-progress\n---\n");
    const n = buildNav(f.d);
    assert.deepEqual(n.stage, { stage: "wave_2_build", status: "in-progress", next_action: "" });
    assert.deepEqual(n.agents.map((a) => a.name + " " + a.step + " " + a.wave), ["builder-P002 P002 2"]);
    assert.equal(n.decisions.length, 1);
    assert.equal(n.decisions[0].decision, "kept the retry at 3");
    assert.equal(n.next, "/ship-execute");
    writeFileSync(join(f.d, "spec/steps", "P002-x.md"), "---\nid: \"P002\"\ntitle: \"Show the receipt\"\nstory: S001\nstatus: done\nneeds_person: after\n---\n");
    assert.equal(buildNav(f.d).next, "/ship-review", "every step done: the review is next");
  } finally { f.cleanup(); }
});

test("an address that is not http(s) never becomes a link", () => {
  const f = fixture();
  try {
    assert.equal(buildNav(f.d).stories.find((s) => s.id === "S003").url, undefined);
    assert.equal(ticketUrl("upstream:\n  key: A-1\nurl: https://elsewhere.example.com/x"), "", "a top-level url is not the ticket's");
    assert.equal(ticketUrl("upstream:\n  url: https://tracker.example.com/browse/A-1"), "https://tracker.example.com/browse/A-1");
  } finally { f.cleanup(); }
});

test("nav only reads: no file is written, changed or touched, and the CLI prints one JSON line", () => {
  const f = fixture();
  try {
    const before = snapshot(f.d);
    const r = spawnSync(process.execPath, [CLI, "nav", "--json", "--data-dir", f.d], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).project, "shop");
    const text = spawnSync(process.execPath, [CLI, "nav", "--data-dir", f.d], { encoding: "utf8" });
    assert.match(text.stdout, /shop: 1 epic\(s\), 3 stories \(2 open\)/);
    assert.equal(snapshot(f.d), before);
  } finally { f.cleanup(); }
});

test("a project with no sprint, no release and no backlog file still answers", () => {
  const base = mkdtempSync(join(tmpdir(), "nav-empty-"));
  try {
    const d = join(base, "data");
    mkdirSync(join(d, "spec"), { recursive: true });
    const n = buildNav(d);
    assert.equal(n.sprint, null);
    assert.equal(n.next, "/ship-discuss");
    assert.equal(n.you.now, false);
    assert.deepEqual(n.versions, []);
    assert.deepEqual(n.stories, []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---- progress: where each running command is ----
const lockFile = { planning: ".active-session.json", execution: ".active-execution.json", discuss: ".active-discuss.json" };
const hold = (d, kind, skill, minutesAgo = 5) => writeFileSync(join(d, lockFile[kind]), JSON.stringify({ skill, session_id: "s-" + kind, started: new Date(Date.now() - minutesAgo * 60000).toISOString() }) + "\n");
const only = (n, command) => n.progress.find((p) => p.command === command);

test("progress: no command running means no progress, whatever files lie around", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-003\nstage: wave_2_build\nstatus: in-progress\n---\n");
    assert.deepEqual(buildNav(f.d).progress, [], "a cursor with no lock is a sprint nobody is building right now");
    writeFileSync(join(f.d, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: "s", started: new Date(Date.now() - 3 * 3600000).toISOString() }) + "\n");
    assert.deepEqual(buildNav(f.d).progress, [], "a lock older than the stale window is not a running command");
    writeFileSync(join(f.d, ".active-execution.json"), JSON.stringify({ skill: null, cleared: true }) + "\n");
    assert.deepEqual(buildNav(f.d).progress, []);
  } finally { f.cleanup(); }
});

test("progress: a build says its wave, its steps, what it is doing and for how long", () => {
  const f = fixture();
  try {
    hold(f.d, "execution", "ship-execute", 42);
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), `---\npipeline: ship-execute\nsprint: sprint-003\nstage: wave_2_tests\nstatus: in-progress\nlast_advance_at: ${new Date(Date.now() - 7 * 60000).toISOString()}\n---\n`);
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: "2026-11-10T10:00:00.000Z", sprint: "sprint-003", type: "agent_spawned", agent: "builder-P002", step: "P002", wave: 2 }) + "\n");
    const p = only(buildNav(f.d), "execute");
    assert.deepEqual([p.what, p.wave, p.waves, p.done, p.total, p.unit, p.now, p.minutes, p.on_stage_minutes, p.at_work, p.stories, p.stories_reviewed, p.needs_you],
      ["sprint-003", 2, 2, 1, 2, "steps", "running the tests", 42, 7, 1, 1, 0, false]);
  } finally { f.cleanup(); }
});

test("progress: a discussion counts its questions and says when one waits for the person", () => {
  const f = fixture();
  try {
    hold(f.d, "discuss", "ship-discuss", 9);
    assert.equal(only(buildNav(f.d), "discuss").now, "no question list yet", "before a list exists nothing is counted");
    const q = (id, status) => ({ id, kind: "decision", status, by: "researcher", question: "q", options: [], raised_at: null, shown_at: null, answered_at: null, answer: null });
    writeFileSync(join(f.d, ".discuss-questions.json"), JSON.stringify({ version: 2, current: "refine-s002", topics: { "refine-s002": { topic: "refine-s002", story: "S002", stories: ["S002"], seq: 4, answer_seq: 2, assumptions: [], research: { state: "running" }, questions: [q("Q1", "answered"), q("Q2", "dropped"), q("Q3", "asked"), q("Q4", "open")] } } }));
    const p = only(buildNav(f.d), "discuss");
    assert.deepEqual([p.what, p.done, p.total, p.unit, p.now, p.needs_you, p.minutes], ["S002", 2, 4, "questions", "2 question(s) for you, research running", true, 9]);
  } finally { f.cleanup(); }
});

test("progress: a plan counts only what its verbs put on record, and names the first thing still open", () => {
  const f = fixture();
  try {
    rmSync(join(f.d, "sprints/current/SPRINT.md"));
    hold(f.d, "planning", "ship-sprint", 12);
    let p = only(buildNav(f.d), "plan");
    assert.deepEqual([p.done, p.total, p.now], [0, 6, "choosing stories"]);
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-004\nstatus: planned\nstories: [S001, S002]\n---\n");
    p = only(buildNav(f.d), "plan");
    assert.deepEqual([p.what, p.done, p.now, p.stories], ["sprint-004", 1, "breaking down stories (1/2)", 2]);
    const ev = (type, minutesAgo) => JSON.stringify({ ts: new Date(Date.now() - minutesAgo * 60000).toISOString(), type });
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), [ev("probes_at_base_checked", 300), ev("impact_recorded", 3)].join("\n") + "\n");
    p = only(buildNav(f.d), "plan");
    assert.equal(p.done, 2, "an event from before this planning run began is not this run's");
  } finally { f.cleanup(); }
});

test("progress: a review says its step, the sections still to fill, and when it waits for the answer", () => {
  const f = fixture();
  try {
    hold(f.d, "execution", "ship-review", 20);
    hold(f.d, "discuss", "ship-discuss", 2);
    writeFileSync(join(f.d, "sprints/current/REVIEW-CURSOR.md"), "---\npipeline: ship-review\nsprint: sprint-003\nstage: review_pack\nstatus: in-progress\n---\n");
    let p = only(buildNav(f.d), "review");
    assert.deepEqual([p.now, p.step, p.steps, p.done, p.total, p.needs_you], ["writing the review", 2, 7, null, null, false], "no review document yet: no section count");
    writeFileSync(join(f.d, "sprints/current/REVIEW-CURSOR.md"), "---\npipeline: ship-review\nsprint: sprint-003\nstage: demo_user\nstatus: in-progress\n---\n");
    const n = buildNav(f.d);
    p = only(n, "review");
    assert.deepEqual([p.now, p.step, p.needs_you], ["waiting for your answer", 3, true]);
    assert.deepEqual(n.progress.map((x) => x.command), ["review", "discuss"], "two commands can run side by side; the one that waits for the person is first");
  } finally { f.cleanup(); }
});

// ---- from the independent review of the first cut ----
test("a sprint drafted ahead is read from its own file, and a cancelled or id-less sprint is no sprint", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.d, "sprints/next"), { recursive: true });
    writeFileSync(join(f.d, "sprints/next/SPRINT-DRAFT.md"), "---\nid: sprint-004\nstatus: draft\nstories: [S002]\n---\n");
    assert.equal(buildNav(f.d).next_sprint.id, "sprint-004");
    writeFileSync(join(f.d, "sprints/next/SPRINT-DRAFT.md"), "---\nid: sprint-004\nstatus: superseded\n---\n");
    assert.equal(buildNav(f.d).next_sprint, null);
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-003\nstatus: cancelled\n---\n");
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-003\nstage: wave_1_build\nstatus: paused\n---\n");
    const gone = buildNav(f.d);
    assert.equal(gone.sprint, null, "a cancelled sprint is not the sprint");
    assert.deepEqual([gone.you.now, gone.you.waiting.length, gone.stage], [false, 0, null], "and it asks nothing of the person, whatever cursor it left behind");
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "no frontmatter here\n");
    assert.equal(buildNav(f.d).sprint, null, "a file with no id is not a sprint");
  } finally { f.cleanup(); }
});

test("a ticket address is the key right under upstream, with no control character in it", () => {
  assert.equal(ticketUrl("upstream:\n  key: A-1\n  links:\n    url: https://elsewhere.example.com/x\n"), "", "a url nested deeper is another block's");
  assert.equal(ticketUrl("upstream:\n  url: https://tracker.example.com/a\x1b]8;;x\n"), "");
  assert.equal(ticketUrl("upstream:\n  key: A-1\n  url: https://tracker.example.com/browse/A-1\n"), "https://tracker.example.com/browse/A-1");
});

test("the checks for the review stay listed while the sprint is paused", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-003\nstage: wave_2_build\nstatus: paused\n---\n");
    const n = buildNav(f.d);
    assert.equal(n.you.now, true);
    assert.deepEqual(n.you.checks.map((c) => c.id + " " + c.when), ["P002 review"]);
  } finally { f.cleanup(); }
});

test("nav only reads also while commands run: locks, a question list and events are left as they were", () => {
  const f = fixture();
  try {
    hold(f.d, "execution", "ship-execute");
    hold(f.d, "discuss", "ship-discuss");
    hold(f.d, "planning", "ship-sprint");
    writeFileSync(join(f.d, ".discuss-questions.json"), JSON.stringify({ version: 2, current: null, topics: {} }));
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: "2026-11-10T10:00:00.000Z", type: "agent_spawned", agent: "builder-P002", step: "P002" }) + "\n");
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-003\nstage: wave_2_build\nstatus: in-progress\n---\n");
    const snap = () => {
      const out = [];
      const walk = (dir) => { for (const n of readdirSync(dir).sort()) { const p = join(dir, n); const st = statSync(p); if (st.isDirectory()) walk(p); else out.push(p + " " + st.size + " " + st.mtimeMs); } };
      walk(f.d);
      return out.join("\n");
    };
    const before = snap();
    assert.equal(buildNav(f.d).progress.length, 3);
    assert.equal(snap(), before);
  } finally { f.cleanup(); }
});
