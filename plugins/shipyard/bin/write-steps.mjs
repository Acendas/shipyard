/**
 * `shipyard-data sprint write-steps --input <draft.json> [--dry-run] [--json]`
 * `shipyard-data sprint revise-steps --input <patch.json> [--dry-run] [--json]`   (after 4.1)
 *
 * An agreed draft of steps becomes, in one call: the step files, their ids,
 * the wave list of the plan's draft sprint file, and each story's step list.
 *
 * Why: on a real project a planner agreed a draft of 104 steps, then one model
 * spent about 15 minutes and 300k tokens writing the 104 files one by one, and
 * hand-wrote a wave list the wave parser refused (bare ids instead of
 * `Tasks: [...]`). A later fix round over the same files took 27 minutes.
 * Writing files from an agreed draft is mechanical: a thing a session must do
 * many times needs a verb, or it is done by hand and differently each time.
 *
 * All or nothing: everything is validated first (each file is rendered and
 * read back with the readers every gate uses), nothing is written or
 * allocated while any problem stands, and every problem is listed with its
 * step key and field (exit 3).
 *
 * The plan folder is `sprint plan-dir`'s answer (sprints/current, or
 * sprints/next when a sprint runs and this one is drafted ahead). The plan
 * file is that folder's SPRINT-DRAFT.md: Step 9 of the planning flow writes
 * it, and when it does not exist yet this verb creates it in Step 9's shape.
 * Not for extend mode: a running sprint's SPRINT.md is changed by Step E5.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, parseWaves, sprintStoryIds, sprintStoryList } from "./terminal-gate.mjs";
import { parseFrontmatterList } from "./frontmatter-list.mjs";
import { readStepProbe } from "./step-probe.mjs";
import { planInfo } from "./sprint-ahead.mjs";
import { STEP_KINDS, STEP_ID_RE, WAVE_UNIT_ID_RE, isStoryId } from "./vocab.mjs";
import { TIERS } from "./route.mjs";
import { slug } from "./record-add.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "shipyard-data.mjs");
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const today = () => new Date().toISOString().slice(0, 10);
const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---/;
const EFFORTS = ["S", "M", "L", "XL"];
const WEIGHT = { S: 1, M: 2, L: 4, XL: 8 };

/** Frontmatter keys in the order of project-files/templates/step.md (`tier` beside `effort`: it is not in the template). */
const FM_ORDER = ["id", "title", "type", "kind", "story", "status", "effort", "tier", "dependencies",
  "needs_person", "person_task", "person_minutes", "person_where",
  "unit", "foundation", "cross_story", "spec_text", "fix_from", "finding", "uses_resources", "gives", "uses", "proved_by", "proves", "endings", "wiring", "rules", "touches", "external_refs", "created",
  "acceptance_probe", "probe_passes_at_base", "verify_command", "verify_max_iterations", "research_scope"];
/** The field types of the input. `key`, `wave`, `what` and `notes` are not frontmatter. */
const SCALARS = ["title", "person_task", "person_where", "probe_passes_at_base", "verify_command", "research_scope", "fix_from", "finding"];
const LISTS = ["dependencies", "touches", "gives", "uses", "proves", "proved_by", "endings", "wiring", "rules", "external_refs", "uses_resources"];
const ALWAYS_LISTS = ["dependencies", "touches", "external_refs"]; // the template writes these even when empty
const BOOLS = ["unit", "foundation", "cross_story", "spec_text"];
const INTS = ["person_minutes", "verify_max_iterations"];
// `tier` is read when used: route.mjs can reach this module through an import cycle (route → risk →
// story-review → … → fix-step → write-steps), and a value read at load time would not be set yet.
const ENUMS = { kind: STEP_KINDS, effort: EFFORTS, needs_person: ["before", "after"], get tier() { return TIERS; } };
const STEP_FIELDS = new Set(["key", "story", "wave", "what", "notes", "acceptance_probe", ...SCALARS, ...LISTS, ...BOOLS, ...INTS, ...Object.keys(ENUMS)]);
const REQUIRED = ["story", "title", "kind", "effort"];

// ---------------------------------------------------------------- reading what is there

function listDir(dataDir, sub) { try { return readdirSync(join(dataDir, "spec", sub)); } catch { return []; } }

/** Every step file by id: { path, text } (spec/steps first, the legacy spec/tasks after). */
function stepFiles(dataDir) {
  const out = new Map();
  for (const sub of ["steps", "tasks"]) {
    for (const n of listDir(dataDir, sub)) {
      const id = (n.match(/^([A-Z]+-?[A-Z0-9]*\d+)(?=-|\.md$)/) || [])[1];
      if (!id || out.has(id) || !n.endsWith(".md")) continue;
      const path = join(dataDir, "spec", sub, n);
      out.set(id, { path, text: readIf(path) ?? "" });
    }
  }
  return out;
}

function storyFile(dataDir, id) {
  for (const sub of ["stories", "features", "bugs"]) {
    const n = listDir(dataDir, sub).find((x) => x === `${id}.md` || x.startsWith(`${id}-`));
    if (n) return join(dataDir, "spec", sub, n);
  }
  return null;
}

/** A story's step list, read the way `story set-steps` writes it (`steps:`, legacy `tasks:`). */
function storySteps(text) {
  const m = String(text ?? "").match(FM_RE);
  if (!m) return [];
  const s = parseFrontmatterList(m[1], "steps");
  return (s.form !== "empty" ? s : parseFrontmatterList(m[1], "tasks")).items;
}

const clean = (v) => String(v ?? "").replace(/^["']|["']$/g, "").trim();
const stepStatus = (text) => clean(parseFrontmatter(text).status) || "approved";
const stepStory = (text) => clean(parseFrontmatter(text).story || parseFrontmatter(text).feature);
const stepDeps = (text) => { const m = String(text).match(FM_RE); return m ? parseFrontmatterList(m[1], "dependencies").items : []; };

// ---------------------------------------------------------------- rendering

/** A one-line scalar the frontmatter reader gives back unchanged, or null when there is none. */
function scalar(v) {
  const s = String(v);
  if (!s.includes('"')) return `"${s}"`;
  if (!s.includes("'")) return `'${s}'`;
  return null;
}
const listLine = (key, items) => `${key}: [${items.map((x) => (key === "dependencies" ? x : `"${x}"`)).join(", ")}]`;

/** The frontmatter line(s) of one field, or [] when it is not written. */
function fieldLines(key, v) {
  if (v === undefined || v === null) return ALWAYS_LISTS.includes(key) ? [listLine(key, [])] : [];
  if (LISTS.includes(key)) return [listLine(key, v)];
  if (key === "acceptance_probe") return ["acceptance_probe: |", ...String(v).split("\n").map((l) => (l === "" ? "" : `  ${l}`))];
  if (SCALARS.includes(key)) return [`${key}: ${scalar(v)}`];
  return [`${key}: ${v}`]; // ids, enums, booleans, whole numbers, dates
}

function section(text) { return text && String(text).trim() ? `${String(text).trim()}\n` : ""; }

/** A whole step file from a normalised step. */
export function renderStep(s) {
  const fm = { ...s.fields, id: s.id, type: "step", status: "approved", story: s.story, created: s.created };
  const lines = ["---"];
  for (const k of FM_ORDER) lines.push(...fieldLines(k, fm[k]));
  const part = (text) => (section(text) ? [section(text).replace(/\n$/, ""), ""] : []);
  lines.push("---", "", `# ${s.fields.title}`, "", "## What", "", ...part(s.what),
    "## Acceptance Criteria", "", `See parent story acceptance scenarios: ${s.story}`, "", "## Technical Notes", "", ...part(s.notes));
  return lines.join("\n").replace(/\n*$/, "\n");
}

/** What the readers every gate uses give back for a field: null when the field is absent. */
function readBack(text, key) {
  const m = text.match(FM_RE);
  if (!m) return null;
  if (key === "acceptance_probe") return readStepProbe(text);
  if (LISTS.includes(key)) { const l = parseFrontmatterList(m[1], key); return l.form === "empty" && !new RegExp(`^${key}\\s*:`, "m").test(m[1]) ? null : l.items; }
  const v = parseFrontmatter(text)[key];
  return v === undefined ? null : v;
}

/** Problems with a rendered file: any field the readers do not give back exactly as meant. */
export function roundTrip(text, s, label) {
  const out = [];
  const fm = { ...s.fields, id: s.id, story: s.story };
  for (const k of FM_ORDER) {
    if (["type", "status", "created"].includes(k)) continue;
    const want = fm[k] === undefined || fm[k] === null ? (ALWAYS_LISTS.includes(k) ? [] : null) : fm[k];
    const got = readBack(text, k);
    const same = Array.isArray(want) ? Array.isArray(got) && got.length === want.length && got.every((x, i) => x === want[i]) : want === null ? got === null : String(got) === String(want);
    if (same) continue;
    if (want === null) out.push(`${label}: ${k}: a line of another field reads as \`${k}: ${got}\` (an acceptance_probe line that starts with "${k}:"?): reword that line so it does not start with a field name`);
    else out.push(`${label}: ${k}: would be read back as ${JSON.stringify(got)} instead of ${JSON.stringify(want)}${typeof want === "string" && /\s#/.test(want) ? ' (the frontmatter reader cuts a value at " #": write it without " #")' : ""}`);
  }
  return out;
}

// ---------------------------------------------------------------- validating one step

/** Check and normalise one input step's fields. `partial` (revise): only the fields given are checked, null removes. */
export function checkFields(raw, label, problems, { partial = false } = {}) {
  const fields = {};
  // fixI (rev-F2 N-B): fix_from marks a fix step (its wave skips build and tests); only `sprint fix-step add` / `adopt` write it.
  if (raw.fix_from !== undefined) problems.push(`${label}: fix_from: written only by \`shipyard-data sprint fix-step add\` (or \`fix-step adopt\`); a planned step cannot be marked a fix step`);
  for (const k of Object.keys(raw)) if (!STEP_FIELDS.has(k) && !(partial && k === "id")) problems.push(`${label}: ${k}: not a step field (known: ${[...STEP_FIELDS].sort().join(", ")})`);
  if (!partial) for (const k of REQUIRED) if (raw[k] === undefined || raw[k] === null || String(raw[k]).trim() === "") problems.push(`${label}: ${k}: missing (every step needs story, title, kind and effort)`);
  for (const [k, v] of Object.entries(raw)) {
    if (!STEP_FIELDS.has(k) || ["key", "story", "wave", "what", "notes"].includes(k)) continue;
    if (v === null) {
      if (REQUIRED.includes(k)) problems.push(`${label}: ${k}: cannot be removed (every step needs story, title, kind and effort)`);
      else fields[k] = null;
      continue;
    }
    if (SCALARS.includes(k)) {
      if (typeof v !== "string" && typeof v !== "number") { problems.push(`${label}: ${k}: must be text`); continue; }
      const s = String(v).trim();
      if (/[\r\n]/.test(s)) { problems.push(`${label}: ${k}: has a line break, which would break the frontmatter: write it on one line`); continue; }
      if (scalar(s) === null) { problems.push(`${label}: ${k}: holds both " and ', which the frontmatter reader cannot give back: drop one of them`); continue; }
      if (!s && k === "title") continue;
      fields[k] = s;
    } else if (LISTS.includes(k)) {
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) { problems.push(`${label}: ${k}: must be a list of text`); continue; }
      const items = [...new Set(v.map((x) => x.trim()).filter(Boolean))];
      const bad = items.find((x) => /[\r\n"]/.test(x));
      if (bad !== undefined) { problems.push(`${label}: ${k}: ${JSON.stringify(bad)} has a line break or a double quote, which would break the list: write it without one`); continue; }
      fields[k] = items;
    } else if (BOOLS.includes(k)) {
      if (typeof v !== "boolean") { problems.push(`${label}: ${k}: must be true or false`); continue; }
      fields[k] = v;
    } else if (INTS.includes(k)) {
      if (!Number.isInteger(v) || v < 0) { problems.push(`${label}: ${k}: must be a whole number`); continue; }
      fields[k] = v;
    } else if (ENUMS[k]) {
      const s = String(v).trim();
      const val = k === "effort" ? s.toUpperCase() : s.toLowerCase();
      if (!ENUMS[k].includes(val)) { problems.push(`${label}: ${k}: "${s}" is not one of ${ENUMS[k].join(", ")}`); continue; }
      fields[k] = val;
    } else if (k === "acceptance_probe") {
      if (typeof v !== "string") { problems.push(`${label}: acceptance_probe: must be text`); continue; }
      const s = v.replace(/\r\n?/g, "\n").trim();
      if (s) fields[k] = s; else fields[k] = null;
    }
  }
  for (const k of ["what", "notes"]) if (raw[k] !== undefined && raw[k] !== null && typeof raw[k] !== "string") problems.push(`${label}: ${k}: must be markdown text`);
  if (raw.wave !== undefined && raw.wave !== null && !(Number.isInteger(raw.wave) && raw.wave >= 1)) problems.push(`${label}: wave: must be a whole number from 1`);
  return fields;
}

// ---------------------------------------------------------------- waves

/**
 * Place every step of the plan. `steps`: Map ref -> { deps: [ref], wave: number|null (asked for), fixed: number|null (cannot move), keep: number|null (a lower bound) }.
 * A step goes in the earliest wave its dependencies allow, unless a wave was asked for; that must be later than every dependency's wave.
 * Returns { waveOf, problems }. Dependencies outside the map (a step outside the plan) place nothing.
 */
function placeWaves(steps, labelOf) {
  const waveOf = new Map(), problems = [], state = new Map();
  const visit = (ref, path) => {
    if (waveOf.has(ref)) return waveOf.get(ref);
    if (state.get(ref) === "open") { problems.push(`${labelOf(ref)}: dependencies: part of a loop (${[...path, ref].map(labelOf).join(" → ")})`); return 0; }
    state.set(ref, "open");
    const s = steps.get(ref);
    let need = 1, from = null;
    for (const d of s.deps) {
      if (!steps.has(d)) continue;
      const dw = visit(d, [...path, ref]) + 1;
      if (dw > need) { need = dw; from = d; }
    }
    let w = need;
    const asked = s.fixed ?? s.wave;
    if (asked != null) {
      if (asked < need) problems.push(`${labelOf(ref)}: wave: ${asked} is not later than its dependency ${labelOf(from)} (wave ${need - 1}): a step waits for an earlier wave; use wave ${need} or more, or leave wave out`);
      w = asked;
    } else if (s.keep != null) w = Math.max(need, s.keep);
    state.set(ref, "done"); waveOf.set(ref, w);
    return w;
  };
  for (const ref of steps.keys()) visit(ref, []);
  return { waveOf, problems };
}

/** The longest chain by effort weight, as refs. */
function criticalPath(steps, effortOf) {
  const memo = new Map();
  const best = (ref, seen = new Set()) => {
    if (memo.has(ref)) return memo.get(ref);
    if (seen.has(ref)) return { w: 0, chain: [] };
    seen.add(ref);
    let top = { w: 0, chain: [] };
    for (const d of steps.get(ref)?.deps ?? []) { if (!steps.has(d)) continue; const b = best(d, seen); if (b.w > top.w) top = b; }
    const r = { w: top.w + (WEIGHT[effortOf(ref)] ?? 1), chain: [...top.chain, ref] };
    memo.set(ref, r);
    return r;
  };
  let out = { w: 0, chain: [] };
  for (const ref of steps.keys()) { const b = best(ref); if (b.w > out.w) out = b; }
  return out.chain;
}

/** The `## Waves` section, in the one form the wave parser reads. A wave marked `(milestone)` keeps its mark. */
function wavesSection(waveLists, marked = new Set()) {
  const L = ["## Waves", ""];
  for (const [n, ids] of waveLists) L.push(`### Wave ${n}${marked.has(Number(n)) ? " (milestone)" : ""}`, `Tasks: [${ids.join(", ")}]`, "");
  return L.join("\n");
}

/** The plan text with its wave section replaced; everything else kept, a wave's `(milestone)` mark included. */
function withWaves(text, waveLists) {
  const marked = new Set(parseWaves(text).filter((w) => w.milestone).map((w) => w.wave));
  const sectionText = wavesSection(waveLists, marked);
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const top = (l) => /^#{1,2}\s/.test(l);
  let at = lines.findIndex((l) => /^##\s+Waves\b/i.test(l));
  if (at !== -1) {
    let end = at + 1;
    while (end < lines.length && !top(lines[end])) end++;
    lines.splice(at, end - at, ...sectionText.split("\n"));
  } else {
    // stray `### Wave N` blocks with no `## Waves` heading: take them out, then add the section
    for (let i = 0; i < lines.length; i++) {
      if (!/^###\s+Wave\s+\d+/i.test(lines[i])) continue;
      let end = i + 1;
      while (end < lines.length && !/^#{1,3}\s/.test(lines[end])) end++;
      lines.splice(i, end - i); i--;
    }
    at = lines.findIndex((l) => /^##\s+Critical Path\b/i.test(l));
    if (at === -1) lines.push("", ...sectionText.split("\n"));
    else lines.splice(at, 0, ...sectionText.split("\n"));
  }
  return lines.join("\n");
}

/** The stories list of an existing draft, with `add` appended when missing; everything else kept. */
function withStories(text, add) {
  const m = text.match(FM_RE);
  if (!m) return text;
  const list = sprintStoryList(text);
  const have = new Set(list.items);
  const missing = add.filter((s) => !have.has(s));
  if (!missing.length) return text;
  const key = /^stories\s*:/m.test(m[1]) || !/^features\s*:/m.test(m[1]) ? "stories" : "features";
  const all = [...list.items, ...missing];
  const blockLines = m[1].split(/\r?\n/);
  const i = blockLines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
  if (i === -1) blockLines.push(`stories: [${all.join(", ")}]`);
  else {
    let end = i + 1;
    while (end < blockLines.length && /^(\s|-)/.test(blockLines[end])) end++;
    blockLines.splice(i, end - i, `${key}: [${all.join(", ")}]`);
  }
  return text.replace(m[0], () => `---\n${blockLines.join("\n")}\n---`); // a function: `$&`, `$$` in a value stay text
}

/** A new draft in Step 9's shape (plan-mode.md): the shell edits goal, capacity and risks afterwards. */
function newDraft(info, stories, waveLists, chain, opts) {
  const widest = Math.max(0, ...[...waveLists.values()].map((x) => x.length));
  const num = (info.id.match(/\d+$/) || ["001"])[0];
  return [
    "---", `id: ${info.id}`, "status: draft", `goal: ${scalar(opts.goal ?? "") ?? '""'}`, `capacity: ${opts.capacity ?? '""'}`,
    `stories: [${stories.join(", ")}]`, `execution_mode: ${widest >= 2 ? "task" : "solo"}`, `created: ${today()}`, "---", "",
    `# Sprint ${num}`, "", "## Goal", "", opts.goal ? `${opts.goal}\n` : "",
    wavesSection(waveLists), "## Critical Path", "", chain.length ? `${chain.join(" → ")}\n` : "", "## Risks", "",
  ].join("\n").replace(/\n{3,}/g, "\n\n");
}

// ---------------------------------------------------------------- the two verbs

function fail(code, lines) {
  process.stderr.write(lines.join("\n") + "\n");
  process.exit(code);
}

const STEP_SCHEMA = `  a step: {"key": "<draft-local name>", "story": "S012", "title": "...", "kind": "feature|operational|research", "effort": "S|M|L|XL",
           "wave": <n, optional: else the earliest its dependencies allow>, "dependencies": ["<key or P###>"], "touches": ["src/cart.ts"],
           optional: unit, foundation, gives, uses, proves, proved_by, endings, wiring (each real entry or caller the step goes through), rules, acceptance_probe, probe_passes_at_base, needs_person,
           person_task, person_minutes, person_where, verify_command, verify_max_iterations, research_scope, tier, external_refs,
           "what": "<markdown for ## What>", "notes": "<markdown for ## Technical Notes>"}
`;
const SCHEMA = {
  "write-steps": `input: {"steps": [<step>, ...], "goal": "<optional, for a new draft>", "capacity": <optional>,
        "carry": ["S007", optional: a carried-over story with no new step], "drop": ["P042", optional: a carried step not wanted]}
  A story's unstarted steps that an earlier sprint planned are carried into this plan unless dropped.\n${STEP_SCHEMA}`,
  "revise-steps": `input: {"steps": [{"id": "P104", <fields to replace; null removes>, "wave": <n, optional>}], "add": [<step>, ...], "drop": ["P107"]}\n${STEP_SCHEMA}`,
};

function parseArgs(verb, args) {
  const usage = `usage: sprint ${verb} --input <${verb === "write-steps" ? "draft" : "patch"}.json> [--dry-run] [--json] [--data-dir <path>]`;
  const o = { dryRun: false, json: false, input: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--json") o.json = true;
    else if (a === "--input") { o.input = args[++i]; if (!o.input) fail(2, [`shipyard-data sprint ${verb}: --input needs a file`, `  ${usage}`]); }
    else if (a === "--help" || a === "-h") { process.stdout.write(`${usage}\n${SCHEMA[verb] ?? ""}`); process.exit(0); }
    else fail(2, [`shipyard-data sprint ${verb}: unknown argument "${a}"`, `  ${usage}`]);
  }
  if (!o.input) fail(2, [`shipyard-data sprint ${verb}: --input <file> is required`, `  ${usage}`, SCHEMA[verb] ?? ""]);
  let data;
  try { data = JSON.parse(readFileSync(o.input, "utf8")); }
  catch (e) { fail(2, [`shipyard-data sprint ${verb}: cannot read ${o.input} as JSON: ${e.message}`]); }
  if (!data || typeof data !== "object" || Array.isArray(data)) fail(2, [`shipyard-data sprint ${verb}: the input must be a JSON object`]);
  return { ...o, data };
}

function allocate(dataDir, n) {
  if (!n) return [];
  const r = spawnSync(process.execPath, [CLI, "next-id", "steps", "--count", String(n), "--data-dir", dataDir], { encoding: "utf8" });
  const ids = (r.stdout || "").trim().split(/\r?\n/).filter(Boolean);
  if (r.status !== 0 || ids.length !== n || ids.some((x) => !/^\d+$/.test(x))) {
    fail(1, [`shipyard-data sprint: could not allocate ${n} step ids (next-id steps --count ${n}): ${(r.stderr || "").trim().split("\n")[0]}`, "  nothing was written"]);
  }
  return ids.map((x) => `P${x}`);
}

const ranges = (ids) => {
  const nums = ids.map((x) => Number(x.slice(1))).sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    const w = String(nums[i]).padStart(3, "0"), e = String(nums[j]).padStart(3, "0");
    out.push(i === j ? `P${w}` : `P${w}..P${e}`);
    i = j;
  }
  return out.join(", ");
};

/** Step ids in the wave list of every archived sprint (sprints/sprint-NNN/SPRINT.md): proof an earlier sprint planned them. */
function archivedWaveIds(dataDir) {
  const out = new Set();
  let names = [];
  try { names = readdirSync(join(dataDir, "sprints")); } catch { return out; }
  for (const n of names) {
    if (!/^sprint-\d{3,}$/.test(n)) continue;
    for (const w of parseWaves(readIf(join(dataDir, "sprints", n, "SPRINT.md")) ?? "")) for (const id of w.tasks) out.add(id);
  }
  return out;
}

/** Step ids in a live plan other than `planFile`: the running sprint, and the other draft folder. */
function liveWaveIds(dataDir, planFile) {
  const out = new Set();
  for (const f of [join(dataDir, "sprints", "current", "SPRINT.md"), join(dataDir, "sprints", "current", "SPRINT-DRAFT.md"), join(dataDir, "sprints", "next", "SPRINT.md"), join(dataDir, "sprints", "next", "SPRINT-DRAFT.md")]) {
    if (f === planFile) continue;
    for (const w of parseWaves(readIf(f) ?? "")) for (const id of w.tasks) out.add(id);
  }
  return out;
}

/** Stories of the running sprint, when this plan is drafted ahead of it: they are read-only. */
function runningStories(dataDir, plan) {
  if (plan.info.mode !== "draft-ahead") return new Set();
  return new Set(sprintStoryIds(readIf(join(dataDir, "sprints", "current", "SPRINT.md")) ?? ""));
}

function planTarget(dataDir) {
  const info = planInfo(dataDir);
  const file = join(info.dir, "SPRINT-DRAFT.md");
  const text = readIf(file);
  const status = text ? clean(parseFrontmatter(text).status) : "";
  return { info, file, text, status, flag: info.mode === "draft-ahead" ? "--next" : "--draft" };
}

/** Apply the writes; on a late failure say exactly what was written. */
function applyWrites(dataDir, { files, deletes = [], plan, storyLists }) {
  const done = [];
  let planWritten = false;
  // The way back, exactly (review 411 finding 8). Before the plan was written, the NEW step files are in no wave
  // list, and a rerun refuses them until they are removed; a step file revise rewrote in place stays (the plan
  // names it). After the plan, only the story lists and the drops are left.
  const isNew = new Set(files.filter((f) => !existsSync(f.path)).map((f) => f.path));
  const recovery = () => planWritten
    ? ["  fix the cause, then finish with:", ...[...storyLists].map(([sid, ids]) => `    shipyard-data story ${ids.length ? `set-steps ${sid} ${ids.join(",")}` : `clear-steps ${sid}`}`), ...deletes.map((p) => `    remove ${p}`)]
    : [
        ...(done.some((p) => isNew.has(p)) ? ["  fix the cause, remove these new step files (no plan names them yet), then run the same input again:", ...done.filter((p) => isNew.has(p)).map((p) => `    ${p}`)] : ["  fix the cause, then run the same input again"]),
        ...(done.some((p) => !isNew.has(p)) ? ["  a step file rewritten in place keeps its new text; the plan still names it"] : []),
        "  (step ids already handed out are not reused: a gap in the numbers is harmless)",
      ];
  const late = (what, err) => fail(1, [`shipyard-data sprint: ${what} failed: ${err}`, "  written before the failure:", ...done.map((d) => `    ${d}`), ...recovery()]);
  for (const f of files) { try { atomicWrite(f.path, f.text); done.push(f.path); } catch (e) { late(`writing ${f.path}`, e.message); } }
  try { atomicWrite(plan.file, plan.text); done.push(plan.file); planWritten = true; } catch (e) { late(`writing ${plan.file}`, e.message); }
  for (const [sid, ids] of storyLists) {
    const args = ids.length ? ["story", "set-steps", sid, ids.join(",")] : ["story", "clear-steps", sid];
    const r = spawnSync(process.execPath, [CLI, ...args, "--data-dir", dataDir], { encoding: "utf8" });
    if (r.status !== 0) late(`story ${args[1]} ${sid}`, (r.stderr || "").trim().split("\n")[0]);
    done.push(`${sid}: steps = [${ids.join(", ")}]`);
  }
  for (const p of deletes) { try { unlinkSync(p); done.push(`removed ${p}`); } catch (e) { late(`removing ${p}`, e.message); } }
}

function report(o, out) {
  if (o.json) { process.stdout.write(JSON.stringify(out) + "\n"); return; }
  const L = [];
  if (out.dry_run) L.push("dry run: nothing written, no id allocated");
  for (const s of out.stories) L.push(`${s.story}: ${s.count} step${s.count === 1 ? "" : "s"}${s.ids.length ? `, ${ranges(s.ids)}` : ""}${s.carried?.length ? ` (carried ${s.carried.join(", ")})` : ""}${s.removed?.length ? ` (removed ${s.removed.join(", ")})` : ""}`);
  L.push(`waves: ${out.waves.map((w) => `${w.wave}:${w.steps.length}`).join(" · ")}   (widest ${Math.max(0, ...out.waves.map((w) => w.steps.length))})`);
  if (out.critical_path.length) L.push(`critical path: ${out.critical_path.join(" → ")}`);
  L.push(`plan: ${out.plan.file} (${out.plan.created ? "created in Step 9's shape: fill goal, capacity and risks" : "wave list replaced, the rest kept"})`);
  if (Object.keys(out.keys).length) { L.push("keys:"); for (const [k, id] of Object.entries(out.keys)) L.push(`  ${k} → ${id}`); }
  if (!out.dry_run) L.push(`next: shipyard-data sprint plan-score ${out.plan.flag} --check, then shipyard-data sprint probes-at-base ${out.plan.flag}`);
  process.stdout.write(L.join("\n") + "\n");
}

/** Shared by both verbs: new steps from the input, checked; refs are keys. */
function readNewSteps(dataDir, list, label, problems, existing) {
  const keys = new Map();
  if (!Array.isArray(list)) { problems.push(`${label}: must be a list of steps`); return keys; }
  list.forEach((raw, i) => {
    const where = `${label}[${i}]`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { problems.push(`${where}: must be an object`); return; }
    const key = typeof raw.key === "string" ? raw.key.trim() : "";
    const lab = key ? `step "${key}"` : where;
    if (!key) problems.push(`${where}: key: missing (a draft-local name, unique)`);
    else if (WAVE_UNIT_ID_RE.test(key) || STEP_ID_RE.test(key)) problems.push(`${lab}: key: looks like a step id; use a name (e.g. "cart-model") so a dependency on it cannot be read as an existing step`);
    else if (keys.has(key)) problems.push(`${lab}: key: used twice`);
    const fields = checkFields(raw, lab, problems);
    const story = String(raw.story ?? "").trim();
    if (story && !isStoryId(story)) problems.push(`${lab}: story: "${story}" is not a story id (S###)`);
    else if (story && !storyFile(dataDir, story)) problems.push(`${lab}: story: ${story} has no story file under spec/stories`);
    const deps = Array.isArray(raw.dependencies) ? [...new Set(raw.dependencies.map((d) => String(d).trim()).filter(Boolean))] : [];
    if (key && !keys.has(key)) keys.set(key, { key, label: lab, story, fields, deps, wave: Number.isInteger(raw.wave) ? raw.wave : null, what: raw.what ?? "", notes: raw.notes ?? "" });
  });
  // dependencies: a key of this input or an existing step
  for (const s of keys.values()) for (const d of s.deps) {
    if (d === s.key) problems.push(`${s.label}: dependencies: depends on itself`);
    else if (!keys.has(d) && !existing.has(d)) problems.push(`${s.label}: dependencies: "${d}" names neither a key of this input nor an existing step`);
  }
  return keys;
}

export function writeSteps(dataDir, o) {
  const problems = [];
  const top = Object.keys(o.data).filter((k) => !["steps", "goal", "capacity", "carry", "drop"].includes(k));
  for (const k of top) problems.push(`input: ${k}: not a known key (steps; optionally carry and drop for a carried-over story, goal and capacity for a new draft)`);
  const carryIn = o.data.carry ?? [], dropIn = o.data.drop ?? [];
  if (!Array.isArray(carryIn) || carryIn.some((x) => typeof x !== "string" || !isStoryId(x.trim()))) problems.push("input: carry: must be a list of story ids (S###) whose unstarted steps come into this plan with no new step");
  if (!Array.isArray(dropIn) || dropIn.some((x) => typeof x !== "string")) problems.push("input: drop: must be a list of step ids");
  const carry = Array.isArray(carryIn) ? carryIn.map((x) => String(x).trim()) : [];
  const dropSet = new Set(Array.isArray(dropIn) ? dropIn.map((x) => String(x).trim()) : []);
  for (const k of ["goal", "capacity"]) {
    const v = o.data[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string" && typeof v !== "number") problems.push(`input: ${k}: must be text or a number`);
    else if (/[\r\n]/.test(String(v))) problems.push(`input: ${k}: has a line break, which would break the frontmatter: write it on one line`);
    else if (scalar(String(v)) === null || /\s#/.test(String(v))) problems.push(`input: ${k}: holds both " and ', or " #", which the frontmatter reader cannot give back`);
  }
  if (!Array.isArray(o.data.steps) || (!o.data.steps.length && !carry.length)) problems.push("input: steps: must be a non-empty list (or name a carried-over story under carry)");
  for (const sid of carry) if (isStoryId(sid) && !storyFile(dataDir, sid)) problems.push(`carry: ${sid} has no story file under spec/stories`);
  const files = stepFiles(dataDir);
  const keys = readNewSteps(dataDir, o.data.steps ?? [], "steps", problems, files);
  const plan = planTarget(dataDir);
  if (plan.text && ["superseded", "cancelled"].includes(plan.status)) problems.push(`plan: ${plan.file} is ${plan.status}; a new plan starts with a new draft (Step 9 of /ship-sprint), never in a retired one`);
  if (plan.text && !plan.text.match(FM_RE)) problems.push(`plan: ${plan.file} has no frontmatter block; fix or remove it first`);

  // A story's steps not started yet (approved), sorted three ways (review 411):
  //   in this plan's wave list   -> a second run over the same stories: refused (it would write every step again)
  //   in an archived sprint only -> carried over from that sprint: adopted into this plan, unless listed under drop
  //   in no sprint's wave list   -> left by a run that stopped before the plan was written, or written by hand:
  //                                 refused, never adopted (adopting them and writing the input again would write
  //                                 the same work twice)
  // So a run can never write twice: its steps are either in this plan's wave list (it got that far) or in none.
  const existingWaves = new Map();
  for (const w of parseWaves(plan.text ?? "")) for (const id of w.tasks) if (!existingWaves.has(id)) existingWaves.set(id, w.wave);
  const stories = [...new Set([...keys.values()].map((s) => s.story).filter(Boolean).concat(carry.filter((x) => isStoryId(x))))];
  const running = runningStories(dataDir, plan);
  const archived = archivedWaveIds(dataDir);
  const live = liveWaveIds(dataDir, plan.file);
  const carried = new Map(); // sid -> [P###] adopted
  const carriedAll = new Set();
  for (const sid of stories) {
    const p = storyFile(dataDir, sid);
    if (!p) continue;
    if (!FM_RE.test(readIf(p) ?? "")) problems.push(`story ${sid}: ${p} has no frontmatter block, so its step list cannot be set: fix the story file first`);
    if (running.has(sid)) problems.push(`story ${sid}: is in the running sprint (sprints/current/SPRINT.md), which is read-only while a sprint is drafted ahead: add steps to the running sprint in extend mode (/ship-sprint extend), or plan a different story`);
    const open = [...files].filter(([, f]) => stepStory(f.text) === sid && stepStatus(f.text) === "approved").map(([id]) => id);
    const here = open.filter((id) => existingWaves.has(id));
    const orphan = open.filter((id) => !existingWaves.has(id) && (!archived.has(id) || live.has(id)));
    const from = open.filter((id) => !existingWaves.has(id) && archived.has(id) && !live.has(id));
    if (here.length) problems.push(`story ${sid}: already planned in this plan (${here.join(", ")} not started): change its steps with \`shipyard-data sprint revise-steps\` instead of writing them again`);
    if (orphan.length) problems.push(`story ${sid}: has steps not started that no sprint planned (${orphan.join(", ")}), left by a run that stopped early or written by hand: remove those step files, then run this again`);
    for (const id of from) carriedAll.add(id);
    carried.set(sid, from.filter((id) => !dropSet.has(id)));
  }
  for (const id of dropSet) if (!carriedAll.has(id)) problems.push(`drop ${id}: not a carried step of a story in this input (only an unstarted step an earlier sprint planned can be dropped here; a step of this plan changes with revise-steps)`);
  const adopted = new Set([...carried.values()].flat());

  // waves: the plan's existing steps keep their wave; new and carried steps go as early as their dependencies allow
  const graph = new Map();
  for (const [id, w] of existingWaves) graph.set(id, { deps: [], wave: null, fixed: w, keep: null });
  for (const id of adopted) graph.set(id, { deps: stepDeps(files.get(id).text), wave: null, fixed: null, keep: null });
  for (const s of keys.values()) graph.set(s.key, { deps: s.deps, wave: s.wave, fixed: null, keep: null });
  // nothing left may wait for a dropped step
  for (const [ref, g] of graph) for (const dep of g.deps) if (dropSet.has(dep) && carriedAll.has(dep)) problems.push(`drop ${dep}: ${keys.get(ref)?.label ?? ref} still depends on it: drop that one too, or keep ${dep}`);
  for (const [id, f] of files) if (!graph.has(id) && !dropSet.has(id) && stepStatus(f.text) === "approved") for (const dep of stepDeps(f.text)) if (dropSet.has(dep) && carriedAll.has(dep)) problems.push(`drop ${dep}: ${id} still depends on it: drop that one too, or keep ${dep}`);
  const labelOf = (ref) => keys.get(ref)?.label ?? ref;
  const placed = placeWaves(graph, labelOf);
  problems.push(...placed.problems);

  // render each file with a placeholder id and read it back: what a gate would read must be what was meant
  const created = today();
  for (const s of keys.values()) {
    if (!s.story || REQUIRED.some((k) => k !== "story" && !s.fields[k])) continue;
    const t = { id: "P000", story: s.story, created, what: s.what, notes: s.notes, fields: { ...s.fields, dependencies: s.deps.map((d) => (keys.has(d) ? "P000" : d)) } };
    problems.push(...roundTrip(renderStep(t), t, s.label));
  }

  if (problems.length) fail(3, [`shipyard-data sprint write-steps: nothing was written; ${problems.length} problem${problems.length === 1 ? "" : "s"}:`, ...problems.map((p) => `  - ${p}`)]);

  // ids: one block, in input order
  const order = [...keys.keys()];
  const ids = o.dryRun ? order.map((_, i) => `#${i + 1}`) : allocate(dataDir, order.length);
  const idOf = new Map(order.map((k, i) => [k, ids[i]]));
  const ref = (r) => idOf.get(r) ?? r;

  const waveLists = new Map();
  for (const [r, w] of [...placed.waveOf].sort((a, b) => a[1] - b[1])) {
    if (!waveLists.has(w)) waveLists.set(w, []);
    waveLists.get(w).push(ref(r));
  }
  const sortedWaves = new Map([...waveLists].sort((a, b) => a[0] - b[0]));
  const effortOf = (r) => keys.get(r)?.fields.effort ?? (clean(parseFrontmatter(files.get(r)?.text ?? "").effort).toUpperCase() || "S");
  const chain = criticalPath(new Map([...[...adopted].map((id) => [id, { deps: stepDeps(files.get(id).text) }]), ...[...keys].map(([k, s]) => [k, { deps: s.deps }])]), effortOf).map(ref);

  const out = {
    ok: true, dry_run: o.dryRun,
    plan: { mode: plan.info.mode, file: plan.file, created: !plan.text, flag: plan.flag },
    stories: stories.map((sid) => {
      const mine = order.filter((k) => keys.get(k).story === sid).map(ref);
      const kept = carried.get(sid) ?? [];
      const removed = [...dropSet].filter((id) => carriedAll.has(id) && stepStory(files.get(id).text) === sid);
      return { story: sid, count: mine.length, ids: o.dryRun ? [] : mine, carried: kept, removed };
    }),
    waves: [...sortedWaves].map(([wave, steps]) => ({ wave, steps })),
    critical_path: chain,
    keys: Object.fromEntries(order.map((k) => [k, ref(k)])),
  };
  if (o.dryRun) { report(o, out); return out; }

  const writes = order.map((k) => {
    const s = keys.get(k);
    const t = { id: ref(k), story: s.story, created, what: s.what, notes: s.notes, fields: { ...s.fields, dependencies: s.deps.map(ref) } };
    return { path: join(dataDir, "spec", "steps", `${t.id}-${slug(s.fields.title)}.md`), text: renderStep(t) };
  });
  const planText = plan.text ? withWaves(withStories(plan.text, stories), sortedWaves) : newDraft(plan.info, stories, sortedWaves, chain, o.data);
  checkWaves(planText, sortedWaves);
  const storyLists = new Map();
  for (const sid of stories) {
    const kept = storySteps(readIf(storyFile(dataDir, sid))).filter((id) => files.has(id) && !dropSet.has(id));
    storyLists.set(sid, [...new Set([...kept, ...(carried.get(sid) ?? []), ...order.filter((k) => keys.get(k).story === sid).map(ref)])]);
  }
  const deletes = [...dropSet].filter((id) => carriedAll.has(id)).map((id) => files.get(id).path);
  applyWrites(dataDir, { files: writes, deletes, plan: { file: plan.file, text: planText }, storyLists });
  try { logEvent(dataDir, "steps_written", { count: order.length, stories: stories.join(","), first: ids[0] ?? "", last: ids[ids.length - 1] ?? "", carried: [...adopted].join(","), dropped: deletes.length, plan: plan.info.mode }); } catch { /* best-effort */ }
  report(o, out);
  return out;
}

/** The wave parser must read exactly the waves meant; a mismatch is a bug here, never a write. */
function checkWaves(text, waveLists) {
  const got = parseWaves(text).map((w) => `${w.wave}:${w.tasks.join(",")}`).join(" ");
  const want = [...waveLists].map(([n, ids]) => `${n}:${ids.join(",")}`).join(" ");
  if (got !== want) fail(1, [`shipyard-data sprint: the wave list would read back as "${got}" instead of "${want}"; nothing was written (a bug in this verb: report it)`]);
}

// ---------------------------------------------------------------- revise-steps

/** Frontmatter lines grouped by top-level key: [{ key|null, lines }]. */
function segments(block) {
  const out = [];
  for (const l of block.split(/\r?\n/)) {
    const k = /^([A-Za-z_][\w-]*)\s*:/.exec(l);
    if (k) out.push({ key: k[1], lines: [l] });
    else if (out.length && (/^(\s|-)/.test(l) || l === "")) out[out.length - 1].lines.push(l);
    else out.push({ key: null, lines: [l] });
  }
  return out;
}

/** The `##` sections `renderStep` writes; nothing else ends one of them. */
const STEP_SECTION_RE = /^##\s+(What|Acceptance Criteria|Technical Notes)\s*$/i;

/** One step file with the given fields replaced (null removes); every other line kept. */
function reviseText(text, fields, { title, what, notes }) {
  const m = text.match(FM_RE);
  let segs = segments(m[1]);
  for (const [k, v] of Object.entries(fields)) {
    segs = segs.filter((s) => s.key !== k);
    const lines = fieldLines(k, v);
    if (!lines.length) continue;
    const rank = FM_ORDER.indexOf(k);
    let at = -1;
    for (let i = 0; i < segs.length; i++) { const r = FM_ORDER.indexOf(segs[i].key); if (r !== -1 && r < rank) at = i; }
    segs.splice(at + 1, 0, { key: k, lines });
  }
  let body = text.slice(m[0].length);
  const replaceSection = (b, heading, content) => {
    const lines = b.split("\n");
    const at = lines.findIndex((l) => new RegExp(`^##\\s+${heading}\\s*$`, "i").test(l));
    const sec = section(content) ? ["", section(content).replace(/\n$/, ""), ""] : [""];
    if (at === -1) return `${b.replace(/\n*$/, "\n")}\n## ${heading}\n${sec.join("\n")}\n`;
    // A section ends at the title or at the next of the step file's own sections. Text may hold
    // `##` headings of its own (the notes template carries `## Test Strategy`), and those belong to it.
    let end = at + 1;
    while (end < lines.length && !/^#\s/.test(lines[end]) && !STEP_SECTION_RE.test(lines[end])) end++;
    lines.splice(at + 1, end - at - 1, ...sec);
    return lines.join("\n");
  };
  if (title !== undefined) body = body.replace(/^# .*$/m, () => `# ${title}`);
  if (what !== undefined) body = replaceSection(body, "What", what ?? "");
  if (notes !== undefined) body = replaceSection(body, "Technical Notes", notes ?? "");
  return `---\n${segs.flatMap((s) => s.lines).join("\n")}\n---${body.replace(/\n*$/, "\n")}`;
}

export function reviseSteps(dataDir, o) {
  const problems = [];
  const d = o.data;
  for (const k of Object.keys(d).filter((x) => !["steps", "add", "drop"].includes(x))) problems.push(`input: ${k}: not a known key (steps, add, drop)`);
  const changes = d.steps ?? [], adds = d.add ?? [], drops = d.drop ?? [];
  if (!Array.isArray(changes)) problems.push("input: steps: must be a list");
  if (!Array.isArray(drops) || drops.some((x) => typeof x !== "string")) problems.push("input: drop: must be a list of step ids");
  if (![changes, adds, drops].some((x) => Array.isArray(x) && x.length)) problems.push("input: nothing to do (give steps, add or drop)");
  const files = stepFiles(dataDir);
  const plan = planTarget(dataDir);
  if (!plan.text) problems.push(`plan: ${plan.file} does not exist; revise-steps changes a written plan (write it first with \`shipyard-data sprint write-steps\`)`);

  const inPlan = new Set(parseWaves(plan.text ?? "").flatMap((w) => w.tasks));
  const touchable = (id, label) => {
    if (!files.has(id)) { problems.push(`${label}: no step file for ${id}`); return false; }
    if (plan.text && !inPlan.has(id)) { problems.push(`${label}: ${id} is not in this plan's wave list (${plan.file}): revise-steps changes only the plan being drafted; a running sprint's steps change in extend mode`); return false; }
    const st = stepStatus(files.get(id).text);
    if (st !== "approved") { problems.push(`${label}: ${id} is "${st}"; only a step not started yet (approved) can be changed or dropped: a started or finished step stays as it is`); return false; }
    return true;
  };
  const dropSet = new Set();
  for (const id of Array.isArray(drops) ? drops : []) if (touchable(id, `drop ${id}`)) dropSet.add(id);

  // changes to existing steps
  const changed = new Map();
  for (const [i, raw] of (Array.isArray(changes) ? changes : []).entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { problems.push(`steps[${i}]: must be an object`); continue; }
    const id = String(raw.id ?? "").trim();
    const label = id ? `step ${id}` : `steps[${i}]`;
    if (!id) { problems.push(`${label}: id: missing`); continue; }
    if (raw.key !== undefined) problems.push(`${label}: key: a change names its step by id; key is for a new step under "add"`);
    if (changed.has(id)) problems.push(`${label}: listed twice`);
    if (dropSet.has(id)) problems.push(`${label}: both changed and dropped`);
    if (!touchable(id, label)) continue;
    const fields = checkFields(raw, label, problems, { partial: true });
    const story = raw.story === undefined ? undefined : String(raw.story ?? "").trim();
    if (story !== undefined && (!isStoryId(story) || !storyFile(dataDir, story))) problems.push(`${label}: story: "${story}" is not a story with a file under spec/stories`);
    const deps = raw.dependencies === undefined ? undefined : (Array.isArray(raw.dependencies) ? [...new Set(raw.dependencies.map((x) => String(x).trim()).filter(Boolean))] : []);
    changed.set(id, { id, label, raw, fields, story, deps, wave: Number.isInteger(raw.wave) ? raw.wave : null });
  }

  // new steps; a dependency may name a key of `add` or an existing step that is not dropped
  const existing = new Map([...files].filter(([id]) => !dropSet.has(id)));
  const added = readNewSteps(dataDir, adds, "add", problems, existing);
  const running = runningStories(dataDir, plan);
  for (const sid of new Set([...added.values()].map((s) => s.story).concat([...changed.values()].map((c) => c.story)).filter(Boolean))) {
    if (running.has(sid)) problems.push(`story ${sid}: is in the running sprint, which is read-only while a sprint is drafted ahead: use extend mode (/ship-sprint extend)`);
  }
  for (const c of changed.values()) for (const dep of c.deps ?? []) {
    if (dep === c.id) problems.push(`${c.label}: dependencies: depends on itself`);
    else if (!added.has(dep) && !existing.has(dep)) problems.push(`${c.label}: dependencies: "${dep}" names neither a key of "add" nor an existing step${dropSet.has(dep) ? " (it is dropped in this patch)" : ""}`);
  }

  // the plan after the patch: each step's dependencies, wave rule and story
  const planWaves = new Map();
  for (const w of parseWaves(plan.text ?? "")) for (const id of w.tasks) if (!planWaves.has(id)) planWaves.set(id, w.wave);
  const graph = new Map();
  for (const [id, w] of planWaves) {
    if (dropSet.has(id)) continue;
    const text = files.get(id)?.text ?? "";
    const c = changed.get(id);
    const deps = c?.deps ?? stepDeps(text);
    const fixed = files.has(id) && stepStatus(text) !== "approved" ? w : null;
    const after = String((c?.fields.needs_person !== undefined ? c.fields.needs_person : clean(parseFrontmatter(text).needs_person)) ?? "") === "after";
    graph.set(id, { deps, wave: c?.wave ?? null, fixed, keep: fixed == null && after && c?.wave == null ? w : null });
  }
  for (const c of changed.values()) if (!graph.has(c.id)) graph.set(c.id, { deps: c.deps ?? stepDeps(files.get(c.id).text), wave: c.wave, fixed: null, keep: null });
  for (const s of added.values()) graph.set(s.key, { deps: s.deps, wave: s.wave, fixed: null, keep: null });
  // nothing left may wait for a dropped step
  for (const [ref, g] of graph) for (const dep of g.deps) if (dropSet.has(dep)) problems.push(`drop ${dep}: ${added.get(ref)?.label ?? ref} still depends on it: remove it from that step's dependencies in the same patch`);
  for (const [id, f] of files) if (!dropSet.has(id) && !graph.has(id) && stepStatus(f.text) === "approved") for (const dep of stepDeps(f.text)) if (dropSet.has(dep)) problems.push(`drop ${dep}: ${id} still depends on it: remove it from ${id}'s dependencies in the same patch`);
  const labelOf = (ref) => added.get(ref)?.label ?? changed.get(ref)?.label ?? ref;
  const placed = placeWaves(graph, labelOf);
  problems.push(...placed.problems);

  // render and read back: changed files and new files
  const created = today();
  for (const c of changed.values()) {
    const fields = { ...c.fields };
    if (c.deps !== undefined) fields.dependencies = c.deps.map((x) => (added.has(x) ? "P000" : x));
    if (c.story !== undefined) fields.story = c.story;
    const title = c.fields.title;
    const text = reviseText(files.get(c.id).text, fields, { title, what: c.raw.what, notes: c.raw.notes });
    // what was asked must read back; what was not asked must read back as before
    const before = files.get(c.id).text;
    for (const k of FM_ORDER) {
      if (["type", "status", "created", "id"].includes(k)) continue;
      const want = k in fields ? (fields[k] === null ? (ALWAYS_LISTS.includes(k) ? [] : null) : fields[k]) : readBack(before, k);
      const got = readBack(text, k);
      const same = JSON.stringify(want) === JSON.stringify(got) || (want !== null && got !== null && !Array.isArray(want) && String(want) === String(got));
      if (!same) problems.push(`${c.label}: ${k}: would be read back as ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
    }
  }
  for (const s of added.values()) {
    if (!s.story || REQUIRED.some((k) => k !== "story" && !s.fields[k])) continue;
    const t = { id: "P000", story: s.story, created, what: s.what, notes: s.notes, fields: { ...s.fields, dependencies: s.deps.map((x) => (added.has(x) ? "P000" : x)) } };
    problems.push(...roundTrip(renderStep(t), t, s.label));
  }
  if (problems.length) fail(3, [`shipyard-data sprint revise-steps: nothing was written; ${problems.length} problem${problems.length === 1 ? "" : "s"}:`, ...problems.map((p) => `  - ${p}`)]);

  const order = [...added.keys()];
  const ids = o.dryRun ? order.map((_, i) => `#${i + 1}`) : allocate(dataDir, order.length);
  const idOf = new Map(order.map((k, i) => [k, ids[i]]));
  const ref = (r) => idOf.get(r) ?? r;

  const waveLists = new Map();
  for (const [r, w] of [...placed.waveOf].sort((a, b) => a[1] - b[1])) { if (!waveLists.has(w)) waveLists.set(w, []); waveLists.get(w).push(ref(r)); }
  const sortedWaves = new Map([...waveLists].sort((a, b) => a[0] - b[0]));

  // stories: what each affected story lists afterwards
  const affected = new Map(); // sid -> { add:Set, remove:Set }
  const touch = (sid) => { if (!affected.has(sid)) affected.set(sid, { add: [], remove: new Set() }); return affected.get(sid); };
  for (const id of dropSet) { const sid = stepStory(files.get(id).text); if (sid) touch(sid).remove.add(id); }
  for (const c of changed.values()) {
    const old = stepStory(files.get(c.id).text);
    if (c.story !== undefined && c.story !== old) { if (old) touch(old).remove.add(c.id); touch(c.story).add.push(c.id); }
  }
  for (const k of order) touch(added.get(k).story).add.push(ref(k));
  const storyLists = new Map();
  for (const [sid, a] of affected) {
    const now = storySteps(readIf(storyFile(dataDir, sid))).filter((id) => !a.remove.has(id) && files.has(id));
    storyLists.set(sid, [...new Set([...now, ...a.add])]);
  }

  const out = {
    ok: true, dry_run: o.dryRun,
    plan: { mode: plan.info.mode, file: plan.file, created: false, flag: plan.flag },
    stories: [...storyLists].map(([sid, list]) => ({ story: sid, count: list.length, ids: o.dryRun ? [] : list.filter((x) => !String(x).startsWith("#")), removed: [...affected.get(sid).remove] })),
    changed: [...changed.keys()], dropped: [...dropSet],
    waves: [...sortedWaves].map(([wave, steps]) => ({ wave, steps })),
    critical_path: [],
    keys: Object.fromEntries(order.map((k) => [k, ref(k)])),
  };
  if (o.dryRun) { report(o, out); return out; }

  const writes = [];
  for (const c of changed.values()) {
    const fields = { ...c.fields, ...(c.story !== undefined ? { story: c.story } : {}), ...(c.deps !== undefined ? { dependencies: c.deps.map(ref) } : {}) };
    writes.push({ path: files.get(c.id).path, text: reviseText(files.get(c.id).text, fields, { title: c.fields.title, what: c.raw.what, notes: c.raw.notes }) });
  }
  for (const k of order) {
    const s = added.get(k);
    const t = { id: ref(k), story: s.story, created, what: s.what, notes: s.notes, fields: { ...s.fields, dependencies: s.deps.map(ref) } };
    writes.push({ path: join(dataDir, "spec", "steps", `${t.id}-${slug(s.fields.title)}.md`), text: renderStep(t) });
  }
  const planText = withWaves(withStories(plan.text, order.map((k) => added.get(k).story)), sortedWaves);
  checkWaves(planText, sortedWaves);
  applyWrites(dataDir, { files: writes, deletes: [...dropSet].map((id) => files.get(id).path), plan: { file: plan.file, text: planText }, storyLists });
  try { logEvent(dataDir, "steps_revised", { changed: changed.size, added: order.length, dropped: dropSet.size, stories: [...storyLists.keys()].join(","), plan: plan.info.mode }); } catch { /* best-effort */ }
  report(o, out);
  return out;
}

export function main(dataDir, args = []) {
  const [verb, ...rest] = args;
  const o = parseArgs(verb, rest);
  if (!dataDir) fail(2, [`shipyard-data sprint ${verb}: no Shipyard data folder (pass --data-dir <path>)`]);
  if (verb === "write-steps") writeSteps(dataDir, o);
  else reviseSteps(dataDir, o);
}
