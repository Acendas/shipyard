/**
 * `shipyard-data impact record|show|check` (4.1.0)
 *
 * The planner said it had looked at what a story reaches in the rest of the
 * product, but nothing recorded what it looked at, so the look was skipped.
 * Now the look is a record in the plan folder, and the plan gate reads it:
 *
 *   <plan folder>/.impact.json
 *     { stories: { S001: { searched: ["..."], reaches: [{path, why, owner, risk, action}],
 *                          none: "", recorded_at } } }
 *
 * `searched` says what was searched and what it found (a map with no search
 * behind it is a guess). `reaches` lists the files outside the story that its
 * change touches; `--none "<reason>"` says the story reaches nothing else.
 *
 * The plan gate (bin/plan-score.mjs, through registerPlanProblems) refuses:
 *   (a) a sprint story with no record;
 *   (b) a fact the CLI can see itself: two stories of the sprint have steps
 *       that touch the same file and the map of either does not list it.
 * A sprint that already started is never held: the maps are a planning record,
 * and one late record must not turn the gate on for every story already built.
 * `execution.impact_map: false` turns the whole check off.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, parseWaves, sprintStoryIds, sprintStoryList } from "./terminal-gate.mjs";
import { isStoryId } from "./vocab.mjs";
import { planFile, stepRecords, touchesOverlap, registerPlanProblems } from "./plan-score.mjs";
import { readImpactMap } from "./config-read.mjs";

export const RECORD_BASENAME = ".impact.json";
const RISKS = ["low", "medium", "high"];
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const cleanPath = (p) => String(p ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");

const recordPath = (dataDir, opts = {}) => join(dirname(planFile(dataDir, opts)), RECORD_BASENAME);

/** The stored maps: { stories: {} } when there is no file, or it cannot be read (an unreadable map counts as no record). */
export function readImpact(dataDir, opts = {}) {
  try {
    const r = JSON.parse(readFileSync(recordPath(dataDir, opts), "utf8"));
    return r && typeof r.stories === "object" && r.stories ? r : { stories: {} };
  } catch { return { stories: {} }; }
}

/** Has the running sprint started? SPRINT.md says so (`started_at`) or an execute cursor exists. A draft never has. */
function sprintStarted(dataDir, opts = {}) {
  const file = planFile(dataDir, opts);
  if (basename(file) !== "SPRINT.md") return false;
  const text = readIf(file);
  if (text) {
    const started = String(parseFrontmatter(text).started_at ?? "").replace(/#.*$/, "").trim();
    if (started && started !== "null") return true;
  }
  return existsSync(join(dirname(file), "EXECUTE-CURSOR.md"));
}

/** The steps of the plan that name a story: [{ id, story, touches }]. */
function planSteps(dataDir, opts = {}) {
  const text = readIf(planFile(dataDir, opts));
  if (!text) return [];
  const ids = new Set(parseWaves(text).flatMap((w) => w.tasks));
  return [...stepRecords(dataDir, ids).values()].filter((r) => r.story).map((r) => ({ id: r.id, story: r.story, touches: r.touches }));
}

/** The stories the plan names (its `stories:` list and its steps), or null while it names none yet. */
function planNames(dataDir, opts = {}) {
  const text = readIf(planFile(dataDir, opts));
  if (!text) return null;
  const listed = sprintStoryList(text).items.map((i) => i.replace(/["']/g, "").trim());
  const names = new Set([...sprintStoryIds(text), ...listed, ...planSteps(dataDir, opts).map((s) => s.story)].filter(Boolean));
  return names.size ? names : null;
}

/** Problems for the plan gate, each starting "impact:". [] when the owner turned the check off. */
export function impactProblems(dataDir, opts = {}) {
  let on = true;
  try { on = readImpactMap(dataDir); } catch { on = true; }
  if (!on) return [];
  if (sprintStarted(dataDir, opts)) return [];
  const steps = planSteps(dataDir, opts);
  if (!steps.length) return [];
  const maps = readImpact(dataDir, opts).stories;
  const out = [];
  const stories = [...new Set(steps.map((s) => s.story))].sort();
  const missing = stories.filter((s) => !maps[s]);
  if (missing.length) out.push(`impact: ${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} no impact map: search what the story reaches in the rest of the product, then \`shipyard-data impact record --story <id> --input <file.json>\` (or \`--none "<reason>"\`)`);
  const lists = (story, entry) => (maps[story]?.reaches ?? []).some((r) => touchesOverlap(cleanPath(r.path), entry));
  const seen = new Set();
  for (let i = 0; i < steps.length; i++) {
    for (let j = i + 1; j < steps.length; j++) {
      const a = steps[i], b = steps[j];
      if (a.story === b.story) continue;
      for (const ta of a.touches) for (const tb of b.touches) {
        if (!touchesOverlap(ta, tb)) continue;
        const path = ta.split("#")[0];
        const key = [a.story, b.story].sort().join("|") + "|" + path;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!maps[a.story] || !maps[b.story]) continue; // already reported as having no map
        if (lists(a.story, ta) || lists(b.story, ta) || lists(a.story, tb) || lists(b.story, tb)) continue;
        out.push(`impact: ${a.story} and ${b.story} both change ${path} (${a.id}, ${b.id}) and neither impact map lists it: add it to the map of the story that does not own it, with what to do about it`);
      }
    }
  }
  return out;
}

registerPlanProblems(impactProblems);

// ---- record ---------------------------------------------------------------

function fail(code, msg) { process.stderr.write(`shipyard-data impact: ${msg}\n`); process.exit(code); }
const USAGE = `  Usage: impact record --story <id> (--input <file.json> | --none "<reason>") [--next|--draft]\n         impact show [--json] [--next|--draft]\n         impact check [--next|--draft]\n`;

/** Validate an input object into a stored entry, or an error string. */
export function buildEntry(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "the input must be an object with `searched` and `reaches`" };
  const searched = Array.isArray(input.searched) ? input.searched.map((s) => String(s ?? "").trim()).filter(Boolean) : [];
  if (!searched.length) return { error: "`searched` is empty: say what was searched and what it found (a map with no search behind it is a guess)" };
  if (!Array.isArray(input.reaches) || !input.reaches.length) return { error: "`reaches` is empty: list what the story reaches, or record `--none \"<reason>\"` when it reaches nothing else" };
  const reaches = [];
  for (const [i, r] of input.reaches.entries()) {
    const path = cleanPath(r?.path);
    const action = String(r?.action ?? "").trim();
    if (!path) return { error: `reaches[${i}] has no path` };
    if (/^[*?/.]+$/.test(path)) return { error: `reaches[${i}] has path "${path}", which names every file and so says nothing: list the files or folders the story reaches` };
    if (!action) return { error: `reaches[${i}] (${path}) has no action: say "covered by <step>", "no change needed: <why>" or "follow-up: <id>"` };
    const risk = String(r?.risk ?? "medium").trim().toLowerCase();
    if (!RISKS.includes(risk)) return { error: `reaches[${i}] (${path}) has risk "${r.risk}": use low, medium or high` };
    reaches.push({ path, why: String(r?.why ?? "").trim(), owner: String(r?.owner ?? "").trim(), risk, action });
  }
  return { entry: { searched, reaches, none: "" } };
}

function store(dataDir, opts, story, entry) {
  const rec = readImpact(dataDir, opts);
  rec.stories[story] = { ...entry, recorded_at: new Date().toISOString() };
  atomicWrite(recordPath(dataDir, opts), JSON.stringify({ stories: rec.stories }, null, 2) + "\n");
  const high = entry.reaches.filter((r) => r.risk === "high").length;
  try { logEvent(dataDir, "impact_recorded", { story, reaches: entry.reaches.length, high }); } catch { /* best-effort */ }
  return high;
}

function render(maps) {
  const L = [];
  for (const [story, m] of Object.entries(maps).sort(([a], [b]) => a.localeCompare(b))) {
    L.push(`${story}${m.none ? ` · reaches nothing else: ${m.none}` : ""}`);
    for (const s of m.searched ?? []) L.push(`  searched: ${s}`);
    if (m.reaches?.length) {
      L.push("  path | why | owner | risk | action");
      for (const r of m.reaches) L.push(`  ${r.path} | ${r.why || "-"} | ${r.owner || "-"} | ${r.risk} | ${r.action}`);
    }
    L.push("");
  }
  return L.join("\n");
}

export function main(dataDir, args = []) {
  const sub = args[0];
  const rest = args.slice(1);
  const opts = { next: rest.includes("--next"), draft: rest.includes("--draft") };
  const flag = (n) => { const i = rest.indexOf(n); return i === -1 ? undefined : rest[i + 1]; };
  const known = new Set(["--next", "--draft", "--json", "--story", "--input", "--none"]);
  const valued = new Set(["--story", "--input", "--none"]);
  const bad = rest.find((a, i) => a.startsWith("--") ? !known.has(a) : !valued.has(rest[i - 1]));
  if (!["record", "show", "check"].includes(sub)) fail(2, `unknown subcommand "${sub ?? ""}"\n${USAGE}`);
  if (bad) fail(2, `unknown argument "${bad}"\n${USAGE}`);
  if (sub !== "record" && !existsSync(planFile(dataDir, opts))) fail(3, `no sprint plan at ${planFile(dataDir, opts)}`);

  if (sub === "record") {
    const story = String(flag("--story") ?? "").trim();
    if (!isStoryId(story)) fail(2, `--story needs a story id such as S001\n${USAGE}`);
    const none = flag("--none"), input = flag("--input");
    if ((none === undefined) === (input === undefined)) fail(2, `give exactly one of --input <file.json> or --none "<reason>"\n${USAGE}`);
    // Planning records the maps before the draft is written, so the folder is enough. It is never made here.
    const plan = planFile(dataDir, opts);
    if (!existsSync(dirname(plan))) fail(3, `no plan folder at ${dirname(plan)}: \`shipyard-data sprint plan-dir\` says where this planner writes`);
    if (existsSync(plan) && readIf(plan) === null) fail(3, `cannot read the sprint plan at ${plan}`);
    // The map goes beside the plan, so a story the plan does not name is the wrong plan (often a forgotten --next).
    const names = planNames(dataDir, opts);
    if (names && !names.has(story)) fail(3, `the plan at ${plan} does not name ${story}, so nothing was written: add --next if it belongs to the sprint drafted ahead, or add it to the plan's \`stories:\` first`);
    let entry;
    if (none !== undefined) {
      if (String(none).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 3) fail(2, "--none needs a reason in a few words (three or more): why nothing else is reached");
      entry = { searched: [], reaches: [], none: String(none).trim() };
    } else {
      const text = readIf(input);
      if (text === null) fail(2, `cannot read ${input}`);
      let parsed;
      try { parsed = JSON.parse(text); } catch (e) { fail(2, `${input} is not valid JSON: ${e.message}`); }
      const built = buildEntry(parsed);
      if (built.error) fail(2, built.error);
      entry = built.entry;
    }
    const high = store(dataDir, opts, story, entry);
    process.stdout.write(`impact recorded for ${story}: ${entry.none ? "reaches nothing else" : `${entry.reaches.length} reach${entry.reaches.length === 1 ? "" : "es"}${high ? `, ${high} high risk` : ""}`}\n`);
    if (!names) process.stdout.write("  not checked against the plan: it names no story yet\n");
    return;
  }

  if (sub === "show") {
    const maps = readImpact(dataDir, opts).stories;
    process.stdout.write(rest.includes("--json") ? JSON.stringify({ stories: maps }) + "\n" : Object.keys(maps).length ? render(maps) : "no impact maps recorded yet\n");
    return;
  }

  // check
  const problems = impactProblems(dataDir, opts);
  if (!problems.length) { process.stdout.write("impact: ok\n"); return; }
  for (const p of problems) process.stdout.write(`${p}\n`);
  process.exit(3);
}
