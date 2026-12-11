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
import { parseFrontmatter, parseWaves, readEvents, sprintStoryIds } from "./terminal-gate.mjs";
import { acList } from "./spec-state-cli.mjs";
import { ownTicket, upstreamText } from "./tracker.mjs";
export { upstreamText }; // one reader, in tracker.mjs beside its writer
import { planFile, planScore, stepRecords, registerPlanProblems, registerPlanNotes, sprintStarted, planException } from "./plan-score.mjs";
import { readDesign } from "./design.mjs";
import { pathsSection } from "./path-map.mjs";
import * as config from "./config-read.mjs";
import { readParallelPlan, readUiConfig, effectiveVerifyMode } from "./config-read.mjs";
import { stepVerify } from "./milestone.mjs";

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

// ---- endings (plan61) ------------------------------------------------------

/**
 * The rows of a story's `## Paths` map, or null when it has none. The section
 * is found by the one reader (`pathsSection`, path-map.mjs). Each table row
 * (or `- trigger -> ending` bullet) is one ending:
 *   { trigger, ending, scenario, ac, claimable }
 * `ac` is the row's own scenario, only when its last cell starts with `@AC-n`;
 * a reason ("covered by S009 @AC-6", "out of scope", "—", "Open") needs no
 * claim, so `claimable` is false there.
 */
export function pathMapRows(text) {
  const sec = pathsSection(text);
  if (!sec) return null;
  const rows = [];
  let header = true;
  for (const raw of sec.lines.slice(1)) {
    const l = raw.trim();
    let cells;
    if (l.startsWith("|")) {
      if (/^\|[\s:|-]+\|?$/.test(l)) { header = false; continue; }
      if (header) continue; // the line above the separator names the columns
      cells = l.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
    } else if (/^[-*+]\s+/.test(l)) {
      const body = l.replace(/^[-*+]\s+/, "");
      const parts = body.split(/\s*(?:->|→)\s*/);
      if (parts.length < 2) continue;
      const tail = parts.slice(1).join(" -> ");
      const m = tail.match(/^(.*?)\s*[(:]?\s*(@AC-\d+.*?)\)?\s*$/);
      cells = [parts[0], m ? m[1] : tail, m ? m[2] : ""];
    } else continue;
    if (!cells.length || !cells[0]) continue;
    const scenario = cells.length > 2 ? cells[cells.length - 1] : "";
    const ac = (scenario.match(/^@?(AC-\d+)\b/i) || [])[1];
    const ending = cells.length > 2 ? cells.slice(1, -1).join(" | ") : cells[1] ?? "";
    rows.push({ trigger: cells[0], ending, scenario, ac: ac ? ac.toUpperCase() : null, claimable: Boolean(ac) });
  }
  return rows;
}

/**
 * The words a UI story's path map should hold an ending for (a note when none
 * of them is there). The first three name the note; the rest say the same in
 * other words, so a map with "the reader fails" or "no results" is not noted
 * (five real maps were, wrongly). Whole words only: "download" is not "down".
 */
export const UI_STATE_WORDS = [
  "loading", "empty", "error",
  "errors", "fail", "fails", "failed", "failure", "unreadable", "unavailable", "down", "refused", "refuses", "timeout", "timeouts", "times out", "timed out",
  "none", "no results",
  "wait", "waits", "waiting", "pending", "not loaded",
];
const UI_STATE_RE = new RegExp(`\\b(?:${UI_STATE_WORDS.map((w) => w.replace(/ /g, "\\s+")).join("|")})\\b`, "i");

/** Does a path map name a loading, empty or error ending, in any of these words? */
export function uiStateNamed(rows) {
  return (rows ?? []).some((r) => UI_STATE_RE.test(`${r.trigger} ${r.ending}`));
}

const endKey = (s) => norm(String(s ?? "").replace(/["'“”‘’]/g, ""));

/** The rows an `endings:` entry names: { rows, ac }. Exact trigger or ending first, else a unique start of one. */
export function matchEnding(rows, entry) {
  const m = String(entry ?? "").match(/^(.*?)\s*:\s*@?(AC-\d+)\s*$/i);
  const name = endKey(m ? m[1] : entry);
  const ac = m ? m[2].toUpperCase() : null;
  if (!name) return { rows: [], ac };
  const filter = (list) => (ac ? list.filter((r) => r.ac === ac) : list);
  const exact = filter(rows.filter((r) => endKey(r.trigger) === name || endKey(r.ending) === name));
  if (exact.length) return { rows: exact, ac };
  return { rows: filter(rows.filter((r) => endKey(r.trigger).startsWith(name) || endKey(r.ending).startsWith(name))), ac };
}

/**
 * `endings:` (plan61). The plan gap behind a third of one sprint's review
 * fixes: a unit was planned with no list of the states and endings it had to
 * reach, so the builder wrote the happy path and the review found the rest.
 *   - every entry names an ending of its story's `## Paths` map (and only one);
 *   - once any step of a story carries `endings:`, every ending the map gives
 *     a scenario is claimed by a code step and by a test step (`proves:`).
 * A story whose steps carry none: one note in a fresh score. A UI story whose
 * map names no loading, empty or error ending: a note. A started sprint and an
 * owner's exception turn the problems into notes. Returns { problems, notes }.
 */
export function endingsCheck(dataDir, opts = {}, { started = null } = {}) {
  const out = { problems: [], notes: [] };
  const text = readIf(planFile(dataDir, opts));
  if (!text) return out;
  const ids = new Set(parseWaves(text).flatMap((w) => w.tasks));
  const recs = [...stepRecords(dataDir, ids).values()];
  const isStarted = started ?? sprintStarted(dataDir, opts);
  const sprintId = String(parseFrontmatter(text).id ?? "").trim(); // the reader `--accept` records with
  for (const story of [...new Set(recs.map((r) => r.story).filter(Boolean))].sort()) {
    const steps = recs.filter((r) => r.story === story);
    const st = storyText(dataDir, story);
    const rows = st ? pathMapRows(st.text) : null;
    const carrying = steps.filter((r) => r.endings?.length);
    const found = [];
    if (rows && st && /^ui:\s*true\b/m.test(st.text) && !isStarted) {
      if (!uiStateNamed(rows)) out.notes.push(`endings: ${story} is a UI story and its path map has no loading, empty or error ending: check the screen has none, or add the ending to the story's \`## Paths\` through discuss`);
    }
    if (!carrying.length) {
      const n = rows ? rows.filter((r) => r.claimable).length : 0;
      if (n && !isStarted) out.notes.push(`endings: ${story}: its path map has ${n} ending${n === 1 ? "" : "s"} and no step claims them: write \`endings:\` on its unit and test steps, taken from the map`);
      continue;
    }
    if (rows && !rows.length) { out.notes.push(`endings: ${story}: its \`## Paths\` map has no row the plan can read (a table row or a \`- trigger -> ending\` line), so ${carrying.map((r) => r.id).join(", ")} ${carrying.length === 1 ? "is" : "are"} not checked: write the map as a table`); continue; }
    if (!rows) { found.push(`endings: ${story}: ${carrying.map((r) => r.id).join(", ")} name endings, but the story has no \`## Paths\` map: write the map in the story first (discuss), then name its endings`); }
    else {
      const code = new Map(), tests = new Map(); // row index -> step ids
      for (const s of carrying) for (const e of s.endings) {
        const hit = matchEnding(rows, e);
        if (!hit.rows.length) { found.push(`endings: ${s.id} names "${e}", which is no ending of ${story}'s path map${hit.ac ? ` with scenario ${hit.ac}` : ""}: copy the trigger or the ending as the map writes it, or add the ending to the map through discuss`); continue; }
        if (hit.rows.length > 1) { found.push(`endings: ${s.id} names "${e}", which matches ${hit.rows.length} endings of ${story}'s path map: write more of the trigger, or add \`: AC-<n>\``); continue; }
        const i = rows.indexOf(hit.rows[0]);
        // A step that proves itself (its own probe, not a unit) writes the code and its test.
        const into = s.proves.length ? [tests] : s.probe && !s.unit ? [code, tests] : [code];
        for (const m of into) { if (!m.has(i)) m.set(i, []); m.get(i).push(s.id); }
      }
      const gaps = [];
      rows.forEach((r, i) => {
        if (!r.claimable) return;
        const miss = [!code.has(i) ? "code step" : null, !tests.has(i) ? "test step" : null].filter(Boolean);
        if (miss.length) gaps.push(`"${r.trigger}" (${r.ac}): no ${miss.join(" and no ")}`);
      });
      if (gaps.length) found.push(`endings: ${story}: ${gaps.length} ending${gaps.length === 1 ? "" : "s"} of the path map ${gaps.length === 1 ? "is" : "are"} not claimed: ${gaps.slice(0, 5).join("; ")}${gaps.length > 5 ? "; ..." : ""}. Add the ending to the \`endings:\` of the unit that builds it and of the test step that proves it, or record the owner's word: \`shipyard-data sprint plan-score --accept endings --story ${story} --answer "<the owner's words>"\``);
    }
    const accepted = planException(dataDir, sprintId, "endings", story);
    if (isStarted || accepted) out.notes.push(...found.map((p) => (accepted ? `${p} (accepted by the owner)` : p)));
    else out.problems.push(...found);
  }
  return out;
}

registerPlanProblems((dataDir, opts) => endingsCheck(dataDir, opts).problems);

// ---- review points (plan61) -------------------------------------------------

/**
 * `review:` (plan61). In milestone mode a story is reviewed only after a
 * milestone run at or after its last code went green. A plan with no
 * milestone wave before its last code wave reviews every story at the
 * sprint's end, where all the review fixes pile up (one real five-story
 * sprint: 140 fixes after the last wave). For each story with a deferred step:
 * is there a milestone wave at or after its last code wave and before the
 * sprint's last code wave? A step a person does after the build is no code.
 *   - none can: a problem, naming the wave whose mark frees the most stories;
 *   - some cannot: a note naming them.
 * Only for 2+ stories, milestone mode, a plan not started (a fresh score can
 * pass `started: false`). Returns { problems, notes, last_code_wave }.
 */
export function reviewPointCheck(dataDir, opts = {}, { started = null } = {}) {
  const out = { problems: [], notes: [], last_code_wave: null };
  if (effectiveVerifyMode(dataDir) !== "milestone") return out;
  if (started ?? sprintStarted(dataDir, opts)) return out;
  const text = readIf(planFile(dataDir, opts));
  if (!text) return out;
  const waves = parseWaves(text);
  const order = [...new Set(waves.map((w) => w.wave))].sort((a, b) => a - b);
  const rank = new Map(order.map((n, i) => [n, i + 1]));
  const waveOf = new Map();
  for (const w of waves) for (const id of w.tasks) if (!waveOf.has(id)) waveOf.set(id, w.wave);
  const recs = [...stepRecords(dataDir, new Set(waveOf.keys())).values()];
  const code = recs.filter((r) => r.needs_person !== "after");
  if (!code.length) return out;
  const lastCode = Math.max(...code.map((r) => rank.get(waveOf.get(r.id))));
  out.last_code_wave = order[lastCode - 1];
  const stories = [...new Set(code.map((r) => r.story).filter(Boolean))].sort();
  if (stories.length < 2) return out;
  const vo = {};
  const deferred = stories.filter((s) => code.some((r) => r.story === s && stepVerify(dataDir, r.id, vo) === "deferred"));
  if (!deferred.length) return out;
  const lastOfAny = (s) => Math.max(...code.filter((r) => r.story === s).map((r) => rank.get(waveOf.get(r.id))));
  // A story whose steps all prove themselves is reviewed at its own boundary: early when that is before the last code wave.
  const selfEarly = stories.filter((s) => !deferred.includes(s) && lastOfAny(s) < lastCode);
  const milestones = new Set([
    ...waves.filter((w) => w.milestone).map((w) => rank.get(w.wave)),
    ...recs.filter((r) => r.foundation).map((r) => rank.get(waveOf.get(r.id))),
  ]);
  const lastOf = new Map(deferred.map((s) => [s, Math.max(...code.filter((r) => r.story === s).map((r) => rank.get(waveOf.get(r.id))))]));
  const early = deferred.filter((s) => [...milestones].some((m) => m >= lastOf.get(s) && m < lastCode));
  const late = deferred.filter((s) => !early.includes(s));
  const sprintId = String(parseFrontmatter(text).id ?? "").trim(); // the reader `--accept` records with
  const cost = "each milestone is one build and one suite run, so mark few";
  if (!early.length && !selfEarly.length) {
    // The wave before the last whose mark would free the most stories.
    let best = null;
    for (let w = lastCode - 1; w >= 1; w--) {
      const freed = deferred.filter((s) => lastOf.get(s) <= w);
      if (freed.length && (!best || freed.length > best.freed.length)) best = { w, freed };
    }
    const way = best
      ? `mark wave ${order[best.w - 1]} \`(milestone)\` (heading \`### Wave ${order[best.w - 1]} (milestone)\`): ${best.freed.join(", ")} can then be reviewed there`
      : `every story has code in wave ${order[lastCode - 1]}, the last code wave: plan at least one story to finish a wave earlier (its last unit and test step in an earlier wave, where its dependencies allow), then mark that wave \`(milestone)\``;
    const p = `review: no story can be reviewed before the sprint's end: every story's review waits for the last code wave (${order[lastCode - 1]}), so all review fixes come at once. To review earlier, ${way}; ${cost}. Or record the owner's word: \`shipyard-data sprint plan-score --accept review --answer "<the owner's words>"\``;
    if (planException(dataDir, sprintId, "review")) out.notes.push(`${p} (accepted by the owner)`);
    else out.problems.push(p);
  } else if (late.length) {
    out.notes.push(`review: ${late.join(", ")} can be reviewed only at the sprint's end (no milestone wave after ${late.length === 1 ? "its" : "their"} last code and before wave ${order[lastCode - 1]}); the rest at their milestone`);
  }
  return out;
}

registerPlanProblems((dataDir, opts) => reviewPointCheck(dataDir, opts).problems);
registerPlanNotes((dataDir, opts) => reviewPointCheck(dataDir, opts).notes);
registerPlanNotes((dataDir, opts) => endingsCheck(dataDir, opts).notes);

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

/**
 * wiring (planB C4): a test step that proves a journey-level scenario says how
 * the Given is staged for real (`wiring:`: the real entry, which caller passes
 * what). 16 test fixes of one real sprint were "the test ran a staged or wrong
 * subject". One note per story, on a fresh plan only; never a problem.
 */
export function wiringNotes(dataDir, opts, { waveOf, recs }) {
  if (sprintStarted(dataDir, opts)) return [];
  const out = [];
  const plan = [...recs.values()].filter((r) => waveOf.has(r.id));
  for (const story of [...new Set(plan.map((r) => r.story).filter(Boolean))].sort()) {
    const st = storyText(dataDir, story);
    if (!st) continue;
    const e2e = new Set(acList(st.text).filter((a) => a.level === "e2e").map((a) => acKey(a.id)));
    if (!e2e.size) continue;
    const bare = plan.filter((r) => r.story === story && r.proves.some((ac) => e2e.has(acKey(ac))) && !(r.wiring ?? []).length);
    if (!bare.length) continue;
    const what = bare.map((r) => `${r.id} proves ${r.proves.filter((ac) => e2e.has(acKey(ac))).map(acKey).join(", ")}`).join("; ");
    out.push(`wiring: ${story}: ${what} (a journey scenario) but names no \`wiring:\`: write how each Given is staged for real (the app's real entry, which caller passes which value), so the test runs the real subject`);
  }
  return out;
}
registerPlanNotes(wiringNotes);

// planB C1: the contract review's plan check registers itself from its own module.
import "./contract-review.mjs";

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
