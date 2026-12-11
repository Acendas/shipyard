/**
 * `shipyard-data coverage draft|record|check|show|waive` (4.1.1)
 *
 * Two story critics read four stories against their tickets and missed about
 * twenty ticket rules with no scenario, two scenarios that contradicted the
 * story's own decisions, and a planner-added change no scenario named. A
 * critic's reading is not a record. Now the mapping is one:
 *
 *   <data>/coverage/<story>.json
 *     { story, source: "ticket"|"owner", requirements: [{ text, scenarios: ["AC-1"] } | { text, none: "<reason>" }], recorded_at }
 *
 * `draft` cuts the story's source into sentences (the ticket text as pulled,
 * kept in the story's upstream section) so the session maps them and does not
 * pick which to list. `check` refuses:
 *   - a requirement with neither a scenario nor `none: "<reason>"`;
 *   - a scenario id the story does not have;
 *   - a quote that is not in the pulled text, and a sentence of the pulled text
 *     the list leaves out (only when the pulled text is stored: else a note).
 * A scenario that no requirement maps to is reported, never refused.
 *
 * The gate (wired in spec-state-cli: `story set-status approved` from proposed):
 * a story whose own ticket is known needs a passing record while
 * `execution.ticket_coverage` is true (default). Never held: a story with no
 * ticket, a story in a sprint that already started (warn only), a story the
 * owner waived (`coverage waive --answer`). A story approved before this
 * release never passes through approval again, so it is never held either.
 *
 * Also registers the plan check `journey:` (finding 48): when a plan story has
 * `@e2e` scenarios and a journey could run before the sprint's end, a
 * milestone runs it (the journey tests of a real sprint first ran at hour 6).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { isStoryId } from "./vocab.mjs";
import { parseWaves, readEvents, sprintStoryIds } from "./terminal-gate.mjs";
import { acList } from "./spec-state-cli.mjs";
import { ownTicket, upstreamText } from "./tracker.mjs";
export { upstreamText }; // one reader, in tracker.mjs beside its writer
import { planFile, planScore, stepRecords, registerPlanProblems, registerPlanNotes, sprintStarted, planException } from "./plan-score.mjs";
import { readDesign } from "./design.mjs";
import * as config from "./config-read.mjs";
import { readParallelPlan, readUiConfig } from "./config-read.mjs";

export const COVERAGE_DIR = "coverage";
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const acKey = (s) => String(s ?? "").trim().replace(/^@/, "").toUpperCase();
const words = (s) => String(s ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
/** Text compared without markup, case or spacing. */
export const norm = (s) => String(s ?? "").toLowerCase().replace(/[*_`>#|]+/g, " ").replace(/\s+/g, " ").replace(/[\s.;:,!?]+$/, "").trim();

/** `execution.ticket_coverage` (default true), read through config-read; a read failure keeps the check on. */
export function ticketCoverageOn(dataDir) {
  try { return config.readTicketCoverage(dataDir) !== false; } catch { return true; }
}

/** The story's file and text, or null. */
export function storyText(dataDir, id) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x === `${id}.md` || (x.startsWith(`${id}-`) && x.endsWith(".md")));
    if (n) { const text = readIf(join(dataDir, "spec", sub, n)); if (text !== null) return { path: join(dataDir, "spec", sub, n), text }; }
  }
  return null;
}

/** The requirement sentences of a source text: one per line or sentence, bullets and headings stripped, three words or more. */
export function sourceSentences(src) {
  const out = [];
  for (const raw of String(src ?? "").split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*+]|\d+[.)]|#+|>)\s*/, "").replace(/^\s*\[[ xX]\]\s*/, "").trim();
    if (!line || /^\|?[\s:|-]+\|?$/.test(line)) continue;
    for (const s of line.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)) if (words(s) >= 3) out.push(s.trim());
  }
  return [...new Set(out)];
}

const recordPath = (dataDir, story) => join(dataDir, COVERAGE_DIR, `${story}.json`);
export function readCoverage(dataDir, story) {
  // Read through the same validation as a write, so a hand-edited file cannot carry a shape the check does not expect.
  try { const r = JSON.parse(readFileSync(recordPath(dataDir, story), "utf8")); const b = buildRecord(r); return b.record ? { ...r, ...b.record } : null; } catch { return null; }
}

/** Validate an input into a stored entry, or { error }. */
export function buildRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "the input must be an object with `requirements`" };
  const source = String(input.source ?? "ticket").trim();
  if (!["ticket", "owner"].includes(source)) return { error: '`source` is "ticket" (the pulled ticket text) or "owner" (the owner\'s words when there is no ticket)' };
  if (!Array.isArray(input.requirements) || !input.requirements.length) return { error: "`requirements` is empty: list every requirement sentence of the source, each with its scenarios or `none`" };
  const requirements = [];
  for (const [i, r] of input.requirements.entries()) {
    const text = String(r?.text ?? "").trim();
    if (!text) return { error: `requirements[${i}] has no text: quote the sentence as the source writes it` };
    const scenarios = Array.isArray(r?.scenarios) ? r.scenarios.map(acKey).filter(Boolean) : [];
    const none = String(r?.none ?? "").trim();
    requirements.push({ text, scenarios, ...(none ? { none } : {}) });
  }
  return { record: { source, requirements } };
}

/** What is wrong with a story's record: { problems, notes, record, pulled }. Pure over the files it reads. */
export function coverageCheck(dataDir, story) {
  const problems = [], notes = [];
  const st = storyText(dataDir, story);
  if (!st) return { problems: [`coverage: no story file for ${story}`], notes, record: null, pulled: null };
  const record = readCoverage(dataDir, story);
  const pulled = upstreamText(st.text);
  if (!record) return { problems: [`coverage: ${story} has no coverage record: \`shipyard-data coverage draft --story ${story}\` lists its source sentences; map each to its scenarios or a reason, then \`shipyard-data coverage record --story ${story} --input <file.json>\``], notes, record, pulled };
  const ids = new Set(acList(st.text).map((a) => acKey(a.id)));
  const used = new Set();
  for (const [i, r] of record.requirements.entries()) {
    const label = `"${r.text.slice(0, 60)}${r.text.length > 60 ? "…" : ""}"`;
    if (!r.scenarios.length && !(r.none && words(r.none) >= 3)) problems.push(`coverage: requirement ${i + 1} ${label} has no scenario and no reason: name the scenario that proves it, or \`none: "<why no scenario>"\` (three words or more)`);
    // One quote of the whole ticket would list every sentence at once (review 413 #7).
    const held = sourceSentences(r.text).length;
    if (held > 1) problems.push(`coverage: requirement ${i + 1} ${label} holds ${held} sentences of the source: one sentence per requirement, each with its own scenarios or reason`);
    for (const ac of r.scenarios) { if (ids.has(ac)) used.add(ac); else problems.push(`coverage: requirement ${i + 1} ${label} names ${ac}, which ${story} does not have`); }
  }
  if (pulled) {
    const whole = norm(pulled);
    for (const [i, r] of record.requirements.entries()) if (!whole.includes(norm(r.text))) problems.push(`coverage: requirement ${i + 1} "${r.text.slice(0, 60)}" is not in the pulled ticket text: quote the sentence as the ticket writes it`);
    const listed = record.requirements.map((r) => norm(r.text));
    // A sentence is listed only when a quote holds all of it: a fragment ("money") must not cover every sentence that says it.
    const left = sourceSentences(pulled).filter((s) => !listed.some((l) => l.includes(norm(s))));
    if (left.length) problems.push(`coverage: ${left.length} sentence${left.length === 1 ? "" : "s"} of the ticket ${left.length === 1 ? "is" : "are"} not listed: ${left.slice(0, 4).map((s) => `"${s.slice(0, 50)}"`).join(", ")}${left.length > 4 ? ", ..." : ""}. List each, with its scenarios or \`none: "<reason>"\` (\`coverage draft\` prints them all)`);
  } else if (record.source === "ticket") notes.push(`coverage: the pulled ticket text of ${story} is not stored, so the quotes were not checked against it`);
  const unmapped = [...ids].filter((ac) => !used.has(ac)).sort();
  if (unmapped.length) notes.push(`coverage: ${unmapped.join(", ")} of ${story} ${unmapped.length === 1 ? "maps" : "map"} to no requirement: a behaviour the source does not ask for, or a requirement missing from the list`);
  return { problems, notes, record, pulled };
}

function waived(dataDir, story) {
  try { return readEvents(dataDir).some((e) => e.type === "coverage_waived" && e.story === story); } catch { return false; }
}
function inStartedSprint(dataDir, story) {
  try {
    if (!sprintStarted(dataDir)) return false;
    return sprintStoryIds(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")).includes(story);
  } catch { return false; }
}

/**
 * The approval gate: { refuse: [lines], warn: [lines] }. Called by
 * `story set-status` for proposed -> approved. Read failures resolve to
 * "not held" only where the record it reads cannot exist yet; a missing
 * record for a story with a ticket is the thing this gate asks for.
 */
export function coverageGate(dataDir, story, { fromStatus = "proposed", toStatus = "approved" } = {}) {
  const none = { refuse: [], warn: [] };
  if (toStatus !== "approved" || fromStatus !== "proposed") return none;
  if (!ticketCoverageOn(dataDir)) return none;
  let ticket = "";
  try { ticket = ownTicket(dataDir, story); } catch { ticket = ""; }
  if (!ticket || waived(dataDir, story)) return none;
  const r = coverageCheck(dataDir, story);
  if (!r.problems.length) return { refuse: [], warn: r.notes };
  if (inStartedSprint(dataDir, story)) return { refuse: [], warn: [...r.problems, ...r.notes] };
  return { refuse: [...r.problems, `the owner can waive this story: \`shipyard-data coverage waive --story ${story} --answer "<the owner's words>"\`, or turn the check off with \`execution.ticket_coverage: false\``], warn: r.notes };
}

// ---- journey (finding 48) --------------------------------------------------

/** `journey:` problems for the plan gate. [] when the gate is off, the sprint started, or the only milestone is the sprint end. */
export function journeyProblems(dataDir, opts = {}) {
  let on = true;
  try { on = readParallelPlan(dataDir); } catch { on = true; }
  if (!on || sprintStarted(dataDir, opts)) return [];
  const s = planScore(dataDir, opts);
  if (s.error || !s.milestone_waves?.length) return [];
  const order = s.waves.map((w) => w.wave);
  const idx = (w) => order.indexOf(w);
  const text = readIf(planFile(dataDir, opts));
  const ids = new Set(parseWaves(text ?? "").flatMap((w) => w.tasks));
  const recs = stepRecords(dataDir, ids);
  const waveOf = new Map();
  for (const w of s.waves) for (const id of w.steps) if (!waveOf.has(id)) waveOf.set(id, w.wave);
  const e2e = new Map(); // story -> Set of AC ids at the journey level
  for (const story of new Set([...recs.values()].map((r) => r.story).filter(Boolean))) {
    const st = storyText(dataDir, story);
    if (!st) continue;
    const set = new Set(acList(st.text).filter((a) => a.level === "e2e").map((a) => acKey(a.id)));
    if (set.size) e2e.set(story, set);
  }
  if (!e2e.size) return [];
  // A journey runs once its test step and every unit it proves are written: the latest of their waves.
  const recList = [...recs.values()].filter((r) => waveOf.has(r.id));
  const runnable = (t) => {
    const acs = new Set(t.proves.map(acKey).filter((ac) => e2e.get(t.story)?.has(ac)));
    const units = recList.filter((u) => u.story === t.story && u.proved_by.some((ac) => acs.has(acKey(ac))));
    return Math.max(idx(waveOf.get(t.id)), ...units.map((u) => idx(waveOf.get(u.id))));
  };
  const journeys = recList.filter((r) => r.proves.some((ac) => e2e.get(r.story)?.has(acKey(ac)))).map((t) => ({ t, at: runnable(t) })).sort((a, b) => a.at - b.at);
  const last = order.length - 1;
  const milestones = s.milestone_waves.map(idx);
  // Refused only when a journey could run before the end and no milestone runs it: then its first run is the sprint's last stage.
  if (!journeys.length || journeys[0].at >= last || milestones.some((m) => m >= journeys[0].at)) return [];
  if (planException(dataDir, s.sprint, "journey")) return [];
  const j = journeys[0];
  return [`journey: the first journey test, ${j.t.id}, can run after wave ${order[j.at]}, but no milestone runs after wave ${order[j.at]} or later before the sprint's end, so the end-to-end path first runs at the end (the last milestone is after wave ${order[Math.max(...milestones)]}). Make a wave at or after ${order[j.at]} a milestone (write its heading \`### Wave <n> (milestone)\`, or mark its shared step \`foundation: true\`), or move the walking skeleton's test and units into wave ${order[Math.max(...milestones)]} or earlier. Or record the owner's word: \`shipyard-data sprint plan-score --accept journey --answer "<the owner's words>"\``];
}

registerPlanProblems(journeyProblems);

/**
 * design fit (finding 42, from fix-M3): stories approved as mock-ups that were
 * never rendered at size, with no step of theirs in the first wave. A note,
 * never a refusal: no record says the target size or which step renders.
 */
export function designFitNotes(dataDir, _opts, { waveOf, rank, recs }) {
  let adapter = "none";
  try { adapter = readUiConfig(dataDir).adapter; } catch { return []; }
  if (adapter === "none") return [];
  const stories = [...new Set([...recs.values()].filter((r) => waveOf.has(r.id) && r.story).map((r) => r.story))];
  const seen = new Set(readEvents(dataDir).filter((e) => e.type === "ui_verified" && e.level === "screen").map((e) => String(e.story ?? "")));
  const late = stories.filter((id) => {
    const st = storyText(dataDir, id);
    if (!st || !/^ui:\s*true\b/m.test(st.text)) return false;
    const m = st.text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const d = m ? readDesign(m[1]) : null;
    if (!d || d.waived || d.fidelity !== "mockup" || seen.has(id)) return false;
    return ![...recs.values()].some((r) => r.story === id && waveOf.has(r.id) && rank.get(waveOf.get(r.id)) === 1);
  }).sort();
  return late.length ? [`design fit: ${late.join(", ")} ${late.length === 1 ? "was" : "were"} approved as a mock-up and never rendered at size, and no step of ${late.length === 1 ? "it" : "them"} is in wave 1: put one of their screens in wave 1 so the first measurement is not at the end`] : [];
}
registerPlanNotes(designFitNotes);

// ---- CLI ------------------------------------------------------------------

function fail(code, msg) { process.stderr.write(`shipyard-data coverage: ${msg}\n`); process.exit(code); }
const USAGE = `  Usage: coverage draft --story <id>
         coverage record --story <id> --input <file.json>
         coverage check --story <id>
         coverage show --story <id> [--json]
         coverage waive --story <id> --answer "<the owner's words>"
`;

export function main(dataDir, args = []) {
  const sub = args[0];
  const rest = args.slice(1);
  const flag = (n) => { const i = rest.indexOf(n); return i === -1 ? undefined : rest[i + 1]; };
  const valued = new Set(["--story", "--input", "--answer"]);
  const bad = rest.find((a, i) => (a.startsWith("--") ? !valued.has(a) && a !== "--json" : !valued.has(rest[i - 1])));
  if (!["draft", "record", "check", "show", "waive"].includes(sub)) fail(2, `unknown subcommand "${sub ?? ""}"\n${USAGE}`);
  if (bad) fail(2, `unknown argument "${bad}"\n${USAGE}`);
  const story = String(flag("--story") ?? "").trim();
  if (!isStoryId(story)) fail(2, `--story needs a story id such as S012\n${USAGE}`);
  const st = storyText(dataDir, story);
  if (!st) fail(3, `no story file for ${story}`);

  if (sub === "draft") {
    const pulled = upstreamText(st.text);
    const sentences = pulled ? sourceSentences(pulled) : [];
    const skeleton = { story, source: pulled ? "ticket" : "owner", requirements: sentences.map((text) => ({ text, scenarios: [] })) };
    process.stdout.write(JSON.stringify(skeleton, null, 2) + "\n");
    process.stderr.write(pulled
      ? `${sentences.length} sentence(s) from the pulled ticket. For each: the scenario ids that prove it, or "none": "<why no scenario>". Scenarios: shipyard-data story acs ${story}\n`
      : `no pulled ticket text in ${story}: write the owner's requirement sentences yourself, quoted as they said them\n`);
    return;
  }
  if (sub === "waive") {
    const answer = String(flag("--answer") ?? "").trim();
    if (words(answer) < 3) fail(2, "--answer needs the owner's own words (three or more): why this story needs no coverage record");
    try { logEvent(dataDir, "coverage_waived", { story, answer: answer.slice(0, 300) }); } catch (e) { fail(1, `could not record the waiver: ${e.message}`); }
    process.stdout.write(`${story}: coverage waived by the owner\n`);
    return;
  }
  if (sub === "record") {
    const input = flag("--input");
    if (!input) fail(2, `record needs --input <file.json>\n${USAGE}`);
    const text = readIf(input);
    if (text === null) fail(2, `cannot read ${input}`);
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { fail(2, `${input} is not valid JSON: ${e.message}`); }
    const built = buildRecord(parsed);
    if (built.error) fail(2, built.error);
    if (!existsSync(join(dataDir, COVERAGE_DIR))) mkdirSync(join(dataDir, COVERAGE_DIR), { recursive: true });
    atomicWrite(recordPath(dataDir, story), JSON.stringify({ story, ...built.record, recorded_at: new Date().toISOString() }, null, 2) + "\n");
    const r = coverageCheck(dataDir, story);
    try { logEvent(dataDir, "coverage_recorded", { story, requirements: built.record.requirements.length, problems: r.problems.length }); } catch { /* best-effort */ }
    process.stdout.write(`coverage recorded for ${story}: ${built.record.requirements.length} requirement(s)\n`);
    for (const p of [...r.problems, ...r.notes]) process.stdout.write(`  ${p}\n`);
    if (r.problems.length) process.exit(3);
    return;
  }
  const r = coverageCheck(dataDir, story);
  if (sub === "show") {
    if (rest.includes("--json")) { process.stdout.write(JSON.stringify({ story, record: r.record, problems: r.problems, notes: r.notes }) + "\n"); return; }
    if (!r.record) { process.stdout.write(`${story}: no coverage record\n`); return; }
    process.stdout.write(`${story} · source: ${r.record.source} · ${r.record.requirements.length} requirement(s)\n| # | Requirement | Proved by |\n|---|---|---|\n`);
    for (const [i, q] of r.record.requirements.entries()) process.stdout.write(`| ${i + 1} | ${q.text.replace(/\|/g, "/")} | ${q.scenarios.length ? q.scenarios.join(", ") : `none: ${q.none ?? "(no reason)"}`} |\n`);
    for (const p of [...r.problems, ...r.notes]) process.stdout.write(`  ${p}\n`);
    return;
  }
  // check
  for (const p of [...r.problems, ...r.notes]) process.stdout.write(`${p}\n`);
  if (r.problems.length) process.exit(3);
  process.stdout.write(`coverage: ${story} ok\n`);
}
