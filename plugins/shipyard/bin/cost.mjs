/**
 * `shipyard-data cost estimate [--next | --draft] [--json]`: what the plan is likely to use, from what past steps used.
 *
 * Found on a real sprint (after 4.1.0): the account reached 85% of its weekly
 * limit about three hours into the build, and no figure had been shown at
 * planning. Shipyard could not have shown one: its only token numbers are the
 * optional `tokens=` on a step's return, and on that project 0 of 37 returns
 * carried one (the builder cannot see its own usage, and the orchestrator
 * passes it only when it read the transcript).
 *
 * So this file does two things:
 *   - `transcriptTokens(path)`: the one reader of an agent transcript's usage
 *     (deduplicated by message id, the four token keys summed; see
 *     docs/references/shipyard/token-usage-visibility-probe.md). A hook that
 *     sees `agent_transcript_path` logs it as `agent_tokens`.
 *   - `estimate`: per step kind, the median and quartiles of past steps'
 *     transcript tokens (finished sprints only), times the plan's steps. Always
 *     labelled with the number of past steps behind it; with fewer than
 *     MIN_HISTORY it says "no history yet" and prints no number.
 *
 * The unit is transcript tokens (input, output, cache creation and cache read).
 * It is not billed usage and not what a weekly limit counts, so this file never
 * says whether a plan fits a limit.
 *
 * History rows come from `computeCostReport(...).tasks` (report-cost.mjs), the
 * one reader of per-step token records; kinds from `loadTaskKinds`. Grouped by
 * kind only: history stores a model name and the plan a tier, and the two do
 * not join reliably.
 */
import { readFileSync } from "node:fs";
import { readEvents } from "./event-report.mjs";
import { planFile, stepRecords } from "./plan-score.mjs";
import { computeCostReport, loadTaskKinds } from "./report-cost.mjs";
import { currentSprintId, parseWaves } from "./terminal-gate.mjs";

/** Fewer past steps than this and no number is printed. */
export const MIN_HISTORY = 3;
export { transcriptTokens } from "./agent-tokens.mjs";
import { transcriptTokens } from "./agent-tokens.mjs";

/** Past steps with a token number: [{ sprint, task, kind, tokens }]. The current sprint is not history. */
export function historyRows(events, { dataDir = null, taskKinds = null, current = null } = {}) {
  const kinds = taskKinds ?? loadTaskKinds(dataDir);
  const rows = new Map();
  for (const t of computeCostReport(events, 0, { dataDir, taskKinds: kinds }).tasks) {
    if (t.tokens != null) rows.set(`${t.sprint}\u0000${t.task}`, { sprint: t.sprint, task: t.task, kind: t.kind, tokens: t.tokens });
  }
  // `agent_tokens` (logged from a transcript by a hook) fills a step whose return carried no number.
  // One agent stops more than once and each stop logs its transcript's running total: keep the
  // latest per transcript, then add the transcripts of one step (a redispatch is another agent).
  const perTranscript = new Map();
  for (const e of events) {
    if (e.type !== "agent_tokens" || typeof e.step !== "string" || !e.step) continue;
    const n = Number(e.tokens);
    if (!Number.isFinite(n) || n <= 0) continue;
    const sprint = typeof e.sprint === "string" && e.sprint.trim() ? e.sprint.trim() : "unknown";
    perTranscript.set(`${sprint}\u0000${e.step}\u0000${e.transcript ?? perTranscript.size}`, { sprint, step: e.step, kind: e.kind, n });
  }
  for (const { sprint, step, kind, n } of perTranscript.values()) {
    const k = `${sprint}\u0000${step}`;
    const r = rows.get(k);
    if (r && !r.fromAgents) continue; // the return's own number wins
    rows.set(k, { sprint, task: step, kind: kinds.get(step) ?? (typeof kind === "string" && kind ? kind : "unknown"), tokens: (r?.tokens ?? 0) + n, fromAgents: true });
  }
  return [...rows.values()].filter((r) => !current || r.sprint !== current).map(({ fromAgents, ...r }) => r);
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}
const stats = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, q1: quantile(s, 0.25), median: quantile(s, 0.5), q3: quantile(s, 0.75) };
};

/**
 * The estimate for `plan` (a list of { id, kind }) from `history` rows.
 * A kind with at least MIN_HISTORY past steps uses its own numbers; the others
 * use all past steps together. Fewer than MIN_HISTORY past steps: no number.
 */
export function estimate(history, plan, accepted = null) {
  const all = stats(history.map((r) => r.tokens));
  if (all.n < MIN_HISTORY) return { history: all.n, steps: plan.length, enough: false };
  const byKind = new Map();
  for (const r of history) { if (!byKind.has(r.kind)) byKind.set(r.kind, []); byKind.get(r.kind).push(r.tokens); }
  const kinds = new Map();
  let low = 0, mid = 0, high = 0, pooled = 0;
  for (const step of plan) {
    const own = byKind.get(step.kind);
    const s = own && own.length >= MIN_HISTORY ? stats(own) : all;
    if (s === all) pooled++;
    low += s.q1; mid += s.median; high += s.q3;
    const k = kinds.get(step.kind) ?? { kind: step.kind, steps: 0, n: s === all ? 0 : s.n, median: s.median };
    k.steps++;
    kinds.set(step.kind, k);
  }
  // The biggest past sprint, only among sprints where every accepted step has a number:
  // a partial sum compared with a whole-plan estimate would always look small.
  const bySprint = new Map();
  for (const r of history) if (r.sprint !== "unknown") { const b = bySprint.get(r.sprint) ?? { tokens: 0, steps: 0 }; b.tokens += r.tokens; b.steps++; bySprint.set(r.sprint, b); }
  let biggest = null, partial = 0;
  for (const [sprint, b] of bySprint) {
    const of = accepted?.get(sprint);
    if (!of || b.steps < of) { partial++; continue; }
    if (!biggest || b.tokens > biggest.tokens) biggest = { sprint, tokens: b.tokens, steps: b.steps };
  }
  return { history: all.n, steps: plan.length, enough: true, low, mid, high, pooled, kinds: [...kinds.values()], biggest, partial_sprints: partial };
}

/** The plan's steps: [{ id, kind }], from the wave list and the step files. */
export function planSteps(dataDir, opts = {}) {
  let text = "";
  try { text = readFileSync(planFile(dataDir, opts), "utf8"); } catch { return []; }
  const ids = new Set(parseWaves(text).flatMap((w) => w.tasks ?? []));
  const recs = stepRecords(dataDir, ids);
  return [...ids].map((id) => ({ id, kind: recs.get(id)?.kind ?? "unknown" }));
}

export const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/** The one line planning and readiness print, then detail lines. */
export function renderEstimate(e) {
  if (!e.steps) return ["COST · no plan to estimate yet."];
  if (!e.enough) {
    return [`COST · no history yet: ${e.history} past step(s) carry a token count (${MIN_HISTORY} needed), so no estimate is given for these ${e.steps} steps.`];
  }
  const cmp = e.biggest ? `; ${e.mid > e.biggest.tokens ? "more" : "less"} than the biggest past sprint, ${e.biggest.sprint} (${fmt(e.biggest.tokens)})` : "";
  const L = [`COST · estimate from ${e.history} past steps: ${fmt(e.low)} to ${fmt(e.high)} transcript tokens for ${e.steps} steps (median ${fmt(e.mid)}${cmp}).`];
  if (!e.biggest && e.partial_sprints) L.push(`  No past sprint has a number for every step (${e.partial_sprints} with some), so none is compared.`);
  for (const k of e.kinds) L.push(`  ${k.kind}: ${k.steps} step(s) × ${fmt(k.median)}${k.n ? ` (median of ${k.n} past ${k.kind} steps)` : " (no history of this kind: median of all past steps)"}`);
  L.push("  Transcript tokens: input, output and cache, from agent transcripts. Not billed usage, and not what a weekly limit counts.");
  return L;
}

export function main(dataDir, args = []) {
  if (args[0] !== "estimate") {
    process.stderr.write("shipyard-data cost: usage: cost estimate [--next | --draft] [--json]\n");
    process.exit(2);
  }
  const opts = { next: args.includes("--next"), draft: args.includes("--draft") };
  let events = [];
  try { events = readEvents(dataDir).events; } catch { events = []; }
  let current = null;
  try { current = currentSprintId(dataDir); } catch { current = null; }
  const accepted = new Map();
  for (const t of computeCostReport(events, 0, { dataDir }).tasks) if (t.sprint !== current) accepted.set(t.sprint, (accepted.get(t.sprint) ?? 0) + 1);
  const e = estimate(historyRows(events, { dataDir, current }), planSteps(dataDir, opts), accepted);
  process.stdout.write((args.includes("--json") ? JSON.stringify(e) : renderEstimate(e).join("\n")) + "\n");
}
