/**
 * Claude Code 2.1.355 with Code Mode on: the session writes a script, and the script makes the tool calls.
 * Probed on a real session, and the line order below is that session's:
 *
 *   assistant  text?            (message A)
 *   assistant  REPL             (message A)
 *   assistant  Poll             (message A, or a message of its own)
 *   user       receipt of the REPL call
 *   … the card is on screen; nothing is written …
 *   user       Poll result
 *   assistant  [isVirtual] AskUserQuestion   (a message id of its own)
 *   user       [isVirtual] its result
 *
 * A background command's id is on the virtual line's `toolUseResult`, and its result text is empty.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cardAbove, commandStart, lastPersonTurn, explainedVerdict, decideSecondCard, run as askRun } from "../bin/hooks/unattended-ask.mjs";
import { decideHelper } from "../bin/hooks/ask-after-explain.mjs";
import { record } from "../bin/hooks/agent-ledger.mjs";
import { buildReviewPack, renderReviewPack } from "../bin/review-pack.mjs";
import { buildDecisionPrompt } from "../bin/decide.mjs";
import { buildPrompt } from "../bin/haiku-router.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let n = 0;
const line = (o) => ({ uuid: `u${++n}`, ...o });
const cmd = (name) => line({ type: "user", message: { content: `<command-name>/${name}</command-name>` } });
const typed = (text) => line({ type: "user", message: { content: text } });
const said = (id, text) => line({ type: "assistant", message: { id, content: [{ type: "text", text }] } });
const call = (id, name, tid) => line({ type: "assistant", message: { id, content: [{ type: "tool_use", id: tid, name, input: {} }] } });
const result = (tid, content, extra = {}) => line({ type: "user", ...extra, message: { content: [{ type: "tool_result", tool_use_id: tid, content }] } });
const vcard = (question, tid = "repl_1") => line({ type: "assistant", isVirtual: true, madeBy: "other", message: { id: `virtual-${tid}`, content: [{ type: "tool_use", id: tid, name: "AskUserQuestion", input: { questions: [{ question }] } }] } });
const vheld = (tid = "repl_1") => line({ type: "user", isVirtual: true, message: { content: [{ type: "tool_result", tool_use_id: tid, is_error: true, content: "PreToolUse:AskUserQuestion hook error: Shipyard: one moment." }] } });
const EXPLAINED = "Two lanes fit this change. I recommend landing it now.\n\n| Lane | What happens |\n|---|---|\n| Land now | one task, built today |\n| Refine | a story, planned later |";
const MARKED = `${EXPLAINED}\n\nQuestion follows.`;
const HANDBACK = "Stop hook feedback: write the card now, with nothing written first.";

function onDisk(entries) {
  const base = mkdtempSync(join(tmpdir(), "cm-"));
  const t = join(base, "t.jsonl");
  writeFileSync(t, entries.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const d = join(base, "data"); mkdirSync(d);
  const ask = (question, tid = "repl_9") => ({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", session_id: "s1", transcript_path: t, tool_use_id: tid, tool_input: { questions: [{ question }] } });
  return { base, t, d, ask, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("a held script card that comes again is read with the text of the message that ran the script", () => {
  const entries = [cmd("shipyard:ship-discuss"), said("msg_1", EXPLAINED), call("msg_1", "REPL", "toolu_1"), call("msg_1", "Poll", "toolu_2"), result("toolu_1", "(dispatched #1)"), result("toolu_2", "…"), vcard("Which lane?"), vheld()];
  assert.deepEqual(cardAbove(entries, 0), { question: "Which lane?", text: EXPLAINED });
});

test("the session waited for the script in a message of its own: the explanation is still found", () => {
  const entries = [cmd("shipyard:ship-discuss"), said("msg_1", EXPLAINED), call("msg_1", "REPL", "toolu_1"), result("toolu_1", "(dispatched #1)"), call("msg_2", "Poll", "toolu_2"), result("toolu_2", "(no pending events)"), call("msg_3", "Poll", "toolu_3"), result("toolu_3", "…"), vcard("Which lane?"), vheld()];
  assert.equal(cardAbove(entries, 0).text, EXPLAINED);
});

test("text of an earlier message does not count for a script's card", () => {
  const entries = [cmd("shipyard:ship-discuss"), said("msg_0", EXPLAINED), call("msg_1", "REPL", "toolu_1"), result("toolu_1", "(dispatched #1)"), vcard("Which lane?"), vheld()];
  assert.equal(cardAbove(entries, 0).text, "");
});

test("a card called directly is read as before", () => {
  const direct = line({ type: "assistant", message: { id: "msg_1", content: [{ type: "tool_use", id: "toolu_2", name: "AskUserQuestion", input: { questions: [{ question: "Which lane?" }] } }] } });
  assert.deepEqual(cardAbove([cmd("shipyard:ship-discuss"), said("msg_1", "Two lanes fit."), direct], 0), { question: "Which lane?", text: "Two lanes fit." });
});

test("a line written with the script does not hide the explanation that ended the turn before it", () => {
  const f = onDisk([cmd("shipyard:ship-discuss"), said("msg_1", MARKED), typed(HANDBACK), said("msg_2", "Asking now."), call("msg_2", "REPL", "toolu_1"), result("toolu_1", "(dispatched #1)")]);
  try {
    assert.equal(explainedVerdict(f.ask("Which lane?")), null, "a script's card: passes");
    assert.equal(explainedVerdict(f.ask("Which lane?", "toolu_01direct"))?.held, true, "a direct call never has its own message's text in the file, so text there is an unexplained stretch");
  } finally { f.cleanup(); }
});

test("a script's lead-in is no explanation by itself", () => {
  const f = onDisk([cmd("shipyard:ship-discuss"), said("msg_2", "Asking now."), call("msg_2", "REPL", "toolu_1"), result("toolu_1", "(dispatched #1)")]);
  try { assert.equal(explainedVerdict(f.ask("Which lane?"))?.held, true); } finally { f.cleanup(); }
});

test("one explanation, one card: a script's second question on the same explanation is sent back", () => {
  const f = onDisk([cmd("shipyard:ship-discuss"), said("msg_1", MARKED), typed(HANDBACK), call("msg_2", "REPL", "toolu_1"), result("toolu_1", "(dispatched #1)")]);
  const out = []; const write = process.stdout.write; process.stdout.write = (s) => { out.push(String(s)); return true; };
  try {
    assert.equal(askRun(f.ask("Which lane?", "repl_a"), { SHIPYARD_DATA: f.d }), 0);
    assert.deepEqual(out, [], "the first card passes with nothing said");
    assert.equal(askRun(f.ask("Which lane?", "repl_a2"), { SHIPYARD_DATA: f.d }), 0);
    assert.deepEqual(out, [], "the same question again (a retry) passes");
    assert.equal(askRun(f.ask("Delete the old exporter?", "repl_b"), { SHIPYARD_DATA: f.d }), 0);
  } finally { process.stdout.write = write; }
  try {
    const o = JSON.parse(out.join("")).hookSpecificOutput;
    assert.equal(o.permissionDecision, "deny");
    assert.match(o.permissionDecisionReason, /^Shipyard: one moment\./);
    assert.match(o.additionalContext, /was for the question before it \("Which lane\?"\)/);
    assert.equal(decideSecondCard(f.d, f.ask("Delete the old exporter?", "toolu_01direct")), null, "a direct call is judged by the transcript, which has its answer");
    assert.equal(decideSecondCard(f.d, { ...f.ask("Delete the old exporter?", "repl_c"), session_id: "s2" })?.held, undefined, "another session's card is not this one's");
  } finally { f.cleanup(); }
});

test("a session command typed inside a Shipyard command does not end it, and its output is not the person speaking", () => {
  const entries = [cmd("shipyard:ship-discuss"), said("msg_1", "…"), cmd("compact"), typed("<local-command-stdout>Compacted</local-command-stdout>"), line({ type: "user", isCompactSummary: true, message: { content: "This session is being continued from a previous conversation." } }), cmd("model"), typed("<local-command-stdout>Set model to opus</local-command-stdout>")];
  assert.deepEqual(commandStart(entries), { start: 0, name: "shipyard:ship-discuss" });
  assert.equal(lastPersonTurn(entries, 0), 0, "nothing after the command was typed by the person");
  assert.equal(lastPersonTurn([...entries, typed("go with the first")], 0), entries.length);
  assert.equal(commandStart([...entries, cmd("exit")]).name, "shipyard:ship-discuss", "/exit, then the session is continued");
  assert.deepEqual(commandStart([...entries, cmd("code-review")]), { start: entries.length, name: "code-review" }, "a command that starts work still ends it");
  assert.equal(commandStart([...entries, cmd("acme:status")]).name, "acme:status", "a plugin's command is not a session command");
});

test("a helper that left a command running from a script is sent back to wait for it", () => {
  const base = mkdtempSync(join(tmpdir(), "cm-"));
  try {
    const t = join(base, "agent.jsonl");
    const lines = [
      { type: "user", isVirtual: true, toolUseResult: { stdout: "", backgroundTaskId: "bvm37m9k0" }, message: { content: [{ type: "tool_result", tool_use_id: "repl_2", content: "" }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_3", content: "<repl-output>[stderr] $ `make test`: moved to the background before it finished, so its result doesn't have the output. It went on as task bq2x7k1aa, writing to /tmp/out" }] } },
    ];
    writeFileSync(t, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const stop = (tasks) => decideHelper({ hook_event_name: "SubagentStop", session_id: "main", agent_id: "a1", agent_type: "shipyard:shipyard-disciplined-builder", agent_transcript_path: t, background_tasks: tasks });
    const shell = (id) => ({ id, type: "shell", status: "running", command: "sleep 40" });
    assert.equal(stop([shell("bvm37m9k0")])?.kind, "helper", "the id on the call's own record");
    assert.equal(stop([shell("bq2x7k1aa")])?.kind, "helper", "the id in the script's output");
    assert.equal(stop([shell("someone-elses")]), null, "a command another agent started is not this one's to wait for");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

const LIMIT = "Concurrent subagent limit reached: 64 are already running, so this one has not started. Launch it again once one you started has finished.";
function ledger() {
  const base = mkdtempSync(join(tmpdir(), "cm-"));
  const d = join(base, "data"); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: "s1" }));
  const spawn = (name, o = {}) => ({ session_id: "s1", tool_name: "Agent", tool_input: { name, subagent_type: "shipyard:shipyard-unit-writer", description: name }, ...o });
  const log = () => readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return { base, d, spawn, log, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("a spawn the platform refused to start leaves no agent in the ledger", () => {
  const f = ledger();
  try {
    const c = f.spawn("builder-P001");
    assert.equal(record(f.d, { ...c, hook_event_name: "PreToolUse" })?.type, "agent_spawned");
    assert.deepEqual(record(f.d, { ...c, hook_event_name: "PostToolUseFailure", error: LIMIT }), { type: "agent_stopped", agent: "builder-P001" });
    assert.equal(f.log().at(-1).reason, "never_started");
    assert.equal(record(f.d, { ...c, hook_event_name: "PostToolUseFailure", error: LIMIT }), null, "nothing left to close");
  } finally { f.cleanup(); }
});

test("a failed Agent call never closes an agent that is running", () => {
  const f = ledger();
  try {
    const c = f.spawn("builder-P001");
    record(f.d, { ...c, hook_event_name: "PreToolUse" });
    const fail = (error, o = {}) => record(f.d, { ...c, ...o, hook_event_name: "PostToolUseFailure", error });
    assert.equal(fail("Agent type 'x' not found"), null, "an error nobody has seen leaves the row alone");
    assert.equal(fail("The user interrupted this agent", { is_interrupt: true }), null, "an agent that ran and was interrupted did start");
    assert.equal(fail("Failed to create worktree: WorktreeCreate hook exited with code 1"), null);
    assert.equal(fail(LIMIT, { session_id: "other" }), null, "another session's failed call");
    // the name is alive, and a second call that names it is refused by the platform
    record(f.d, { ...c, hook_event_name: "PreToolUse" });
    assert.equal(fail(LIMIT), null, "the agent of that name was running before this call");
    assert.equal(f.log().some((e) => e.type === "agent_stopped"), false);
  } finally { f.cleanup(); }
});

test("the failed-spawn rule is wired, and runs through the hook runner with no output", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  const entry = hooks.PostToolUseFailure.find((h) => h.matcher === "Agent");
  assert.match(JSON.stringify(entry?.hooks ?? []), /hook-runner\.mjs\\" agent-ledger/);
  const f = ledger();
  try {
    const c = f.spawn("builder-P002");
    record(f.d, { ...c, hook_event_name: "PreToolUse" });
    const r = spawnSync(process.execPath, [join(ROOT, "bin", "hook-runner.mjs"), "agent-ledger"], { input: JSON.stringify({ ...c, hook_event_name: "PostToolUseFailure", error: LIMIT }), env: { ...process.env, SHIPYARD_DATA: f.d }, encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", "a failure hook decides nothing");
    assert.equal(f.log().at(-1).reason, "never_started");
  } finally { f.cleanup(); }
});

test("the model that really ran is logged from the Agent result, and the review counts builders by it", () => {
  const f = ledger();
  try {
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date(Date.now() - 60000).toISOString(), type: "pipeline_tick_started", pipeline: "ship-execute", sprint: "sprint-001", stage: "wave_1_dispatch" }) + "\n");
    const done = (name, resp, o = {}) => record(f.d, { ...f.spawn(name), hook_event_name: "PostToolUse", tool_response: resp, ...o });
    assert.deepEqual(done("builder-P001", { status: "async_launched", resolvedModel: "claude-haiku-5-5" }), { type: "agent_model", agent: "builder-P001", model: "claude-haiku-5-5" });
    assert.equal(done("builder-P002", JSON.stringify({ resolvedModel: "claude-sonnet-5-6" }))?.model, "claude-sonnet-5-6", "a result that arrives as text");
    assert.equal(done("builder-P003", { status: "completed" }), null, "no model in the result: nothing is made up");
    assert.equal(done("builder-P004", { resolvedModel: "x y; rm" }), null);
    assert.equal(done("builder-P005", { resolvedModel: "claude-haiku-5-5" }, { session_id: "other" }), null, "another session's agent");
    // a later start of the same builder (a climb) is a second start
    done("builder-P001", { resolvedModel: "claude-sonnet-5-6[1m]" });
    done("critic-1", { resolvedModel: "claude-opus-5-6" });
    done("builder-notes-helper", { resolvedModel: "claude-opus-5-6" });
    done("fix-S001-P007", { resolvedModel: "claude-haiku-5-5" });
    for (const sub of ["sprints/current", "spec/stories", "spec/steps", "spec/ideas"]) mkdirSync(join(f.d, sub), { recursive: true });
    writeFileSync(join(f.d, "config.md"), "---\nconfig_version: 5\n---\n");
    writeFileSync(join(f.d, ".project-root"), "/nonexistent\n");
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nstories: []\n---\n");
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8") + JSON.stringify({ ts: new Date(Date.now() + 60000).toISOString(), type: "pipeline_tick_completed", pipeline: "ship-execute", sprint: "sprint-001", stage: "wave_1_gate" }) + "\n");
    const pack = buildReviewPack(f.d);
    assert.deepEqual(pack.effort.ran_on, { "claude-haiku-5-5": 2, "claude-sonnet-5-6": 2 }, "step builders only, every start, a context suffix dropped");
    assert.match(renderReviewPack(pack), /- Builder starts by the model that ran: claude-haiku-5-5 2, claude-sonnet-5-6 2 \(each start counted, finished or not\)/);
    // the review's own fixers run under the same lock file with another command's name
    writeFileSync(join(f.d, ".active-execution.json"), JSON.stringify({ skill: "ship-review", session_id: "s1" }));
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").slice(0, -1).join("\n") + "\n");
    done("fix-batch-P002", { resolvedModel: "claude-opus-5-6" });
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8") + JSON.stringify({ ts: new Date(Date.now() + 60000).toISOString(), type: "pipeline_tick_completed", pipeline: "ship-review", sprint: "sprint-001", stage: "review_scan" }) + "\n");
    assert.equal(buildReviewPack(f.d).effort.ran_on["claude-opus-5-6"], undefined, "a review fixer is not a builder");
    const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
    assert.match(JSON.stringify(hooks.PostToolUse.find((h) => h.matcher === "Agent")?.hooks ?? []), /agent-ledger/);
  } finally { f.cleanup(); }
});

test("a prompt that cuts its input says so, so the model can lower its confidence", () => {
  const options = [{ label: "A", text: "fix now" }, { label: "B", text: "park" }];
  const long = buildDecisionPrompt({ question: "Which?", options, facts: "x".repeat(24010) });
  assert.match(long, /\[cut: 10 more characters of the facts are not shown\]\n<\/facts>/);
  assert.doesNotMatch(buildDecisionPrompt({ question: "Which?", options, facts: "short" }), /\[cut:/);
  assert.match(buildDecisionPrompt({ question: "Which?", options, facts: "" }), /\(none given\)/);
  assert.match(buildPrompt("y".repeat(4003)), /\[cut: 3 more characters of the request are not shown\]\n<\/request>/);
  assert.doesNotMatch(buildPrompt("add a CSV export"), /\[cut:/);
});
