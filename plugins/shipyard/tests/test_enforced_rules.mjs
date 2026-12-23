/** 4.7.1: three rules that were prose and are now enforced — overlap, no mid-execute questions, a builder claims its own step. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decide, decideShape, shapeProblems, ASK_LIMITS, HELD_BUILD, heldAskPending } from "../bin/hooks/unattended-ask.mjs";
import { decideExecute } from "../bin/hooks/ask-after-explain.mjs";
import { evaluateExecuteTerminal } from "../bin/terminal-gate.mjs";
import { encodePng } from "../bin/ui-adapters/image.mjs";
import { record as ledgerRecord, wrongBuilderModel } from "../bin/hooks/agent-ledger.mjs";
import { liveAgents, readEvents } from "../bin/terminal-gate.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

function project(config = "") {
  const root = mkdtempSync(join(tmpdir(), "enf-"));
  const repo = join(root, "repo"); const data = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(data, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  g("init", "-q", "-b", "main"); writeFileSync(join(repo, "a.txt"), "a\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: "S1" };
  delete env.SHIPYARD_DATA; delete env.CLAUDE_PID;
  const run = (args, extra = {}) => { const r = spawnSync("node", [CLI, ...args], { cwd: repo, env: { ...env, ...extra }, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  assert.equal(run(["onboarding", "bootstrap"]).code, 0);
  const dataDir = run([]).out.trim();
  if (config) { const p = join(dataDir, "config.md"); writeFileSync(p, readFileSync(p, "utf8").replace(/^execution:\n/m, `execution:\n${config}`)); }
  for (const sub of ["spec/stories", "spec/steps"]) mkdirSync(join(dataDir, sub), { recursive: true });
  writeFileSync(join(dataDir, "spec/stories/S001-x.md"), "---\nid: S001\ntitle: \"x\"\ntype: feature\nstatus: in-progress\nstory_points: 1\nsteps: []\n---\n");
  for (const id of ["P001", "P002"]) writeFileSync(join(dataDir, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntitle: "x"\ntype: step\nkind: feature\nstory: S001\nstatus: approved\neffort: S\ndependencies: []\n---\n`);
  assert.equal(run(["init-sprint", "sprint-001"]).code, 0);
  assert.equal(run(["sprint", "set", "stories", "S001"]).code, 0);
  const sp = join(dataDir, "sprints", "current", "SPRINT.md");
  writeFileSync(sp, readFileSync(sp, "utf8").replace(/\n## Waves[\s\S]*$/, "") + "\n## Waves\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n");
  assert.equal(run(["sprint", "set", "execution_mode", "task"]).code, 0);
  assert.equal(run(["sprint", "set", "status", "in-progress"]).code, 0);
  const adv = (stage, ...extra) => run(["cursor", "advance", "execute", stage, "sprint=sprint-001", ...extra]);
  return { root, repo, dataDir, run, adv, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const toBoundary = (p) => { for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch", "wave_1_boundary"]) assert.equal(p.adv(st).code, 0, st); };

test("overlap is a CLI gate: wave 1's build is refused until wave 2 is dispatched; then the retreat edge and the gate → waiting edge work", () => {
  const p = project();
  try {
    toBoundary(p);
    let r = p.adv("wave_1_build");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err + r.out, /dispatch wave 2 first/);
    assert.match(r.err + r.out, /wave_2_dispatch/);
    assert.equal(p.adv("wave_2_dispatch", "wave_number=2").code, 0);
    assert.equal(p.adv("wave_1_build", "wave_number=1").code, 0, "the trailing lane of wave 1 now runs beside wave 2");
    for (const st of ["wave_1_refactor", "wave_1_tests", "wave_1_verify", "wave_1_gate"]) assert.equal(p.adv(st).code, 0, st);
    assert.equal(p.adv("wave_2_waiting", "wave_number=2").code, 0);
  } finally { p.cleanup(); }
});

test("overlap gate exemptions: the last wave, overlap_waves: false, and in-place (isolation none) work", () => {
  const off = project("  overlap_waves: false\n");
  try { toBoundary(off); assert.equal(off.adv("wave_1_build").code, 0); } finally { off.cleanup(); }
  const solo = project("  isolation: none\n");
  try { toBoundary(solo); assert.equal(solo.adv("wave_1_build").code, 0, "sequential in-place work cannot overlap"); } finally { solo.cleanup(); }
  const last = project();
  try {
    const sp = join(last.dataDir, "sprints", "current", "SPRINT.md");
    writeFileSync(sp, readFileSync(sp, "utf8").replace(/\n### Wave 2\n- P002\n/, "\n"));
    toBoundary(last);
    assert.equal(last.adv("wave_1_build").code, 0, "no next wave to dispatch");
  } finally { last.cleanup(); }
});

test("park gate: an unattended sprint build cannot stop for the owner before its ladder ran", () => {
  const p = project();
  try {
    const park = (reason = "owner_choice") => p.run(["cursor", "escalate", "execute", `reason=${reason}`]);
    const emit = (...kv) => assert.equal(p.run(["events", "emit", ...kv]).code, 0);
    for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch", "wave_1_waiting"]) assert.equal(p.adv(st).code, 0);
    let r = park();
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /the decision ladder has not run/);
    assert.match(r.err, /run the think-tier consult/);
    assert.match(r.err, /story-review decide/);
    assert.equal(readEvents(p.dataDir, 500).filter((e) => e.type === "park_refused").length, 1);
    assert.match(readFileSync(join(p.dataDir, "sprints", "current", "EXECUTE-CURSOR.md"), "utf8"), /status: in_progress/, "nothing was changed");
    // a consult from before the build's last decision is about something else
    emit("escalation_consult_dispatched", "pipeline=ship-execute", "subject=P001");
    emit("escalation_consult_returned", "pipeline=ship-execute", "subject=P001", "confidence=high");
    emit("execute_decision", "stage=wave_1_waiting", "subject=P001", "source=consult", "decision=redispatch");
    assert.equal(park().code, 3);
    // the note a session writes when it parks does not open the gate
    emit("execute_decision", "stage=wave_1_waiting", "subject=P002", "source=parked", "decision=stopped for the owner");
    assert.equal(park().code, 3);
    emit("quick_decision", "stage=wave_1_waiting", "subject=P002", "decided=false", "confidence=medium");
    assert.match(park().err, /run the think-tier consult/, "a quick decision alone is not the last rung while a consult can run");
    assert.equal(park("hard_ceiling_stage_wave_1_waiting").code, 3 - 3, "a park the CLI itself asks for is never held");
  } finally { rmSync(p.root, { recursive: true, force: true }); }
});

test("park gate: a consult that came back opens it; so does a quick decision when no consult can run; other modes are free", () => {
  let p = project();
  try {
    const emit = (...kv) => assert.equal(p.run(["events", "emit", ...kv]).code, 0);
    for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch"]) assert.equal(p.adv(st).code, 0);
    emit("escalation_consult_dispatched", "pipeline=ship-execute", "subject=P002");
    assert.equal(p.run(["cursor", "escalate", "execute", "reason=blocked_step"]).code, 3, "dispatched and not back yet");
    emit("escalation_consult_returned", "pipeline=ship-execute", "subject=P002", "confidence=high");
    assert.equal(p.run(["cursor", "escalate", "execute", "reason=blocked_step"]).code, 0, "the consult ran: what it recommends, a park included, is the decision");
  } finally { rmSync(p.root, { recursive: true, force: true }); }
  p = project();
  try {
    { const c = join(p.dataDir, "config.md"); const t = readFileSync(c, "utf8"); writeFileSync(c, /^escalation:\n/m.test(t) ? t.replace(/^escalation:\n/m, "escalation:\n  enabled: false\n") : t.replace(/\n---\s*$/, "\nescalation:\n  enabled: false\n---\n")); }
    for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch"]) assert.equal(p.adv(st).code, 0);
    const r = p.run(["cursor", "escalate", "execute", "reason=blocked_step"]);
    assert.equal(r.code, 3); assert.match(r.err, /no consult can run/);
    assert.equal(p.run(["events", "emit", "quick_decision", "stage=wave_1_dispatch", "subject=P002", "decided=false"]).code, 0);
    assert.equal(p.run(["cursor", "escalate", "execute", "reason=blocked_step"]).code, 0);
  } finally { rmSync(p.root, { recursive: true, force: true }); }
  p = project("  unattended: false\n");
  try {
    for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch"]) assert.equal(p.adv(st).code, 0);
    assert.equal(p.run(["cursor", "escalate", "execute", "reason=blocked_step"]).code, 0, "an attended build parks as before");
  } finally { rmSync(p.root, { recursive: true, force: true }); }
  p = project();
  try {
    for (const st of ["preflight", "salvage", "load", "readiness"]) assert.equal(p.adv(st).code, 0);
    assert.equal(p.run(["cursor", "escalate", "execute", "reason=readiness_failed"]).code, 0, "before the builders start a park is free");
  } finally { rmSync(p.root, { recursive: true, force: true }); }
});

test("park gate, by event log: the record is per subject; rule stops are free by exact word; every documented way to the park works", async () => {
  const { parkNeedsLadder } = await import("../bin/cursor-cli.mjs");
  const p = project();
  try {
    const prior = { fm: { status: "in_progress", stage: "sprint_full_tests", sprint: "sprint-001" } };
    const tick = { type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_1_dispatch" };
    const next = { type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_2_dispatch" };
    const D = (s) => ({ type: "escalation_consult_dispatched", subject: s }), back = (s, confidence) => ({ type: "escalation_consult_returned", subject: s, confidence });
    const failed = (s) => ({ type: "escalation_consult_failed", subject: s, reason: "recommendation_failed" });
    const dec = (source, subject) => ({ type: "execute_decision", source, subject });
    const gate = (reason, evs, subject = "") => parkNeedsLadder(p.dataDir, "ship-execute", prior, reason, [tick, ...evs], subject);
    mkdirSync(join(p.dataDir, "sprints", "current"), { recursive: true });
    writeFileSync(join(p.dataDir, "sprints", "current", ".story-reviews.json"), JSON.stringify({ stories: { S001: { rounds: [{ round: 1, at: new Date().toISOString(), findings_list: [{ summary: "where reading resumes", kind: "choice", finding_class: "choice" }, { summary: "off by one", kind: "defect", finding_class: "defect" }] }] } } }));
    for (const r of ["milestone_red", "milestone_build_red", "milestone_unmapped", "tree_unreadable", "user_flow_probe_missing", "user_flow_probe_failed", "risk_cap_reached", "hard_ceiling_stage_sprint_full_tests"]) assert.equal(gate(r, [dec("rule", "x")]), null, r);
    for (const r of ["stale_question_for_owner", "presumed_dead_builder", "milestone_red_owner_choice", "hard_ceiling_stage_wave_1_build", "session_budget"]) assert.ok(gate(r, []), r);
    // the documented ways through
    assert.equal(gate("blocked_step", [D("P1"), back("P1", "low"), dec("consult", "P1")]), null, "a low consult, its own record, then the park");
    assert.equal(gate("blocked_step", [D("P1"), back("P1", "high"), dec("consult", "P1"), failed("P1")]), null, "applied, logged, and the recommendation failed");
    assert.equal(gate("blocked_step", [D("P1"), failed("P1")]), null, "the consult itself died");
    assert.equal(gate("blocked_step", [D("P1"), dec("rule", "patch_budget"), back("P1", "low")]), null, "another subject's decision does not use it up");
    assert.equal(gate("blocked_step", [D("P1"), D("P2"), back("P1", "high"), dec("consult", "P1"), back("P2", "low")]), null, "two consults out");
    // not a way through
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "high"), dec("consult", "P1")]), "a sure consult was applied");
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "high"), dec("consult")]), "also when its decision names no subject");
    assert.match(gate("blocked_step", [D("P1")]), /has not come back/);
    assert.ok(gate("blocked_step", [{ type: "escalation_consult_failed", subject: "P1" }]), "a failure with nothing tried before it");
    assert.ok(gate("blocked_step", [{ type: "quick_decision", subject: "P1", decided: false }, failed("P1")]), "an undecided quick decision plus a typed failure, with consults to spare");
    assert.ok(gate("owner_choice", [D("S001-r1-1"), back("S001-r1-1", "low"), { type: "story_decided", story: "S001", findings: ["S001-r1-1"] }, next]), "a choice's consult was used by its decision");
    assert.ok(gate("owner_choice", [D("S001-r1-1"), back("S001-r1-1", "low"), dec("consult", "S001")]), "a choice's consult opens no park, with or without its decision");
    assert.ok(gate("owner_choice", [D("P1"), back("P1", "low"), next]), "an old record does not carry an unnamed park past a stage change");
    assert.equal(gate("blocked_step", [D("P1"), back("P1", "low"), next], "P1"), null, "named, it does");
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "low")], "P2"), "another subject's consult");
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "low"), { type: "pipeline_terminal", pipeline: "ship-execute", outcome: "escalated" }]), "a park that was taken used it");
    // third review: a finding id is parked like a step unless it is a choice; a choice is refused with its own way out
    assert.equal(gate("fix_blocked", [D("S001-r1-2"), back("S001-r1-2", "low")], "S001-r1-2"), null, "a defect finding with a low consult");
    assert.match(gate("owner_choice", [D("S001-r1-1"), back("S001-r1-1", "low")], "S001-r1-1"), /a choice is never parked: record it with `shipyard-data story-review decide`/);
    assert.doesNotMatch(gate("owner_choice", [D("S001-r1-1"), back("S001-r1-1", "low")], "S001-r1-1"), /this park is accepted/);
    // deciding a choice uses up the choice's consult only
    const decided = { type: "story_decided", story: "S001", findings: ["S001-r1-1"] }, own = { type: "execute_decision", stage: "story_review", source: "consult", subject: "S001" };
    assert.equal(gate("blocked_story", [D("S001"), back("S001", "low"), decided, own], "S001"), null, "the story's own low consult survives a decided choice");
    assert.equal(gate("blocked_step", [D("P5"), back("P5", "high"), D("S001-r1-1"), back("S001-r1-1", "high"), decided, own, failed("P5")], "P5"), null, "and so does another step's");
    assert.equal(gate("blocked_step", [D("P1"), back("P1", "high"), { type: "execute_decision", source: "parked", subject: "P1", decision: "park P1: the fixture cannot be built here" }], "P1"), null, "the consult said to park, logged as parked");
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "high"), { type: "execute_decision", source: "consult", subject: "P1", decision: "Parked records are skipped, not imported" }], "P1"), "a decision's wording opens nothing");
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "high"), { type: "execute_decision", stage: "story_review", source: "consult", subject: "P1" }], "P1"), "nor does a stage word on a step's line");
    assert.ok(gate("blocked_step", [D("P001"), back("P001", "high"), { type: "execute_decision", stage: "story_review", source: "consult", subject: "P001" }], "P001"), "also for a real step id");
    assert.ok(gate("blocked_step", [D("P001"), { type: "task_dispatch_returned", task_id: "P001", status: "complete" }, back("P001", "low")], "P001"), "a consult still out when its step came back built opens nothing");
    // a low consult is not a standing permit
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "low")], "P1,P2"), "one consult does not park two steps");
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "low"), { type: "task_dispatch_returned", task: "P1", status: "complete" }, next], "P1"), "the step was built since");
    assert.match(gate("blocked_step", [D("P1"), back("P1", "low"), D("P1")], "P1"), /has not come back/);
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "low"), { type: "quick_decision", subject: "P1", decided: true, choice: "A" }], "P1"), "a quick decision decided since");
    assert.equal(gate("blocked_step", [D("P1"), back("P1", "low"), { type: "pipeline_terminal", pipeline: "ship-execute", outcome: "escalated", reason: "milestone_red" }], "P1"), null, "a rule stop used no consult");
    assert.equal(gate("blocked_story", [D("S001"), back("S001", "low"), { type: "execute_decision", stage: "wave_2_boundary", source: "rule", subject: "S001", decision: "2 findings → patch step P009" }], "S001"), null, "a disposition line about the story does not take a low consult's park");
    // a park clears what it used, nothing else; a no-op clears nothing
    const term = (outcome, subject) => ({ type: "pipeline_terminal", pipeline: "ship-execute", outcome, ...(subject ? { subject } : {}) });
    assert.equal(gate("blocked_step", [D("P1"), back("P1", "low"), term("noop")], "P1"), null, "a no-op tick");
    assert.equal(gate("blocked_step", [D("P1"), back("P1", "low"), term("escalated", "P2")], "P1"), null, "another step was parked");
    assert.ok(gate("blocked_step", [D("P1"), back("P1", "low"), term("escalated", "P1")], "P1"), "its own park used it");
    assert.equal(gate("blocked_step", [D("P1"), term("escalated"), back("P1", "low")], "P1"), null, "a consult still out when something else was parked");
    assert.equal(gate("blocked_step", [D("P1,P2"), back("P1,P2", "low")], "P1,P2"), null, "a park of two steps the consult named");
    const q = { type: "quick_decision", subject: "P1", decided: true, choice: "A" };
    assert.match(gate("blocked_step", [q, dec("quick", "P1")]), /already chose "A": apply it/);
    assert.equal(gate("blocked_step", [q, dec("quick", "P1"), failed("P1")]), null);
    assert.ok(gate("blocked_step", Array.from({ length: 6000 }, () => ({ type: "command_run" }))), "a long sprint: read from the sprint's events, not a tail");
  } finally { rmSync(p.root, { recursive: true, force: true }); }
});

test("unattended hook: this session's question is denied past readiness; other sessions, early stages, a paused cursor and unattended:false are allowed", () => {
  const p = project();
  try {
    const ask = (session = "S1") => decide(p.dataDir, { tool_name: "AskUserQuestion", session_id: session });
    assert.equal(ask(), null, "no cursor yet");
    for (const st of ["preflight", "salvage", "load", "readiness"]) { assert.equal(p.adv(st).code, 0); assert.equal(ask(), null, `${st}: a start-of-sprint ask is allowed`); }
    assert.equal(p.adv("wave_1_dispatch").code, 0);
    const d = ask();
    assert.ok(d && d.reason === HELD_BUILD && /unattended/.test(d.context) && /cursor escalate execute/.test(d.context) && /execute_decision/.test(d.context) && /--story <S###>/.test(d.context), JSON.stringify(d));
    assert.doesNotMatch(d.reason, /shipyard-data|--|cursor |escalat|`/, "the line the person sees holds no steps");
    assert.equal(ask("OTHER"), null, "a /ship-discuss in another session is not this sprint's question");
    assert.equal(decide(p.dataDir, { tool_name: "Bash", session_id: "S1" }), null);
    assert.equal(p.run(["cursor", "pause", "execute", "--note", "owner must choose the palette"]).code, 0);
    const held = ask();
    assert.ok(held && held.paused && held.reason === HELD_BUILD, "a build that paused itself to ask is held until the ladder ran: " + JSON.stringify(held));
    assert.doesNotMatch(held.reason, /shipyard-data|--|cursor |`/, "the line the person sees holds no steps");
    assert.match(held.context, /decide --question/);
    assert.match(held.context, /--story <S###>/);
    assert.match(held.context, /cursor resume execute/);
    assert.equal(ask("OTHER"), null, "another session may ask");
    const emit = (...kv) => assert.equal(p.run(["events", "emit", ...kv]).code, 0);
    assert.equal(heldAskPending(p.dataDir, "S1"), null, "no card was held through the hook yet");
    emit("quick_decision", "stage=wave_1_dispatch", "subject=S001", "decided=false", "confidence=medium");
    assert.match(ask().context, /did not settle it: run the think-tier consult/);
    emit("escalation_consult_returned", "pipeline=ship-execute", "subject=S001", "confidence=low");
    assert.ok(ask().paused, "a returned consult nobody dispatched is not a consult");
    emit("escalation_consult_dispatched", "pipeline=ship-execute", "subject=S001");
    emit("escalation_consult_returned", "pipeline=ship-execute", "subject=S001", "confidence=high");
    assert.match(ask().context, /its recommendation is the decision/);
    emit("escalation_consult_failed", "pipeline=ship-execute", "subject=S001", "reason=gate_conflict");
    assert.deepEqual(ask(), { pass: true, stage: "wave_1_dispatch" }, "a recommendation that could not be applied may be asked");
    assert.equal(p.run(["cursor", "resume", "execute"]).code, 0);
    assert.ok(ask() && !ask().paused, "running again: no question");
    assert.equal(p.run(["cursor", "pause", "execute", "--note", "second question"]).code, 0);
    assert.ok(ask().paused, "the earlier consult does not cover a pause after the build resumed");
    emit("escalation_consult_dispatched", "pipeline=ship-execute", "subject=S001");
    emit("escalation_consult_returned", "pipeline=ship-execute", "subject=S001", "confidence=LOW ");
    assert.deepEqual(ask(), { pass: true, stage: "wave_1_dispatch" }, "a consult that could not decide may be asked; the word is read trimmed, any case");
    // a pass is spent only when the card is really shown: a card another rule sends back keeps its ladder record
    const hook = (input) => spawnSync("node", ["-e", "import('" + join(ROOT, "bin", "hooks", "unattended-ask.mjs").replace(/\\/g, "/") + "').then(m => m.run(JSON.parse(process.argv[1]), { SHIPYARD_DATA: process.argv[2] }))", JSON.stringify(input), p.dataDir], { encoding: "utf8" });
    const two = hook({ tool_name: "AskUserQuestion", session_id: "S1", tool_input: { questions: [{ question: "A?", header: "a", options: [{ label: "x", description: "" }, { label: "y", description: "" }] }, { question: "B?", header: "b", options: [{ label: "x", description: "" }, { label: "y", description: "" }] }] } });
    assert.match(two.stdout, /"permissionDecision":"deny"/, two.stdout + two.stderr);
    assert.doesNotMatch(two.stdout, /decides this itself/, "sent back by the shape rule, not by this one");
    assert.doesNotMatch(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /execute_ask_passed/, "the pass was not spent on a card that was not shown");
    assert.deepEqual(ask(), { pass: true, stage: "wave_1_dispatch" }, "the corrected card finds the same record");
    assert.equal(p.run(["events", "emit", "execute_ask_passed", "stage=x"]).code !== 0, true, "the pass cannot be written by hand");
    assert.equal(p.run(["events", "emit", "pipeline_paused", "pipeline=ship-execute", "by=budget"]).code !== 0, true, "nor a pause");
    // someone else paused it: the owner's own stop is not this build asking
    assert.equal(p.run(["cursor", "resume", "execute"]).code, 0);
    assert.equal(p.run(["cursor", "pause", "execute", "--note", "owner: stop, I need the machine"], { CLAUDE_CODE_SESSION_ID: "OWNER" }).code, 0);
    assert.equal(ask(), null, "a pause from another session is left alone");
    assert.equal(p.run(["cursor", "resume", "execute"], { CLAUDE_CODE_SESSION_ID: "S1" }).code, 0);
    assert.equal(p.run(["cursor", "pause", "execute", "--note", "third question"]).code, 0);
    assert.ok(ask().paused);
    // the person is at the keyboard: they typed since the build last resumed
    const tr = join(p.root, "transcript.jsonl");
    const line = (o) => JSON.stringify(o) + "\n";
    const later = new Date(Date.now() + 60000).toISOString();
    writeFileSync(tr, line({ type: "user", timestamp: "2020-01-01T00:00:00Z", message: { content: "<command-name>/shipyard:ship-execute</command-name>" } }) + line({ type: "user", timestamp: later, message: { content: "pause it, I have a question" } }));
    assert.equal(decide(p.dataDir, { tool_name: "AskUserQuestion", session_id: "S1", transcript_path: tr }), null, "the person typed: they are here");
    writeFileSync(tr, line({ type: "user", timestamp: "2020-01-01T00:00:00Z", message: { content: "<command-name>/shipyard:ship-execute</command-name>" } }) + line({ type: "user", timestamp: "2020-01-01T00:01:00Z", message: { content: "typed before the build last resumed" } }));
    assert.ok(decide(p.dataDir, { tool_name: "AskUserQuestion", session_id: "S1", transcript_path: tr })?.paused, "text from before the resume is not the person asking now");
    writeFileSync(tr, line({ type: "user", timestamp: later, message: { content: "<command-name>/shipyard:ship-status</command-name>" } }));
    assert.equal(decide(p.dataDir, { tool_name: "AskUserQuestion", session_id: "S1", transcript_path: tr }), null, "another command in the session is not the build asking");
    const cmdLine = line({ type: "user", timestamp: "2020-01-01T00:00:00Z", message: { content: "<command-name>/shipyard:ship-execute</command-name>" } });
    const tAsk = (...more) => { writeFileSync(tr, cmdLine + more.map(line).join("")); return decide(p.dataDir, { tool_name: "AskUserQuestion", session_id: "S1", transcript_path: tr }); };
    assert.equal(tAsk({ type: "attachment", timestamp: later, attachment: { type: "queued_command", prompt: "pause it, ask me which dialect", origin: { kind: "human" }, timestamp: later } }), null, "text typed while the build worked is the person too");
    assert.ok(tAsk({ type: "user", timestamp: later, rowSource: "recorded", message: { content: "Another Claude session sent a message:\n<teammate-message teammate_id=\"builder-P001\">QUESTION: which dialect?</teammate-message>" } })?.paused, "a builder's message is not the person");
    assert.ok(tAsk({ type: "user", timestamp: later, turnOrigin: "host_synthetic", message: { content: "I hit my usage limit while you were working, but it has reset now. Please continue." } })?.paused, "nor the app's own line");
    assert.equal(tAsk({ type: "user", timestamp: later, message: { content: "<command-name>/shipyard:ship-execute</command-name>" } }), null, "the command typed again on the paused sprint: the person is here");
    writeFileSync(tr, line({ type: "user", timestamp: "2020-01-01T00:00:00Z", message: { content: "<command-name>/shipyard:ship-quick</command-name>" } }));
    assert.ok(decide(p.dataDir, { tool_name: "AskUserQuestion", session_id: "S1", transcript_path: tr })?.paused, "a quick run's build is held like any other");
    // the Stop hook hands back a turn that ends on a held question
    const heldCard = hook({ tool_name: "AskUserQuestion", session_id: "S1", tool_input: { questions: [{ question: "A?", header: "a", options: [{ label: "x", description: "" }, { label: "y", description: "" }] }] } });
    assert.match(heldCard.stdout, /decides this itself/, heldCard.stdout + heldCard.stderr);
    assert.ok(heldAskPending(p.dataDir, "S1") > 0);
    assert.equal(heldAskPending(p.dataDir, "OTHER"), null);
    const stopIn = { session_id: "S1", background_tasks: [], last_assistant_message: "Which dialect do you want?", transcript_path: tr };
    writeFileSync(tr, cmdLine + line({ type: "assistant", timestamp: later, message: { content: [{ type: "text", text: "Which dialect do you want?" }] } }));
    const stop = decideExecute(p.dataDir, stopIn);
    assert.ok(stop && /paused itself/.test(stop.reason) && /cursor resume execute/.test(stop.reason), JSON.stringify(stop));
    assert.equal(decideExecute(p.dataDir, { ...stopIn, transcript_path: undefined }), null, "no transcript: nothing to judge by, the turn ends");
    const far = new Date(Date.now() + 3600000).toISOString();
    writeFileSync(tr, cmdLine + line({ type: "user", timestamp: far, message: { content: "Leave it paused. I need the machine tonight." } }));
    assert.equal(decideExecute(p.dataDir, stopIn), null, "the person spoke since the hold: the pause is theirs, nothing takes it back");
    // an answered card is the person too: a follow-up question is not held
    writeFileSync(tr, cmdLine + line({ type: "assistant", timestamp: far, message: { content: [{ type: "tool_use", id: "toolu_1", name: "AskUserQuestion", input: {} }] } }) + line({ type: "user", timestamp: far, message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "User answered: UTF-8" }] } }));
    assert.equal(decide(p.dataDir, { tool_name: "AskUserQuestion", session_id: "S1", transcript_path: tr }), null, "they answered a card a moment ago");
    // a ladder record answers one question: after a logged decision the next question starts clean
    emit("escalation_consult_dispatched", "pipeline=ship-execute", "subject=P001");
    emit("escalation_consult_returned", "pipeline=ship-execute", "subject=P001", "confidence=low");
    emit("execute_decision", "stage=wave_1_dispatch", "subject=P001", "source=consult", "decision=owner chose A");
    assert.match(ask().context, /Nothing was tried yet/, "the consult about the earlier question does not open this one");
    emit("escalation_consult_dispatched", "pipeline=ship-execute", "subject=P001");
    emit("escalation_consult_returned", "pipeline=ship-execute", "subject=P001", "confidence=low");
    assert.deepEqual(ask(), { pass: true, stage: "wave_1_dispatch" });
    emit("pipeline_tick_completed", "pipeline=ship-execute", "stage=wave_1_waiting");
    assert.match(ask().context, /Nothing was tried yet/, "nor one from before the build moved on a stage");
    // at the consult cap the quick decision is the last rung: undecided, the card passes
    const cfgE = join(p.dataDir, "config.md");
    writeFileSync(cfgE, readFileSync(cfgE, "utf8").replace(/max_consults_per_sprint: \d+/, "max_consults_per_sprint: 2"));
    assert.match(readFileSync(cfgE, "utf8"), /max_consults_per_sprint: 2/);
    assert.match(ask().context, /No consult can run/, "two consults were dispatched in this sprint already");
    emit("quick_decision", "stage=wave_1_dispatch", "subject=S001", "decided=false", "confidence=low");
    assert.deepEqual(ask(), { pass: true, stage: "wave_1_dispatch" });
    writeFileSync(cfgE, readFileSync(cfgE, "utf8").replace(/max_consults_per_sprint: 2/, "max_consults_per_sprint: 6"));
    emit("pipeline_tick_completed", "pipeline=ship-execute", "stage=wave_1_waiting");
    assert.equal(p.run(["cursor", "resume", "execute"]).code, 0);
    assert.ok(ask());
    const cfg = join(p.dataDir, "config.md");
    writeFileSync(cfg, readFileSync(cfg, "utf8").replace(/^execution:\n/m, "execution:\n  unattended: false\n"));
    assert.equal(ask(), null);
  } finally { p.cleanup(); }
});

test("the hook is registered for AskUserQuestion and prints a deny decision", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8"));
  assert.ok(hooks.hooks.PreToolUse.some((h) => h.matcher === "AskUserQuestion" && /unattended-ask/.test(h.hooks[0].command)));
  const p = project();
  try {
    for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch"]) assert.equal(p.adv(st).code, 0);
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "unattended-ask"], { cwd: p.repo, input: JSON.stringify({ tool_name: "AskUserQuestion", session_id: "S1" }), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.dataDir } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"unattended_ask_denied"/);
  } finally { p.cleanup(); }
});

test("a worker named after a step claims that step without being told; other names take the next item", () => {
  const p = project();
  try {
    const items = join(p.root, "w.json"); writeFileSync(items, JSON.stringify([{ id: "P001", effort: "S" }, { id: "P002", effort: "S" }]));
    assert.equal(p.run(["queue", "enqueue", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--input", items]).code, 0);
    let r = p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", "w2-P002"]);
    assert.equal(JSON.parse(r.out).task.id, "P002", "the name decides, not the queue order");
    r = p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", "builder-P002"]);
    assert.equal(JSON.parse(r.out).claimed, false, "its step is already claimed: it is not handed P001 instead");
    r = p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", "worker-9"]);
    assert.equal(JSON.parse(r.out).task.id, "P001", "an unnamed worker takes the next item");
  } finally { p.cleanup(); }
});

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const idea = (p, id, created = today()) => { mkdirSync(join(p.dataDir, "spec/ideas"), { recursive: true }); writeFileSync(join(p.dataDir, "spec/ideas", `${id}-x.md`), `---\nid: ${id}\ntitle: "cue follows the wrong hero"\ntype: idea\ncreated: ${created}\nstatus: captured\n---\n\nbody\n`); };
const toGate = (p) => { toBoundary(p); for (const st of ["wave_2_dispatch", "wave_1_build", "wave_1_refactor", "wave_1_tests", "wave_1_verify", "wave_1_gate"]) assert.equal(p.adv(st, st.startsWith("wave_2") ? "wave_number=2" : "wave_number=1").code, 0, st); };

test("a finding captured in the sprint is decided before the wave closes: untriaged refuses, a defect above low needs a fix step, low needs a reason", () => {
  const p = project();
  try {
    idea(p, "IDEA-001", "2020-01-01"); // captured long before the sprint: not this sprint's business
    toGate(p);
    idea(p, "IDEA-002");
    // typed into a discussion running beside the sprint today: not this sprint's finding (4.0)
    writeFileSync(join(p.dataDir, "spec/ideas", "IDEA-003-x.md"), `---\nid: IDEA-003\ntitle: "the minimap dots are too big"\ntype: idea\nsource: "inline capture (--idea)"\ncreated: ${today()}\nstatus: captured\n---\n`);
    let r = p.adv("wave_2_waiting", "wave_number=2");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err + r.out, /IDEA-002 was captured during this sprint and is not triaged/);
    assert.doesNotMatch(r.err + r.out, /IDEA-001/);
    assert.doesNotMatch(r.err + r.out, /IDEA-003/, "a discussion's capture does not hold up the sprint");
    assert.equal(p.run(["idea", "triage", "IDEA-002", "--kind", "defect"]).code, 3, "a defect needs a severity");
    r = p.run(["idea", "triage", "IDEA-002", "--kind", "defect", "--severity", "low"]);
    assert.equal(r.code, 3); assert.match(r.err, /say why in --reason/);
    assert.equal(p.run(["idea", "triage", "IDEA-002", "--kind", "defect", "--severity", "medium"]).code, 0);
    r = p.adv("wave_2_waiting", "wave_number=2");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err + r.out, /medium-severity defect found in this sprint, so it is fixed in this sprint/);
    r = p.run(["idea", "triage", "IDEA-002", "--kind", "defect", "--severity", "medium", "--fixed-by", "P999"]);
    assert.equal(r.code, 3); assert.match(r.err, /write the patch step first/);
    writeFileSync(join(p.dataDir, "spec/steps/P003-fix.md"), `---\nid: "P003"\ntitle: "fix the cue"\ntype: step\nkind: bug\nstory: S001\nstatus: approved\neffort: S\ndependencies: []\n---\n`);
    assert.equal(p.run(["idea", "triage", "IDEA-002", "--kind", "defect", "--severity", "medium", "--fixed-by", "P003"]).code, 0);
    assert.equal(p.adv("wave_2_waiting", "wave_number=2").code, 0, "the fix step exists, so the wave may close");
    // the terminal still waits for the fix to return
    let reasons = evaluateExecuteTerminal({ dataDir: p.dataDir }).reasons.join("\n");
    assert.match(reasons, /IDEA-002 \(defect, medium\) is fixed by P003, which has not returned yet/);
    assert.equal(p.run(["events", "emit", "task_dispatch_returned", "pipeline=ship-execute", "task_id=P003", "status=complete"]).code, 0);
    reasons = evaluateExecuteTerminal({ dataDir: p.dataDir }).reasons.join("\n");
    assert.doesNotMatch(reasons, /IDEA-002/);
    const text = readFileSync(join(p.dataDir, "spec/ideas/IDEA-002-x.md"), "utf8");
    assert.match(text, /^kind: defect$/m); assert.match(text, /^severity: medium$/m); assert.match(text, /^fixed_by: P003$/m);
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"idea_triaged"/);
  } finally { p.cleanup(); }
});

test("sprint findings: an idea captured before the sprint's first event, the same day, is not this sprint's finding (#25)", () => {
  const p = project();
  try {
    // split off in /ship-discuss before the sprint's first event: its file has only today's date, its capture event the time
    assert.equal(p.run(["idea", "capture", "--title", "negative amounts lose their sign", "--source", "split from the bug discussion, Q2"]).code, 0);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100); // the log keeps whole seconds
    toGate(p);
    // found in the sprint: still its finding
    assert.equal(p.run(["idea", "capture", "--title", "cue follows the wrong hero", "--source", "builder P001"]).code, 0);
    const r = p.adv("wave_2_waiting", "wave_number=2");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err + r.out, /IDEA-002 was captured during this sprint and is not triaged/);
    assert.doesNotMatch(r.err + r.out, /IDEA-001/, "captured before the sprint began");
    assert.equal(p.run(["idea", "triage", "IDEA-001", "--kind", "defect", "--severity", "medium"]).code, 0);
    assert.equal(p.run(["idea", "triage", "IDEA-002", "--kind", "improvement"]).code, 0);
    assert.equal(p.adv("wave_2_waiting", "wave_number=2").code, 0, "the discussion's medium defect asks for no fix step in this sprint");
    assert.doesNotMatch(evaluateExecuteTerminal({ dataDir: p.dataDir }).reasons.join("\n"), /IDEA-00[12]/);
  } finally { p.cleanup(); }
});

test("sprint findings: an improvement and a reasoned low defect settle with no fix; the check can be turned off", () => {
  const p = project();
  try {
    toGate(p);
    idea(p, "IDEA-003"); idea(p, "IDEA-004");
    assert.equal(p.run(["idea", "triage", "IDEA-003", "--kind", "improvement"]).code, 0);
    assert.equal(p.run(["idea", "triage", "IDEA-004", "--kind", "defect", "--severity", "low", "--reason", "wording in a debug overlay only; costs $0 to leave"]).code, 0);
    assert.match(readFileSync(join(p.dataDir, "spec/ideas/IDEA-004-x.md"), "utf8"), /triage_reason: "wording in a debug overlay only; costs \$0 to leave"/);
    assert.equal(p.adv("wave_2_waiting", "wave_number=2").code, 0);
  } finally { p.cleanup(); }
  const off = project("  triage_sprint_findings: false\n");
  try { toGate(off); idea(off, "IDEA-005"); assert.equal(off.adv("wave_2_waiting", "wave_number=2").code, 0); } finally { off.cleanup(); }
});

const flat = (w, h, rgb) => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4); return encodePng({ width: w, height: h, data }); };
const uiProject = (config = "") => {
  const p = project(config);
  assert.equal(p.run(["config", "set", "ui-adapter", "frames"]).code, 0);
  assert.equal(p.run(["config", "set", "ui-frame-command", "cp {scene}.png {out}"]).code, 0);
  writeFileSync(join(p.repo, "hud.png"), flat(16, 8, [60, 140, 60]));
  writeFileSync(join(p.repo, "design.png"), flat(16, 8, [60, 140, 60]));
  for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch"]) assert.equal(p.adv(st).code, 0, st);
  return p;
};
const rec = (p, ...extra) => p.run(["story-review", "record", "S001", "--code", "CLEAN", ...extra]);

test("a UI story with an approved design is not reviewed until the delivered screen was compared with it", () => {
  const p = uiProject();
  try {
    assert.equal(rec(p, "--verdict", "approve").code, 0, "no design on the story yet: nothing to compare");
    assert.equal(p.run(["design", "approve", "S001", "--file", join(p.repo, "design.png"), "--fidelity", "mockup", "--scene", "hud"]).code, 0);
    let r = rec(p, "--verdict", "approve");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /UI story with an approved design \(v1\) — compare the delivered screen with it/);
    assert.match(r.err, /ui verify --level screen --story S001/);
    r = rec(p, "--verdict", "approve", "--design", "MATCHES");
    assert.equal(r.code, 3); assert.match(r.err, /no comparison of the delivered screen with the design is on record/);
    r = rec(p, "--verdict", "approve", "--design", "UNVERIFIED");
    assert.equal(r.code, 3); assert.match(r.err, /UNVERIFIED needs --note/);
    assert.equal(p.run(["ui", "verify", "--level", "screen", "--story", "S001"]).code, 0);
    assert.equal(rec(p, "--verdict", "approve", "--design", "DIFFERS").code, 2, "a screen that differs is not approved");
    assert.equal(rec(p, "--verdict", "changes", "--design", "DIFFERS", "--design-findings", "2").code, 0);
    // a screen that differed is closed by looking again, never by a round that did not look
    r = rec(p, "--verdict", "approve", "--design", "UNVERIFIED", "--note", "needs the handheld; none attached");
    assert.equal(r.code, 3, r.out); assert.match(r.err, /found the screen differs from its design, and this approve did not compare it again/);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
    assert.equal(p.run(["ui", "verify", "--level", "screen", "--story", "S001"]).code, 0);
    assert.equal(rec(p, "--verdict", "approve", "--design", "MATCHES").code, 0);
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"type":"story_reviewed"[^\n]*"design":"MATCHES"/);
    assert.equal(rec(p, "--verdict", "approve", "--design", "UNVERIFIED", "--note", "needs the handheld; none attached").code, 0);
  } finally { p.cleanup(); }
});

test("design review: an exact snapshot that fails the pixel diff cannot be recorded as MATCHES; a waived design and design_review: false ask for nothing", () => {
  const p = uiProject();
  try {
    assert.equal(p.run(["design", "approve", "S001", "--file", join(p.repo, "design.png"), "--scene", "hud"]).code, 0);
    writeFileSync(join(p.repo, "hud.png"), flat(16, 8, [240, 240, 240]));
    assert.equal(p.run(["ui", "verify", "--level", "screen", "--story", "S001"]).code, 3, "exact fidelity: the pixel diff is the verdict");
    const r = rec(p, "--verdict", "approve", "--design", "MATCHES");
    assert.equal(r.code, 3); assert.match(r.err, /the last comparison FAILED/);
    writeFileSync(join(p.repo, "hud.png"), flat(16, 8, [60, 140, 60]));
    assert.equal(p.run(["ui", "verify", "--level", "screen", "--story", "S001"]).code, 0);
    assert.equal(rec(p, "--verdict", "approve", "--design", "MATCHES").code, 0);
  } finally { p.cleanup(); }
  const waived = uiProject();
  try {
    assert.equal(waived.run(["design", "waive", "S001", "--reason", "text-only change"]).code, 0);
    assert.equal(rec(waived, "--verdict", "approve").code, 0, "a waived design has nothing to compare");
  } finally { waived.cleanup(); }
  const off = uiProject("  design_review: false\n");
  try {
    assert.equal(off.run(["design", "approve", "S001", "--file", join(off.repo, "design.png")]).code, 0);
    assert.equal(rec(off, "--verdict", "approve").code, 0);
  } finally { off.cleanup(); }
});

test("a long design note does not make the design block readers backtrack (review-pack, story approval, design check stay fast)", () => {
  const p = uiProject();
  try {
    const note = "owner world look mockup (day), docs/ui/mockups; the game frame cut out of the preview page; its HUD is superseded by the newer proposal; " + "more words here ".repeat(40);
    assert.equal(p.run(["design", "approve", "S001", "--file", join(p.repo, "design.png"), "--fidelity", "mockup", "--crop", "0,0,16,8", "--scene", "hud", "--note", note]).code, 0);
    const timed = (args) => { const t0 = Date.now(); const r = p.run(args); return { ...r, ms: Date.now() - t0 }; };
    for (const args of [["review-pack", "--json"], ["design", "check", "S001"], ["design", "status"]]) {
      const r = timed(args);
      assert.equal(r.code, 0, args.join(" ") + ": " + r.err);
      assert.ok(r.ms < 5000, `${args.join(" ")} took ${r.ms} ms`);
    }
    const pack = JSON.parse(p.run(["review-pack", "--json"]).out);
    assert.equal(pack.stories.find((x) => x.id === "S001").design, "v1");
    // re-approval rewrites the whole block, long note included
    assert.equal(p.run(["design", "approve", "S001", "--file", join(p.repo, "design.png"), "--note", "short"]).code, 0);
    const text = readFileSync(join(p.dataDir, "spec/stories/S001-x.md"), "utf8");
    assert.equal((text.match(/^design:/gm) || []).length, 1);
    assert.doesNotMatch(text, /more words here/);
    assert.match(text, /^  version: 2$/m);
  } finally { p.cleanup(); }
});

test("the agent ledger keeps itself: a named helper started under a Shipyard lock is recorded, and the command cannot end while it is still listed", () => {
  const p = project();
  try {
    const agent = (name, session = "S1") => ledgerRecord(p.dataDir, { tool_name: "Agent", session_id: session, tool_input: { name, description: "Day-world look deep-dive", prompt: "..." } });
    const stop = (id, session = "S1") => ledgerRecord(p.dataDir, { tool_name: "TaskStop", session_id: session, tool_input: { task_id: id } });
    assert.equal(agent("stray-helper"), null, "no Shipyard command is running: the user's own agent is not ours to record");
    assert.equal(p.run(["lock", "acquire", "planning", "--skill", "ship-discuss"]).code, 0);
    assert.equal(agent("stray-helper", "OTHER"), null, "another session's agent");
    assert.equal(ledgerRecord(p.dataDir, { tool_name: "Agent", session_id: "S1", tool_input: { description: "unnamed", prompt: "..." } }), null, "an unnamed agent cannot be addressed or stopped by name");
    assert.deepEqual(agent("deepdive-day-world"), { type: "agent_spawned", agent: "deepdive-day-world" });
    const live = liveAgents(readEvents(p.dataDir));
    assert.deepEqual(live.map((a) => [a.name, a.via, a.session]), [["deepdive-day-world", "hook", "S1"]]);
    let r = p.run(["lock", "release", "planning", "--skill", "ship-discuss"]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /1 agent\(s\) this command started are still listed: deepdive-day-world/);
    assert.match(r.err, /TaskStop <name>/);
    assert.equal(JSON.parse(r.out).reason, "agents_live");
    assert.equal(stop("not-in-the-ledger"), null);
    assert.deepEqual(stop("deepdive-day-world"), { type: "agent_stopped", agent: "deepdive-day-world" });
    r = p.run(["lock", "release", "planning", "--skill", "ship-discuss"]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(JSON.parse(r.out).released, true);
    // a later command is not held up by what an earlier one left recorded and stopped
    assert.equal(p.run(["lock", "acquire", "planning", "--skill", "ship-sprint"]).code, 0);
    assert.equal(p.run(["lock", "release", "planning", "--skill", "ship-sprint"]).code, 0);
  } finally { p.cleanup(); }
});

test("issue 23: a helper that ended by itself holds the lock release, and the refusal names the command that clears it", () => {
  const p = project();
  try {
    const agent = (name) => ledgerRecord(p.dataDir, { tool_name: "Agent", session_id: "S1", tool_input: { name, description: "critic", prompt: "..." } });
    assert.equal(p.run(["lock", "acquire", "planning", "--skill", "ship-discuss"]).code, 0);
    agent("deepdive-x");
    agent("critic-x");
    // both ended by themselves: TaskStop fails ("No task found"), and a stop by agent id is not a ledger name
    assert.equal(ledgerRecord(p.dataDir, { tool_name: "TaskStop", session_id: "S1", tool_input: { task_id: "a1b2c3" } }), null);
    let r = p.run(["lock", "release", "planning", "--skill", "ship-discuss"]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /already ended cannot be stopped/);
    assert.doesNotMatch(r.err, /also needs the TaskStop/);
    const cmd = r.err.match(/`(shipyard-data agents stopped [^`]*deepdive-x[^`]*)`/);
    assert.ok(cmd, r.err);
    assert.equal(p.run(cmd[1].split(" ").slice(1)).code, 0, "the named command runs as written");
    r = p.run(["lock", "release", "planning", "--skill", "ship-discuss"]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(JSON.parse(r.out).released, true);
  } finally { p.cleanup(); }
});

test("agent-ledger hook is registered for Agent and TaskStop, never blocks, and --force still releases", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8"));
  assert.ok(hooks.hooks.PreToolUse.some((h) => h.matcher === "Agent|TaskStop" && /agent-ledger/.test(h.hooks[0].command)));
  const p = project();
  try {
    assert.equal(p.run(["lock", "acquire", "planning", "--skill", "ship-discuss"]).code, 0);
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "agent-ledger"], { cwd: p.repo, input: JSON.stringify({ tool_name: "Agent", session_id: "S1", tool_input: { name: "critic-1", description: "critic" } }), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.dataDir } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "", "the hook records; it never returns a permission decision");
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"agent_spawned"[^\n]*"critic-1"[^\n]*"via":"hook"/);
    assert.equal(p.run(["lock", "release", "planning", "--skill", "ship-discuss"]).code, 3);
    assert.equal(p.run(["lock", "release", "planning", "--skill", "ship-discuss", "--force"]).code, 0, "the escape hatch for a helper that cannot be stopped");
  } finally { p.cleanup(); }
});

test("a builder's return is one command: task-return writes the artifact, sets capture_file and closes the queue item", () => {
  const p = project();
  try {
    const items = join(p.root, "w.json"); writeFileSync(items, JSON.stringify([{ id: "P001", effort: "S" }, { id: "P002", effort: "S" }]));
    assert.equal(p.run(["queue", "enqueue", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--input", items]).code, 0);
    assert.match(p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", "builder-P001"]).out, /"claimed":true/);
    assert.match(p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", "builder-P002"]).out, /"claimed":true/);
    const tail = join(p.root, "tail.txt"); writeFileSync(tail, "ok 12 checks\n");
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: p.repo, encoding: "utf8" }).trim();
    let r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${sha}`, "probe-exit=0", `output-tail-file=${tail}`, "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /queue item P001 closed \(complete\)/);
    const artifact = JSON.parse(readFileSync(r.out.trim(), "utf8"));
    assert.equal(artifact.capture_file, tail);
    let q = JSON.parse(p.run(["queue", "list", "--json"]).out);
    const item = (id) => (q.tasks ?? q).find((t) => t.id === id);
    assert.equal(item("P001").status, "complete");
    assert.equal(item("P001").artifact_status, "COMPLETE");
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"worker_queue_completed"[^\n]*"P001"[^\n]*"via":"task-return"/);
    // a blocked return closes the item too, with its own status; no tail file: the artifact is its own evidence
    r = p.run(["task-return", "P002", "status=BLOCKED", "probe-exit=1", "escalation-code=check_needs_owner", "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    q = JSON.parse(p.run(["queue", "list", "--json"]).out);
    assert.equal((q.tasks ?? q).find((t) => t.id === "P002").artifact_status, "BLOCKED");
    // a return for a step with no queue item (solo mode, a patch step) is still recorded quietly
    r = p.run(["task-return", "P009", "status=COMPLETE", `commit=${sha}`, "probe-exit=0", `output-tail-file=${tail}`, "--data-dir", p.dataDir]);
    assert.equal(r.code, 0); assert.equal(r.err, "");
  } finally { p.cleanup(); }
});

test("queue reconcile accepts a CLI-written return with no capture_file, and can be re-run on an item it failed for a bad artifact", () => {
  const p = project();
  try {
    const items = join(p.root, "w.json"); writeFileSync(items, JSON.stringify([{ id: "P001", effort: "S" }]));
    assert.equal(p.run(["queue", "enqueue", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--input", items]).code, 0);
    assert.match(p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", "builder-P001"]).out, /"claimed":true/);
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: p.repo, encoding: "utf8" }).trim();
    // what a pre-4.9.2 task-return wrote: no capture_file; and the builder could not close the item
    const dir = join(p.dataDir, "sprints", "current", ".subagent-returns"); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "P001.json"), "{ not json");
    assert.equal(p.run(["events", "emit", "subagent_completed", "pipeline=ship-execute", "task=P001", "status=COMPLETE"]).code, 0);
    let r = p.run(["queue", "reconcile", "P001"]);
    assert.equal(JSON.parse(r.out).outcome, "failed", r.out + r.err);
    writeFileSync(join(dir, "P001.json"), JSON.stringify({ task: "P001", status: "COMPLETE", commit_sha: sha, probe_exit_code: 0, escalation_code: null, output_tail: "ok\n", recorded_at: new Date().toISOString() }));
    r = p.run(["queue", "reconcile", "P001"]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(JSON.parse(r.out).outcome, "complete");
    assert.equal(JSON.parse(r.out).task.reason, undefined);
  } finally { p.cleanup(); }
});

test("a builder is spawned on the model its step is routed to: the hook refuses any other, and follows the ladder", () => {
  const p = project();
  try {
    const cfg = join(p.dataDir, "config.md");
    writeFileSync(cfg, readFileSync(cfg, "utf8").replace(/^  light: .*$/m, "  light: haiku").replace(/^  build: .*$/m, "  build: sonnet").replace(/^  think: .*$/m, "  think: opus"));
    assert.equal(p.run(["lock", "acquire", "execution", "--skill", "ship-execute"]).code, 0);
    const spawn = (name, model, type = "shipyard:shipyard-disciplined-builder") => wrongBuilderModel(p.dataDir, { tool_name: "Agent", session_id: "S1", tool_input: { name, model, subagent_type: type, prompt: "..." } });
    // P001 is a size-S feature step → light → haiku
    let w = spawn("builder-P001", "sonnet");
    assert.ok(w, "a reused model is refused");
    assert.equal(w.expected, "haiku");
    assert.match(w.reason, /builder-P001 must run on haiku: step P001 is routed to the light tier, and this spawn asks for sonnet/);
    assert.match(w.reason, /resolve-model build --subject P001/);
    assert.equal(spawn("builder-P001", "haiku"), null);
    assert.ok(spawn("builder-P001", undefined), "no model at all would inherit the session's");
    // after a failed attempt the same step is expected one rung up
    assert.equal(p.run(["events", "emit", "dispatch_attempt", "pipeline=ship-execute", "sprint=sprint-001", "subject=P001"]).code, 0);
    assert.equal(spawn("builder-P001", "sonnet"), null);
    assert.equal(spawn("builder-P001", "haiku").expected, "sonnet");
    // not our business: other agent types, names without a step, unknown steps, other sessions, no execute lock
    assert.equal(spawn("review-S001", "opus", "shipyard:shipyard-spec-reviewer"), null);
    assert.equal(spawn("helper", "sonnet"), null);
    assert.equal(spawn("builder-P999", "sonnet"), null);
    assert.equal(wrongBuilderModel(p.dataDir, { tool_name: "Agent", session_id: "OTHER", tool_input: { name: "builder-P002", model: "opus", subagent_type: "shipyard:shipyard-disciplined-builder" } }), null);
    // through the runner: a deny decision and an event; nothing is recorded as spawned
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "agent-ledger"], { cwd: p.repo, input: JSON.stringify({ tool_name: "Agent", session_id: "S1", tool_input: { name: "builder-P002", model: "opus", subagent_type: "shipyard:shipyard-disciplined-builder" } }), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.dataDir } });
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
    const ev = readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8");
    assert.match(ev, /"builder_model_refused"[^\n]*"step":"P002"[^\n]*"expected":"haiku"/);
    assert.doesNotMatch(ev, /"agent_spawned"[^\n]*builder-P002/);
  } finally { p.cleanup(); }
});

test("the owner's question is not reachable until the review document is complete", () => {
  const p = project();
  try {
    const adv = (stage) => p.run(["cursor", "advance", "review", stage, "sprint=sprint-001"]);
    assert.equal(adv("preflight").code, 0);
    assert.equal(adv("review_pack").code, 0);
    let r = adv("demo_user");
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err + r.out, /the sprint review is not complete/);
    assert.match(r.err + r.out, /REVIEW-PACK\.md does not exist/);
    assert.equal(p.run(["review-pack", "--write"]).code, 0);
    r = adv("demo_user");
    assert.equal(r.code, 3); assert.match(r.err + r.out, /still has a FILL marker/);
    const path = join(p.dataDir, "sprints/current/REVIEW-PACK.md");
    writeFileSync(path, readFileSync(path, "utf8").replace(/<!-- FILL: [^>]*? -->/g, "Written by the reviewer."));
    r = adv("demo_user");
    assert.equal(r.code, 0, r.out + r.err);
  } finally { p.cleanup(); }
});

test("an idea a builder filed as new, pending or open can be promoted, parked or triaged like any captured one", () => {
  const p = project();
  try {
    mkdirSync(join(p.dataDir, "spec/ideas"), { recursive: true });
    for (const [id, st] of [["IDEA-031", "new"], ["IDEA-032", "pending"], ["IDEA-033", "open"]]) writeFileSync(join(p.dataDir, "spec/ideas", `${id}-x.md`), `---\nid: ${id}\ntitle: "x"\ntype: idea\ncreated: 2026-11-14\nstatus: ${st}\n---\n`);
    let r = p.run(["idea", "set-status", "IDEA-031", "promoted", "--to", "S001"]);
    assert.equal(r.code, 0, r.err); assert.match(r.out, /IDEA-031: captured -> promoted \(-> S001\)/);
    assert.equal(p.run(["idea", "set-status", "IDEA-032", "parked"]).code, 0);
    assert.equal(p.run(["idea", "set-status", "IDEA-033", "landed"]).code, 0);
    assert.match(readFileSync(join(p.dataDir, "spec/ideas/IDEA-032-x.md"), "utf8"), /^status: parked$/m);
  } finally { p.cleanup(); }
});

test("the question card holds only the question and the choices: a long card is refused inside a Shipyard command, never outside one", () => {
  const short = { questions: [{ question: "How strict should the sign-in cookie be?", header: "Cookie", options: [{ label: "Strict (Recommended)", description: "Safest; a link from another site asks to sign in again" }, { label: "Lax", description: "Links from other sites keep working" }] }] };
  assert.deepEqual(shapeProblems(short.questions ? short : {}), []);
  const long = { questions: [{ question: "x".repeat(ASK_LIMITS.question + 1), options: [{ label: "y".repeat(ASK_LIMITS.label + 1), description: "z".repeat(ASK_LIMITS.description + 1) }, { label: "ok", description: "ok" }] }] };
  const probs = shapeProblems(long);
  assert.equal(probs.length, 3, probs.join("\n"));
  const two = { questions: [short.questions[0], short.questions[0]] };
  assert.match(shapeProblems(two).join("|"), /2 questions in one card \(limit 1\): write each question in the chat/);
  assert.match(probs[0], /the question is 241 characters \(limit 240\)/);
  // what a session aims at is shorter than what is refused: a few characters over is not worth a red error on the person's screen
  const bit = { questions: [{ question: "How strict should the sign-in cookie be?", options: [{ label: "Strict (Recommended)", description: "d".repeat(123) }, { label: "Lax", description: "ok" }] }] };
  assert.deepEqual(shapeProblems(bit), [], "the owner met a refusal for a description of 123 characters");
  const p = project();
  try {
    const ask = (input) => decideShape(p.dataDir, { tool_name: "AskUserQuestion", session_id: "S1", tool_input: input });
    assert.equal(ask(long), null, "no Shipyard command is running in this session: not Shipyard's business");
    assert.equal(p.run(["lock", "acquire", "planning", "--skill", "ship-discuss"], { CLAUDE_CODE_SESSION_ID: "S1" }).code, 0);
    const v = ask(long);
    assert.ok(v, "inside a Shipyard command the long card is refused");
    assert.match(v.reason, /the question card holds only the question and the choices/);
    assert.match(v.reason, /as chat text first/);
    assert.equal(ask(short), null, "a short card passes");
    // through the registered hook: a deny decision and an event
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "unattended-ask"], { cwd: p.repo, input: JSON.stringify({ tool_name: "AskUserQuestion", session_id: "S1", tool_input: long }), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.dataDir } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"ask_shape_denied"/);
  } finally { p.cleanup(); }
});

// 4.1 code first: a deferred step returns COMPLETE with no probe; its test runs at the next milestone.
// P001 is a one-file unit proven by AC-1 at the milestone; P002 has its own acceptance probe.
function deferredProject() {
  const p = project("  verify: milestone\n");
  const cfg = join(p.dataDir, "config.md");
  writeFileSync(cfg, readFileSync(cfg, "utf8").replace(/^  unit: ""/m, '  unit: "npm test"'));
  const step = (id, extra) => writeFileSync(join(p.dataDir, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntitle: "x"\ntype: step\nkind: feature\nstory: S001\nstatus: approved\neffort: S\nunit: true\nproved_by: ["AC-1"]\n${extra}dependencies: []\n---\n`);
  step("P001", "");
  step("P002", 'acceptance_probe: "npm test -- src/cart.test.ts"\n');
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: p.repo, encoding: "utf8" }).trim();
  return { ...p, sha };
}
const returnPath = (p, id) => join(p.dataDir, "sprints", "current", ".subagent-returns", `${id}.json`);

test("task-return verify=deferred: a deferred step returns COMPLETE with no probe, the record says so, and its queue item closes", () => {
  const p = deferredProject();
  try {
    const items = join(p.root, "w.json"); writeFileSync(items, JSON.stringify([{ id: "P001", effort: "S" }]));
    assert.equal(p.run(["queue", "enqueue", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--input", items]).code, 0);
    assert.match(p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", "builder-P001"]).out, /"claimed":true/);
    const r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /queue item P001 closed \(complete\)/);
    const artifact = JSON.parse(readFileSync(r.out.trim(), "utf8"));
    assert.equal(artifact.probe_exit_code, null);
    assert.equal(artifact.verify, "deferred");
    assert.equal(artifact.output_tail, "(code only: proven at the next milestone)");
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"task_return_recorded"[^\n]*"P001"[^\n]*"verify":"deferred"/);
  } finally { p.cleanup(); }
});

// 4.1: the builder's "not checked" line rides on the return and is never a reason to refuse it.
test("task-return not-checked: stored on the artifact and the event; a file is read to one capped line; missing, empty and none are all accepted", () => {
  const p = deferredProject();
  try {
    let r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", "not-checked=did not run gradle test, not pushed", "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(readFileSync(returnPath(p, "P001"), "utf8")).not_checked, "did not run gradle test, not pushed");
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"task_return_recorded"[^\n]*"P001"[^\n]*"not_checked":"did not run gradle test, not pushed"/);
    const f = join(p.root, "nc.txt");
    writeFileSync(f, `first line\r\nsecond ${"x".repeat(800)}\n`);
    r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", `not-checked-file=${f}`, "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    const nc = JSON.parse(readFileSync(returnPath(p, "P001"), "utf8")).not_checked;
    assert.ok(nc.startsWith("first line second x"), nc.slice(0, 40));
    assert.ok(nc.length <= 500 && !/[\r\n]/.test(nc), "one line, at most 500 characters");
    for (const extra of [[], ["not-checked="], ["not-checked=none"], [`not-checked-file=${join(p.root, "missing.txt")}`]]) {
      r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", ...extra, "--data-dir", p.dataDir]);
      assert.equal(r.code, 0, `${extra.join(" ")}: ${r.err}`);
    }
    assert.equal("not_checked" in JSON.parse(readFileSync(returnPath(p, "P001"), "utf8")), true, "an unreadable file is recorded as such, the return still lands");
  } finally { p.cleanup(); }
});

test("M8: a not-checked text written without quotes is kept whole, and a file too large to read says so", () => {
  const p = deferredProject();
  try {
    let r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", "not-checked=Windows", "paths", "untried", "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(readFileSync(returnPath(p, "P001"), "utf8")).not_checked, "Windows paths untried");
    // a bare word after any other field is still a usage error
    r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "stray", "verify=deferred", "--data-dir", p.dataDir]);
    assert.equal(r.code, 2);
    const big = join(p.root, "big.txt"); writeFileSync(big, "x".repeat(70 * 1024));
    r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", `not-checked-file=${big}`, "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    assert.match(JSON.parse(readFileSync(returnPath(p, "P001"), "utf8")).not_checked, /over 64 KB, not read/);
  } finally { p.cleanup(); }
});

test("task-return verify=deferred is refused for a step with its own acceptance_probe and for a task id; the old refusal text is unchanged", () => {
  const p = deferredProject();
  try {
    let r = p.run(["task-return", "P002", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", "--data-dir", p.dataDir]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /P002 proves itself/);
    assert.match(r.err, /probe-exit=0/);
    assert.equal(existsSync(returnPath(p, "P002")), false, "a refusal writes no return");
    r = p.run(["task-return", "T001", "status=COMPLETE", `commit=${p.sha}`, "verify=deferred", "--data-dir", p.dataDir]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /T001 proves itself/);
    assert.equal(existsSync(returnPath(p, "T001")), false);
    // the same deferred step with no verify= and no probe keeps the old refusal, word for word
    r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "--data-dir", p.dataDir]);
    assert.equal(r.code, 3);
    assert.match(r.err, /status=COMPLETE requires probe-exit=0 \(got \(missing\)\) — a COMPLETE claim with a failing probe is the false-completion class this contract exists to block/);
    // a deferred step that did run a probe is accepted as before
    r = p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "probe-exit=0", "--data-dir", p.dataDir]);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(readFileSync(returnPath(p, "P001"), "utf8")).probe_exit_code, 0);
    assert.equal(p.run(["task-return", "P001", "status=COMPLETE", `commit=${p.sha}`, "verify=later", "--data-dir", p.dataDir]).code, 2, "an unknown verify value is a usage error");
  } finally { p.cleanup(); }
});

test("queue complete: an artifact with a null probe exit is accepted only with verify deferred, and only for a deferred step", () => {
  const p = deferredProject();
  try {
    const items = join(p.root, "w.json"); writeFileSync(items, JSON.stringify([{ id: "P001", effort: "S" }, { id: "P002", effort: "S" }]));
    assert.equal(p.run(["queue", "enqueue", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--input", items]).code, 0);
    for (const id of ["P001", "P002"]) assert.match(p.run(["queue", "claim", "--pipeline", "ship-execute", "--stage", "wave_1_dispatch", "--worker", `builder-${id}`]).out, /"claimed":true/);
    const art = (id, extra) => { const f = join(p.root, `${id}-${Object.keys(extra).join("-") || "plain"}.json`); writeFileSync(f, JSON.stringify({ task: id, status: "COMPLETE", commit_sha: p.sha, probe_exit_code: null, escalation_code: null, output_tail: "(code only)", ...extra })); return f; };
    const complete = (id, file) => p.run(["queue", "complete", id, "--worker", `builder-${id}`, "--result", file]);
    let r = complete("P001", art("P001", {}));
    assert.equal(r.code, 3, "a null probe exit without verify deferred is still missing");
    assert.match(r.err, /probe_exit_code/);
    r = complete("P002", art("P002", { verify: "deferred" }));
    assert.equal(r.code, 3, "the artifact's claim is re-checked: P002 has its own probe");
    assert.match(r.err, /P002 proves itself/);
    r = complete("P001", art("P001", { verify: "deferred" }));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /"completed":true/);
  } finally { p.cleanup(); }
});

// Review 413 #11: the in-place run depended on prose calling resolve-isolation. The 4.1.0 texts call it
// only after readiness → wave_1_dispatch, so that edge records the isolation itself (from the config)
// when the run has no record since the execution lock was taken, instead of refusing; a record the run
// made (with the person's --isolation) is kept.
test("413 #11: readiness → wave_1_dispatch records the isolation when the run has none, and keeps the run's own", () => {
  const recs = (p) => readEvents(p.dataDir, 5000).filter((e) => e.type === "isolation_resolved");
  const a = project();
  try {
    assert.equal(a.run(["lock", "acquire", "execution", "--skill", "ship-execute"]).code, 0);
    for (const st of ["preflight", "salvage", "load", "readiness"]) assert.equal(a.adv(st).code, 0, st);
    assert.equal(recs(a).length, 0);
    const r = a.adv("wave_1_dispatch");
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(recs(a).at(-1)?.by, "cursor", "the edge resolved and recorded it");
    assert.equal(recs(a).at(-1)?.isolation, "worktree");
    assert.match(r.out + r.err, /resolve-isolation/, "it says what it did and how to pass the run's flag");
  } finally { a.cleanup(); }
  const b = project();
  try {
    assert.equal(b.run(["lock", "acquire", "execution", "--skill", "ship-execute"]).code, 0);
    assert.equal(b.run(["resolve-isolation", "--flag", "false"]).out.trim(), "none");
    for (const st of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch"]) assert.equal(b.adv(st).code, 0, st);
    assert.ok(!recs(b).some((e) => e.by === "cursor"), "the run's own record is kept");
    assert.equal(JSON.parse(readFileSync(join(b.dataDir, ".readiness-left.json"), "utf8")).isolation, "none");
  } finally { b.cleanup(); }
  // The real order: readiness records the config's answer itself; that is not the run's own word,
  // so the edge still says how to pass the person's --isolation.
  const c = project();
  try {
    assert.equal(c.run(["lock", "acquire", "execution", "--skill", "ship-execute"]).code, 0);
    for (const st of ["preflight", "salvage", "load", "readiness"]) assert.equal(c.adv(st).code, 0, st);
    const rd = c.run(["readiness-check"]);
    assert.equal(rd.code, 0, rd.err);
    assert.equal(recs(c).at(-1)?.by, "readiness");
    const r = c.adv("wave_1_dispatch");
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out + r.err, /resolve-isolation --flag/, "the reminder after a readiness that had no flag");
    // readiness given the flag is the run's word: no reminder
    const d2 = project();
    try {
      assert.equal(d2.run(["lock", "acquire", "execution", "--skill", "ship-execute"]).code, 0);
      for (const st of ["preflight", "salvage", "load", "readiness"]) assert.equal(d2.adv(st).code, 0, st);
      assert.equal(d2.run(["readiness-check", "--isolation", "false"]).code, 0);
      const r2 = d2.adv("wave_1_dispatch");
      assert.equal(r2.code, 0, r2.out + r2.err);
      assert.doesNotMatch(r2.out + r2.err, /resolve-isolation --flag/);
      assert.equal(JSON.parse(readFileSync(join(d2.dataDir, ".readiness-left.json"), "utf8")).isolation, "none", "the flagged record is not overwritten");
    } finally { d2.cleanup(); }
  } finally { c.cleanup(); }
});

test("413 #11: resolve-isolation logs isolation_resolved with and without --flag", () => {
  const p = project();
  try {
    p.run(["resolve-isolation"]);
    p.run(["resolve-isolation", "--flag", "true"]);
    const ev = readEvents(p.dataDir, 5000).filter((e) => e.type === "isolation_resolved" && e.by === "resolve-isolation");
    assert.equal(ev.length, 2);
  } finally { p.cleanup(); }
});
