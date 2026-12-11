/**
 * Token recording for the cost estimate (after 4.1). A leaf so the Stop hook can load it.
 *
 * `transcriptTokens(path)` is the one reader of an agent transcript's usage
 * (docs/references/shipyard/token-usage-visibility-probe.md: no hook input
 * carries usage, the transcript does; dedupe by message id).
 * `noteAgentTokens(dataDir, hookInput)` runs from the Stop / SubagentStop hook
 * for a Shipyard agent that works on one step: a named agent's Stop gives its
 * own `transcript_path`, an unnamed one's SubagentStop `agent_transcript_path`
 * (platform-features.md § Stop inputs). The step is the brief's `Task ID:` line, or the
 * `--task <id>` / `task-return <id>` the worker prompt names.
 * Each stop logs the transcript's running total; the reader keeps the latest.
 * Anything unreadable logs nothing.
 *
 * Hot path (review 413 #10): a stop reads the transcript once, whole, and only
 * when its size changed since the last `agent_tokens` event for it (the event
 * carries `bytes`; looked up in the last 256 KB of the event log, so a miss
 * only means one more read). A transcript over `MAX_TRANSCRIPT_BYTES` is not
 * read: `agent_tokens_skipped` says so, once per size.
 */
import { closeSync, openSync, readFileSync as fsReadFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { EVENTS_LOG_NAME, logEvent } from "./_hook_lib.mjs";

/** The most a stop reads of one transcript. Past it nothing is recorded, and an event says so. */
export const MAX_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
const STEP_HEAD_BYTES = 64 * 1024;
const EVENTS_TAIL_BYTES = 256 * 1024;

let readFileSync = fsReadFileSync;
/** Tests only: watch the reads. null restores the real reader. */
export function setReader(fn) { readFileSync = fn ?? fsReadFileSync; }
import { parseFrontmatter } from "./terminal-gate.mjs";

const TOKEN_KEYS = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

/**
 * Transcript tokens of one agent transcript (jsonl): every assistant message's
 * `message.usage`, counted once per `message.id`. null when the file cannot be
 * read or holds no usage: absent, never 0.
 */
export function transcriptTokens(path) {
  let text;
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  return tokensOfText(text);
}

/** The same count over text already read. */
export function tokensOfText(text) {
  const seen = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const m = o?.message;
    const u = m?.usage;
    if (!u || typeof u !== "object") continue;
    let sum = 0;
    for (const k of TOKEN_KEYS) { const n = Number(u[k]); if (Number.isFinite(n) && n > 0) sum += n; }
    // A message is written once per content block with the same usage: keep the largest, once.
    const id = typeof m.id === "string" && m.id ? m.id : `line:${seen.size}`;
    seen.set(id, Math.max(seen.get(id) ?? 0, sum));
  }
  if (!seen.size) return null;
  const total = [...seen.values()].reduce((a, b) => a + b, 0);
  return total > 0 ? total : null;
}


const STEP_AGENT = /(^|:)shipyard-(disciplined-builder|unit-writer|operational-task)$/;
const ID = "([A-Z]{1,3}-?[A-Z0-9]*\\d+)\\b";
// The dispatch brief's `Task ID:` line; else the claim or the return the worker prompt names (pipeline-wave.md).
const STEP_IN_BRIEF = [new RegExp(`Task ID:[ \\t]*${ID}`), new RegExp(`--task[ \\t]+<?${ID}`), new RegExp(`task-return[ \\t]+${ID}`)];

/** The step a transcript works on: the first `Task ID:` line of its first user message, or null. */
export function transcriptStep(text) {
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o?.type !== "user" && o?.message?.role !== "user") continue;
    const text = JSON.stringify(o.message?.content ?? "");
    for (const re of STEP_IN_BRIEF) { const m = text.match(re); if (m) return m[1]; }
    return null;
  }
  return null;
}

/** The last `agent_tokens` / `agent_tokens_skipped` event for a transcript hash in the log's tail, or null. */
function lastFor(dataDir, hash) {
  let fd = null;
  try {
    const path = join(dataDir, EVENTS_LOG_NAME);
    const size = statSync(path).size;
    const start = Math.max(0, size - EVENTS_TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    fd = openSync(path, "r");
    readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= (start > 0 ? 1 : 0); i--) {
      if (!lines[i].includes(hash)) continue;
      try { const e = JSON.parse(lines[i]); if ((e.type === "agent_tokens" || e.type === "agent_tokens_skipped") && e.transcript === hash) return e; } catch { /* torn */ }
    }
    return null;
  } catch { return null; } finally { if (fd !== null) try { closeSync(fd); } catch { /* closed */ } }
}

export function noteAgentTokens(dataDir, hookInput) {
  if (!dataDir || !hookInput || !STEP_AGENT.test(String(hookInput.agent_type ?? ""))) return null;
  const path = hookInput.agent_transcript_path || hookInput.transcript_path;
  if (!path) return null;
  let bytes;
  try { bytes = statSync(path).size; } catch { return null; }
  const transcript = createHash("sha256").update(String(path)).digest("hex").slice(0, 12);
  const last = lastFor(dataDir, transcript);
  if (last && Number(last.bytes) === bytes) return null; // nothing new since the last stop
  if (bytes > MAX_TRANSCRIPT_BYTES) {
    try { logEvent(dataDir, "agent_tokens_skipped", { transcript, bytes, reason: "too_large", limit: MAX_TRANSCRIPT_BYTES, agent_type: String(hookInput.agent_type) }); } catch { /* best effort */ }
    return null;
  }
  let text;
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  const head = text.slice(0, STEP_HEAD_BYTES);
  // A first message longer than the head is cut and does not parse: its raw text still holds the brief's line.
  const step = transcriptStep(head) ?? (() => { for (const re of STEP_IN_BRIEF) { const m = head.match(re); if (m) return m[1]; } return null; })();
  const tokens = tokensOfText(text);
  if (!step || !tokens) return null;
  let sprint = "";
  try { sprint = String(parseFrontmatter(fsReadFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")).id ?? "").trim(); } catch { sprint = ""; }
  const rec = { step, tokens, bytes, agent_type: String(hookInput.agent_type), transcript, ...(sprint ? { sprint } : {}) };
  logEvent(dataDir, "agent_tokens", rec);
  return rec;
}
