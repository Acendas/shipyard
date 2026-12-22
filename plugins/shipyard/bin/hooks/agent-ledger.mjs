/**
 * PreToolUse hook for Agent and TaskStop: the agent ledger keeps itself (v4.9.1).
 *
 * The ledger (`shipyard-data agents`) stops finished agents from lingering,
 * but only /ship-execute recorded into it, and only because its prose said
 * so. In a real /ship-discuss a design deep-dive finished and then sat in the
 * agent list for a quarter of an hour: nothing recorded it, so nothing could
 * notice it. This hook records what actually happens, for every Shipyard
 * command:
 *   Agent    with a `name`, while THIS session holds a Shipyard lock
 *            (planning or execution)            → `agent_spawned`
 *   TaskStop on a name the ledger lists as live → `agent_stopped`
 * `lock release` then refuses while an agent this command started is still
 * listed, and the execute gates read the same ledger as before.
 *
 * Scoped to a held lock so an agent the user starts for unrelated work in
 * the same project is never recorded. Any error is swallowed (fail open).
 *
 * One refusal (v4.11.1): a builder spawned on a model other than the one the
 * step is routed to. Routing (size, risk, the ladder) picks the model; in a
 * real sprint the orchestrator resolved it once and reused it from memory, so
 * small steps kept running on Sonnet after they were routed to Haiku. The
 * hook compares the `model:` of every `shipyard-disciplined-builder` spawn
 * named after a step with `tierFor()` and denies a mismatch, naming the model
 * to use.
 *
 * A second refusal (v4.18): a named agent that would take the project past
 * `execution.max_agents` (default 100) alive at once.
 *
 * A third refusal (4.1): a builder spawned as the wrong agent. A code-only
 * step (`stepVerify` says "deferred") is written by the short unit writer;
 * every other step, and every milestone fix, by the full builder. The
 * wrapper picks the agent from the plan, and this hook holds it to that the
 * same way it holds the model. Nothing else is ever blocked.
 *
 * One note (after 4.1.1, gapD): a non-Shipyard agent sent to fix a finding
 * of a story that waits for its confirming round (fixOutsideSpawn).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LOCK_FILES } from "../skill-lock.mjs";
import { logEvent } from "../_hook_lib.mjs";
import { readEvents, readSprintEvents, liveAgents, storySettled } from "../terminal-gate.mjs";
import { tierFor } from "../model-for.mjs";
import { readMaxAgents, effectiveVerifyMode } from "../config-read.mjs";
import { stepVerify } from "../milestone.mjs";

const STEP_IN_NAME = /(?:^|-)([PT]\d{3,})$/;
export const FULL_BUILDER = "shipyard:shipyard-disciplined-builder";
export const UNIT_WRITER = "shipyard:shipyard-unit-writer";
const BUILDER_TYPE = /(?:^|:)shipyard-(disciplined-builder|unit-writer)$/;
const COORDINATOR_TYPE = /(?:^|:)shipyard-track-coordinator$/;

/**
 * A builder for a known step must run on the model its step is routed to.
 * Returns a deny reason, or null. Only inside /ship-execute; only for the
 * builder agent; only when the step has a record and routing names a model.
 */
export function wrongBuilderModel(dataDir, hookInput) {
  const input = hookInput?.tool_input ?? {};
  if (hookInput?.tool_name !== "Agent" || !BUILDER_TYPE.test(String(input.subagent_type ?? ""))) return null;
  const m = String(input.name ?? "").match(STEP_IN_NAME);
  if (!m) return null;
  if (spawnScope(dataDir, hookInput) !== "ship-execute") return null;
  const t = tierFor(dataDir, "build", m[1]);
  if (!t.known || !t.model || t.ladder.exhausted) return null;
  const given = String(input.model ?? "").trim();
  if (given === t.model) return null;
  return {
    step: m[1], expected: t.model, given: given || "(none)", tier: t.tier,
    reason: `${input.name} must run on ${t.model}: step ${m[1]} is routed to the ${t.tier} tier${t.ladder.attempt ? ` (dispatch ${t.ladder.attempt + 1}, one rung up per failed attempt)` : ""}, and this spawn asks for ${given || "no model"}. ` +
      `Spawn it again with model: "${t.model}". Resolve every step at its own dispatch (\`shipyard-data resolve-model build --subject ${m[1]}\` prints model and effort); never reuse the model of an earlier step.`,
  };
}

/**
 * The Shipyard command a spawn belongs to, or null: ONE test for all four
 * two refusing checks here (agent, model; the count and the ledger record stay with the lock holder), so a nested spawn is
 * treated the same by each. Either this session holds a Shipyard lock, or the
 * spawn comes from inside a track coordinator while the execution lock is
 * held (then it belongs to /ship-execute).
 *
 * Not proven: whether a named agent's PreToolUse carries its own session id
 * or the parent's. platform-features.md records that a named agent's Stop
 * has its own session id and that a subagent's tool call carries
 * `agent_type`; the PreToolUse session id of a coordinator's Agent call was
 * not probed. The coordinator branch covers the first case; if it is the
 * parent's id, the session test already matches and the branch is never
 * reached. Only the coordinator is trusted this way: any other agent in
 * another session stays outside.
 */
export function spawnScope(dataDir, hookInput) {
  if (!dataDir) return null;
  const session = hookInput?.session_id ? String(hookInput.session_id) : "";
  const held = heldSkill(dataDir, session);
  if (held) return held;
  if (!COORDINATOR_TYPE.test(String(hookInput?.agent_type ?? ""))) return null;
  try {
    const o = JSON.parse(readFileSync(join(dataDir, LOCK_FILES.execution), "utf8"));
    return o && !o.cleared && o.skill === "ship-execute" ? "ship-execute" : null;
  } catch { return null; }
}

/** Is there a step file for this id (spec/steps or the legacy spec/tasks)? Any read problem is "no". */
function stepFileFound(dataDir, id) {
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    if (names.some((n) => n.endsWith(".md") && (n === `${id}.md` || n.startsWith(`${id}-`)))) return true;
  }
  return false;
}

/**
 * A builder must be the agent its step calls for (4.1). Returns a deny
 * verdict `{ reason, context, step, expected, given }`, or null. Only for a
 * builder agent named `builder-<step>` or `fix-<...>-<step>` inside
 * /ship-execute:
 *   fix-...           always the full builder: a milestone fix runs
 *                     `Verify: step` on a step the plan still calls deferred
 *   step "deferred"   the unit writer
 *   any other step    the full builder, but only when its step file was
 *                     found: an unreadable step or folder never denies
 * Wrong in the safe direction is never refused: the full builder for an
 * unreadable step is always allowed.
 */
export function wrongBuilderAgent(dataDir, hookInput) {
  const input = hookInput?.tool_input ?? {};
  if (!dataDir || hookInput?.tool_name !== "Agent") return null;
  const type = String(input.subagent_type ?? "");
  const kind = (type.match(BUILDER_TYPE) || [])[1];
  if (!kind) return null;
  const name = String(input.name ?? "").trim();
  const m = name.match(STEP_IN_NAME);
  if (!m) return null;
  const fix = name.startsWith("fix-");
  if (!fix && !name.startsWith("builder-")) return null;
  if (spawnScope(dataDir, hookInput) !== "ship-execute") return null;
  // Only a project really in milestone mode has unit writers; elsewhere neither builder is refused
  // (a unit writer there is caught by task-return, which refuses verify=deferred with exit 3).
  if (effectiveVerifyMode(dataDir) !== "milestone") return null;
  const step = m[1];
  let expected;
  if (fix) expected = "disciplined-builder";
  else {
    let verify = "step";
    try { verify = stepVerify(dataDir, step); } catch { verify = "step"; }
    if (verify === "deferred") expected = "unit-writer";
    else if (stepFileFound(dataDir, step)) expected = "disciplined-builder";
    else return null;
  }
  if (kind === expected) return null;
  const want = expected === "unit-writer" ? UNIT_WRITER : FULL_BUILDER;
  const why = fix
    ? `${name} is a milestone fix: it runs the full cycle with its own probe`
    : expected === "unit-writer"
      ? `step ${step} is code-only (\`shipyard-data milestone status --json\` lists it as deferred)`
      : `step ${step} proves itself (\`shipyard-data milestone status --json\` does not list it as deferred)`;
  return {
    step, expected: want, given: type,
    reason: `Shipyard: ${name} must be started as ${want.replace(/^shipyard:/, "")}, not ${type.replace(/^shipyard:/, "")}.`,
    context: `Spawn ${name} again with subagent_type: "${want}", the same name, model and brief: ${why}. ` +
      "deferred → shipyard:shipyard-unit-writer; anything else, every task, hotfix and fix-<story>-<step> → shipyard:shipyard-disciplined-builder (dispatching-task-loop, Which agent). This is a routing slip: emit no dispatch_attempt for it.",
  };
}

/**
 * No more than `execution.max_agents` (default 100) agents alive at once
 * (v4.18, the owner's rule). Counted from the ledger: every named agent a
 * Shipyard command started and has not stopped, in any session. Returns a
 * deny reason, or null. An agent with no name is not in the ledger and is
 * never refused here.
 */
export function tooManyAgents(dataDir, hookInput) {
  const input = hookInput?.tool_input ?? {};
  if (hookInput?.tool_name !== "Agent") return null;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) return null;
  // The count and the record stay with the session that holds the lock: main
  // is the one that stops agents, and a coordinator has no TaskStop, so a
  // nested builder recorded here would be a row nobody closes (the wave gate
  // and the lock release read the ledger). spawnScope is for the two checks
  // that only refuse a wrong spawn.
  if (!heldSkill(dataDir, hookInput?.session_id ? String(hookInput.session_id) : "")) return null;
  const cap = readMaxAgents(dataDir);
  const live = liveAgents(readEvents(dataDir, 20000));
  if (live.some((a) => a.name === name) || live.length < cap) return null; // the same name again replaces itself
  return {
    live: live.length, cap,
    reason: `${live.length} agents are already running in this project (limit execution.max_agents = ${cap}). ` +
      `Do not start ${name} yet: wait for one to return, or stop the finished ones (\`shipyard-data agents live\` lists them, \`shipyard-data agents stopped <name>\` records one that ended). ` +
      "The owner changes the limit with `shipyard-data config set-max-agents <n>`.",
  };
}

/**
 * Fix work sent outside the steps (gapD D2c). In a real sprint 0 of 140
 * review fixes went through `fix-step add`: the session sent them to general
 * agents and the project's own scripts, and no Shipyard check saw them. When
 * this session holds the execution lock, a story waits for its confirming
 * round, and a spawn of a non-Shipyard agent names that story or one of its
 * finding ids, the spawn is noted (`fix_outside_steps_spawn`) and the session
 * gets one line naming `fix-step add`. Never denied: capture and other work
 * must not be blocked. Bounded: one small ledger file, the capped event read
 * the other checks use, and the first 20,000 characters of the prompt.
 */
export function fixOutsideSpawn(dataDir, hookInput) {
  const input = hookInput?.tool_input ?? {};
  if (!dataDir || hookInput?.tool_name !== "Agent") return null;
  const type = String(input.subagent_type ?? "general-purpose");
  if (/^shipyard:/.test(type)) return null;
  if (spawnScope(dataDir, hookInput) !== "ship-execute") return null;
  let ledger;
  try {
    const raw = readFileSync(join(dataDir, "sprints", "current", ".story-reviews.json"), "utf8");
    if (raw.length > 2 * 1024 * 1024) return null;
    ledger = JSON.parse(raw);
  } catch { return null; }
  const stories = Object.keys(ledger?.stories ?? {}).filter((id) => /^[A-Z]-?\d+[a-z]?$/.test(id)).slice(0, 200);
  if (!stories.length) return null;
  const text = `${String(input.prompt ?? "").slice(0, 20000)}\n${String(input.description ?? "").slice(0, 500)}`;
  const named = stories.filter((id) => new RegExp(`\\b${id}\\b`).test(text));
  if (!named.length) return null;
  let sprint = "";
  try { sprint = (readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8").match(/^id:\s*["']?([^"'\s]+)/m) ?? [])[1] ?? ""; } catch { sprint = ""; }
  // rev-E F10: the sprint's whole window, the same reader as the gate (never a fixed tail).
  const events = sprint ? readSprintEvents(dataDir, sprint) : readEvents(dataDir, 20000);
  const waiting = named.filter((id) => storySettled(events, id, sprint || null).awaiting);
  if (!waiting.length) return null;
  const story = waiting[0];
  const finding = (text.match(new RegExp(`\\b${story}-r\\d+-\\d+\\b`)) ?? [])[0] ?? "";
  return {
    story, finding, type: type.slice(0, 80),
    context: `Shipyard: ${story} waits for its confirming round, and this agent is not a Shipyard builder, so its fix is outside the steps. ` +
      `Fix work goes through \`shipyard-data sprint fix-step add\` (a step, a builder, its probe). Work already done outside: \`shipyard-data sprint fix-step adopt --story ${story} --commits <shas>\`, or the confirming round will not count. Add \`--finding <id>\` only for a finding those commits fixed: a commit after that finding's round that changes its file (any other finding stays open).`,
  };
}

/** The Shipyard skill whose lock this session holds, or null. */
export function heldSkill(dataDir, sessionId) {
  for (const base of Object.values(LOCK_FILES)) {
    try {
      const o = JSON.parse(readFileSync(join(dataDir, base), "utf8"));
      if (!o || !o.skill || o.cleared) continue;
      if (!o.session_id || !sessionId || o.session_id === sessionId) return String(o.skill);
    } catch { /* no lock file */ }
  }
  return null;
}

export function record(dataDir, hookInput) {
  if (!dataDir || !hookInput) return null;
  const input = hookInput.tool_input ?? {};
  const session = hookInput.session_id ? String(hookInput.session_id) : "";
  // The platform refused the spawn after this hook recorded it (probed on CLI 2.1.355: past the limit on
  // subagents running at once, the Agent call fails with "Concurrent subagent limit reached … has not
  // started"). Without this the ledger kept an agent that never ran, and the gates waited for it.
  if (hookInput.hook_event_name === "PostToolUseFailure") {
    if (hookInput.tool_name !== "Agent") return null;
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) return null;
    // Only the refusal that was seen: any other failure may be of an agent that ran, or of a second call that
    // named a live one. A row left open is a hold someone sees; a row closed wrongly is a gate that passes.
    if (!NOT_STARTED.test(String(hookInput.error ?? ""))) return null;
    const events = readEvents(dataDir, 20000);
    let at = -1;
    for (let i = events.length - 1; i >= 0; i--) if (events[i]?.type === "agent_spawned" && events[i].agent === name) { at = i; break; }
    if (at < 0 || events[at].via !== "hook" || String(events[at].session ?? "") !== session) return null; // not the spawn this session's call recorded
    if (liveAgents(events.slice(0, at)).some((a) => a.name === name)) return null; // the name was alive before this call: that agent is still running
    if (!liveAgents(events).some((a) => a.name === name)) return null;
    logEvent(dataDir, "agent_stopped", { agent: name, reason: "never_started", via: "hook", session });
    return { type: "agent_stopped", agent: name };
  }
  // The model that really ran (CLI 2.1.355: the Agent result carries `resolvedModel`). The routed model is what
  // was asked for; this is what the platform started, and the review counts steps by it.
  if (hookInput.hook_event_name === "PostToolUse") {
    if (hookInput.tool_name !== "Agent") return null;
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const skill = heldSkill(dataDir, session);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) || !skill) return null;
    let resp = hookInput.tool_response;
    if (typeof resp === "string") { try { resp = JSON.parse(resp); } catch { resp = null; } }
    const model = typeof resp?.resolvedModel === "string" ? resp.resolvedModel.trim().slice(0, 80) : "";
    if (!/^[A-Za-z0-9][A-Za-z0-9._:\[\]-]*$/.test(model)) return null;
    logEvent(dataDir, "agent_model", { agent: name, model, agent_type: String(input.subagent_type ?? "").slice(0, 80), via: "hook", session, skill });
    return { type: "agent_model", agent: name, model };
  }
  if (hookInput.tool_name === "Agent") {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const skill = heldSkill(dataDir, session); // not spawnScope: see tooManyAgents
    if (!skill) return null;
    const type = String(input.subagent_type ?? "").slice(0, 80);
    if (!name) {
      if (hookInput.agent_id || hookInput.agent_type) return null; // a helper's own helper: its parent is what the person sees
      // An unnamed helper has no name to stop or to look up, so it is never a ledger row (the lock
      // release and the gates would wait on a row nobody can close). It is noted, so the wake-up and
      // the lock release can say "started, not seen ending" (after 4.1: one sat in the agent list after
      // planning released its lock). Its end is visible only at SubagentStop, which this hook is not.
      logEvent(dataDir, "helper_started", { purpose: String(input.description ?? "").slice(0, 80), agent_type: type, background: input.run_in_background === true, via: "hook", session, skill });
      return null; // noted, but nothing was recorded in the ledger
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) return null;
    logEvent(dataDir, "agent_spawned", { agent: name, purpose: String(input.description ?? "").slice(0, 80), agent_type: type, via: "hook", session, skill });
    return { type: "agent_spawned", agent: name };
  }
  if (hookInput.tool_name === "TaskStop") {
    const id = typeof input.task_id === "string" ? input.task_id.trim() : "";
    if (!id) return null;
    if (!liveAgents(readEvents(dataDir, 20000)).some((a) => a.name === id)) return null;
    logEvent(dataDir, "agent_stopped", { agent: id, reason: "done", via: "hook", session });
    return { type: "agent_stopped", agent: id };
  }
  return null;
}

/** The platform's refusal to start one more subagent (CLI 2.1.355): "Concurrent subagent limit reached: N are already running, so this one has not started." */
const NOT_STARTED = /Concurrent subagent limit reached|this one has not started/i;

export function run(hookInput, env) {
  const dataDir = (env && env.SHIPYARD_DATA) || process.env.SHIPYARD_DATA;
  if (hookInput?.hook_event_name === "PostToolUseFailure" || hookInput?.hook_event_name === "PostToolUse") { try { record(dataDir, hookInput); } catch { /* fail open */ } return 0; }
  // The agent first: the model a step is routed to is the same for either builder, so a wrong agent is the slip to name.
  let agent = null;
  try { agent = wrongBuilderAgent(dataDir, hookInput); } catch { agent = null; }
  if (agent) {
    try { logEvent(dataDir, "builder_agent_refused", { step: agent.step, expected: agent.expected, given: agent.given, agent: String(hookInput.tool_input?.name ?? "") }); } catch { /* best-effort */ }
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: agent.reason, additionalContext: agent.context } }));
    return 0; // the spawn did not happen: nothing to record
  }
  let wrong = null;
  try { wrong = wrongBuilderModel(dataDir, hookInput); } catch { wrong = null; }
  if (wrong) {
    try { logEvent(dataDir, "builder_model_refused", { step: wrong.step, expected: wrong.expected, given: wrong.given, tier: wrong.tier }); } catch { /* best-effort */ }
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: wrong.reason } }));
    return 0; // the spawn did not happen: nothing to record
  }
  let many = null;
  try { many = tooManyAgents(dataDir, hookInput); } catch { many = null; }
  if (many) {
    try { logEvent(dataDir, "agent_spawn_refused", { agent: String(hookInput.tool_input?.name ?? ""), live: many.live, cap: many.cap }); } catch { /* best-effort */ }
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: many.reason } }));
    return 0;
  }
  let outside = null;
  try { outside = fixOutsideSpawn(dataDir, hookInput); } catch { outside = null; }
  if (outside) {
    try { logEvent(dataDir, "fix_outside_steps_spawn", { story: outside.story, finding: outside.finding || undefined, agent: String(hookInput.tool_input?.name ?? "").slice(0, 64), agent_type: outside.type }); } catch { /* best-effort */ }
  }
  try { record(dataDir, hookInput); } catch { /* fail open */ }
  // A note, never a decision: no permissionDecision key, so the spawn goes on as it would.
  if (outside) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: outside.context } }));
  return 0;
}
