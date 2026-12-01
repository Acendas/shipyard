/**
 * 4.0.8: a build that waits has a wake-up of its own, and a helper hands back
 * when its command has ended.
 *
 * From a real sprint: the build stood still for 93 minutes. A helper had
 * started a job, left eight background waits on it and handed back "still
 * running"; the build session ended its turn on "I'm waiting"; the job ended
 * nine seconds later and nobody was told. The hook inputs below have the shape
 * probed on CLI 2.1.327 (`background_tasks`, `agent_type`, `agent_id`,
 * `agent_transcript_path`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decideExecute, decideHelper, BUILD_GOES_ON, HELPER_WAITS } from "../bin/hooks/ask-after-explain.mjs";
import { main as wake, parse, WAKE_COMMAND, STILL_RUNNING } from "../bin/wake.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const RUNNER = join(ROOT, "bin", "hook-runner.mjs");

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "wake-"));
  const d = join(base, "data"); mkdirSync(join(d, "sprints", "current"), { recursive: true });
  const t = join(base, "t.jsonl");
  const cursor = (o = {}) => writeFileSync(join(d, "sprints", "current", "EXECUTE-CURSOR.md"),
    `---\npipeline: ship-execute\nsprint: sprint-001\nstage: ${o.stage ?? "wave_7_waiting"}\nsession_id: ${o.session ?? "s1"}\nstatus: ${o.status ?? "in_progress"}\nterminal: ${o.terminal ?? false}\n---\n`);
  const write = (...entries) => writeFileSync(t, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return { base, d, t, cursor, write, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}
const user = (text, extra = {}) => ({ type: "user", message: { role: "user", content: text }, ...extra });
const say = (text) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
const result = (text) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: text }] } });
const handed = (text, hookEvent = "Stop") => ({ type: "attachment", attachment: { type: "hook_additional_context", hookEvent, content: [text] } });
const shell = (command, id = "b1") => ({ id, type: "shell", status: "running", description: "a command", command });
const NOTICE = user("Another Claude session sent a message:\n<teammate-message teammate_id=\"op-final-verify\">{\"type\":\"idle_notification\"}</teammate-message>", { turnOrigin: "peer" });
const WAITING = "The job is progressing. I'm waiting for it to finish.";

test("a build that ends a turn mid-sprint with no wake-up of its own is handed back", () => {
  const f = fixture();
  try {
    f.cursor(); f.write(user("<command-name>/shipyard:ship-execute</command-name>"), say("…"), NOTICE, say(WAITING));
    const stop = (o = {}) => decideExecute(f.d, { hook_event_name: "Stop", session_id: "s1", transcript_path: f.t, last_assistant_message: WAITING, background_tasks: [], ...o });
    const helperLeftovers = [shell("agent wait job-1 > wait.out"), { id: "m1", type: "monitor", status: "running", description: "verify job completion" }, { id: "t1", type: "teammate", status: "running", description: "Final focused verify" }];

    let v = stop({ background_tasks: helperLeftovers });
    assert.equal(v.kind, "build");
    assert.match(v.reason, new RegExp(`^${BUILD_GOES_ON} It is at "wave_7_waiting"\\. Do the next thing that is ready, now\\.`));
    assert.match(v.reason, /`shipyard-data wake`, with run_in_background: true/);
    assert.match(v.reason, /a helper that has handed back will not tell you/);
    assert.match(v.reason, /cursor pause execute/);
    assert.equal(stop().kind, "build", "nothing running at all");

    assert.equal(stop({ background_tasks: [...helperLeftovers, shell("shipyard-data wake", "b9")] }), null, "its own wake-up is running");
    assert.equal(stop({ background_tasks: [shell("cd /x && shipyard-data wake --minutes 5")] }), null);
    assert.equal(stop({ background_tasks: [{ ...shell("shipyard-data wake"), status: "completed" }] }).kind, "build", "a wake-up that has ended wakes nobody");
    assert.equal(stop({ background_tasks: undefined }), null, "a CLI that does not send the list: nothing to judge by");
    assert.equal(stop({ session_id: "s2" }), null, "another session runs this sprint");
    assert.equal(stop({ agent_type: "shipyard:shipyard-disciplined-builder" }), null, "a builder's stop is not the build's");
    assert.equal(stop({ agent_id: "a1" }), null);
    assert.equal(stop({ last_assistant_message: "Two ways to do this.\n\nQuestion follows." }), null, "a card is on its way");

    for (const [o, why] of [[{ status: "paused" }, "paused: the person's turn"], [{ status: "escalated" }, "escalated"], [{ terminal: true, status: "complete" }, "finished"], [{ stage: "readiness" }, "before the builders start it may ask"], [{ stage: "preflight" }, "preflight"]]) {
      f.cursor(o); assert.equal(stop(), null, why);
    }
    f.cursor();
    rmSync(join(f.d, "sprints", "current", "EXECUTE-CURSOR.md")); assert.equal(stop(), null, "no build");
  } finally { f.cleanup(); }
});

test("the hand-back covers every turn of the build, and is never a loop", () => {
  const f = fixture();
  try {
    f.cursor();
    const stop = () => decideExecute(f.d, { hook_event_name: "Stop", session_id: "s1", transcript_path: f.t, last_assistant_message: WAITING, background_tasks: [] });
    f.write(user("<command-name>/shipyard:ship-execute</command-name>"), say("Wave 1 is dispatched."), say(WAITING));
    assert.equal(stop().kind, "build", "the first turn of a build is the person's (they typed the command) and is where it first waits");
    f.write(user("<command-name>/shipyard:ship-execute</command-name>\n<command-args>--single-tick</command-args>"), say("One stage done."));
    assert.equal(stop(), null, "one stage was asked for");
    f.write(NOTICE, say("…"), user("how far is it?"), say("Wave 7 of 7."));
    assert.equal(stop().kind, "build", "an answer to the person does not end the build: with a wake-up running there is no hand-back at all");
    f.write(user("how far is it?"), say("Wave 7 of 7."), user("<task-notification>\n<task-id>b9</task-id>\n<status>completed</status></task-notification>", { turnOrigin: "task_notification" }), say(WAITING));
    assert.equal(stop().kind, "build", "woken by a notification: unattended again");
    f.write(user("Goal check-in: «/shipyard:ship-execute» is still active", { isMeta: true }), say(WAITING));
    assert.equal(stop().kind, "build");
    f.write(NOTICE, say(WAITING), handed(`${BUILD_GOES_ON} It is at "wave_7_waiting".`), say(WAITING));
    assert.equal(stop().kind, "build", "told once: once more");
    f.write(NOTICE, say(WAITING), handed(`${BUILD_GOES_ON} …`), say(WAITING), handed(`${BUILD_GOES_ON} …`), say(WAITING));
    assert.equal(stop(), null, "told twice in this turn: it may know something this hook does not");
    f.write(NOTICE, say(WAITING), handed(`${BUILD_GOES_ON} …`), handed(`${BUILD_GOES_ON} …`), NOTICE, say(WAITING));
    assert.equal(stop().kind, "build", "a new wake starts the count again");
  } finally { f.cleanup(); }
});

test("a helper is not let go while a command it started is still running", () => {
  const f = fixture();
  try {
    f.write(user("<teammate-message teammate_id=\"team-lead\">run the verify</teammate-message>"), result("Command running in background with ID: b9lyiqpke. Output is being written to: …"), result("Monitor started (task baeleab38, expires in 30m unless the source ends first"), result("Command did not complete within its 600s timeout and was moved to the background (ID: bu93v7fz3). Output …"), say("still running"));
    const named = (o = {}) => decideHelper({ hook_event_name: "Stop", session_id: "h1", transcript_path: f.t, agent_type: "shipyard:shipyard-operational-task", last_assistant_message: "The verify job is still running. I'll read its result when it finishes.", background_tasks: [shell("agent wait job-1", "b9lyiqpke"), { id: "baeleab38", type: "monitor", status: "running", description: "verify job completion" }], ...o });

    let v = named();
    assert.equal(v.kind, "helper"); assert.equal(v.count, 2);
    assert.match(v.reason, new RegExp(`^${HELPER_WAITS} \\(a command; verify job completion\\)\\. Do not hand back yet`));
    assert.match(v.reason, /shipyard-data wake --until-file/);
    assert.match(v.reason, /Exit 75 means not yet: run the same call again/);
    assert.equal(named({ background_tasks: [] }), null, "nothing of its own is running: it may hand back");
    assert.equal(named({ background_tasks: [{ ...shell("x"), status: "completed" }] }), null);
    assert.equal(named({ background_tasks: undefined }), null);
    assert.equal(named({ agent_type: "general-purpose" }), null, "only Shipyard's own helpers");
    assert.equal(named({ agent_type: undefined }), null, "the main session is not a helper");
    assert.equal(named({ agent_type: "shipyard-code-reviewer" }).kind, "helper", "an inline install has no prefix");

    // an unnamed helper: the list is the whole session's, so only what its own transcript started counts
    const unnamed = (tasks) => decideHelper({ hook_event_name: "SubagentStop", session_id: "main", transcript_path: join(f.base, "main.jsonl"), agent_transcript_path: f.t, agent_id: "a0aea2f7a2d34cae7", agent_type: "shipyard:shipyard-operational-task", background_tasks: tasks });
    assert.equal(unnamed([shell("npm test", "other1"), { id: "a0aea2f7a2d34cae7", type: "subagent", status: "running" }]), null, "another agent's command");
    v = unnamed([shell("npm test", "other1"), shell("agent wait job-1", "bu93v7fz3")]);
    assert.equal(v.count, 1); assert.match(v.reason, /agent wait job-1|a command/);

    f.write(say("…"), handed(`${HELPER_WAITS} (x).`), say("…"), handed(`${HELPER_WAITS} (x).`, "SubagentStop"), say("…"), handed(`${HELPER_WAITS} (x).`), say("still running"));
    assert.equal(named(), null, "told three times: let it go, its return says why");
  } finally { f.cleanup(); }
});

test("the hook as it is wired: Stop for the build and a named helper, SubagentStop for an unnamed one", () => {
  const f = fixture();
  try {
    f.cursor(); f.write(NOTICE, say(WAITING));
    const go = (input) => { const r = spawnSync("node", [RUNNER, "ask-after-explain"], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: f.d } }); return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null }; };
    let r = go({ hook_event_name: "Stop", session_id: "s1", transcript_path: f.t, last_assistant_message: WAITING, background_tasks: [] });
    assert.equal(r.code, 0); assert.equal(r.out.hookSpecificOutput.hookEventName, "Stop");
    assert.match(r.out.hookSpecificOutput.additionalContext, /^Shipyard: this sprint's build is not finished\./);
    assert.match(readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8"), /"execute_stop_handed_back"/);
    // a builder that stops inside that build is never told the build's rule
    r = go({ hook_event_name: "Stop", session_id: "s1", transcript_path: f.t, agent_type: "shipyard:shipyard-disciplined-builder", last_assistant_message: "done", background_tasks: [] });
    assert.equal(r.out, null);
    f.write(result("Command running in background with ID: b1. Output …"), say("still running"));
    r = go({ hook_event_name: "SubagentStop", session_id: "s1", transcript_path: join(f.base, "none.jsonl"), agent_transcript_path: f.t, agent_id: "a1", agent_type: "shipyard:shipyard-operational-task", background_tasks: [shell("sleep 900", "b1")] });
    assert.equal(r.out.hookSpecificOutput.hookEventName, "SubagentStop");
    assert.match(r.out.hookSpecificOutput.additionalContext, /^Shipyard: a command you started is still running/);
    const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
    for (const ev of ["Stop", "SubagentStop"]) assert.match(JSON.stringify(hooks[ev]), /ask-after-explain/, `${ev} is wired`);
  } finally { f.cleanup(); }
});

test("wake: the build's timer, and a wait that ends when the thing has ended", async () => {
  const f = fixture();
  try {
    let clock = 0; const slept = []; let text = "";
    const io = { sleep: async (ms) => { slept.push(ms); clock += ms; }, now: () => clock, out: (s) => { text += s; } };
    await wake(f.d, [], io);
    assert.deepEqual(slept, [600000], "ten minutes by default, one sleep");
    assert.match(text, /^WAKE after 10 min\. Look yourself at everything this build is waiting for/);
    assert.match(text, /run this again in the background and end the turn with no message/);
    writeFileSync(join(f.d, "config.md"), "---\nexecution:\n  wake_minutes: 4\n---\n");
    clock = 0; slept.length = 0; text = ""; await wake(f.d, [], io);
    assert.deepEqual(slept, [240000], "execution.wake_minutes");

    const flag = join(f.base, "run-1.exit");
    clock = 0; slept.length = 0; text = ""; process.exitCode = 0;
    await wake(f.d, ["--until-file", flag], io);
    assert.equal(process.exitCode, STILL_RUNNING); process.exitCode = 0;
    assert.match(text, /^STILL RUNNING after 9 min: not ended yet\. Run the same command again/);
    assert.equal(slept.reduce((a, b) => a + b, 0), 540000, "a foreground call ends before the ten-minute limit of a tool call");
    clock = 0; slept.length = 0; text = "";
    await wake(f.d, ["--until-file", flag, "--minutes", "9"], { ...io, sleep: async (ms) => { slept.push(ms); clock += ms; if (slept.length === 2) writeFileSync(flag, "0\n"); } });
    assert.match(text, /^ENDED: .*run-1\.exit is there/); assert.equal(slept.length, 2); assert.ok(!process.exitCode);
    text = ""; await wake(f.d, ["--until", `node -e "process.exit(${existsSync(flag) ? 0 : 1})"`], io);
    assert.match(text, /^ENDED: the command succeeded/);

    assert.throws(() => parse(["--minutes", "0"]), /above 0, at most 120/);
    assert.throws(() => parse(["--until-file", "a", "--until", "b"]), /not both/);
    assert.throws(() => parse(["--nope"]), /unknown argument/);
    for (const c of ["shipyard-data wake", "cd /p && shipyard-data wake --minutes 5", "\"/x/bin/shipyard-data\" wake", "shipyard-data.cmd wake"]) assert.match(c, WAKE_COMMAND);
    for (const c of ["shipyard-data wake-up", "shipyard-data agents live", "echo shipyard-data awake"]) assert.doesNotMatch(c, WAKE_COMMAND);
  } finally { f.cleanup(); }
});
