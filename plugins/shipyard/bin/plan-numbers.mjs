/**
 * `shipyard-data sprint numbers [--draft | --next] [--json]` (after 4.1): the plan's numbers, from the CLI.
 *
 * Why: on a real sprint the owner saw "5 waves / 119 steps" in the draft,
 * "4 waves / 121 files" in planning's summary, 120 at planning's last check
 * and 128 at execute readiness, and a capacity of 43 that no reader gave. Each
 * was counted by hand from a different source. One reader prints them all,
 * and says where two counts differ (a step file no wave names).
 *
 *   waves      the wave list of the plan (parseWaves)
 *   steps      every step the wave list names: planned, fix (made by
 *              `patch_step_created` or written `fix_from:`), person
 *              (`needs_person:`), and units (code-only `unit: true`)
 *   files      step files of the plan's stories that no wave names (the
 *              number a directory listing gives on top)
 *   points     the stories' `story_points`, and the sprint's `capacity:`
 *              beside the measured one (`shipyard-data capacity`)
 *
 * Read-only. Anything unreadable counts as absent and is said, never guessed.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter, parseWaves, readEvents, sprintStoryIds } from "./terminal-gate.mjs";
import { planFile, stepRecords } from "./plan-score.mjs";
import { inSprintWindow, WAVE_UNIT_ID_SRC } from "./vocab.mjs";
import { computeCapacity } from "./capacity.mjs";
import { loadMetricsState } from "./metrics-state.mjs";

const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const clean = (v) => String(v ?? "").replace(/^["']|["']$/g, "").replace(/\s+#.*$/, "").trim();
const num = (v) => { const n = Number(clean(v)); return Number.isFinite(n) ? n : null; };

function storyPoints(dataDir, id) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x === `${id}.md` || x.startsWith(`${id}-`));
    if (n) { const fm = parseFrontmatter(readIf(join(dataDir, "spec", sub, n)) ?? ""); return num(fm.story_points ?? fm.points); }
  }
  return null;
}

export function planNumbers(dataDir, { next = false, draft = false } = {}) {
  const path = planFile(dataDir, { next, draft });
  const text = readIf(path);
  if (!text) return { error: `no sprint plan at ${path}` };
  const fm = parseFrontmatter(text);
  const sprint = clean(fm.id);
  const waves = parseWaves(text);
  const inWaves = [...new Set(waves.flatMap((w) => w.tasks))];
  const recs = stepRecords(dataDir, new Set(inWaves));
  const fixIds = new Set();
  try {
    for (const e of readEvents(dataDir, 20000)) if ((e.type === "patch_step_created" || e.type === "patch_task_created") && (!sprint || inSprintWindow(e, sprint) || !e.sprint)) fixIds.add(String(e.step ?? e.task_id ?? e.task ?? ""));
  } catch { /* no log: only fix_from marks a fix */ }
  const fixFrom = (id) => {
    for (const sub of ["steps", "tasks"]) {
      let names = [];
      try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
      const n = names.find((x) => x.endsWith(".md") && (x === `${id}.md` || x.startsWith(`${id}-`)));
      if (n) return Boolean(clean(parseFrontmatter(readIf(join(dataDir, "spec", sub, n)) ?? "").fix_from));
    }
    return false;
  };
  const isFix = (id) => fixIds.has(id) || fixFrom(id);
  const fix = inWaves.filter(isFix);
  const person = inWaves.filter((id) => recs.get(id)?.needs_person);
  const units = inWaves.filter((id) => recs.get(id)?.unit);
  const missing = inWaves.filter((id) => !recs.has(id));

  const stories = sprintStoryIds(text);
  const storySet = new Set(stories);
  const waveSet = new Set(inWaves);
  const extra = [];
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    for (const n of names) {
      const id = (n.match(new RegExp(`^(${WAVE_UNIT_ID_SRC})(?=-|\\.md$)`)) || [])[1];
      if (!id || waveSet.has(id) || !n.endsWith(".md")) continue;
      const sfm = parseFrontmatter(readIf(join(dataDir, "spec", sub, n)) ?? "");
      const story = clean(sfm.story || sfm.feature);
      if (storySet.has(story) && !["done", "complete", "completed", "cancelled", "retired"].includes(clean(sfm.status))) extra.push(id);
    }
  }
  const pts = stories.map((id) => ({ id, points: storyPoints(dataDir, id) }));
  const known = pts.filter((p) => p.points !== null);
  let measured = null;
  try { measured = computeCapacity(loadMetricsState(dataDir)); } catch { measured = null; }
  return {
    plan: path, sprint,
    waves: waves.length, widest: Math.max(0, ...waves.map((w) => w.tasks.length)), per_wave: waves.map((w) => ({ wave: w.wave, steps: w.tasks.length })),
    steps: { total: inWaves.length, planned: inWaves.length - fix.length, fix: fix.length, person: person.length, units: units.length, no_file: missing },
    files_not_in_waves: extra,
    stories: stories.length,
    points: { total: known.reduce((a, p) => a + p.points, 0), unknown: pts.filter((p) => p.points === null).map((p) => p.id) },
    capacity: { sprint: num(fm.capacity), measured: measured?.capacity ?? null, measured_from: measured?.window ?? 0 },
  };
}

export function renderNumbers(n) {
  const L = [];
  L.push(`NUMBERS · ${n.sprint || "plan"}`);
  L.push(`waves   ${n.waves} (widest ${n.widest}: ${n.per_wave.map((w) => `${w.wave}:${w.steps}`).join(" · ")})`);
  L.push(`steps   ${n.steps.total} = ${n.steps.planned} planned + ${n.steps.fix} fix   (person ${n.steps.person}, units ${n.steps.units})`);
  if (n.steps.no_file.length) L.push(`        ${n.steps.no_file.length} named in a wave with no step file: ${n.steps.no_file.join(", ")}`);
  if (n.files_not_in_waves.length) L.push(`files   ${n.files_not_in_waves.length} step file${n.files_not_in_waves.length === 1 ? "" : "s"} of these stories in no wave: ${n.files_not_in_waves.join(", ")}`);
  L.push(`points  ${n.points.total} over ${n.stories} stor${n.stories === 1 ? "y" : "ies"}${n.points.unknown.length ? ` (no points: ${n.points.unknown.join(", ")})` : ""}`);
  const cap = n.capacity;
  L.push(`capacity ${cap.sprint ?? "not set"} in the plan · ${cap.measured === null ? "not measured yet" : `${cap.measured} measured (mean of the last ${cap.measured_from} sprints)`}`);
  return L.join("\n") + "\n";
}

export function main(dataDir, args = []) {
  const o = { next: args.includes("--next"), draft: args.includes("--draft"), json: args.includes("--json") };
  for (const a of args) if (!["--next", "--draft", "--json"].includes(a)) { process.stderr.write(`shipyard-data sprint numbers: unknown argument "${a}"\n  usage: sprint numbers [--draft | --next] [--json]\n`); process.exitCode = 2; return; }
  const n = planNumbers(dataDir, o);
  if (n.error) { process.stderr.write(`shipyard-data sprint numbers: ${n.error}\n`); process.exitCode = 3; return; }
  process.stdout.write(o.json ? JSON.stringify(n) + "\n" : renderNumbers(n));
  return n;
}
