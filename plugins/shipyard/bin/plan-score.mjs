/**
 * `shipyard-data sprint plan-score [--draft|--next] [--check] [--json]` (v4.19)
 *
 * How parallel is this sprint plan, and is anything in it later than it has
 * to be? The owner's question (2026-11-14): "when we plan, do we break the
 * work into small units that maximize parallel work?" The honest answer was
 * "partly": steps were small, but nothing measured the plan, a step could sit
 * in a late wave for no stated reason, a sprint of three independent stories
 * was built one step at a time, and two steps of one wave could edit the same
 * file. Every one of those is derivable from the plan, so the CLI derives it.
 *
 * Reads the wave list (SPRINT.md, or the draft) and each step's frontmatter:
 *   dependencies: [P001]                  the steps this one must wait for
 *   touches: [src/a.c, "src/app.c#hud"]   the files it changes; `#part` names
 *                                         the part when two steps share a file
 *
 * Problems (exit 3 with --check; the planner fixes the plan, never the check):
 *   late          a step sits in a later wave than its dependencies require
 *   order         a step depends on a step in the same or a later wave
 *   overlap       two steps of one wave touch the same file (same part)
 *   undeclared    a step that shares a wave with others names no `touches`
 *   solo          `execution_mode: solo` while a wave has 2+ steps
 *   too wide      a wave has more steps than `execution.max_agents`
 *   person        a step that needs a person sits in the middle of the sprint:
 *                 `needs_person: before` outside the first wave, or a step
 *                 that waits for a `needs_person: after` step
 *
 * Contract problems (4.1): each step is a node of a graph. They look only at
 * steps that carry the field in question, so a plan without them scores as before.
 *   unproved      a `unit: true` step has no `proved_by` and no `acceptance_probe`
 *   no test       a `proved_by` id is in no `proves` of a step of the same story
 *   uses          a used symbol is given by a step in the same or a later wave,
 *                 or by an earlier step this one does not depend on
 *   wide unit     a `unit: true` step does not name exactly one file in `touches`, or is not `effort: S`
 *   rule          a `rules` entry names no bundled page and no project rule file
 *   foundation    a `foundation: true` step that no other step depends on
 *
 * The gate: a story cannot enter a sprint (approved → in-progress) and a
 * drafted sprint cannot be queued while the plan has a problem.
 * `execution.parallel_plan: false` turns the gate off (the score still prints).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter, parseWaves, readEvents } from "./terminal-gate.mjs";
import { parseFrontmatterList } from "./frontmatter-list.mjs";
import { readMaxAgents, readParallelPlan, readExecutionIsolation, readProbeMustFailFirst } from "./config-read.mjs";
import { globToRe } from "./risk.mjs";
import { personPlan, personLine } from "./person-steps.mjs";
import { tutorialNote } from "./tutorial.mjs";
import { stepHasProbe } from "./step-probe.mjs";
import { logEvent } from "./_hook_lib.mjs";
import { dispatchedWaves, runningSprint } from "./fix-step.mjs";
import { definitionsIn, scopeOf } from "./code-map.mjs";
import * as codeMapModule from "./code-map.mjs";

const WEIGHT = { S: 1, M: 2, L: 4, XL: 8 };
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const UX_DIR = join(dirname(fileURLToPath(import.meta.url)), "assets", "ux");
const isTrue = (v) => String(v ?? "").replace(/["']/g, "").trim().toLowerCase() === "true";
const listOf = (fm, key) => parseFrontmatterList(fm, key).items;
const cleanPath = (t) => t.replace(/\\/g, "/").replace(/^\.\//, "");
/** Symbol key for `gives`/`uses`: the text before the first "(", trimmed; the rest is the signature. */
export const symbolKey = (s) => cleanPath(String(s).split("(")[0].trim());
const acId = (s) => String(s).trim().replace(/^@/, "").toUpperCase();

/** Which plan file to read: the running sprint, its draft, or the sprint drafted ahead. */
export function planFile(dataDir, { next = false, draft = false } = {}) {
  if (next) return join(dataDir, "sprints", "next", "SPRINT-DRAFT.md");
  const sprint = join(dataDir, "sprints", "current", "SPRINT.md");
  const d = join(dataDir, "sprints", "current", "SPRINT-DRAFT.md");
  if (draft) return d;
  // Before the sprint is created the plan lives in the draft; once SPRINT.md has waves it is the plan.
  const text = readIf(sprint);
  return text && parseWaves(text).length ? sprint : existsSync(d) && !text ? d : sprint;
}

export function stepRecords(dataDir, ids) {
  const out = new Map();
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    for (const n of names) {
      const id = (n.match(/^([A-Z]+-?[A-Z0-9]*\d+)(?=-|\.md$)/) || [])[1];
      if (!id || !ids.has(id) || out.has(id) || !n.endsWith(".md")) continue;
      const text = readIf(join(dataDir, "spec", sub, n));
      const m = text && text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) continue;
      const fm = parseFrontmatter(text);
      out.set(id, {
        id,
        story: String(fm.story || fm.feature || "").trim(),
        kind: String(fm.kind || "feature").trim(),
        effort: String(fm.effort || "").replace(/["']/g, "").trim().toUpperCase(),
        dependencies: parseFrontmatterList(m[1], "dependencies").items,
        touches: parseFrontmatterList(m[1], "touches").items.map((t) => t.replace(/\\/g, "/").replace(/^\.\//, "")),
        needs_person: ["before", "after"].includes(String(fm.needs_person ?? "").replace(/["']/g, "").trim().toLowerCase()) ? String(fm.needs_person).replace(/["']/g, "").trim().toLowerCase() : null,
        declared: /^touches:/m.test(m[1]),
        unit: isTrue(fm.unit),
        foundation: isTrue(fm.foundation),
        gives: listOf(m[1], "gives"),
        uses: listOf(m[1], "uses"),
        proves: listOf(m[1], "proves"),
        proved_by: listOf(m[1], "proved_by"),
        endings: listOf(m[1], "endings"),
        wiring: listOf(m[1], "wiring"),
        rules: listOf(m[1], "rules"),
        probe: stepHasProbe(text),
        // 4.1.1: the step writes the story's scenario text into the project (a `.feature` file, or marked).
        spec_text: isTrue(fm.spec_text) || parseFrontmatterList(m[1], "touches").items.some((t) => /\.feature$/i.test(t.split("#")[0].trim())),
      });
    }
  }
  return out;
}

/** Each step of the plan with its declared files and its wave: Map id -> { touches, declared, wave }. */
export function planTouches(dataDir, opts = {}) {
  const text = readIf(planFile(dataDir, opts));
  if (!text) return new Map();
  const waveOf = new Map();
  for (const w of parseWaves(text)) for (const id of w.tasks) if (!waveOf.has(id)) waveOf.set(id, w.wave);
  const recs = stepRecords(dataDir, new Set(waveOf.keys()));
  return new Map([...recs].map(([id, r]) => [id, { touches: r.touches, declared: r.declared, wave: waveOf.get(id) }]));
}

/** Do two `touches` entries name the same thing? `file#part` narrows a file to one part of it. */
export function touchesOverlap(a, b) {
  const [fa, pa] = String(a).split("#"), [fb, pb] = String(b).split("#");
  const same = fa === fb || Boolean(globToRe(fa)?.test(fb)) || Boolean(globToRe(fb)?.test(fa));
  if (!same) return false;
  return !pa || !pb || pa.trim().toLowerCase() === pb.trim().toLowerCase();
}

/** The score and its problems. Pure over the files it reads. */
export function planScore(dataDir, opts = {}) {
  const path = planFile(dataDir, opts);
  const text = readIf(path);
  if (!text) return { error: `no sprint plan at ${path}` };
  const fm = parseFrontmatter(text);
  const waves = parseWaves(text).map((w) => ({ wave: w.wave, steps: [...w.tasks], marked: Boolean(w.milestone) }));
  if (!waves.length) return { error: `${path} has no \`### Wave N\` list yet` };
  const waveOf = new Map();
  for (const w of waves) for (const id of w.steps) if (!waveOf.has(id)) waveOf.set(id, w.wave);
  const recs = stepRecords(dataDir, new Set(waveOf.keys()));
  const cap = readMaxAgents(dataDir);
  const problems = [];
  const missing = [...waveOf.keys()].filter((id) => !recs.has(id));

  // earliest wave each step could be in, from its dependencies inside this sprint
  const deps = (id) => (recs.get(id)?.dependencies ?? []).filter((d) => waveOf.has(d) && d !== id);
  const earliest = new Map(), via = new Map(), state = new Map();
  const visit = (id) => {
    if (earliest.has(id)) return earliest.get(id);
    if (state.get(id) === "open") { problems.push(`order: ${id} is part of a dependency loop`); return 1; }
    state.set(id, "open");
    let e = 1;
    for (const d of deps(id)) { const de = visit(d) + 1; if (de > e) { e = de; via.set(id, d); } }
    state.set(id, "done"); earliest.set(id, e);
    return e;
  };
  for (const id of waveOf.keys()) visit(id);

  const order = [...new Set(waves.map((w) => w.wave))].sort((a, b) => a - b);
  const rank = new Map(order.map((n, i) => [n, i + 1])); // wave numbers may have gaps; rank is 1..n
  const late = [], orderBad = [];
  // A started sprint (fix-M1 H2): a wave already dispatched cannot take a new step, so a step added to it
  // can go no earlier than the first wave not dispatched. Read failures leave the rule as it was.
  let floor = 1;
  if (sprintStarted(dataDir, opts)) {
    try {
      const sprint = runningSprint(dataDir);
      const sent = sprint ? dispatchedWaves(dataDir, sprint) : new Set();
      const open = order.find((w) => !sent.has(w));
      floor = open === undefined ? order.length + 1 : rank.get(open);
    } catch { floor = 1; }
  }
  // #26: a wave already dispatched was built as planned: its steps cannot move, so neither their order
  // nor their place is judged. A step of an open wave can go no earlier than the first open wave, nor
  // than the wave after the last wave its dependencies are in (they may be built already).
  const sent = (w) => rank.get(w) < floor;
  for (const [id, w] of waveOf) {
    if (sent(w)) continue;
    const r = rank.get(w);
    const after = floor > 1 ? Math.max(0, ...deps(id).map((d) => rank.get(waveOf.get(d)))) : 0;
    const e = floor > 1 ? Math.max(floor, after + 1) : earliest.get(id);
    for (const d of deps(id)) if (rank.get(waveOf.get(d)) >= r) orderBad.push({ id, dep: d, wave: w });
    if (r > e && recs.get(id)?.needs_person !== "after") late.push({ id, wave: w, earliest: order[e - 1] ?? order[order.length - 1], by: floor > 1 ? (after ? order[after - 1] : null) : order[earliest.get(id) - 2] });
  }
  for (const o of orderBad) problems.push(`order: ${o.id} (wave ${o.wave}) depends on ${o.dep}, which is in wave ${waveOf.get(o.dep)}: a step waits for an earlier wave, never its own or a later one`);
  for (const l of late) {
    const held = deps(l.id);
    problems.push(`late: ${l.id} is in wave ${l.wave} but ${held.length ? `the steps it waits for (${held.join(", ")}) finish by wave ${l.by}` : "it waits for nothing in this sprint"}: move it to wave ${l.earliest}, or add the step it really waits for to its \`dependencies:\``);
  }

  // steps of one wave must not change the same file
  const overlaps = [], undeclared = [];
  for (const w of waves) {
    if (sent(w.wave)) continue;
    const here = w.steps.map((id) => recs.get(id)).filter(Boolean);
    if (here.length > cap) problems.push(`too wide: wave ${w.wave} has ${here.length} steps and at most ${cap} agents may be alive at once (execution.max_agents): split it`);
    if (here.length < 2) continue;
    for (const s of here) if (s.kind === "feature" && !s.touches.length && !s.needs_person) undeclared.push(s.id);
    for (let i = 0; i < here.length; i++) for (let k = i + 1; k < here.length; k++) {
      for (const a of here[i].touches) { const b = here[k].touches.find((x) => touchesOverlap(a, x)); if (b) { overlaps.push({ wave: w.wave, a: here[i].id, b: here[k].id, path: a === b ? a : `${a} / ${b}` }); break; } }
    }
  }
  for (const o of overlaps) problems.push(`overlap: ${o.a} and ${o.b} are both in wave ${o.wave} and both touch ${o.path}: cut the steps so each has its own file, name the part each changes (\`file#part\`), or make one wait for the other (\`dependencies:\`)`);
  if (undeclared.length) problems.push(`undeclared: ${undeclared.join(", ")} share a wave with other steps but name no \`touches:\` (the files each one changes), so nothing can tell whether they collide`);
  if (missing.length) problems.push(`order: no step file for ${missing.join(", ")}`);

  // A person is needed at the start or at the end, never in the middle (4.0).
  const person = personPlan(dataDir, path);
  for (const s of person?.invalid ?? []) problems.push(`person: ${s.id} has needs_person "${s.invalid}"; write before (its result changes what is built) or after (it only confirms what was built)`);
  for (const s of [...(person?.before ?? []), ...(person?.after ?? [])]) if (!s.task) problems.push(`person: ${s.id} needs a person but has no \`person_task:\` (one line: what the person does)`);
  for (const s of person?.before ?? []) if (rank.get(s.wave) !== 1) problems.push(`person: ${s.id} needs a person before the build but is in wave ${s.wave}: put it in wave 1, where the person is still there, so nobody is called back in the middle of the sprint. If it only confirms what was built, mark it \`needs_person: after\``);
  for (const [id] of waveOf) for (const dp of deps(id)) if (recs.get(dp)?.needs_person === "after") problems.push(`person: ${id} waits for ${dp}, which a person does at the end of the sprint: a check at the end cannot hold up building. Mark ${dp} \`needs_person: before\` (wave 1), or remove the dependency`);

  // 4.1.1: rules added after a sprint may have started only note on a started sprint (a project updates mid-sprint).
  const started = sprintStarted(dataDir, opts);
  const notes = [];
  const sprintId = String(fm.id ?? "").trim();
  problems.push(...contractProblems(dataDir, { waveOf, rank, recs, notes, started, sprintId }));
  const markedWaves = waves.filter((w) => w.marked).map((w) => w.wave);
  const milestoneRanks = [...new Set([...[...waveOf].filter(([id]) => recs.get(id)?.foundation).map(([, w]) => rank.get(w)), ...markedWaves.map((w) => rank.get(w))])].filter((r) => r !== undefined).sort((a, b) => a - b);
  for (const p of gateProblems(dataDir, { waveOf, rank, recs, milestoneRanks, sprintId })) (started ? notes : problems).push(p);
  const behaviour = behaviourLines({ waveOf, recs });
  for (const fn of planNoteFns ?? []) { try { const more = fn(dataDir, opts, { waveOf, rank, recs }); if (Array.isArray(more)) notes.push(...more); } catch { /* unreadable record: no note */ } }

  const widest = Math.max(...waves.map((w) => w.steps.length));
  const mode = String(fm.execution_mode ?? "").trim();
  const recommended = widest >= 2 ? "task" : "solo";
  let isolation = "worktree";
  try { isolation = readExecutionIsolation(dataDir); } catch { /* default */ }
  const openWidest = Math.max(0, ...waves.filter((w) => !sent(w.wave)).map((w) => w.steps.length));
  if (mode === "solo" && openWidest >= 2 && isolation !== "none") problems.push(`solo: execution_mode is solo, which builds one step at a time, but a wave has ${openWidest} steps that can run together: \`shipyard-data sprint set execution_mode task\` (solo is for a plan with one step per wave, or a project set to \`execution.isolation: none\`)`);

  // the longest chain of steps that must run one after another (heaviest by size when lengths tie)
  const depth = Math.max(...[...earliest.values()]);
  const weightTo = new Map();
  const weigh = (id) => { if (weightTo.has(id)) return weightTo.get(id); const w = (WEIGHT[recs.get(id)?.effort] ?? 2) + Math.max(0, ...deps(id).map(weigh)); weightTo.set(id, w); return w; };
  let tail = null;
  for (const id of waveOf.keys()) if (earliest.get(id) === depth && (tail === null || weigh(id) > weigh(tail))) tail = id;
  const chain = [];
  for (let id = tail; id; id = via.get(id)) chain.unshift(id);

  const steps = waveOf.size;
  const inPlan = [...waveOf.keys()].map((id) => recs.get(id)).filter(Boolean);
  const units = inPlan.filter((r) => r.unit).length;
  const test_steps = inPlan.filter((r) => r.proves.length).length;
  const foundation_waves = [...new Set(inPlan.filter((r) => r.foundation).map((r) => waveOf.get(r.id)))];
  const milestone_waves = [...new Set([...foundation_waves, ...waves.filter((w) => w.marked).map((w) => w.wave)])].sort((a, b) => a - b);
  return {
    plan: path, sprint: String(fm.id ?? "").trim(), execution_mode: mode || null, recommended_mode: recommended,
    steps, waves: waves.map((w) => ({ wave: w.wave, steps: w.steps, width: w.steps.length })), wave_count: waves.length, widest,
    depth, chain, extra_waves: Math.max(0, waves.length - depth), max_agents: cap,
    late, overlaps, undeclared, problems, notes, behaviour, started, units, test_steps, milestone_waves, foundation_waves,
    person: person ? { before: person.before.map((s) => ({ id: s.id, task: s.task, minutes: s.minutes })), after: person.after.map((s) => ({ id: s.id, task: s.task, where: s.where })), story_checks: person.story_checks, line: personLine(person) } : null,
  };
}

/** The project's folder, from the `.project-root` breadcrumb only, or null. */
function projectRootOf(dataDir) {
  try {
    const root = readFileSync(join(dataDir, ".project-root"), "utf8").trim();
    return root && existsSync(root) ? root : null;
  } catch { return null; }
}

/**
 * Does today's code already define `path#name`? Only a definition counts: a call,
 * an import or a comment that mentions the name does not. Anything unreadable or
 * unrecognised answers no, so the problem stays and the planner decides.
 *
 * What a definition looks like lives in code-map.mjs, the one reader, so the map
 * the planner is shown and this gate learn a new language together. The gate
 * takes every entry, indented and unlisted ones too. A path is written from the
 * project's folder, which can sit inside the repository, so both are tried.
 */
function definedInCode(dataDir, root, key) {
  const [path, name] = key.split("#");
  // Ruby: `Shop::Cart`, `valid?`, `save!`.
  if (!root || !path || !/^(?:[A-Za-z_$][\w$]*::)*[A-Za-z_$][\w$]*[?!]?$/.test(name ?? "")) return false;
  const rel = normalize(path);
  if (isAbsolute(rel) || rel.startsWith("..")) return false;
  const scope = scopeOf(dataDir, root);
  return (scope ? [join(root, scope), root] : [root]).some((folder) => {
    const text = readIf(join(folder, rel));
    return text !== null && definitionsIn(text, extname(rel)).some((d) => d.name === name);
  });
}

const NAME_RE = /^(?:[A-Za-z_$][\w$]*::)*[A-Za-z_$][\w$]*[?!]?$/;
// The code map says which languages it reads; a read failure is "cannot tell".
const readsLanguage = (ext) => { try { return Boolean(codeMapModule.readsLanguage(ext)); } catch { return false; } };

/**
 * Is `path#name` in today's code? Three answers, never two: "yes", "no" (the file
 * does not exist and no step of the plan touches it, or the map reads the file's
 * language and finds no such definition), or "unknown" (no project folder, a name
 * that is not a plain identifier, a language the map cannot read, a file it
 * cannot read). Only "no" is a problem; "unknown" is a note, so a read failure
 * never refuses a plan. The one definition reader is code-map.mjs.
 */
export function lookupInCode(dataDir, root, key, created = new Set(), reads = readsLanguage) {
  const [path, written] = String(key).split("#");
  const unknown = (why) => ({ answer: "unknown", why, near: [] });
  if (!path || !written) return unknown("written without file#name");
  if (!root) return unknown("no project folder recorded");
  // `Type.member` and `name: Type` (seen on a real plan: 25 of 26 names had one of them): the owner is checked,
  // the member only when the map lists it, because a property or an enum entry may not be a definition it reads.
  const bare = written.replace(/\s*:\s.*$/, "").trim();
  const [name, ...members] = bare.split(".");
  if (!NAME_RE.test(name) || members.some((m) => !/^[A-Za-z_$][\w$]*$/.test(m))) return unknown("not a plain name");
  const rel = normalize(path);
  if (isAbsolute(rel) || rel.startsWith("..")) return unknown("a path outside the project");
  const ext = extname(rel);
  const scope = scopeOf(dataDir, root);
  const names = new Set();
  let exists = false, read = false, folderSeen = false;
  for (const folder of scope ? [join(root, scope), root] : [root]) {
    const file = join(folder, rel);
    if (existsSync(dirname(file))) folderSeen = true;
    if (!existsSync(file)) continue;
    exists = true;
    const text = readIf(file);
    if (text === null) continue;
    read = true;
    for (const d of definitionsIn(text, ext)) names.add(d.name);
  }
  const last = name.split("::").pop();
  if (names.has(name) || names.has(last)) {
    if (!members.length || names.has(members.at(-1))) return { answer: "yes", why: "", near: [] };
    return unknown("a member: only its type was found");
  }
  if (!exists) {
    if (created.has(cleanPath(path))) return unknown("a step of this plan writes the file");
    if (!ext) return unknown("a package or folder, not a file");
    // Only "no" where its folder is found: a project in a sub-folder the CLI has not learnt yet must not refuse every name.
    if (!folderSeen) return unknown(`no folder ${dirname(rel)} in the project`);
    return { answer: "no", kind: "file", why: `${path} does not exist`, near: [] };
  }
  if (!read) return unknown(`${path} could not be read`);
  if (!reads(ext)) return unknown(`the code map cannot read ${ext} files`);
  // Review 413 #5: the map does not see every form of definition (a barrel's re-export, a constant, a
  // grouped Go type, `pub use`, a C macro), so a name it does not see is "no" of kind "name": a note only.
  return { answer: "no", kind: "name", why: `${path} shows no ${name}`, near: nearNames(name, [...names]) };
}

/** Up to three names close to `name`: same letters ignoring case, one contains the other, or two edits apart. */
export function nearNames(name, names) {
  const a = name.toLowerCase();
  const dist = (x, y) => {
    let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
    for (let i = 1; i <= x.length; i++) {
      const cur = [i];
      for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[y.length];
  };
  return [...new Set(names)].map((n) => ({ n, d: n.toLowerCase() === a ? 0 : (a.length > 3 && (n.toLowerCase().includes(a) || a.includes(n.toLowerCase()))) ? 1 : dist(a, n.toLowerCase()) }))
    .filter((x) => x.d <= 2 && x.n !== name).sort((x, y) => x.d - y.d || x.n.localeCompare(y.n)).slice(0, 3).map((x) => x.n);
}

/** Has the plan's sprint started? SPRINT.md says so (`started_at`) or an execute cursor exists. A draft never has. */
export function sprintStarted(dataDir, opts = {}) {
  const file = planFile(dataDir, opts);
  if (basename(file) !== "SPRINT.md") return false;
  const text = readIf(file);
  if (text) {
    const started = String(parseFrontmatter(text).started_at ?? "").replace(/#.*$/, "").trim();
    if (started && started !== "null" && started !== "~") return true;
  }
  return existsSync(join(dirname(file), "EXECUTE-CURSOR.md"));
}

/** The owner's recorded exception to a plan rule for this sprint (`sprint plan-score --accept`), or null. */
export function planException(dataDir, sprintId, rule, story = "") {
  let hit = null;
  for (const e of readEvents(dataDir)) {
    if (e.type !== "plan_exception_recorded" || e.rule !== rule) continue;
    // Exact: an exception is for one sprint (and one story), never a switch for every plan after it.
    if (!sprintId || e.sprint !== sprintId) continue;
    if (story && e.story !== story) continue;
    hit = e;
  }
  return hit;
}

/**
 * gate (4.1.1): a project gate such as "every spec scenario has a test" runs at
 * each milestone. When a story's scenario text lands in the code (a step that
 * touches a `.feature` file or says `spec_text: true`) at or before a milestone
 * and a test step of that story comes after it, the gate is red there by plan,
 * and the build stops to ask. Decided at planning: move the test step, or the
 * owner records the exception. Only milestone waves count (the sprint end runs
 * everything), so a plan with no foundation wave is never held.
 */
function gateProblems(dataDir, { waveOf, rank, recs, milestoneRanks, sprintId }) {
  if (!milestoneRanks.length) return [];
  const plan = [...waveOf.keys()].map((id) => recs.get(id)).filter(Boolean);
  const rankOf = (id) => rank.get(waveOf.get(id));
  const out = [];
  for (const story of [...new Set(plan.filter((s) => s.spec_text && s.story).map((s) => s.story))].sort()) {
    const text = plan.filter((s) => s.story === story && s.spec_text).sort((a, b) => rankOf(a.id) - rankOf(b.id))[0];
    const at = milestoneRanks.find((m) => m >= rankOf(text.id));
    if (at === undefined) continue; // the text lands after the last milestone: only the sprint end sees it
    const lateTests = plan.filter((s) => s.story === story && s.proves.length && rankOf(s.id) > at);
    if (!lateTests.length || planException(dataDir, sprintId, "gate", story)) continue;
    const wave = (r) => [...rank].find(([, v]) => v === r)?.[0];
    out.push(`gate: the scenario text of ${story} lands in wave ${waveOf.get(text.id)} (${text.id}), its tests in wave ${lateTests.map((s) => waveOf.get(s.id)).join(", ")} (${lateTests.map((s) => s.id).join(", ")}): a project gate that wants a test per scenario is red at the wave ${wave(at)} milestone. Move the test step to wave ${wave(at)} or earlier, move the text later, or record the owner's word: \`shipyard-data sprint plan-score --accept gate --story ${story} --answer "<the owner's words>"\``);
  }
  return out;
}

/**
 * behaviour (4.1.1): steps that change behaviour no scenario of their own story
 * names: a unit with no `proved_by`, or a `proved_by` that only another story's
 * test step proves. Listed for the owner, never counted: a unit with a probe and
 * no `proved_by` is legal, and the owner reads the list before approving.
 */
function behaviourLines({ waveOf, recs }) {
  const plan = [...waveOf.keys()].map((id) => recs.get(id)).filter(Boolean);
  const provedIn = new Map();
  for (const s of plan) for (const ac of s.proves) {
    const k = acId(ac);
    if (!provedIn.has(k)) provedIn.set(k, new Set());
    provedIn.get(k).add(s.story);
  }
  const out = [];
  for (const s of plan) {
    if (s.unit && !s.proved_by.length) { out.push(`behaviour: ${s.id}${s.story ? ` (${s.story})` : ""} is a unit no scenario names (no \`proved_by\`): check the change is in the story`); continue; }
    const borrowed = s.proved_by.filter((ac) => { const by = provedIn.get(acId(ac)); return by && !by.has(s.story); });
    if (borrowed.length) out.push(`behaviour: ${s.id}${s.story ? ` (${s.story})` : ""} is proved by ${borrowed.join(", ")}, a scenario of another story: check the change is in ${s.story || "its story"}`);
  }
  return out;
}

/** Is there a `<parts...>.md` under `dir`, each level by its exact name? */
function ruleFileExists(dir, parts) {
  let at = dir;
  for (const [i, part] of parts.entries()) {
    const name = i === parts.length - 1 ? `${part}.md` : part;
    if (!hasFileExactly(at, name)) return false;
    at = join(at, name);
  }
  return true;
}

/** Is `ux:<page>` a bundled page, `bin/assets/ux/<group>/<page>.md`? An unreadable bundle finds nothing, so the rule is reported. */
function uxPageExists(page) {
  let groups = [];
  try { groups = readdirSync(UX_DIR); } catch { return false; }
  return groups.some((g) => hasFileExactly(join(UX_DIR, g), `${page}.md`));
}

// Exact name, not existsSync: macOS and Windows match any case, so `ux:Chunking` would pass there and fail on Linux.
function hasFileExactly(dir, name) {
  try { return readdirSync(dir).includes(name); } catch { return false; }
}

// A rule name becomes a path: every part must start with a letter or digit, so no "..", no leading "/" and no drive letter.
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The 4.1 contract problems: each step as a node of a graph. Every check runs
 * only for a step that carries its field, so a plan with none of them adds nothing.
 */
function contractProblems(dataDir, { waveOf, rank, recs, notes = [], started = false, sprintId = "" }) {
  const out = [];
  const plan = [...waveOf.keys()].map((id) => recs.get(id)).filter(Boolean);
  const rankOf = (id) => rank.get(waveOf.get(id));

  for (const s of plan) if (s.unit && !s.proved_by.length && !s.probe) out.push(`unproved: ${s.id} is a unit but names no test that proves it: add \`proved_by: [AC-n]\` (the criterion whose test step covers it) or an \`acceptance_probe:\``);

  const provesByStory = new Map();
  for (const s of plan) for (const ac of s.proves) {
    if (!provesByStory.has(s.story)) provesByStory.set(s.story, new Set());
    provesByStory.get(s.story).add(acId(ac));
  }
  for (const s of plan) {
    const lacking = s.proved_by.filter((ac) => !provesByStory.get(s.story)?.has(acId(ac)));
    if (lacking.length) out.push(`no test: ${s.id} says it is proved by ${lacking.join(", ")}, but no step of story ${s.story || "(none)"} lists ${lacking.length === 1 ? "it" : "them"} in \`proves:\`: add a test step that writes that test, or correct \`proved_by\``);
  }

  const givers = new Map();
  for (const s of plan) for (const g of s.gives) {
    const k = symbolKey(g);
    if (!givers.has(k)) givers.set(k, []);
    givers.get(k).push(s.id);
  }
  // Waiting is transitive: a step that waits for B, which waits for A, has A's symbols too.
  const waitsFor = (s) => {
    const seen = new Set(), todo = [...s.dependencies];
    while (todo.length) {
      const id = todo.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      todo.push(...(recs.get(id)?.dependencies ?? []).filter((d) => waveOf.has(d)));
    }
    return seen;
  };
  const root = projectRootOf(dataDir);
  // Files a step of this plan creates or changes: a name in one of them may be written by that step.
  const created = new Set(plan.flatMap((s) => s.touches.map((t) => cleanPath(t.split("#")[0].trim()))));
  const unchecked = new Map(); // why -> [key]
  const checked = new Set();
  for (const s of plan) for (const u of s.uses) {
    const k = symbolKey(u);
    const from = (givers.get(k) ?? []).filter((id) => id !== s.id);
    if (!from.length) {
      // 4.1.1: given by no step here, so the code must have it today (9 of 47 units of a real wave named things it did not).
      if (checked.has(`${s.id}|${k}`)) continue;
      checked.add(`${s.id}|${k}`);
      const found = lookupInCode(dataDir, root, k, created);
      if (found.answer === "unknown") { if (!unchecked.has(found.why)) unchecked.set(found.why, []); unchecked.get(found.why).push(k); continue; }
      if (found.answer === "no" && found.kind === "name") notes.push(`uses: ${s.id} uses ${k}, but ${found.why} and no step of this plan gives it${found.near.length ? ` (did you mean ${found.near.join(", ")}?)` : ""}: the code map does not see every kind of definition (re-exports, constants), so check the name with \`shipyard-data map\``);
      else if (found.answer === "no") {
        const accepted = planException(dataDir, sprintId, "uses", s.story);
        (started || accepted ? notes : out).push(`uses: ${s.id} uses ${k}, but ${found.why} and no step of this plan gives it: correct the path from \`shipyard-data map\`, add it to the \`gives:\` of the step that writes it, or record the owner's word: \`shipyard-data sprint plan-score --accept uses --story ${s.story || "<id>"} --answer "<the owner's words>"\`${accepted ? " (accepted by the owner)" : ""}`);
      }
      continue;
    }
    const earlier = from.filter((id) => rankOf(id) < rankOf(s.id));
    const waited = waitsFor(s);
    if (earlier.some((id) => waited.has(id))) continue;
    // No earlier giver, and the code has it today: a later step that lists it changes it, it does not create it.
    if (!earlier.length && definedInCode(dataDir, root, k)) continue;
    if (earlier.length) out.push(`uses: ${s.id} uses ${k}, which ${earlier.join(", ")} gives, but does not wait for it: add ${earlier[0]} to its \`dependencies:\``);
    else out.push(`uses: ${s.id} (wave ${waveOf.get(s.id)}) uses ${k}, which ${from.join(", ")} gives in wave ${from.map((id) => waveOf.get(id)).join(", ")}: a step can use only what an earlier wave gives; move the giver earlier, or this step later with the giver in its \`dependencies:\`. If it is already in the code, the later step changes it and does not give it: drop it from that step's \`gives:\``);
  }
  for (const [why, keys] of unchecked) notes.push(`uses: ${keys.length} name${keys.length === 1 ? "" : "s"} not checked against the code (${why}): ${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", ..." : ""}`);

  for (const s of plan) {
    if (!s.unit) continue;
    const files = new Set(s.touches.map((t) => t.split("#")[0].trim()).filter(Boolean));
    // Exactly one file: none named, a pattern or a folder leaves the light model a unit with no edge.
    const [first = ""] = files;
    const why = !files.size ? "names no file in `touches:`"
      : files.size > 1 ? `touches ${files.size} files (${[...files].join(", ")})`
      : /[*?]|\/$/.test(first) ? `touches ${first}, which is a pattern or a folder and not one file`
      : s.effort !== "S" ? `has effort ${s.effort || "(none)"}` : null;
    if (why) out.push(`wide unit: ${s.id} is a unit but ${why}: a unit is one file at \`effort: S\`, so the light model can write it; split it, or drop \`unit: true\``);
  }

  const rulesDir = root ? join(root, ".claude", "rules") : null;
  for (const s of plan) for (const r of s.rules) {
    const name = String(r).trim();
    if (name.toLowerCase().startsWith("ux:")) {
      const page = name.slice(3).trim();
      if (!SAFE_NAME.test(page) || !uxPageExists(page)) out.push(`rule: ${s.id} names ${name}, but there is no bundled page ${page || "(empty)"}: \`shipyard-data ux find <word>\` lists the pages`);
      continue;
    }
    const parts = name.replace(/\\/g, "/").split("/");
    if (!parts.every((p) => SAFE_NAME.test(p))) { out.push(`rule: ${s.id} names "${name}", which is not a rule file name: write the name of a file in .claude/rules/ without its .md (in a subfolder: folder/name)`); continue; }
    if (rulesDir && !ruleFileExists(rulesDir, parts)) out.push(`rule: ${s.id} names ${name}, but the project has no .claude/rules/${name}.md: write that file, or correct the name`);
  }

  for (const s of plan) {
    if (!s.foundation) continue;
    const users = plan.filter((o) => o.id !== s.id && o.dependencies.includes(s.id));
    if (!users.length) out.push(`foundation: ${s.id} is marked as a foundation, but no step of the sprint depends on it: add it to the \`dependencies:\` of the steps that build on it, or drop \`foundation: true\``);
  }
  return out;
}

/** Problems that stop a plan from becoming a sprint, or [] (also [] when the owner turned the gate off, or no plan exists). */
export function planGateProblems(dataDir, opts = {}) {
  let on = true;
  try { on = readParallelPlan(dataDir); } catch { on = true; }
  const s = on ? planScore(dataDir, opts) : { problems: [] };
  return [...(s.error ? [] : s.problems), ...registeredPlanProblems(dataDir, opts)];
}

/** The checks kept in other modules (the probe check, the impact check), each with its own switch. */
export function registeredPlanProblems(dataDir, opts = {}) {
  const out = [];
  for (const fn of planProblemFns ?? []) {
    try { const more = fn(dataDir, opts); if (Array.isArray(more)) out.push(...more); } catch { /* unreadable record: nothing to add */ }
  }
  return out;
}
// Modules that import planFile from here register their checks instead of being
// imported (that would be a cycle). An array: one slot let a second check replace the first.
// `var`, not `const`: plan-score imports fix-step, whose graph registers checks while this module is still loading.
var planProblemFns; // eslint-disable-line no-var
// Warnings from other modules: printed with the score, never counted (4.1.1).
var planNoteFns; // eslint-disable-line no-var
export function registerPlanNotes(fn) { if (typeof fn === "function") (planNoteFns ??= []).push(fn); }
export function registerPlanProblems(fn) { if (typeof fn === "function") (planProblemFns ??= []).push(fn); }
/** 4.21: a probe that already passes proves nothing (set by sprint probes-at-base). Keeps its own switch. */
export function registerProbeProblems(fn) {
  registerPlanProblems((dataDir, opts) => {
    let on = true;
    try { on = readProbeMustFailFirst(dataDir); } catch { on = true; }
    return on ? fn(dataDir, opts) : [];
  });
}

export function renderScore(s) {
  const L = [`plan score: ${s.steps} step${s.steps === 1 ? "" : "s"} in ${s.wave_count} wave${s.wave_count === 1 ? "" : "s"} · widest wave ${s.widest} · longest chain ${s.depth}${s.chain.length > 1 ? ` (${s.chain.join(" → ")})` : ""}`];
  for (const w of s.waves) L.push(`  wave ${String(w.wave).padStart(2)} ${"█".repeat(Math.min(w.width, 40))} ${w.width}`);
  L.push(s.extra_waves ? `  ${s.wave_count} waves, but the dependencies need only ${s.depth}: ${s.extra_waves} wave${s.extra_waves === 1 ? "" : "s"} could go.` : `  ${s.wave_count} wave${s.wave_count === 1 ? " is" : "s are"} the fewest these dependencies allow. To go faster, shorten the chain: is every link a real wait?`);
  if (s.person) L.push(`  ${s.person.line}`);
  if (s.units || s.milestone_waves?.length) {
    const after = (s.milestone_waves ?? []).map((w) => `after wave ${w} (${(s.foundation_waves ?? []).includes(w) ? "foundation" : "milestone"})`);
    L.push(`  ${s.units} unit${s.units === 1 ? "" : "s"} · ${s.test_steps} test step${s.test_steps === 1 ? "" : "s"} · build and tests: ${after.length ? `${after.join(", ")}, and at the end` : "at the end"}`);
  }
  if (s.problems.length) { L.push("", `${s.problems.length} problem${s.problems.length === 1 ? "" : "s"}:`); for (const p of s.problems) L.push(`  - ${p}`); }
  if (s.behaviour?.length) { L.push("", "for the owner: steps that change behaviour no scenario of their story names"); for (const p of s.behaviour) L.push(`  - ${p}`); }
  if (s.notes?.length) { L.push("", `note${s.notes.length === 1 ? "" : "s"} (not counted${s.started ? ": the sprint has started" : ""}):`); for (const p of s.notes) L.push(`  - ${p}`); }
  return L.join("\n") + "\n";
}

const ACCEPTABLE = ["gate", "journey", "uses", "endings", "review", "contract"];
const USAGE = "  Usage: sprint plan-score [--draft|--next] [--check] [--json]\n         sprint plan-score [--draft|--next] --accept <gate|journey|uses|endings|review|contract> [--story <id>] --answer \"<the owner's words>\"\n";

/** `--accept <rule> [--story <id>] --answer "<words>"`: the owner's exception to a plan rule, for this sprint. */
function accept(dataDir, opts, rule, story, answer) {
  if (!ACCEPTABLE.includes(rule)) { process.stderr.write(`shipyard-data sprint plan-score: --accept takes ${ACCEPTABLE.join(" or ")}\n${USAGE}`); process.exit(2); }
  if (rule === "gate" && !story) { process.stderr.write(`shipyard-data sprint plan-score: --accept gate needs --story <id>: the exception is for one story's scenarios\n${USAGE}`); process.exit(2); }
  if (rule === "endings" && !story) { process.stderr.write(`shipyard-data sprint plan-score: --accept endings needs --story <id>: the exception is for one story's path map\n${USAGE}`); process.exit(2); }
  if (rule === "contract" && !story) { process.stderr.write(`shipyard-data sprint plan-score: --accept contract needs --story <id>: the exception is for one story's contract review\n${USAGE}`); process.exit(2); }
  if (rule === "uses" && !story) { process.stderr.write(`shipyard-data sprint plan-score: --accept uses needs --story <id>: the exception is for one story's steps\n${USAGE}`); process.exit(2); }
  if (String(answer ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 3) { process.stderr.write("shipyard-data sprint plan-score: --answer needs the owner's own words (three or more): what they said about this exception\n"); process.exit(2); }
  const text = readIf(planFile(dataDir, opts));
  const sprint = text ? String(parseFrontmatter(text).id ?? "").trim() : "";
  if (!sprint) { process.stderr.write(`shipyard-data sprint plan-score: the plan at ${planFile(dataDir, opts)} has no \`id:\`, so an exception could not be tied to this sprint: write the sprint's id first\n`); process.exit(3); }
  try { logEvent(dataDir, "plan_exception_recorded", { sprint, rule, story: story ?? "", answer: String(answer).trim().slice(0, 300) }); }
  catch (e) { process.stderr.write(`shipyard-data sprint plan-score: could not record the exception: ${e.message}\n`); process.exit(1); }
  process.stdout.write(`recorded: the owner accepts the ${rule} rule${story ? ` for ${story}` : ""}${sprint ? ` in ${sprint}` : ""}\n`);
}

export function main(dataDir, args = []) {
  const known = ["--draft", "--next", "--check", "--json"];
  const valued = ["--accept", "--story", "--answer"];
  const bad = args.find((a, i) => !known.includes(a) && !valued.includes(a) && !valued.includes(args[i - 1]));
  if (bad) { process.stderr.write(`shipyard-data sprint plan-score: unknown argument "${bad}"\n${USAGE}`); process.exit(2); }
  const opts = { next: args.includes("--next"), draft: args.includes("--draft") };
  const val = (n) => { const i = args.indexOf(n); return i === -1 ? undefined : args[i + 1]; };
  if (args.includes("--accept")) return accept(dataDir, opts, val("--accept"), val("--story"), val("--answer"));
  const s = planScore(dataDir, opts);
  if (s.error) { process.stderr.write(`shipyard-data sprint plan-score: ${s.error}\n`); process.exit(3); }
  // What would stop the sprint is shown here too, or the check passes and the status change then refuses.
  // The CLI loads the registrants: shipyard-data imports sprint-ahead and spec-state-cli, which import them.
  s.problems = [...s.problems, ...registeredPlanProblems(dataDir, opts)];
  process.stdout.write(args.includes("--json") ? JSON.stringify(s) + "\n" : renderScore(s));
  if (args.includes("--check") && s.problems.length) { tutorialNote(dataDir, "refusal:plan-score"); process.exit(3); }
}
