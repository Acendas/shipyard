/**
 * After 4.1: the readers the fix packages built are wired where they are read.
 * Unnamed helpers at lock release, old agents in the build's hand-back, the fix
 * budget and commits outside the step list in the review, token recording for
 * the cost estimate, the isolation a queue enqueue decided, the runner's
 * record guarded like the other owner-word files.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { releaseLock } from "../bin/skill-lock.mjs";
import { decideExecute } from "../bin/hooks/ask-after-explain.mjs";
import { buildReviewPack, renderReviewDocument } from "../bin/review-pack.mjs";
import { noteAgentTokens, transcriptStep } from "../bin/agent-tokens.mjs";
import { historyRows } from "../bin/cost.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const EVENTS = ".shipyard-events.jsonl";
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "wiring-"));
  const d = join(base, "data");
  for (const sub of ["sprints/current", "spec/steps", "spec/stories"]) mkdirSync(join(d, sub), { recursive: true });
  const events = (...ev) => writeFileSync(join(d, EVENTS), ev.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return { base, d, events, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("lock release warns about unnamed helpers this session started, and still releases", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, ".active-session.json"), JSON.stringify({ skill: "ship-sprint", started: ago(30), session_id: "s1", cleared: null, depth: 1 }));
    f.events({ ts: ago(20), type: "helper_started", session: "s1", purpose: "read the code map", agent_type: "Explore" },
      { ts: ago(40), type: "helper_started", session: "s1", purpose: "before the lock" },
      { ts: ago(10), type: "helper_started", session: "s2", purpose: "another session" });
    const r = releaseLock(f.d, "planning", { skill: "ship-sprint", sessionId: "s1", unverified: false });
    assert.equal(r.ok, true);
    assert.equal(r.json.released, true);
    assert.match(r.message, /1 unnamed helper started here, not seen ending \(read the code map\)/);
    assert.match(r.message, /TaskStop/);
  } finally { f.cleanup(); }
});

test("lock release with no unnamed helper says nothing new", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, ".active-session.json"), JSON.stringify({ skill: "ship-sprint", started: ago(30), session_id: "s1", cleared: null, depth: 1 }));
    f.events({ ts: ago(5), type: "skill_lock_acquired" });
    const r = releaseLock(f.d, "planning", { skill: "ship-sprint", sessionId: "s1", unverified: false });
    assert.equal(r.ok, true);
    assert.equal(r.message, "");
  } finally { f.cleanup(); }
});

test("the build's hand-back names an agent older than the limit and what waits on it", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-001\nstage: wave_2_waiting\nsession_id: s1\nstatus: in_progress\nterminal: false\n---\n");
    f.events({ ts: ago(90), type: "agent_spawned", agent: "builder-P012", step: "P012", wave: 2, agent_type: "shipyard:shipyard-disciplined-builder" });
    const t = join(f.base, "t.jsonl");
    writeFileSync(t, JSON.stringify({ type: "user", message: { role: "user", content: "<command-name>/shipyard:ship-execute</command-name>" } }) + "\n");
    const v = decideExecute(f.d, { hook_event_name: "Stop", session_id: "s1", transcript_path: t, last_assistant_message: "waiting", background_tasks: [] });
    assert.equal(v.kind, "build");
    assert.match(v.reason, /OLDER THAN 60 MIN[\s\S]*builder-P012[\s\S]*wave 2 waits for step P012/);
  } finally { f.cleanup(); }
});

test("the review shows the fix budget once it is passed; within it, no line", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "config.md"), "---\nexecution:\n  max_patch_tasks: 1\n  patch_steps_per_story: 1\n---\n");
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-003\nstatus: active\nstories: [S012]\n---\n\n### Wave 1\n- P001\n");
    const fix = (id) => ({ ts: ago(5), type: "patch_step_created", step: id, story: "S012", source: "review", sprint: "sprint-003" });
    f.events({ ts: ago(60), type: "sprint_started", sprint: "sprint-003" }, fix("P101"));
    assert.doesNotMatch(renderReviewDocument(buildReviewPack(f.d)), /Over the fix budget/);
    f.events({ ts: ago(60), type: "sprint_started", sprint: "sprint-003" }, fix("P101"), fix("P102"), fix("P103"));
    const doc = renderReviewDocument(buildReviewPack(f.d));
    assert.match(doc, /Over the fix budget: fix steps: 3 of 1 planned \(300%\)/);
    assert.match(doc, /\| Plan \| 1 waves, /);
  } finally { f.cleanup(); }
});

test("a builder's stop records its transcript tokens for its step; the estimate keeps the latest per agent", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-004\n---\n");
    const t = join(f.base, "agent.jsonl");
    const msg = (id, n) => ({ type: "assistant", message: { id, role: "assistant", usage: { input_tokens: n, output_tokens: 0 } } });
    writeFileSync(t, [{ type: "user", message: { role: "user", content: "Task ID:          P044\nStory: S012" } }, msg("m1", 100), msg("m1", 100), msg("m2", 50)].map((e) => JSON.stringify(e)).join("\n") + "\n");
    assert.equal(transcriptStep(readFileSync(t, "utf8")), "P044");
    const worker = JSON.stringify({ type: "user", message: { role: "user", content: "Claim exactly your item:\nshipyard-data queue claim --pipeline ship-execute --stage wave_2_dispatch --worker builder-P045 --task P045" } });
    assert.equal(transcriptStep(worker), "P045", "the queue worker prompt names its step in the claim");
    assert.equal(transcriptStep(JSON.stringify({ type: "user", message: { role: "user", content: "no step here" } })), null);
    assert.equal(noteAgentTokens(f.d, { hook_event_name: "Stop", agent_type: "general-purpose", transcript_path: t }), null, "not a step agent");
    const rec = noteAgentTokens(f.d, { hook_event_name: "Stop", agent_type: "shipyard:shipyard-unit-writer", transcript_path: t });
    assert.deepEqual([rec.step, rec.tokens, rec.sprint], ["P044", 150, "sprint-004"]);
    const ev = readFileSync(join(f.d, EVENTS), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(ev.filter((e) => e.type === "agent_tokens").length, 1);
    // the same agent stopping twice: its later total wins; a second agent on the same step adds
    const rows = historyRows([
      { type: "agent_tokens", step: "P044", tokens: 150, transcript: "a", sprint: "sprint-004" },
      { type: "agent_tokens", step: "P044", tokens: 400, transcript: "a", sprint: "sprint-004" },
      { type: "agent_tokens", step: "P044", tokens: 100, transcript: "b", sprint: "sprint-004" },
    ], { taskKinds: new Map() });
    assert.equal(rows.find((r) => r.task === "P044").tokens, 500);
  } finally { f.cleanup(); }
});

test("queue enqueue --require-isolation records the run's isolation; a refused none is recorded too", () => {
  const f = fixture();
  try {
    const input = join(f.base, "in.json");
    writeFileSync(input, JSON.stringify({ tasks: [{ id: "P001" }] }));
    const q = (v) => spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "queue", "enqueue", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--input", input, "--require-isolation", v, "--data-dir", f.d], { encoding: "utf8" });
    q("worktree");
    const iso = () => readFileSync(join(f.d, EVENTS), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "isolation_resolved");
    assert.deepEqual(iso().map((e) => [e.isolation, e.by]), [["worktree", "queue"]]);
    assert.notEqual(q("false").status, 0);
    assert.deepEqual(iso().map((e) => e.isolation), ["worktree", "none"]);
  } finally { f.cleanup(); }
});

test("a model Write to runner-push.json is refused like the other owner-word files", () => {
  const f = fixture();
  try {
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "auto-approve-data"], {
      input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Write", session_id: "s1", tool_input: { file_path: join(f.d, "runner-push.json"), content: "{}" } }),
      encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: f.d },
    });
    assert.match(r.stdout, /"permissionDecision":\s*"deny"/);
  } finally { f.cleanup(); }
});

test("a model Write or Edit of .readiness-commit.json is refused: readiness-check is its only writer", () => {
  const f = fixture();
  try {
    for (const tool_name of ["Write", "Edit"]) {
      const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "auto-approve-data"], {
        input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, session_id: "s1", tool_input: { file_path: join(f.d, ".readiness-commit.json"), content: "{}", old_string: "a", new_string: "b" } }),
        encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: f.d },
      });
      assert.match(r.stdout, /"permissionDecision":\s*"deny"/, tool_name);
    }
  } finally { f.cleanup(); }
});

test("through the hook runner: a named unit writer's Stop logs agent_tokens", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-004\n---\n");
    const t = join(f.base, "agent.jsonl");
    writeFileSync(t, [{ type: "user", message: { role: "user", content: "Task ID: P050" } }, { type: "assistant", message: { id: "m1", role: "assistant", usage: { input_tokens: 70, output_tokens: 5 } } }].map((e) => JSON.stringify(e)).join("\n") + "\n");
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "ask-after-explain"], {
      input: JSON.stringify({ hook_event_name: "Stop", session_id: "a1", agent_type: "shipyard:shipyard-unit-writer", transcript_path: t, background_tasks: [] }),
      encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: f.d },
    });
    assert.equal(r.status, 0, r.stderr);
    const ev = readFileSync(join(f.d, EVENTS), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "agent_tokens");
    assert.deepEqual(ev.map((e) => [e.step, e.tokens]), [["P050", 75]]);
  } finally { f.cleanup(); }
});

// Review 413 #10: every Stop read the builder's transcript twice, whole.
test("413 #10: a stop with an unchanged transcript reads nothing; a transcript past the cap records nothing and says so", async () => {
  const fs = await import("node:fs");
  const f = fixture();
  try {
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-004\n---\n");
    const t = join(f.base, "agent.jsonl");
    const msg = (id, n) => JSON.stringify({ type: "assistant", message: { id, role: "assistant", usage: { input_tokens: n, output_tokens: 0 } } });
    writeFileSync(t, [JSON.stringify({ type: "user", message: { role: "user", content: "Task ID: P044" } }), msg("m1", 100)].join("\n") + "\n");
    const hook = { hook_event_name: "Stop", agent_type: "shipyard:shipyard-disciplined-builder", transcript_path: t };
    const reads = [];
    const orig = fs.readFileSync;
    const { noteAgentTokens: note, MAX_TRANSCRIPT_BYTES } = await import("../bin/agent-tokens.mjs");
    const evs = () => readFileSync(join(f.d, EVENTS), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(note(f.d, hook).tokens, 100);
    assert.equal(evs().filter((e) => e.type === "agent_tokens").at(-1).bytes, fs.statSync(t).size, "the size is recorded");
    // unchanged: skipped, nothing logged, and the transcript is not opened
    const { setReader } = await import("../bin/agent-tokens.mjs");
    setReader((p, ...a) => { reads.push(p); return orig(p, ...a); });
    try {
      assert.equal(note(f.d, hook), null);
      assert.ok(!reads.includes(t), "the transcript was not read again");
      assert.equal(evs().filter((e) => e.type === "agent_tokens").length, 1);
      // grown: one read
      fs.appendFileSync(t, msg("m2", 50) + "\n");
      reads.length = 0;
      assert.equal(note(f.d, hook).tokens, 150);
      assert.equal(reads.filter((p) => p === t).length, 1, "one read per stop");
    } finally { setReader(null); }
    // past the cap: nothing read, an event says why
    assert.ok(MAX_TRANSCRIPT_BYTES >= 1024 * 1024 && MAX_TRANSCRIPT_BYTES <= 16 * 1024 * 1024);
    fs.appendFileSync(t, "x".repeat(MAX_TRANSCRIPT_BYTES) + "\n");
    assert.equal(note(f.d, hook), null);
    const skipped = evs().filter((e) => e.type === "agent_tokens_skipped");
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].reason, "too_large");
    assert.equal(note(f.d, hook), null);
    assert.equal(evs().filter((e) => e.type === "agent_tokens_skipped").length, 1, "said once per size");
  } finally { f.cleanup(); }
});
