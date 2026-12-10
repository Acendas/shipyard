/**
 * Shipyard in a Buzz chat: `shipyard-data buzz`, answers with --evidence, and the hooks' Buzz rules.
 * A fake `buzz` executable on PATH records each call and answers like the buzz CLI.
 * Run: node --test tests/test_buzz.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logEvent } from "../bin/_hook_lib.mjs";
import { BUZZ_POSTED, buzzContextOf, buzzState, endOf, ownerFromAuthTag, readBuzzConfig, renderEvent, unforwarded, DEFAULT_FORWARD } from "../bin/buzz.mjs";
import { buzzAuthorsOf, lastPersonTurn, run as runCardHook } from "../bin/hooks/unattended-ask.mjs";
import { decideExecute, decideHelper, decideStop, decideUnfinished } from "../bin/hooks/ask-after-explain.mjs";
import { run as runDataHook } from "../bin/hooks/auto-approve-data.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);
const SIG = "c".repeat(128);
const CHANNEL = "7f3c0d6e-0000-4000-8000-000000000000";
const THREAD = "d".repeat(64);
const hexId = (n) => n.toString(16).padStart(64, "0");

/** The fake buzz CLI: `messages send` answers {event_id, accepted}; `messages thread` prints thread.json; a `fail` file sets the exit code. */
const FAKE = `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.env.FAKE_BUZZ_DIR;
const args = process.argv.slice(2);
const stdin = args.includes("-") ? readFileSync(0, "utf8") : "";
const n = (existsSync(join(dir, "n")) ? Number(readFileSync(join(dir, "n"), "utf8")) : 0) + 1;
writeFileSync(join(dir, "n"), String(n));
appendFileSync(join(dir, "calls.jsonl"), JSON.stringify({ args, stdin }) + "\\n");
const fail = join(dir, "fail");
if (existsSync(fail)) { const code = Number(readFileSync(fail, "utf8")); rmSync(fail); process.stderr.write("relay unreachable"); process.exit(code); }
if (args.includes("send")) process.stdout.write(JSON.stringify({ event_id: (0xe000 + n).toString(16).padStart(64, "0"), accepted: true, message: "" }));
else if (args.includes("thread")) process.stdout.write(readFileSync(join(dir, "thread.json"), "utf8"));
`;

function fixture({ config = "" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "buzz-"));
  const d = join(base, "projects", "abc123abc123");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  if (config) writeFileSync(join(d, "config.md"), `---\n${config}---\n`);
  const bin = join(base, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "buzz"), FAKE);
  chmodSync(join(bin, "buzz"), 0o755);
  const env = {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    BUZZ_RELAY_URL: "wss://buzz.example.org",
    BUZZ_PRIVATE_KEY: "nsec-test",
    BUZZ_AUTH_TAG: JSON.stringify(["auth", OWNER, "", SIG]),
    FAKE_BUZZ_DIR: bin,
    CLAUDE_CODE_SESSION_ID: "s1",
    SHIPYARD_DATA: d,
  };
  const cli = (args, { input, extra = {}, timeout } = {}) => {
    const r = spawnSync("node", [CLI, ...args, "--data-dir", d], { encoding: "utf8", env: { ...env, ...extra }, input, timeout });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const calls = () => (existsSync(join(bin, "calls.jsonl")) ? readFileSync(join(bin, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const sends = () => calls().filter((c) => c.args.includes("send"));
  const events = (type) => (existsSync(join(d, ".shipyard-events.jsonl")) ? readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []).filter((e) => !type || e.type === type);
  return { base, d, bin, env, cli, calls, sends, events, fail: (code) => writeFileSync(join(bin, "fail"), String(code)), cleanup: () => rmSync(base, { recursive: true, force: true }) };
}
const bind = (f) => f.cli(["buzz", "bind", "--channel", CHANNEL, "--thread", THREAD]);

test("Buzz mode is on only under a Buzz agent, with the buzz CLI on PATH and buzz.enabled not off", () => {
  const f = fixture();
  try {
    const off = (extra) => f.cli(["buzz", "detect"], { extra }).out;
    assert.match(off({ BUZZ_RELAY_URL: "" }), /^buzz: off · BUZZ_RELAY_URL or BUZZ_PRIVATE_KEY is not set/);
    assert.match(off({ PATH: process.env.PATH }), /^buzz: off · the buzz CLI is not on PATH/);
    assert.equal(f.cli(["buzz", "detect"]).out, `buzz: on · relay wss://buzz.example.org · owner aaaa…aaaa · no thread bound\n`);
    writeFileSync(join(f.d, "config.md"), "---\nbuzz:\n  enabled: off\n---\n");
    assert.match(off({}), /^buzz: off · buzz.enabled is off in config.md/);
  } finally { f.cleanup(); }
});

test("the owner is buzz.owner, else the owner in BUZZ_AUTH_TAG (JSON or the raw form), else BUZZ_ACP_AGENT_OWNER", () => {
  assert.equal(ownerFromAuthTag(JSON.stringify(["auth", OWNER, "kind=9", SIG])), OWNER);
  assert.equal(ownerFromAuthTag(`[auth,${OWNER},,${SIG}]`), OWNER);
  assert.equal(ownerFromAuthTag("[auth,too,few]"), null);
  const f = fixture();
  try {
    const env = { BUZZ_RELAY_URL: "wss://x", BUZZ_PRIVATE_KEY: "k", PATH: f.env.PATH };
    assert.equal(buzzState({ ...env, BUZZ_ACP_AGENT_OWNER: OTHER }, readBuzzConfig(f.d)).owner, OTHER);
    assert.equal(buzzState({ ...env, BUZZ_ACP_AGENT_OWNER: OTHER, BUZZ_AUTH_TAG: `[auth,${OWNER},,${SIG}]` }, readBuzzConfig(f.d)).owner, OWNER);
    writeFileSync(join(f.d, "config.md"), `---\nbuzz:\n  owner: "${OTHER}"   # the person\n---\n`);
    assert.equal(buzzState({ ...env, BUZZ_AUTH_TAG: `[auth,${OWNER},,${SIG}]` }, readBuzzConfig(f.d)).owner, OTHER);
  } finally { f.cleanup(); }
});

test("bind checks the channel and thread, refuses outside Buzz, and the model cannot write the Buzz state files", async () => {
  const f = fixture();
  try {
    assert.equal(f.cli(["buzz", "bind", "--channel", "shipyard-poc", "--thread", THREAD]).code, 2);
    assert.equal(f.cli(["buzz", "bind", "--channel", CHANNEL, "--thread", "9ab2"]).code, 2);
    const offRun = f.cli(["buzz", "bind", "--channel", CHANNEL, "--thread", THREAD], { extra: { BUZZ_PRIVATE_KEY: "" } });
    assert.equal(offRun.code, 3);
    assert.match(offRun.err, /buzz is off/);
    const r = bind(f);
    assert.equal(r.code, 0, r.err);
    const b = JSON.parse(readFileSync(join(f.d, ".buzz-binding.json"), "utf8"));
    assert.deepEqual([b.channel, b.thread, b.owner, b.session_id], [CHANNEL, THREAD, OWNER, "s1"]);
    assert.match(f.cli(["buzz", "detect"]).out, /bound to 7f3c0d6e… thread dddddddd…/);
    const saved = process.env.SHIPYARD_DATA;
    for (const name of [".buzz-binding.json", ".buzz-forward.json"]) {
      let out = "";
      const write = process.stdout.write;
      process.env.SHIPYARD_DATA = f.d;
      process.stdout.write = (s) => { out += s; return true; };
      try { await runDataHook({ tool_name: "Write", tool_input: { file_path: join(f.d, name), content: "{}" } }, process.env); } finally {
        process.stdout.write = write;
        if (saved === undefined) delete process.env.SHIPYARD_DATA; else process.env.SHIPYARD_DATA = saved;
      }
      assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, "deny", `${name} is denied to the model`);
    }
  } finally { f.cleanup(); }
});

test("post sends text from stdin to the bound thread, and mentions the owner only when asked", () => {
  const f = fixture();
  try {
    assert.equal(f.cli(["buzz", "post", "--text", "hello"]).code, 3, "no thread bound");
    bind(f);
    assert.equal(f.cli(["buzz", "post", "--text", "Wave 1 is building"]).code, 0);
    assert.equal(f.cli(["buzz", "post", "--mention-owner", "-"], { input: "Line one\nLine two\n" }).code, 0);
    const [a, b] = f.sends();
    assert.deepEqual(a.args, ["--format", "json", "messages", "send", "--channel", CHANNEL, "--reply-to", THREAD, "--content", "-"]);
    assert.equal(a.stdin, "Wave 1 is building");
    assert.deepEqual(b.args.slice(-2), ["--mention", OWNER]);
    assert.equal(b.stdin, "Line one\nLine two");
    assert.deepEqual(f.events("buzz_posted").map((e) => e.source), ["post", "post"]);
  } finally { f.cleanup(); }
});

test("forward posts each event of the forward set once, in order, from the binding on, and mentions the owner where the settings say", () => {
  const f = fixture();
  try {
    logEvent(f.d, "pipeline_paused", { pipeline: "ship-execute", stage: "wave_1_dispatch" }); // before the binding: never posted
    bind(f);
    logEvent(f.d, "wave_integration_verified", { working_branch: "shipyard/s012" });
    logEvent(f.d, "task_dispatch_returned", { task: "P001", status: "complete" }); // not in the forward set
    logEvent(f.d, "wave_integration_failed", { working_branch: "shipyard/s012", unintegrated_branches: "shipyard/wt-s012-retry", dangling_tasks: "" });
    logEvent(f.d, "pipeline_terminal", { pipeline: "ship-execute", outcome: "escalated", reason: "probe_down" });
    logEvent(f.d, "quality_gate_result", { gate_id: "SG-1", status: "pass" });
    const r = f.cli(["buzz", "forward", "--once"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, "buzz forward: 4 posted\n");
    const s = f.sends();
    assert.deepEqual(s.map((c) => c.stdin), [
      "Wave merged into shipyard/s012 · you: no sprint is running",
      "Wave integration failed: shipyard/wt-s012-retry",
      "ship-execute finished: escalated",
      "Gate SG-1: pass",
    ]);
    assert.deepEqual(s.map((c) => c.args.includes("--mention")), [false, true, true, false]);
    assert.equal(f.cli(["buzz", "forward", "--once"]).out, "buzz forward: 0 posted\n", "nothing twice");
    logEvent(f.d, "version_released", { version: "1.4", items: 6 });
    f.cli(["buzz", "forward", "--once"]);
    assert.equal(f.sends().at(-1).stdin, "Released 1.4: 6 items");
    assert.equal(f.events("buzz_posted").length, 5);
  } finally { f.cleanup(); }
});

test("a failed post stops the run and the next run posts the same event; an input error skips the event", () => {
  const f = fixture();
  try {
    bind(f);
    logEvent(f.d, "pipeline_stuck", { stage: "wave_2_waiting", iterations: 5, reason: "re-entry-without-progress" });
    logEvent(f.d, "pipeline_paused", { pipeline: "ship-execute", stage: "wave_2_waiting" });
    f.fail(2);
    const r = f.cli(["buzz", "forward", "--once"]);
    assert.match(r.out, /^buzz forward: 0 posted · a post failed \(relay unreachable\); the next run retries it/);
    const failed = f.events("buzz_post_failed");
    assert.deepEqual([failed[0].source, failed[0].code, failed[0].permanent], ["pipeline_stuck", 2, false]);
    f.cli(["buzz", "forward", "--once"]);
    assert.deepEqual(f.sends().slice(1).map((c) => c.stdin), ["Stuck at wave_2_waiting after 5 tries: re-entry-without-progress", "ship-execute paused at wave_2_waiting · you: no sprint is running"]);
    logEvent(f.d, "pipeline_terminal", { pipeline: "ship-execute", outcome: "success" });
    logEvent(f.d, "version_released", { version: "2.0", items: 1 });
    f.fail(1);
    assert.equal(f.cli(["buzz", "forward", "--once"]).out, "buzz forward: 1 posted\n", "the input error is skipped, the next event is posted");
    assert.equal(f.events("buzz_post_failed").at(-1).permanent, true);
    assert.equal(f.sends().at(-1).stdin, "Released 2.0: 1 items");
  } finally { f.cleanup(); }
});

test("the forward position separates records in the same second", () => {
  const at = (s) => `2026-12-02T20:15:0${s}+00:00`;
  const log = [{ ts: at(1), type: "a" }, { ts: at(2), type: "b" }, { ts: at(2), type: "c" }];
  assert.deepEqual(endOf(log), { ts: at(2), n: 2 });
  assert.deepEqual(endOf([]), { ts: "", n: 0 });
  const later = [...log, { ts: at(2), type: "d" }, { ts: at(3), type: "e" }];
  const fresh = unforwarded(later, { ts: at(2), n: 2 });
  assert.deepEqual(fresh.map((x) => x.e.type), ["d", "e"]);
  assert.deepEqual(fresh.map((x) => x.pos), [{ ts: at(2), n: 3 }, { ts: at(3), n: 1 }]);
  assert.deepEqual(unforwarded(later, { ts: "", n: 0 }).map((x) => x.e.type), ["a", "b", "c", "d", "e"]);
});

test("forward --follow posts until the thread is unbound, and a second follower leaves the first one to it", async () => {
  const f = fixture();
  try {
    bind(f);
    const child = spawn("node", [CLI, "buzz", "forward", "--follow", "--interval", "1", "--data-dir", f.d], { env: f.env });
    let out = "";
    child.stdout.on("data", (b) => { out += b; });
    const ended = new Promise((r) => child.on("close", r));
    const until = async (cond) => { for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(cond()); };
    await until(() => existsSync(join(f.d, ".buzz-forward.json")) && JSON.parse(readFileSync(join(f.d, ".buzz-forward.json"), "utf8")).follower?.pid === child.pid);
    assert.match(f.cli(["buzz", "forward", "--follow"], { timeout: 10000 }).out, new RegExp(`a follower is already running \\(pid ${child.pid}\\)`));
    logEvent(f.d, "pipeline_paused", { pipeline: "ship-review", stage: "demo_user" });
    await until(() => f.sends().length === 1);
    assert.match(f.cli(["buzz", "unbind"]).out, /^unbound from thread dddddddd…/);
    await ended;
    assert.match(out, /the thread is unbound; following ends/);
    assert.equal(JSON.parse(readFileSync(join(f.d, ".buzz-forward.json"), "utf8")).follower, undefined);
    assert.equal(f.sends().length, 1);
  } finally { f.cleanup(); }
});

const QUESTION = [
  "add", "--summary", "The payment client fails on 2% of calls with HTTP 503. The code has no retry today.",
  "--question", "Which retry policy should the payment client use?",
  "--option", "Exponential backoff::3 tries, doubling the wait", "--option", "Fixed delay::5 tries, 2 s apart",
  "--checked", "src/payments/client.ts, S012 decision log", "--confidence", "medium",
];
/** A thread as `buzz messages thread` prints it: the root, the posted question and the replies. */
const thread = (f, replies) => writeFileSync(join(f.bin, "thread.json"), JSON.stringify([
  { id: THREAD, pubkey: OWNER, kind: 9, content: "@Shipyard discuss retries", created_at: 100, tags: [] },
  { id: hexId(0xe000 + 2), pubkey: "f".repeat(64), kind: 9, content: "Shipyard question Q1", created_at: 200, tags: [] },
  ...replies,
]));

test("a question goes to the thread with buzz ask, and its answer needs the reply as evidence from an allowed author", () => {
  const f = fixture();
  try {
    f.cli(["discuss-questions", "start", "--topic", "s012-retry", "--story", "S012"]);
    f.cli(["discuss-questions", ...QUESTION]);
    assert.equal(f.cli(["buzz", "ask", "Q1"]).code, 3, "no thread bound");
    bind(f); // send 1 would be the bind's nothing: the binding posts nothing
    const next = f.cli(["discuss-questions", "next"]);
    assert.match(next.out, /NEXT \(a Buzz chat[^\n]*run `shipyard-data buzz ask Q1`/);
    assert.match(next.out, /answer Q1 --choice <n> --evidence buzz:<the reply's Event ID>/);
    assert.match(next.out, /SUMMARY \(`buzz ask` posts it\)/);
    assert.doesNotMatch(next.out, /Question follows|write this in the chat/);
    f.cli(["buzz", "post", "--text", "starting"]); // event e001
    const asked = f.cli(["buzz", "ask", "Q1"]);
    assert.equal(asked.code, 0, asked.err);
    const post = f.sends().at(-1);
    assert.deepEqual(post.args.slice(-2), ["--mention", OWNER]);
    assert.equal(post.stdin, [
      "Shipyard question Q1 · s012-retry (S012)",
      "Summary: The payment client fails on 2% of calls with HTTP 503. The code has no retry today.",
      "Which retry policy should the payment client use?",
      "1. Exponential backoff (recommended) — 3 tries, doubling the wait",
      "2. Fixed delay — 5 tries, 2 s apart",
      "Reply in this thread with a number or your own words, and mention me.",
    ].join("\n"));
    const q = JSON.parse(readFileSync(join(f.d, ".discuss-questions.json"), "utf8")).topics["s012-retry"].questions[0];
    assert.deepEqual([q.status, q.asked_via, q.asked_event], ["asked", "buzz", hexId(0xe000 + 2)]);
    assert.equal(f.events("buzz_question_posted")[0].question, "Q1");

    const noEvidence = f.cli(["discuss-questions", "answer", "Q1", "--choice", "1"]);
    assert.equal(noEvidence.code, 3);
    assert.match(noEvidence.err, /posted to the Buzz thread: record the person's reply with --evidence buzz:/);
    const fromOther = hexId(0x51), early = hexId(0x52), fromOwner = hexId(0x53);
    thread(f, [
      { id: early, pubkey: OWNER, kind: 9, content: "1", created_at: 150, tags: [] },
      { id: fromOther, pubkey: OTHER, kind: 9, content: "1", created_at: 300, tags: [] },
      { id: fromOwner, pubkey: OWNER, kind: 9, content: "@Shipyard 2", created_at: 310, tags: [] },
    ]);
    assert.match(f.cli(["discuss-questions", "answer", "Q1", "--choice", "1", "--evidence", `buzz:${fromOther}`]).err, /the reply's author bbbbbbbbbbbb… may not answer \(buzz.answer_from: owner\)/);
    assert.match(f.cli(["discuss-questions", "answer", "Q1", "--choice", "1", "--evidence", `buzz:${early}`]).err, /the reply is older than the question/);
    assert.match(f.cli(["discuss-questions", "answer", "Q1", "--choice", "1", "--evidence", `buzz:${hexId(0x99)}`]).err, /is not in the thread buzz returned/);
    assert.equal(f.cli(["discuss-questions", "answer", "Q1", "--choice", "1", "--evidence", "buzz:9ab2"]).code, 2);
    const ok = f.cli(["discuss-questions", "answer", "Q1", "--choice", "2", "--evidence", `buzz:${fromOwner}`]);
    assert.equal(ok.code, 0, ok.err);
    const thr = f.calls().filter((c) => c.args.includes("thread")).at(-1);
    assert.deepEqual(thr.args, ["--format", "json", "messages", "thread", "--channel", CHANNEL, "--event", fromOwner, "--limit", "500"]);
    const a = JSON.parse(readFileSync(join(f.d, ".discuss-questions.json"), "utf8")).topics["s012-retry"].questions[0].answer;
    assert.deepEqual([a.label, a.evidence, a.author], ["Fixed delay", `buzz:${fromOwner}`, OWNER]);
    assert.equal(f.events("discuss_question_answered")[0].via, "buzz");
  } finally { f.cleanup(); }
});

test("under answer_from: allowlist an author on the agent's allowlist may answer; a question's own picture is posted with it", () => {
  const f = fixture({ config: "buzz:\n  answer_from: allowlist\n" });
  try {
    f.cli(["discuss-questions", "start", "--topic", "t"]);
    f.cli(["discuss-questions", ...QUESTION, "--show", "| Policy | Tries |\n|---|---|\n| backoff | 3 |"]);
    bind(f);
    f.cli(["buzz", "post", "--text", "starting"]);
    f.cli(["buzz", "ask", "Q1"]);
    assert.match(f.sends().at(-1).stdin, /^Summary: .*\n\n\| Policy \| Tries \|\n\|---\|---\|\n\| backoff \| 3 \|\n\nWhich retry policy/m);
    const reply = hexId(0x61);
    thread(f, [{ id: reply, pubkey: OTHER, kind: 9, content: "1", created_at: 300, tags: [] }]);
    assert.equal(f.cli(["discuss-questions", "answer", "Q1", "--choice", "1", "--evidence", `buzz:${reply}`]).code, 3, "not on the allowlist");
    const r = f.cli(["discuss-questions", "answer", "Q1", "--choice", "1", "--evidence", `buzz:${reply}`], { extra: { BUZZ_ACP_RESPOND_TO_ALLOWLIST: `${"e".repeat(64)},${OTHER}` } });
    assert.equal(r.code, 0, r.err);
  } finally { f.cleanup(); }
});

test("each forwarded event type has its own message", () => {
  const needs = () => "you: not needed until the review (3 checks)";
  const lines = [
    [{ type: "wave_integration_verified", working_branch: "main" }, "Wave merged into main · you: not needed until the review (3 checks)"],
    [{ type: "wave_integration_failed", unintegrated_branches: "", dangling_tasks: "P003:abc1234567" }, "Wave integration failed: commits not merged: P003:abc1234567"],
    [{ type: "pipeline_stuck", stage: "verify", iterations: 5, reason: "hard-ceiling" }, "Stuck at verify after 5 tries: hard-ceiling"],
    [{ type: "pipeline_paused", pipeline: "ship-execute", stage: "wave_2_dispatch" }, "ship-execute paused at wave_2_dispatch · you: not needed until the review (3 checks)"],
    [{ type: "pipeline_terminal", pipeline: "ship-review", outcome: "issues" }, "ship-review finished: issues"],
    [{ type: "quality_gate_result", gate_id: "SSG-2", status: "fail" }, "Gate SSG-2: fail"],
    [{ type: "version_released", version: "3.1", items: 9 }, "Released 3.1: 9 items"],
    [{ ts: "x", type: "task_blocked", task: "P009" }, "task_blocked: task=P009"],
  ];
  for (const [e, text] of lines) assert.equal(renderEvent(e, needs), text);
  assert.deepEqual(lines.slice(0, 7).map(([e]) => e.type), [...DEFAULT_FORWARD]);
});

const ev = (hex) => `Event ID: ${"9".repeat(64)}\nChannel: shipyard-poc (#${CHANNEL})\nKind: 9\nFrom: Someone (npub: npub1x, hex: ${hex})\nTime: 2026-12-02T20:15:00+00:00\nContent: @Shipyard 1`;
const buzzTurn = (hex, history = OWNER) => `<context>\nScope: thread\nThread root: ${THREAD}\n</context>\n<thread-context included="1" total="1" truncated="false">\n${ev(history)}\n</thread-context>\n<buzz-event type="@mention">\n${ev(hex)}\n</buzz-event>`;

test("under Buzz a turn counts as the person only when an event in it comes from an allowed author", () => {
  assert.deepEqual(buzzAuthorsOf(buzzTurn(OTHER)), [OTHER], "the thread's history is not the turn's author");
  assert.equal(buzzAuthorsOf("run the sprint"), null);
  const user = (text) => ({ type: "user", message: { role: "user", content: text } });
  const entries = [user("<command-name>/shipyard:ship-discuss</command-name>"), user(buzzTurn(OWNER)), user(buzzTurn(OTHER))];
  const owner = new Set([OWNER]);
  assert.equal(lastPersonTurn(entries, 0, owner), 1, "another author's message is not the person");
  assert.equal(lastPersonTurn(entries, 0, new Set([OWNER, OTHER])), 2);
  assert.equal(lastPersonTurn(entries, 0, null), 2, "outside Buzz every typed turn is the person");
  assert.equal(lastPersonTurn([...entries, user("typed in the terminal")], 0, owner), 3, "a turn with no Buzz event keeps today's rule");
});

test("a question posted to the thread ends the turn: no hand-back for a card or for an unfinished discussion", () => {
  const f = fixture();
  try {
    const t = join(f.base, "t.jsonl");
    const END = "Posted Q1 to the thread.\n\nQuestion follows.";
    writeFileSync(t, [{ type: "user", message: { role: "user", content: "<command-name>/shipyard:ship-discuss</command-name>" } }, { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: END }] } }].map((e) => JSON.stringify(e)).join("\n") + "\n");
    writeFileSync(join(f.d, ".active-discuss.json"), JSON.stringify({ skill: "ship-discuss", session_id: "s1", cleared: null, started: new Date().toISOString() }));
    writeFileSync(join(f.d, "sources.json"), JSON.stringify({ decided_at: "2026-11-16T00:00:00Z", sources: [] }));
    const questions = (q) => writeFileSync(join(f.d, ".discuss-questions.json"), JSON.stringify({ version: 2, current: "t", topics: { t: { topic: "t", research: { state: "none" }, questions: [{ id: "Q1", status: "asked", question: "Which retry policy?", ...q }], assumptions: [] } } }));
    const input = (last) => ({ hook_event_name: "Stop", session_id: "s1", transcript_path: t, last_assistant_message: last });
    questions({});
    assert.equal(decideStop(input(END), f.d)?.kind, "rewrite", "a card is still expected");
    assert.equal(decideUnfinished(f.d, input("Posted.")).kind, "unfinished");
    questions({ asked_via: "buzz", asked_event: hexId(1) });
    assert.equal(decideStop(input(END), f.d), null);
    assert.equal(decideUnfinished(f.d, input("Posted.")), null);
  } finally { f.cleanup(); }
});

test("a running forwarder neither holds a helper back nor counts as the build's wake-up", () => {
  const forwarder = { id: "b1", type: "shell", status: "running", command: "shipyard-data buzz forward --follow" };
  assert.equal(decideHelper({ agent_type: "shipyard:shipyard-disciplined-builder", background_tasks: [forwarder] }), null);
  assert.equal(decideHelper({ agent_type: "shipyard:shipyard-disciplined-builder", background_tasks: [forwarder, { id: "b2", type: "shell", status: "running", command: "npm test" }] }).kind, "helper");
  const f = fixture();
  try {
    mkdirSync(join(f.d, "sprints", "current"), { recursive: true });
    writeFileSync(join(f.d, "sprints", "current", "EXECUTE-CURSOR.md"), "---\nstatus: in_progress\nstage: wave_1_waiting\nsession_id: s1\nterminal: false\n---\n");
    const t = join(f.base, "t.jsonl");
    writeFileSync(t, JSON.stringify({ type: "user", message: { role: "user", content: "<command-name>/shipyard:ship-execute</command-name>" } }) + "\n");
    const stop = (tasks) => decideExecute(f.d, { hook_event_name: "Stop", session_id: "s1", transcript_path: t, last_assistant_message: "", background_tasks: tasks });
    assert.equal(stop([forwarder])?.kind, "build");
    assert.equal(stop([forwarder, { id: "w", type: "shell", status: "running", command: "shipyard-data wake" }]), null);
  } finally { f.cleanup(); }
});

// ─── Questions from every command: the card hook posts a card asked in a Buzz turn ───

const THREAD2 = "e".repeat(64);
const context = (thread, { root = true } = {}) => `<context>\nScope: ${root ? "thread" : "channel"}\nChannel: shipyard-poc (#${CHANNEL})\n${root ? `Thread root: ${thread}` : `IMPORTANT: This is a new top-level message. For ordinary replies in this turn, use \`--reply-to ${thread}\` on \`buzz messages send\`.`}\n</context>\n<buzz-event type="@mention">\n${ev(OWNER)}\n</buzz-event>`;
const EXPLAIN = "Two sprint lengths fit the nine steps. One week keeps the review close, so I recommend it.\n\n| Length | Steps |\n|---|---|\n| One week | 5 |\n| Two weeks | 9 |\n\nQuestion follows.";
const CARD = { question: "Which sprint length?", header: "Length", multiSelect: false, options: [{ label: "One week (Recommended)", description: "5 steps fit" }, { label: "Two weeks", description: "all 9 steps fit" }] };
const user = (text) => ({ type: "user", message: { role: "user", content: text } });
const say = (text) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });
/** Run the card hook on a transcript; returns its answer, or null when it let the card through silently. */
async function askCard(f, entries, card = CARD) {
  const t = join(f.base, "t.jsonl");
  writeFileSync(t, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  let out = "";
  const write = process.stdout.write;
  process.stdout.write = (c) => { out += c; return true; };
  try { await runCardHook({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [card] }, transcript_path: t, session_id: "s1" }, f.env); } finally { process.stdout.write = write; }
  return out ? JSON.parse(out).hookSpecificOutput : null;
}

test("a turn's <context> names its channel and thread, from Thread root: or from the --reply-to instruction", () => {
  assert.deepEqual(buzzContextOf(context(THREAD)), { channel: CHANNEL, thread: THREAD });
  assert.deepEqual(buzzContextOf(context(THREAD2, { root: false })), { channel: CHANNEL, thread: THREAD2 });
  assert.deepEqual(buzzContextOf(`<context>\nChannel: ${CHANNEL}\nThread root: ${THREAD}\n</context>`), { channel: CHANNEL, thread: THREAD });
  assert.equal(buzzContextOf("<context>\nScope: channel\n</context>"), null);
  assert.equal(buzzContextOf("run the sprint"), null);
});

test("in a Buzz turn any command's card is posted to the turn's thread with its explanation, and refused so the turn ends", async () => {
  const f = fixture();
  try {
    bind(f); // an earlier command's thread: the card goes to the turn's own thread, which becomes the binding
    const v = await askCard(f, [user("<command-name>/shipyard:ship-sprint</command-name>"), user(context(THREAD2, { root: false })), say(EXPLAIN)]);
    assert.equal(v.permissionDecision, "deny");
    assert.match(v.permissionDecisionReason, new RegExp(`^${BUZZ_POSTED} \\(0+e001\\), with its explanation above it: the person answers there, not on a card\\. End your turn now with no message\\. Their reply arrives as the next turn\\. Then carry on with their answer\\.$`));
    const [post] = f.sends();
    assert.deepEqual(post.args, ["--format", "json", "messages", "send", "--channel", CHANNEL, "--reply-to", THREAD2, "--content", "-", "--mention", OWNER]);
    assert.equal(post.stdin, [
      "Two sprint lengths fit the nine steps. One week keeps the review close, so I recommend it.", "", "| Length | Steps |", "|---|---|", "| One week | 5 |", "| Two weeks | 9 |",
      "", "Which sprint length?", "1. One week (Recommended) — 5 steps fit", "2. Two weeks — all 9 steps fit", "Reply in this thread with a number or your own words, and mention me.",
    ].join("\n"));
    assert.equal(JSON.parse(readFileSync(join(f.d, ".buzz-binding.json"), "utf8")).thread, THREAD2);
    assert.deepEqual(f.events("buzz_bound").map((e) => e.by), ["bind", "card"]);
    assert.equal(f.events("buzz_question_posted")[0].question, "");
  } finally { f.cleanup(); }
});

test("a card of the question list asked in a Buzz turn is posted as buzz ask posts it, and its answer then needs evidence", async () => {
  const f = fixture();
  try {
    f.cli(["discuss-questions", "start", "--topic", "s012-retry"]);
    f.cli(["discuss-questions", ...QUESTION]);
    f.cli(["discuss-questions", "next"]);
    writeFileSync(join(f.d, ".active-discuss.json"), JSON.stringify({ skill: "ship-discuss", session_id: "s1", cleared: null, started: new Date().toISOString() }));
    const card = { question: "Which retry policy should the payment client use?", header: "Retry", multiSelect: false, options: [{ label: "Exponential backoff (Recommended)", description: "3 tries, doubling the wait" }, { label: "Fixed delay", description: "5 tries, 2 s apart" }] };
    const v = await askCard(f, [user("<command-name>/shipyard:ship-discuss</command-name>"), user(context(THREAD)), say(EXPLAIN)], card);
    assert.match(v.permissionDecisionReason, /Record it: shipyard-data discuss-questions answer Q1 --choice <n> --evidence buzz:<the reply's Event ID>/);
    assert.match(f.sends()[0].stdin, /^Shipyard question Q1 · s012-retry\nSummary: The payment client fails/);
    const q = JSON.parse(readFileSync(join(f.d, ".discuss-questions.json"), "utf8")).topics["s012-retry"].questions[0];
    assert.deepEqual([q.asked_via, q.asked_event], ["buzz", hexId(0xe001)]);
    assert.equal(f.cli(["discuss-questions", "answer", "Q1", "--choice", "1"]).code, 3);
  } finally { f.cleanup(); }
});

test("outside a Buzz turn the card goes through, and a failed post refuses the card with the error", async () => {
  const f = fixture();
  try {
    assert.equal(await askCard(f, [user(context(THREAD)), user("I am at the Mac now: which length?"), say(EXPLAIN)]), null, "a turn typed in the terminal after the Buzz turn");
    assert.equal(f.sends().length, 0);
    f.fail(2);
    const v = await askCard(f, [user(context(THREAD)), say(EXPLAIN)]);
    assert.equal(v.permissionDecision, "deny");
    assert.match(v.permissionDecisionReason, /^Shipyard: this question could not be posted to the Buzz chat thread \(relay unreachable\)/);
    assert.equal(f.events("buzz_post_failed")[0].source, "card");
  } finally { f.cleanup(); }
});

test("after a card is posted to the thread no stop hook hands the turn back", () => {
  const f = fixture();
  try {
    const t = join(f.base, "t.jsonl");
    const write = (...e) => writeFileSync(t, e.map((x) => JSON.stringify(x)).join("\n") + "\n");
    const card = { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "AskUserQuestion", input: { questions: [CARD] } }] } };
    const posted = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", is_error: true, content: `${BUZZ_POSTED} (${hexId(0xe001)}), with its explanation above it.` }] } };
    const input = (last, extra = {}) => ({ hook_event_name: "Stop", session_id: "s1", transcript_path: t, last_assistant_message: last, ...extra });
    writeFileSync(join(f.d, ".active-discuss.json"), JSON.stringify({ skill: "ship-discuss", session_id: "s1", cleared: null, started: new Date().toISOString() }));
    writeFileSync(join(f.d, "sources.json"), JSON.stringify({ decided_at: "2026-11-16T00:00:00Z", sources: [] }));
    const discuss = [user("<command-name>/shipyard:ship-discuss</command-name>"), user(context(THREAD)), say(EXPLAIN), card];
    write(...discuss);
    assert.equal(decideUnfinished(f.d, input("")).kind, "unfinished", "a refused card that was not posted");
    assert.ok(decideStop(input("Question follows."), f.d), "the marker alone after a held card");
    write(...discuss, posted);
    assert.equal(decideUnfinished(f.d, input("")), null);
    assert.equal(decideStop(input("Question follows."), f.d), null);

    rmSync(join(f.d, ".active-discuss.json"));
    mkdirSync(join(f.d, "sprints", "current"), { recursive: true });
    writeFileSync(join(f.d, "sprints", "current", "EXECUTE-CURSOR.md"), "---\nstatus: in_progress\nstage: wave_1_waiting\nsession_id: s1\nterminal: false\n---\n");
    const execute = [user("<command-name>/shipyard:ship-execute</command-name>"), user(context(THREAD)), card];
    write(...execute);
    assert.equal(decideExecute(f.d, input("", { background_tasks: [] }))?.kind, "build");
    write(...execute, posted);
    assert.equal(decideExecute(f.d, input("", { background_tasks: [] })), null);
  } finally { f.cleanup(); }
});
