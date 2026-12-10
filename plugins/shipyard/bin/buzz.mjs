/**
 * `shipyard-data buzz <verb>` — Shipyard in a Buzz chat.
 *
 * Under a Buzz agent (buzz-acp starts claude-agent-acp, which runs Claude Code) the person sees only
 * what the agent posts with the buzz CLI. This module posts Shipyard's progress and questions to the
 * chat thread a command came from. It runs the buzz CLI and holds no Nostr code.
 *
 *   detect [--json]                                     Buzz mode, the owner and the bound thread
 *   bind --channel <uuid> --thread <event id>           the thread this command's messages go to
 *   unbind                                              post what is waiting, then forget the thread
 *   post [--mention-owner] (--text "<text>" | -)        post text to the bound thread; "-" reads stdin
 *   forward (--once | --follow [--interval <s>])        post each event of buzz.forward not posted yet
 *   ask <Q#> [--topic <slug>]                           post a question of the question list to the thread
 *
 * A question card asked in a Buzz turn never reaches the person. The card hook (bin/hooks/unattended-ask.mjs)
 * posts it here with `postCard`, binds the turn's thread when needed, and refuses the card.
 *
 * Buzz mode is on when buzz.enabled is not `off`, BUZZ_RELAY_URL and BUZZ_PRIVATE_KEY are set (buzz-acp
 * sets both for the processes it starts), and the buzz CLI is on PATH.
 *
 * State (model writes denied by the data hook):
 *   .buzz-binding.json  {channel, thread, owner, bound_at, session_id}
 *   .buzz-forward.json  {ts, n, follower}: the ts of the last record passed, how many records at that
 *                       ts were passed (ts has one-second resolution), and the pid of a running --follow.
 * `bind` starts the forward position at the end of the event log.
 */
import { accessSync, constants, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { delimiter, join } from "node:path";
import { atomicWrite, logEvent, withLockfile } from "./_hook_lib.mjs";
import { readBlockScalar } from "./config-read.mjs";
import { readEvents } from "./event-report.mjs";
import { needsYou } from "./person-steps.mjs";
import { bundleQuestion, markAskedVia, readState } from "./discuss-questions.mjs";

const HEX64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const DEFAULT_FORWARD = Object.freeze(["wave_integration_verified", "wave_integration_failed", "pipeline_stuck", "pipeline_paused", "pipeline_terminal", "quality_gate_result", "version_released"]);
export const DEFAULT_MENTION_OWNER_ON = Object.freeze(["wave_integration_failed", "pipeline_stuck", "pipeline_paused"]);
export const POLL_SECONDS = 5;
const SEND_TIMEOUT_MS = 30000;
const THREAD_LIMIT = 500;
/** The first words of the reason the card hook gives when it posted a card to the thread; the stop hooks look for them. */
export const BUZZ_POSTED = "Shipyard: this question is posted to the Buzz chat thread";
/** A running `shipyard-data buzz forward` in a background task's command line. */
export const BUZZ_FORWARD_COMMAND = /shipyard-data(?:\.(?:cmd|mjs))?["']?\s+buzz\s+forward\b/;

// ─── Settings and mode ─────────────────────────────────────────────────────

/** `[a, b]` → ["a", "b"]; absent → the default. */
function listOf(raw, fallback) {
  if (raw === undefined) return [...fallback];
  return String(raw).trim().replace(/^\[|\]$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
}

/** The `buzz:` block of config.md, with defaults for every absent key. */
export function readBuzzConfig(dataDir) {
  const get = (k) => (dataDir ? readBlockScalar(dataDir, "buzz", k) : undefined);
  const owner = String(get("owner") ?? "").trim().toLowerCase();
  return {
    enabled: String(get("enabled") ?? "").trim().toLowerCase() === "off" ? "off" : "auto",
    owner: HEX64.test(owner) ? owner : "",
    forward: listOf(get("forward"), DEFAULT_FORWARD),
    mention_owner_on: listOf(get("mention_owner_on"), DEFAULT_MENTION_OWNER_ON),
    answer_from: String(get("answer_from") ?? "").trim().toLowerCase() === "allowlist" ? "allowlist" : "owner",
  };
}

export function onPath(name, env = process.env) {
  const exts = process.platform === "win32" ? ["", ...String(env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)] : [""];
  for (const dir of String(env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      try { accessSync(join(dir, name + ext), constants.X_OK); return true; } catch { /* next */ }
    }
  }
  return false;
}

/** The owner in a NIP-OA auth tag: JSON `["auth","<owner>","<conditions>","<sig>"]` or the raw form `[auth,<owner>,<conditions>,<sig>]`. */
export function ownerFromAuthTag(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  let tag;
  try { tag = JSON.parse(s); } catch { tag = s.replace(/^\[|\]$/g, "").split(",").map((x) => x.trim()); }
  const owner = Array.isArray(tag) && tag[0] === "auth" ? String(tag[1] ?? "").toLowerCase() : "";
  return HEX64.test(owner) ? owner : null;
}

/** buzz.owner, then the owner in BUZZ_AUTH_TAG, then BUZZ_ACP_AGENT_OWNER; null when none is a 64-hex key. */
export function ownerOf(env, config) {
  if (config.owner) return config.owner;
  const fromTag = ownerFromAuthTag(env.BUZZ_AUTH_TAG);
  if (fromTag) return fromTag;
  const o = String(env.BUZZ_ACP_AGENT_OWNER ?? "").trim().toLowerCase();
  return HEX64.test(o) ? o : null;
}

/** `{on: true, relay, owner}` or `{on: false, why}`. */
export function buzzState(env = process.env, config = readBuzzConfig(null)) {
  if (config.enabled === "off") return { on: false, why: "buzz.enabled is off in config.md" };
  if (!env.BUZZ_RELAY_URL || !env.BUZZ_PRIVATE_KEY) return { on: false, why: "BUZZ_RELAY_URL or BUZZ_PRIVATE_KEY is not set: this session does not run under a Buzz agent" };
  if (!onPath("buzz", env)) return { on: false, why: "the buzz CLI is not on PATH" };
  return { on: true, relay: env.BUZZ_RELAY_URL, owner: ownerOf(env, config) };
}
export function buzzMode(env, config) {
  const s = buzzState(env, config);
  return s.on ? { relay: s.relay, owner: s.owner } : null;
}

/** Who may answer a Shipyard question: the owner, plus BUZZ_ACP_RESPOND_TO_ALLOWLIST under `answer_from: allowlist`. */
export function allowedAuthors(env, config) {
  const owner = ownerOf(env, config);
  const out = new Set(owner ? [owner] : []);
  if (config.answer_from === "allowlist") {
    for (const k of String(env.BUZZ_ACP_RESPOND_TO_ALLOWLIST ?? "").split(",")) {
      const h = k.trim().toLowerCase();
      if (HEX64.test(h)) out.add(h);
    }
  }
  return out;
}

/** The authors whose Buzz turns count as the person, or null outside Buzz (the hooks' rule then applies to every turn). */
export function personAuthors(env = process.env) {
  if (!env.BUZZ_RELAY_URL) return null;
  const config = readBuzzConfig(env.SHIPYARD_DATA || null);
  if (config.enabled === "off") return null;
  const set = allowedAuthors(env, config);
  return set.size ? set : null;
}

// ─── State files ───────────────────────────────────────────────────────────

const BUZZ_BINDING_BASENAME = ".buzz-binding.json";
const BUZZ_FORWARD_BASENAME = ".buzz-forward.json";
const bindingPath = (d) => join(d, BUZZ_BINDING_BASENAME);
const cursorPath = (d) => join(d, BUZZ_FORWARD_BASENAME);
const readJson = (p) => { try { const o = JSON.parse(readFileSync(p, "utf8")); return o && typeof o === "object" ? o : null; } catch { return null; } };
const LOCK = { ttlMs: 600000, retryMs: 100, maxRetries: 50, failOpen: true };
const withCursorLock = (dataDir, fn) => withLockfile(`${cursorPath(dataDir)}.lock`, fn, LOCK);

export function readBinding(dataDir) {
  const b = readJson(bindingPath(dataDir));
  return b && UUID.test(String(b.channel ?? "")) && HEX64.test(String(b.thread ?? "")) ? b : null;
}
function readCursor(dataDir) {
  const c = readJson(cursorPath(dataDir)) ?? {};
  return { ts: typeof c.ts === "string" ? c.ts : "", n: Number.isInteger(c.n) && c.n >= 0 ? c.n : 0, follower: c.follower ?? null };
}
const writeCursor = (dataDir, c) => atomicWrite(cursorPath(dataDir), JSON.stringify({ ts: c.ts, n: c.n, ...(c.follower ? { follower: c.follower } : {}) }) + "\n");

/** The bound thread when Buzz mode is on and a thread is bound, else null. */
export function activeBinding(dataDir, env = process.env) {
  if (!dataDir) return null;
  const b = readBinding(dataDir);
  return b && buzzState(env, readBuzzConfig(dataDir)).on ? b : null;
}

// ─── Forward position ──────────────────────────────────────────────────────

const secondOf = (ts) => { const t = Date.parse(ts); return Number.isFinite(t) ? Math.floor(t / 1000) : NaN; };

/** The position after the last record. */
export function endOf(events) {
  if (!events.length) return { ts: "", n: 0 };
  const ts = events[events.length - 1].ts;
  const s = secondOf(ts);
  return { ts, n: events.filter((e) => secondOf(e.ts) === s).length };
}

/** The records after the position, each with the position that includes it. */
export function unforwarded(events, cur) {
  const from = cur.ts ? secondOf(cur.ts) : -Infinity;
  const out = [];
  let seen = 0;
  let pos = { ts: cur.ts, n: cur.n };
  for (const e of events) {
    const s = secondOf(e.ts);
    if (!Number.isFinite(s) || s < from) continue;
    if (s === from && ++seen <= cur.n) continue;
    pos = pos.ts && secondOf(pos.ts) === s ? { ts: pos.ts, n: pos.n + 1 } : { ts: e.ts, n: 1 };
    out.push({ e, pos });
  }
  return out;
}

// ─── Messages ──────────────────────────────────────────────────────────────

/** The chat line for one event. `needs` returns the `sprint needs-you` phrase. */
export function renderEvent(e, needs) {
  const f = (k) => String(e[k] ?? "").trim();
  switch (e.type) {
    case "wave_integration_verified": return `Wave merged into ${f("working_branch") || "the working branch"} · ${needs()}`;
    case "wave_integration_failed": return `Wave integration failed: ${[f("unintegrated_branches"), f("dangling_tasks") && `commits not merged: ${f("dangling_tasks")}`].filter(Boolean).join("; ") || "shipyard-data verify-wave-integrated has the details"}`;
    case "pipeline_stuck": return `Stuck at ${f("stage")} after ${f("iterations")} tries: ${f("reason")}`;
    case "pipeline_paused": return `${f("pipeline")} paused at ${f("stage")} · ${needs()}`;
    case "pipeline_terminal": return `${f("pipeline")} finished: ${f("outcome")}`;
    case "quality_gate_result": return `Gate ${f("gate_id")}: ${f("status")}`;
    case "version_released": return `Released ${f("version")}: ${f("items")} items`;
    default: {
      const rest = Object.entries(e).filter(([k]) => k !== "ts" && k !== "type").map(([k, v]) => `${k}=${v}`).join(", ");
      return `${e.type}${rest ? `: ${rest}` : ""}`;
    }
  }
}

export function mentionsOwner(e, config) {
  if (config.mention_owner_on.includes(e.type)) return true;
  if (e.type === "pipeline_terminal") return ["escalated", "issues"].includes(String(e.outcome ?? ""));
  if (e.type === "quality_gate_result") return String(e.status ?? "") === "fail";
  return false;
}

/** The text `ask` posts for a question of the list: the summary, the question's own picture when it has one, the question and the choices. */
export function renderAsk(topic, q) {
  const story = Array.isArray(topic.stories) && topic.stories.length ? topic.stories.join(", ") : topic.story || "";
  const L = [`Shipyard question ${q.id} · ${topic.topic}${story ? ` (${story})` : ""}`];
  if (q.summary) L.push(`Summary: ${q.summary}`);
  if (q.show) L.push("", q.show, "");
  L.push(q.question);
  (q.options ?? []).forEach((o, i) => L.push(`${i + 1}. ${o.label}${i === 0 && q.summary ? " (recommended)" : ""}${o.description ? ` — ${o.description}` : ""}`));
  L.push("Reply in this thread with a number or your own words, and mention me.");
  return L.join("\n");
}

// ─── The buzz CLI ──────────────────────────────────────────────────────────

function runBuzz(args, input, env) {
  const r = spawnSync("buzz", ["--format", "json", ...args], { input, encoding: "utf8", env, timeout: SEND_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  return { code: r.error ? null : r.status, out: r.stdout ?? "", err: String(r.stderr || r.error?.message || "").trim() };
}

/**
 * Post `text` as a reply in the bound thread. `{ok, event_id}` or `{ok: false, code, error, permanent}`.
 * Exit 1 is the buzz CLI's input error or missing event: the same post fails again, so it is permanent.
 */
export function send(binding, text, { mention = null, env = process.env } = {}) {
  const args = ["messages", "send", "--channel", binding.channel, "--reply-to", binding.thread, "--content", "-"];
  if (mention) args.push("--mention", mention);
  const r = runBuzz(args, text, env);
  let reply = null;
  try { reply = JSON.parse(r.out); } catch { reply = null; }
  const id = String(reply?.event_id ?? "");
  if (r.code === 0 && reply?.accepted !== false && HEX64.test(id)) return { ok: true, event_id: id };
  const error = (reply?.accepted === false ? String(reply.message ?? "the relay did not accept the message") : r.err || r.out || "no output").replace(/\s+/g, " ").slice(0, 200);
  return { ok: false, code: r.code, error, permanent: r.code === 1 };
}

/**
 * Check that `replyId` is an answer in the bound thread: it is in the thread that holds the question's
 * post (`askedEvent`, or the bound thread root), it is not older than that post, and its author may
 * answer. `{ok: true, author}` or `{ok: false, error}`.
 */
export function verifyReply(dataDir, replyId, { askedEvent = "" } = {}, env = process.env) {
  const config = readBuzzConfig(dataDir);
  const st = buzzState(env, config);
  if (!st.on) return { ok: false, error: `--evidence buzz:… needs Buzz mode: ${st.why}` };
  const binding = readBinding(dataDir);
  if (!binding) return { ok: false, error: "no Buzz thread is bound (shipyard-data buzz bind)" };
  const r = runBuzz(["messages", "thread", "--channel", binding.channel, "--event", replyId, "--limit", String(THREAD_LIMIT)], undefined, env);
  if (r.code !== 0) return { ok: false, error: `buzz messages thread failed (exit ${r.code ?? "none"}): ${r.err.replace(/\s+/g, " ").slice(0, 160)}` };
  let events;
  try { events = JSON.parse(r.out); } catch { events = null; }
  if (!Array.isArray(events)) return { ok: false, error: "buzz messages thread printed no event list" };
  const reply = events.find((e) => e?.id === replyId);
  if (!reply) return { ok: false, error: `event ${replyId} is not in the thread buzz returned` };
  const anchor = askedEvent || binding.thread;
  const asked = events.find((e) => e?.id === anchor);
  if (!asked) return { ok: false, error: `the reply is not in the thread where the question was posted (${anchor})` };
  if (Number(reply.created_at) < Number(asked.created_at)) return { ok: false, error: "the reply is older than the question" };
  const author = String(reply.pubkey ?? "").toLowerCase();
  const allowed = allowedAuthors(env, config);
  if (!allowed.size) return { ok: false, error: "the owner is unknown: set buzz.owner in config.md" };
  if (!allowed.has(author)) return { ok: false, error: `the reply's author ${author.slice(0, 12)}… may not answer (buzz.answer_from: ${config.answer_from})` };
  return { ok: true, author };
}

/**
 * The channel and thread of a turn's `<context>` section, or null. buzz-acp writes the channel as
 * `Channel: <name> (#<uuid>)` or `Channel: <uuid>`, and the thread as `Thread root: <id>` or, for a new
 * top-level message, in the `--reply-to <id>` instruction.
 */
export function buzzContextOf(text) {
  const ctx = String(text ?? "").match(/<context>([\s\S]*?)<\/context>/)?.[1];
  if (!ctx) return null;
  const channel = ctx.match(/^Channel: (?:.*\(#)?([0-9a-fA-F-]{36})\)?\s*$/m)?.[1]?.toLowerCase() ?? "";
  const thread = (ctx.match(/^Thread root: ([0-9a-f]{64})\s*$/m) ?? ctx.match(/--reply-to `?([0-9a-f]{64})\b/))?.[1] ?? "";
  return UUID.test(channel) && HEX64.test(thread) ? { channel, thread } : null;
}

/** Bind a thread and start the forward position at the end of the log. `{ok, skipped}`, or `{ok: false}` when another buzz command holds the lock. */
export function bindThread(dataDir, { channel, thread }, { env = process.env, by = "bind" } = {}) {
  const config = readBuzzConfig(dataDir);
  const st = buzzState(env, config);
  let skipped = 0, locked = false;
  withCursorLock(dataDir, (got) => {
    if (!got) return;
    locked = true;
    const events = readEvents(dataDir).events;
    const cur = readCursor(dataDir);
    if (readBinding(dataDir)) skipped = unforwarded(events, cur).filter((x) => config.forward.includes(x.e.type)).length;
    writeCursor(dataDir, { ...cur, ...endOf(events) });
    atomicWrite(bindingPath(dataDir), JSON.stringify({ channel, thread, owner: st.owner ?? "", bound_at: new Date().toISOString(), session_id: env.CLAUDE_CODE_SESSION_ID ?? "" }) + "\n");
  });
  if (locked) { try { logEvent(dataDir, "buzz_bound", { channel, thread, skipped, by }); } catch { /* best-effort */ } }
  return { ok: locked, skipped };
}

const sameText = (a, b) => String(a ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === String(b ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Post a question card asked in a Buzz turn to that turn's thread, with the explanation written above it.
 * A card of the question list is posted as `ask` posts it and is marked asked in the thread, so its answer
 * needs the reply as evidence. Returns null when Buzz mode is off, else `{ok, event_id, id, bundle}` or
 * `{ok: false, error}`.
 */
export function postCard(dataDir, where, { question, options = [], multiSelect = false, explanation = "", recorded = null }, env = process.env) {
  const config = readBuzzConfig(dataDir);
  const st = buzzState(env, config);
  if (!st.on) return null;
  const b = readBinding(dataDir);
  if (!b || b.channel !== where.channel || b.thread !== where.thread) bindThread(dataDir, where, { env, by: "card" });
  const s = readState(dataDir);
  const t = s.current ? s.topics[s.current] : null;
  const listed = t?.questions.find((q) => (recorded && q.id === recorded.id) || (q.status === "asked" && sameText(q.question, question))) ?? null;
  const bundle = Boolean(t?.bundle && sameText(question, bundleQuestion(t.bundle.ids.length)));
  const text = listed && listed.summary
    ? renderAsk(t, listed)
    : [
        explanation.trim(),
        explanation.trim() ? "" : null,
        String(question ?? "").trim(),
        ...options.map((o, i) => `${i + 1}. ${String(o?.label ?? "").trim()}${o?.description ? ` — ${String(o.description).trim()}` : ""}`),
        `Reply in this thread with ${multiSelect ? "one or more numbers" : "a number"} or your own words, and mention me.`,
      ].filter((l) => l !== null && l !== undefined).join("\n").replace(/^\n+/, "");
  const r = send(where, text, { mention: st.owner, env });
  if (!r.ok) { try { logEvent(dataDir, "buzz_post_failed", { source: "card", code: r.code ?? "none", error: r.error, permanent: r.permanent }); } catch { /* best-effort */ } return { ok: false, error: r.error }; }
  if (listed) markAskedVia(dataDir, t.topic, listed.id, { via: "buzz", event: r.event_id });
  try { logEvent(dataDir, "buzz_question_posted", { topic: t?.topic ?? "", question: listed?.id ?? "", message: r.event_id, thread: where.thread }); } catch { /* best-effort */ }
  return { ok: true, event_id: r.event_id, id: listed?.id ?? "", bundle };
}

// ─── Forwarding ────────────────────────────────────────────────────────────

const needsPhrase = (dataDir) => { try { return needsYou(dataDir).phrase; } catch { return "you: see shipyard-data sprint needs-you"; } };

/** Post every unposted event of the forward set. `{posted, waiting, stopped}`; `stopped` says why a run ended early. */
export function forwardOnce(dataDir, env = process.env) {
  const config = readBuzzConfig(dataDir);
  const st = buzzState(env, config);
  if (!st.on) return { posted: 0, waiting: 0, stopped: `buzz is off: ${st.why}` };
  const binding = readBinding(dataDir);
  if (!binding) return { posted: 0, waiting: 0, stopped: "no thread is bound" };
  let result = { posted: 0, waiting: 0, stopped: "another forward is posting" };
  withCursorLock(dataDir, (got) => {
    if (!got) return;
    const cur = readCursor(dataDir);
    const wanted = new Set(config.forward);
    const fresh = unforwarded(readEvents(dataDir).events, cur);
    let needs = null;
    const needsLine = () => (needs ??= needsPhrase(dataDir));
    const save = (pos) => writeCursor(dataDir, { ...readCursor(dataDir), ts: pos.ts, n: pos.n });
    let posted = 0;
    for (let i = 0; i < fresh.length; i++) {
      const { e, pos } = fresh[i];
      if (!wanted.has(e.type)) continue;
      const r = send(binding, renderEvent(e, needsLine), { mention: mentionsOwner(e, config) ? st.owner : null, env });
      if (r.ok) {
        posted++;
        try { logEvent(dataDir, "buzz_posted", { source: e.type, message: r.event_id, thread: binding.thread }); } catch { /* best-effort */ }
      } else {
        try { logEvent(dataDir, "buzz_post_failed", { source: e.type, code: r.code ?? "none", error: r.error, permanent: r.permanent }); } catch { /* best-effort */ }
        if (!r.permanent) {
          if (i > 0) save(fresh[i - 1].pos);
          result = { posted, waiting: fresh.slice(i).filter((x) => wanted.has(x.e.type)).length, stopped: `a post failed (${r.error}); the next run retries it` };
          return;
        }
      }
      save(pos);
    }
    if (fresh.length) save(fresh[fresh.length - 1].pos);
    result = { posted, waiting: 0, stopped: "" };
  });
  return result;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err?.code === "EPERM"; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `forward --follow`: one follower per data folder; it ends when the thread is unbound or another follower replaces it. */
async function follow(dataDir, seconds, env) {
  const me = process.pid;
  let other = 0;
  withCursorLock(dataDir, (got) => {
    if (!got) return;
    const c = readCursor(dataDir);
    if (c.follower?.pid && c.follower.pid !== me && alive(c.follower.pid)) other = c.follower.pid;
    else writeCursor(dataDir, { ...c, follower: { pid: me, started_at: new Date().toISOString() } });
  });
  if (other) { process.stdout.write(`buzz forward: a follower is already running (pid ${other})\n`); return; }
  for (;;) {
    const r = forwardOnce(dataDir, env);
    if (r.posted || (r.stopped && r.waiting)) process.stdout.write(`buzz forward: ${r.posted} posted${r.stopped ? ` · ${r.stopped}` : ""}\n`);
    if (!readBinding(dataDir)) { process.stdout.write("buzz forward: the thread is unbound; following ends\n"); break; }
    if (readCursor(dataDir).follower?.pid !== me) { process.stdout.write("buzz forward: another follower took over\n"); return; }
    await sleep(seconds * 1000);
  }
  withCursorLock(dataDir, (got) => {
    if (!got) return;
    const c = readCursor(dataDir);
    if (c.follower?.pid === me) writeCursor(dataDir, { ...c, follower: null });
  });
}

// ─── Verbs ─────────────────────────────────────────────────────────────────

function parse(args) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (["--json", "--once", "--follow", "--mention-owner"].includes(a)) o[a.slice(2)] = true;
    else if (a.startsWith("--") && a.length > 2) {
      const v = args[++i];
      if (v === undefined) usage(`${a} needs a value`);
      o[a.slice(2)] = v;
    } else o._.push(a);
  }
  return o;
}
function usage(msg) {
  process.stderr.write(
    `shipyard-data buzz: ${msg}\n` +
      "  Usage: buzz detect [--json] | bind --channel <uuid> --thread <event id> | unbind\n" +
      "         buzz post [--mention-owner] (--text \"<text>\" | -) | forward (--once | --follow [--interval <s>]) | ask <Q#> [--topic <slug>]\n",
  );
  process.exit(2);
}
function refuse(msg) { process.stderr.write(`shipyard-data buzz: ${msg}\n`); process.exit(3); }
const short = (s) => (s ? `${s.slice(0, 8)}…` : "unknown");

export async function main(dataDir, args = [], env = process.env) {
  const sub = args[0];
  const o = parse(args.slice(1));
  const config = readBuzzConfig(dataDir);
  const st = buzzState(env, config);

  if (sub === "detect") {
    const b = readBinding(dataDir);
    if (o.json) { process.stdout.write(JSON.stringify({ on: st.on, why: st.why ?? "", relay: st.relay ?? "", owner: st.owner ?? "", binding: b }) + "\n"); return; }
    if (!st.on) { process.stdout.write(`buzz: off · ${st.why}\n`); return; }
    process.stdout.write(`buzz: on · relay ${st.relay} · owner ${st.owner ? `${st.owner.slice(0, 4)}…${st.owner.slice(-4)}` : "unknown (set buzz.owner)"} · ${b ? `bound to ${short(b.channel)} thread ${short(b.thread)}` : "no thread bound"}\n`);
    return;
  }

  if (sub === "bind") {
    const channel = String(o.channel ?? "").trim().toLowerCase();
    const thread = String(o.thread ?? "").trim().toLowerCase();
    if (!UUID.test(channel)) usage("--channel must be the channel UUID (the part between \"(#\" and \")\" on the Channel: line)");
    if (!HEX64.test(thread)) usage("--thread must be a 64-hex event id (the Thread root: line, or the --reply-to id of a new message)");
    if (!st.on) refuse(`buzz is off (${st.why}): nothing is bound`);
    const { ok, skipped } = bindThread(dataDir, { channel, thread }, { env });
    if (!ok) refuse("another buzz command holds the forward lock; try again");
    process.stdout.write(`bound to channel ${channel} thread ${short(thread)}: progress and questions go there${skipped ? ` (${skipped} earlier event${skipped === 1 ? "" : "s"} not posted were skipped)` : ""}\n`);
    return;
  }

  if (sub === "unbind") {
    const b = readBinding(dataDir);
    if (!b) { process.stdout.write("no thread is bound\n"); return; }
    const r = forwardOnce(dataDir, env);
    rmSync(bindingPath(dataDir), { force: true });
    try { logEvent(dataDir, "buzz_unbound", { thread: b.thread, posted: r.posted, waiting: r.waiting }); } catch { /* best-effort */ }
    process.stdout.write(`unbound from thread ${short(b.thread)}${r.posted ? ` after posting ${r.posted} event${r.posted === 1 ? "" : "s"}` : ""}${r.waiting ? `; ${r.waiting} could not be posted (${r.stopped})` : ""}\n`);
    return;
  }

  if (sub === "post") {
    let text = o.text;
    if (text === undefined && o._[0] === "-") { try { text = readFileSync(0, "utf8"); } catch { text = ""; } }
    text = String(text ?? "").trim();
    if (!text) usage("post needs --text \"<text>\" or - (read the text from stdin)");
    if (!st.on) refuse(`buzz is off (${st.why}): nothing posted`);
    const b = readBinding(dataDir);
    if (!b) refuse("no thread is bound: shipyard-data buzz bind --channel <uuid> --thread <event id>");
    const r = send(b, text, { mention: o["mention-owner"] ? st.owner : null, env });
    if (!r.ok) { try { logEvent(dataDir, "buzz_post_failed", { source: "post", code: r.code ?? "none", error: r.error, permanent: r.permanent }); } catch { /* best-effort */ } refuse(`the post failed (exit ${r.code ?? "none"}): ${r.error}`); }
    try { logEvent(dataDir, "buzz_posted", { source: "post", message: r.event_id, thread: b.thread }); } catch { /* best-effort */ }
    process.stdout.write(`posted ${r.event_id}\n`);
    return;
  }

  if (sub === "forward") {
    if (Boolean(o.once) === Boolean(o.follow)) usage("forward needs exactly one of --once or --follow");
    if (o.once) {
      const r = forwardOnce(dataDir, env);
      process.stdout.write(`buzz forward: ${r.posted} posted${r.stopped ? ` · ${r.stopped}` : ""}\n`);
      return;
    }
    const seconds = o.interval === undefined ? POLL_SECONDS : Number(o.interval);
    if (!Number.isFinite(seconds) || seconds < 1) usage("--interval must be 1 second or more");
    if (!st.on) { process.stdout.write(`buzz forward: buzz is off (${st.why}); nothing to follow\n`); return; }
    await follow(dataDir, seconds, env);
    return;
  }

  if (sub === "ask") {
    const id = o._[0];
    if (!id) usage("ask needs a question id (Q#)");
    if (!st.on) refuse(`buzz is off (${st.why}): ask the question card instead`);
    const b = readBinding(dataDir);
    if (!b) refuse("no thread is bound: shipyard-data buzz bind --channel <uuid> --thread <event id>");
    const s = readState(dataDir);
    const t = s.topics[o.topic ?? s.current ?? ""];
    if (!t) refuse(`no topic ${o.topic ?? s.current ?? "(none is current)"}: start one with discuss-questions start --topic <slug>`);
    const q = t.questions.find((x) => x.id === id);
    if (!q) refuse(`${id} is not in topic ${t.topic}`);
    if (!["open", "asked"].includes(q.status)) refuse(`${id} is ${q.status}: only an open question, or the one \`discuss-questions next\` handed out, is posted`);
    const r = send(b, renderAsk(t, q), { mention: st.owner, env });
    if (!r.ok) { try { logEvent(dataDir, "buzz_post_failed", { source: "ask", code: r.code ?? "none", error: r.error, permanent: r.permanent }); } catch { /* best-effort */ } refuse(`the post failed (exit ${r.code ?? "none"}): ${r.error}`); }
    markAskedVia(dataDir, t.topic, id, { via: "buzz", event: r.event_id });
    try { logEvent(dataDir, "buzz_question_posted", { topic: t.topic, question: id, message: r.event_id, thread: b.thread }); } catch { /* best-effort */ }
    process.stdout.write(
      `${id} is posted to the thread (${r.event_id}). End your turn now with no message: the person's reply in the thread starts the next turn.\n` +
        `Then record it: shipyard-data discuss-questions answer ${id} --choice <n> --evidence buzz:<the reply's Event ID>   (--text "<their own words>" in place of --choice for anything else)\n`,
    );
    return;
  }

  usage(sub ? `unknown verb "${sub}"` : "a verb is needed");
}
