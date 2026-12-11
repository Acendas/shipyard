/**
 * `shipyard-data agents <spawned|stopped|live|check>` — the agent ledger (v4.5).
 *
 * Why: finished builders and reviewers used to linger until the owner asked
 * what they were and killed them. The rule is "stop an agent the moment its
 * return is accepted, unless it is being given more work" — and a rule that
 * lives only in prose is not enforced, so the ledger is event-derived and the
 * terminal gate reads it: a pipeline cannot reach a terminal while any agent
 * it spawned is still unaccounted for.
 *
 * Live set (pure over the event log, since the last `pipeline_terminal`):
 *   + every name in an `agent_spawned` event
 *   + every `worker` of a `worker_queue_claimed` event (the queue's ground truth)
 *   − every name whose latest ledger event is `agent_stopped`
 *
 *   agents spawned <name> [<name> ...] [--step <id>] [--wave <n>] [--purpose "..."]
 *   agents stopped <name> [<name> ...] [--reason done|finished|reused|dead|never_started]
 *   agents stopped --all [--reason ...]          record every live agent as stopped (after TaskStop on each)
 *   agents live [--json]                          with each agent's age
 *   agents old [--minutes <n>] [--json]           agents alive past execution.presumed_dead_minutes, any type or name
 *   agents check                                  exit 3 when any agent is live
 *
 * Old agents (after 4.1): on a real sprint one review-fix agent of the
 * project's own kind ran 68 minutes while everything behind it waited, and
 * nobody noticed: the slow-worker watch covered only claimed builders. The
 * wake-up now names every agent of the ledger older than the limit, whatever
 * its type, with what waits on it. Unnamed helpers are no ledger row (they
 * cannot be stopped by name); the hook notes them as `helper_started` and they
 * are listed as "started, not seen ending": whether one ended is not knowable
 * from the CLI (platform-features.md: only SubagentStop sees it).
 */
import { logEvent } from "./_hook_lib.mjs";
import { readEvents, liveAgents } from "./terminal-gate.mjs";
import { readMaxAgents, readPresumedDeadMinutes } from "./config-read.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCK_FILES } from "./skill-lock.mjs";
import { isTaskCompletedUnackedInEvents } from "./worker-queue.mjs";
export { liveAgents };

const REASONS = ["done", "finished", "reused", "dead", "never_started"];


function usage(msg) {
  process.stderr.write(
    `shipyard-data agents: ${msg}\n` +
      "  Usage: agents spawned <name> [<name> ...] [--step <id>] [--wave <n>] [--purpose \"...\"]\n" +
      "         agents stopped <name> [<name> ...] | --all  [--reason done|finished|reused|dead|never_started]\n" +
      "         agents live [--json]\n" +
      "         agents old [--minutes <n>] [--json]\n" +
      "         agents check\n",
  );
  process.exit(2);
}

const age = (since, now) => { const t = Date.parse(since ?? ""); return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60000)) : null; };

/** Locks held right now: session id -> when the lock was taken (ms, or -Infinity when unknown). */
function lockSessions(dataDir) {
  const out = new Map();
  for (const base of Object.values(LOCK_FILES)) {
    try {
      const o = JSON.parse(readFileSync(join(dataDir, base), "utf8"));
      if (!o || o.cleared || !o.session_id) continue;
      const t = Date.parse(o.started ?? o.started_at ?? "");
      out.set(String(o.session_id), Number.isFinite(t) ? t : -Infinity);
    } catch { /* none */ }
  }
  return out;
}

/** Unnamed helpers a session started (the hook's `helper_started`), since a time: [{ purpose, agent_type, since, minutes }]. */
export function unnamedHelpers(events, { session = null, since = null, now = Date.now() } = {}) {
  const from = since == null ? -Infinity : (typeof since === "number" ? since : Date.parse(since));
  return events.filter((e) => e?.type === "helper_started" && (!session || !e.session || e.session === session) && (!Number.isFinite(from) || Date.parse(e.ts ?? "") >= from - 1000))
    .map((e) => ({ purpose: String(e.purpose ?? ""), agent_type: String(e.agent_type ?? ""), since: e.ts ?? null, minutes: age(e.ts, now), session: e.session ?? null }));
}

/** One line for a lock release: unnamed helpers this session started and the CLI cannot see end, or "". */
export function unnamedHelpersLine(helpers) {
  if (!helpers.length) return "";
  return `${helpers.length} unnamed helper${helpers.length === 1 ? "" : "s"} started here, not seen ending (${helpers.slice(0, 3).map((h) => h.purpose || h.agent_type || "helper").join("; ")}): if the agent list still shows ${helpers.length === 1 ? "it" : "them"}, stop ${helpers.length === 1 ? "it" : "each"} (TaskStop). Give helpers a name next time, so the ledger can follow them.`;
}

/**
 * Agents alive past the limit, any type or name: ledger rows older than
 * `execution.presumed_dead_minutes`, plus unnamed helpers of a session that
 * holds a lock. [{ name, minutes, waits, kind }]
 */
export function oldAgents(dataDir, { now = Date.now(), minutes = null, events = null } = {}) {
  const limit = minutes ?? readPresumedDeadMinutes(dataDir).value;
  const ev = events ?? readEvents(dataDir, 20000);
  const typeOf = new Map(), purposeOf = new Map();
  for (const e of ev) if (e?.type === "agent_spawned" && e.agent) { if (e.agent_type) typeOf.set(String(e.agent), String(e.agent_type)); if (e.purpose) purposeOf.set(String(e.agent), String(e.purpose)); }
  const out = [];
  for (const a of liveAgents(ev)) {
    const m = age(a.since, now);
    if (m === null || m < limit) continue;
    // a builder kept for warm fixes after its return is waited on by nobody
    if (a.step && a.since && isTaskCompletedUnackedInEvents(ev, { id: a.step, claimed_at: a.since })) continue;
    const waits = a.step ? `${a.wave ? `wave ${a.wave}` : "its wave"} waits for step ${a.step}` : purposeOf.get(a.name) ? `started for: ${purposeOf.get(a.name)}` : "nothing recorded waits on it";
    out.push({ name: a.name, minutes: m, waits, kind: typeOf.get(a.name) || (a.source === "queue" ? "builder" : "agent") });
  }
  // Unnamed helpers: only those of a session holding a lock now, started since it took the lock, past the
  // limit; one count line, never a row each (none of them can be seen ending, so rows would only grow).
  const sessions = lockSessions(dataDir);
  const helpers = unnamedHelpers(ev, { now }).filter((h) => h.minutes !== null && h.minutes >= limit && h.session && sessions.has(h.session) && Date.parse(h.since ?? "") >= sessions.get(h.session) - 1000);
  const unnamed = helpers.length ? { count: helpers.length, oldest: Math.max(...helpers.map((h) => h.minutes)), purposes: [...new Set(helpers.map((h) => h.purpose).filter(Boolean))].slice(0, 3) } : null;
  return { limit, agents: out.sort((a, b) => b.minutes - a.minutes), unnamed };
}

/** Lines for the wake-up: "" when nothing is old. */
export function oldAgentsLines(o) {
  if (!o?.agents?.length && !o?.unnamed) return "";
  const parts = (o.agents ?? []).map((a) => `${a.name} [${a.kind}] ${a.minutes} min, ${a.waits}`);
  if (o.unnamed) parts.push(`${o.unnamed.count} unnamed helper${o.unnamed.count === 1 ? "" : "s"} started since the lock, not seen ending (oldest ${o.unnamed.oldest} min${o.unnamed.purposes.length ? `: ${o.unnamed.purposes.join("; ")}` : ""}): check the agent list`);
  return `OLDER THAN ${o.limit} MIN (execution.presumed_dead_minutes): ${parts.join("; ")}. ` +
    "Look at each one now: ask it with SendMessage, or read its output. One that ended or hangs: TaskStop it, then `shipyard-data agents stopped <name>`, and give its work to a new builder.\n";
}

export function main(dataDir, args = []) {
  const sub = args[0];
  const names = [];
  const o = {};
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") o.json = true;
    else if (a === "--all") o.all = true;
    else if (a.startsWith("--")) { const v = args[++i]; if (v === undefined) usage(`${a} needs a value`); o[a.slice(2)] = v; }
    else names.push(a);
  }
  if (sub === "spawned") {
    if (!names.length) usage("spawned needs at least one agent name");
    for (const n of names) logEvent(dataDir, "agent_spawned", { agent: n, step: o.step ?? "", wave: o.wave ?? "", purpose: o.purpose ?? "" });
    process.stdout.write(`agents: recorded ${names.length} spawned (${names.join(", ")})\n`);
    return;
  }
  if (sub === "stopped") {
    const reason = o.reason ?? "done";
    if (!REASONS.includes(reason)) usage(`--reason must be one of ${REASONS.join("|")}`);
    const targets = o.all ? liveAgents(readEvents(dataDir)).map((a) => a.name) : names;
    if (!o.all && !targets.length) usage("stopped needs agent names or --all");
    for (const n of targets) logEvent(dataDir, "agent_stopped", { agent: n, reason });
    process.stdout.write(targets.length ? `agents: recorded ${targets.length} stopped (${targets.join(", ")})\n` : "agents: none live\n");
    return;
  }
  if (sub === "old") {
    const r = oldAgents(dataDir, { minutes: o.minutes !== undefined && Number(o.minutes) > 0 ? Number(o.minutes) : null });
    if (o.json) process.stdout.write(JSON.stringify(r) + "\n");
    else process.stdout.write(r.agents.length || r.unnamed ? oldAgentsLines(r) : `agents: none older than ${r.limit} min\n`);
    return;
  }
  if (sub === "live" || sub === "check") {
    const live = liveAgents(readEvents(dataDir));
    const now = Date.now();
    if (o.json) process.stdout.write(JSON.stringify({ live, limit: readMaxAgents(dataDir) }) + "\n");
    else if (!live.length) process.stdout.write("agents: none live\n");
    else for (const a of live) { const m = age(a.since, now); process.stdout.write(`${a.name}${a.step ? ` (${a.step})` : ""}${a.wave ? ` wave ${a.wave}` : ""}${a.since ? ` since ${a.since}` : ""}${m !== null ? ` (${m} min)` : ""}\n`); }
    if (sub === "check" && live.length) {
      process.stderr.write(`shipyard-data agents check: ${live.length} agent(s) still live: ${live.map((a) => a.name).join(", ")} — TaskStop each one that is finished, then \`shipyard-data agents stopped <name> ...\` (or \`--all\`)\n`);
      process.exit(3);
    }
    return;
  }
  usage(`unknown subcommand "${sub ?? ""}"`);
}
