/**
 * `shipyard-data milestone status|map` (4.1): code first, test at milestones.
 *
 * The owner's rule (2026-12-09): small units are written with no build, test
 * or probe of their own; the build and the suite run at milestones (the
 * foundation wave, and the sprint end). This module is the one place that
 * answers the questions every other reader asks about that:
 *
 *   stepVerify          does this step defer its proof to a milestone?
 *   isMilestoneWave     does this wave's build and suite run (a foundation wave)?
 *   milestoneSkips      may this wave's build and tests be skipped?
 *   sprintFullyDeferred is every step of the sprint deferred?
 *   milestoneGreenFor   has a milestone run gone green since the story's units came back?
 *   mapFailures         which story and step does a failed build or test belong to?
 *
 * The safe side, everywhere: a read or parse failure means "the step proves
 * itself" and "the stage runs". Skipping a check on a file we could not read
 * would log proof for work that did not run.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join, posix, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, parseWaves } from "./terminal-gate.mjs";
import { readEvents as readEventsWithArchive } from "./event-report.mjs";
import { inSprintWindow } from "./vocab.mjs";
import { parseFrontmatterList } from "./frontmatter-list.mjs";
import { readVerifyMode, effectiveVerifyMode, readBlockScalar } from "./config-read.mjs";
import { planFile, planTouches } from "./plan-score.mjs";
import { covers, spellings } from "./step-touched.mjs";
import { stepOwners } from "./story-review.mjs";
import { stepHasProbe } from "./step-probe.mjs";
import { readProbeCommand } from "./probe-command.mjs";
import { commandKey } from "./verify-ledger.mjs";
import { parseFlags } from "./cli-flags.mjs";

const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const STEP_ID_RE = /^P\d+$/;
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

/**
 * A per-call cache. stepVerify runs for every step of the plan, and
 * sprintFullyDeferred runs on every builder Bash command (the hook), so the
 * folder listings and story files are read once per call, not once per step.
 */
const cacheOf = (opts) => (opts && typeof opts === "object" ? (opts.cache ??= {}) : {});

/** Every step file under spec/steps and the legacy spec/tasks, by id (first one wins, steps before tasks). */
function stepIndex(dataDir, opts) {
  const c = cacheOf(opts);
  if (c.steps) return c.steps;
  const index = new Map();
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith(".md")) continue;
      const nid = (n.match(/^([A-Z]+-?[A-Z0-9]*\d+)(?=-|\.md$)/) || [])[1];
      if (nid && !index.has(nid)) index.set(nid, { sub, path: join(dataDir, "spec", sub, n) });
    }
  }
  return (c.steps = index);
}

/**
 * One step's record: the same locator plan-score's stepRecords uses (file
 * name starts with the id, under spec/steps or the legacy spec/tasks).
 * Returns null when there is no such file or it has no frontmatter.
 */
function readStep(dataDir, id, opts = {}) {
  const hit = stepIndex(dataDir, opts).get(id);
  if (!hit) return null;
  const text = readIf(hit.path);
  const m = text && text.replace(/^﻿/, "").match(FRONTMATTER_RE);
  if (!m) return null;
  return { sub: hit.sub, block: m[1], text: text.replace(/^﻿/, ""), fm: parseFrontmatter(text) };
}

const scalar = (v) => String(v ?? "").replace(/["']/g, "").trim();
/**
 * A key on an unindented frontmatter line, or "" when there is none. The
 * markers are top-level fields: parseFrontmatter also returns a nested key
 * when the top level lacks it, so `design:\n  unit: true` read as a unit.
 */
function top(block, key) {
  for (const line of String(block ?? "").split(/\r?\n/)) {
    if (!line.startsWith(`${key}:`)) continue;
    return scalar(line.slice(key.length + 1).replace(/\s+#.*$/, ""));
  }
  return "";
}
const topTrue = (block, key) => top(block, key).toLowerCase() === "true";
const listOf = (block, key) => parseFrontmatterList(block, key).items.map((x) => String(x).replace(/^@/, "").trim()).filter(Boolean);

/**
 * The lane of the step's story, or null when the story file cannot be found
 * or read. A hotfix lives on the S### story (`lane: hotfix`), never on the
 * step, so the step's own field alone never caught one.
 */
function storyLane(dataDir, storyId, opts) {
  const c = cacheOf(opts);
  c.lanes ??= new Map();
  if (c.lanes.has(storyId)) return c.lanes.get(storyId);
  let lane = null;
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.endsWith(".md") && (x === `${storyId}.md` || x.startsWith(`${storyId}-`)));
    if (!n) continue;
    const m = (readIf(join(dataDir, "spec", sub, n)) ?? "").replace(/^﻿/, "").match(FRONTMATTER_RE);
    if (m) lane = top(m[1], "lane").toLowerCase();
    break;
  }
  c.lanes.set(storyId, lane);
  return lane;
}

/** The plan file's text (the running sprint by default), or null. */
function planText(dataDir, opts) {
  const c = cacheOf(opts);
  if (c.planText === undefined) c.planText = readIf(planFile(dataDir, opts));
  return c.planText;
}

/** The waves of a plan file (the running sprint by default). Throws nothing; null when unreadable. */
function planWaves(dataDir, opts = {}) {
  const text = planText(dataDir, opts);
  return text ? parseWaves(text) : null;
}

/**
 * Does this step defer its proof to the next milestone? ALL must hold: the
 * project is really in milestone mode; a `P###` step listed in a wave of the
 * plan; `kind: feature`; a positive marker (`unit: true`, `proves`,
 * `proved_by` or `foundation: true`, each on a top-level line); no
 * `acceptance_probe`; a story whose file can be read and is not a hotfix.
 * A task, a hotfix, an unlisted id or an unreadable file proves itself ("step").
 */
export function stepVerify(dataDir, stepId, opts = {}) {
  try {
    const id = String(stepId ?? "").trim();
    if (!STEP_ID_RE.test(id)) return "step";
    const c = cacheOf(opts);
    c.mode ??= effectiveVerifyMode(dataDir);
    if (c.mode !== "milestone") return "step";
    const waves = opts.waves ?? planWaves(dataDir, opts);
    if (!waves || !waves.some((w) => w.tasks.includes(id))) return "step";
    const rec = readStep(dataDir, id, opts);
    if (!rec || rec.sub !== "steps") return "step";
    const { block } = rec;
    // A missing kind reads as feature, the same default plan-score uses; the marker below is still required.
    if ((top(block, "kind") || "feature").toLowerCase() !== "feature") return "step";
    // A hotfix is fixed and proven on its own, never left for a milestone.
    // The lane is the story's; a story we cannot read may be one.
    if (top(block, "lane").toLowerCase() === "hotfix") return "step";
    const story = top(block, "story") || top(block, "feature");
    if (!story) return "step";
    const lane = storyLane(dataDir, story, opts);
    if (lane === null || lane === "hotfix") return "step";
    // The one probe reader (step-probe.mjs): plan-score and this rule must agree on `none`.
    if (stepHasProbe(rec.text)) return "step";
    const marked = topTrue(block, "unit") || topTrue(block, "foundation") || listOf(block, "proves").length > 0 || listOf(block, "proved_by").length > 0;
    return marked ? "deferred" : "step";
  } catch { return "step"; }
}

/** A wave whose build and suite run: its heading says `(milestone)` or one of its steps is a foundation. Unreadable means yes (the stage runs). */
export function isMilestoneWave(dataDir, n, opts = {}) {
  try {
    const waves = opts.waves ?? planWaves(dataDir, opts);
    if (!waves) return true;
    const wave = waves.find((w) => w.wave === Number(n));
    if (!wave) return true;
    if (wave.milestone) return true; // marked on its heading: `### Wave <n> (milestone)`
    for (const id of wave.tasks) {
      const rec = readStep(dataDir, id, opts);
      if (!rec) return true; // a step we cannot read may be the foundation
      if (topTrue(rec.block, "foundation")) return true;
    }
    return false;
  } catch { return true; }
}

/**
 * May wave n skip its build and tests? Mirrors cursor-cli's fixOnlyWave:
 * milestone mode, not a milestone wave, and every step of the wave deferred.
 * Any read failure is false (the stage runs).
 */
export function milestoneSkips(dataDir, n, opts = {}) {
  try {
    if (effectiveVerifyMode(dataDir) !== "milestone") return false;
    const waves = opts.waves ?? planWaves(dataDir, opts);
    if (!waves) return false;
    const wave = waves.find((w) => w.wave === Number(n));
    if (!wave || !wave.tasks.length) return false;
    const o = { ...opts, waves, cache: cacheOf(opts) };
    if (isMilestoneWave(dataDir, n, o)) return false;
    return wave.tasks.every((id) => stepVerify(dataDir, id, o) === "deferred");
  } catch { return false; }
}

/** Is every step of the running sprint deferred? An empty or unreadable plan is false. */
export function sprintFullyDeferred(dataDir, opts = {}) {
  try {
    if (effectiveVerifyMode(dataDir) !== "milestone") return false;
    const waves = opts.waves ?? planWaves(dataDir, opts);
    if (!waves) return false;
    const ids = waves.flatMap((w) => w.tasks);
    if (!ids.length) return false;
    const o = { ...opts, waves, cache: cacheOf(opts) };
    return ids.every((id) => stepVerify(dataDir, id, o) === "deferred");
  } catch { return false; }
}

// ---------------------------------------------------------------- green

/** Step statuses that hold no code: a parked or blocked step never returns, and waits for nothing. */
const HOLDS_NOTHING = new Set(["blocked", "needs-attention", "parked", "cancelled", "canceled", "skipped"]);

/** The event that stands in for a recorded green run: the owner's word, for a project whose runs are not recorded. */
export const GREEN_ACCEPTED_EVENT = "milestone_green_accepted";

/**
 * The test commands that count as a milestone run: the configured tiers.
 * Fixed tiers are matched by their proof key (verify-ledger's commandKey) and
 * by their text cut to 160 characters (how command_run stores it); a tier
 * with a `{base}` / `{files}` placeholder is matched by its text before the
 * first placeholder.
 */
function testTiers(dataDir) {
  const tiers = [];
  for (const name of ["unit", "integration", "e2e", "scoped", "rerun_failed"]) {
    let cmd;
    try { cmd = readBlockScalar(dataDir, "test_commands", name); } catch { cmd = undefined; }
    cmd = String(cmd ?? "").trim();
    if (!cmd) continue;
    const at = cmd.indexOf("{");
    if (at === -1) tiers.push({ name, key: commandKey(cmd), text: cmd.slice(0, 160), prefix: null });
    else {
      const prefix = cmd.slice(0, at).trim();
      if (prefix.length >= 2) tiers.push({ name, key: null, text: null, prefix });
    }
  }
  return tiers;
}

const tierOfCommand = (tiers, command) => {
  const c = String(command ?? "").trim();
  if (!c) return null;
  return tiers.find((t) => (t.text !== null ? c === t.text : c.startsWith(t.prefix))) ?? null;
};

/**
 * Did the configured test tiers end the stage green, between events[from] and
 * events[to]? Green comes only from the proof ledger's events
 * (`verification_recorded` exit 0, `verification_reused`), which logcap writes
 * only for a run in the ledger's own checkout with its changes committed: a
 * builder's green run in its worktree ran other code and must not count. A red
 * `command_run` of a tier is red until that tier passes again; a green run of
 * a confirming tier (`rerun_failed`, `scoped`: the failed tests again) clears
 * every red before it. Green needs at least one green tier and no tier that
 * ended the stage red (a green unit run beside a red integration run is red).
 */
const CONFIRMING = new Set(["rerun_failed", "scoped"]);
function greenRunBetween(events, from, to, tiers) {
  if (!tiers.length || from < 0) return false;
  const last = new Map(); // tier name -> "green" | "red"
  // gapD D3: a milestone run that ran the journeys (its event says `journeys: "ran"`) is green only
  // with a green journey run, and a confirming rerun of failed units does not clear a red journey.
  // A stage recorded before this (no such field) is read as before.
  // rev-F G5: a stage is judged by what its run recorded. `execution.milestone_journeys` decides only
  // whether a future run includes the journeys; setting it to false later never turns a recorded red
  // journey green. The owner's way through is `milestone accept --answer`.
  let journeys = false;
  for (let i = from + 1; i < to; i++) if (events[i]?.type === "milestone_run" && events[i].journeys === "ran") { journeys = true; break; }
  // Required apart only when the journeys are a command of their own (an e2e tier sharing the
  // unit tier's command gets its proof under that tier and would never read green).
  const e2eTier = tiers.find((t) => t.name === "e2e");
  const journeyTier = journeys && !!e2eTier && !tiers.some((t) => t !== e2eTier && t.key && t.key === e2eTier.key);
  for (let i = from + 1; i < to; i++) {
    const e = events[i];
    if (e.type === "verification_recorded" || e.type === "verification_reused") {
      if (e.type === "verification_recorded" && Number(e.exit) !== 0) continue;
      const key = String(e.key ?? "");
      // The proof is under the command's own key (logcap) or under the tier's name (`verify record|check --key
      // test_commands.<tier>`, the way the sprint's last stages name it). Both are the ledger's word for that tier.
      let t = tiers.find((x) => (x.key && x.key === key) || key === `test_commands.${x.name}`);
      // A placeholder tier ({base}/{files}): the run whose command has this
      // key names the tier. logcap writes command_run before its proof and
      // command_run_reused after a reuse, so look both ways inside the stage.
      if (!t) {
        const named = (r) => r && !isMutationRun(r) && (r.type === "command_run" || r.type === "command_run_reused") && String(r.command ?? "").length < 160 && commandKey(String(r.command)) === key;
        let r = null;
        for (let j = i - 1; j > from && !r; j--) if (named(events[j])) r = events[j];
        for (let j = i + 1; j < to && !r; j++) if (named(events[j])) r = events[j];
        if (r) t = tierOfCommand(tiers, r.command);
      }
      if (!t) continue;
      if (CONFIRMING.has(t.name)) for (const [name, v] of last) if (v === "red" && !(journeyTier && name === "e2e")) last.set(name, "green");
      last.set(t.name, "green");
      continue;
    }
    if (e.type === "command_run" && !isMutationRun(e)) {
      const t = tierOfCommand(tiers, e.command);
      if (t && Number(e.exit) !== 0) last.set(t.name, "red");
    }
  }
  const ends = [...last.values()];
  if (journeyTier && last.get("e2e") !== "green") return false;
  return ends.includes("green") && !ends.includes("red");
}

/**
 * Index of the event that started the test stage completed at events[end]:
 * the last tick that entered the stage's span (its tests stage and its fix
 * loop) from outside it. A collapsed entry is still the start.
 */
function stageStart(events, end, span) {
  for (let i = end - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type !== "pipeline_tick_completed" || (e.pipeline && e.pipeline !== "ship-execute")) continue;
    if (span(String(e.next_stage ?? "")) && !span(String(e.stage ?? ""))) return i;
  }
  return -1;
}

/**
 * A milestone test stage that really ran and can hold the story's code:
 * never a collapsed hop; a wave's tests only for a milestone wave at or after
 * the story's last wave; the sprint's full suite (or its fix loop) always.
 * Returns a test for the stage's span (for stageStart) or null.
 */
function milestoneTick(e, minWave, isMilestone) {
  if (e.type !== "pipeline_tick_completed" || e.collapsed === true) return null;
  if (e.pipeline && e.pipeline !== "ship-execute") return null;
  const from = String(e.stage ?? ""), to = String(e.next_stage ?? "");
  // A wave's tests, or its fix loop leaving straight to verify (`wave_<k>_tests_fix_iter_<n>`).
  const w = from.match(/^wave_(\d+)_tests(?:_fix_iter(?:_\d+)?)?$/);
  if (w) {
    const k = Number(w[1]);
    if (to !== `wave_${k}_verify` || k < minWave || !isMilestone(k)) return null;
    // The stage and its fix loop (`wave_<k>_tests_fix_iter_<n>`).
    const re = new RegExp(`^wave_${k}_tests(?:_fix_iter(?:_\\d+)?)?$`);
    return (stage) => re.test(stage);
  }
  // The fix loop's stages carry an iteration: `sprint_tests_fix_iter_<n>`.
  const sprintSpan = (stage) => stage === "sprint_full_tests" || /^sprint_tests_fix_iter(?:_\d+)?$/.test(stage);
  if (sprintSpan(from) && (to === "sprint_code_review" || to === "sprint_demo_probes")) return sprintSpan;
  return null;
}

/**
 * Has a milestone run gone green on this story's code? All of:
 *  - every deferred step of the story that holds code (not blocked or
 *    parked) has its builder return on record in this sprint;
 *  - after the last of those returns, a milestone test stage completed that
 *    can hold that code: a milestone wave at or after the story's last wave
 *    with a deferred step, or the sprint's full suite;
 *  - inside that stage a configured test tier passed (proof ledger) and was
 *    not red again; or the owner recorded `milestone_green_accepted` for this
 *    sprint after those returns (a project whose runs are not recorded).
 * A story with no deferred step is always green (its steps proved
 * themselves). Events are read with the rotated archive and scoped to the
 * sprint's window. Anything unreadable is not green: the review waits.
 */
export function milestoneGreenFor(dataDir, storyId, opts = {}) {
  try {
    const story = String(storyId ?? "").trim();
    const o = { ...opts, cache: cacheOf(opts) };
    const waves = o.waves ?? planWaves(dataDir, o);
    if (!waves) return effectiveVerifyMode(dataDir) !== "milestone";
    o.waves = waves;
    const ids = waves.flatMap((w) => w.tasks);
    const owners = stepOwners(dataDir, ids);
    const mine = ids.filter((id) => owners.get(id)?.story === story);
    const deferred = mine.filter((id) => stepVerify(dataDir, id, o) === "deferred");
    if (!deferred.length) return true;
    const holding = deferred.filter((id) => !HOLDS_NOTHING.has(String(owners.get(id)?.status ?? "").toLowerCase()));
    if (!holding.length) return true; // every deferred step was parked: no deferred code landed
    const waveOf = (id) => waves.find((w) => w.tasks.includes(id))?.wave ?? Infinity;
    const minWave = Math.max(...holding.map(waveOf));

    const sprintId = String(o.sprint ?? parseFrontmatter(planText(dataDir, o) ?? "").id ?? "").trim();
    if (!sprintId) return false;
    const all = o.events ?? readEventsWithArchive(dataDir).events;
    const first = all.findIndex((e) => inSprintWindow(e, sprintId));
    if (first === -1) return false;
    const events = all.slice(first);

    const want = new Set(holding);
    const returned = new Set();
    let lastReturn = -1, firstComplete = -1;
    events.forEach((e, i) => {
      const t = String(e.task ?? e.step ?? "");
      if (e.type === "task_return_recorded" && want.has(t)) { returned.add(t); lastReturn = i; if (firstComplete === -1 && returned.size === want.size) firstComplete = i; }
    });
    if (returned.size < want.size) return false;

    const accepted = events.some((e, i) => i > lastReturn && e.type === GREEN_ACCEPTED_EVENT && e.sprint === sprintId);
    const tiers = testTiers(dataDir);
    const milestoneMemo = new Map();
    const isMilestone = (k) => {
      if (!milestoneMemo.has(k)) milestoneMemo.set(k, isMilestoneWave(dataDir, k, o));
      return milestoneMemo.get(k);
    };
    const greenAfter = (from, upTo) => {
      for (let i = from + 1; i < upTo; i++) {
        const span = milestoneTick(events[i], minWave, isMilestone);
        if (!span) continue;
        if (accepted && from === lastReturn) return true;
        const entered = stageStart(events, i, span);
        if (entered === -1) continue; // no tick entered the stage: nothing to read a run from
        if (greenRunBetween(events, Math.max(entered, from), i, tiers)) return true;
      }
      return false;
    };
    if (greenAfter(lastReturn, events.length)) return true;
    // plan61 P3: a step sent back after the story went green at a milestone (a warm fix after its review)
    // needs a green run of the story's own probe on the changed code, not the next milestone or the sprint end.
    if (firstComplete !== -1 && firstComplete < lastReturn && greenAfter(firstComplete, lastReturn)) return ownProbeGreenAfter(dataDir, story, events, lastReturn, o);
    return false;
  } catch { return false; }
}

/**
 * Did the story's own probe (`user_flow_probe` command, the one reader in
 * probe-command.mjs) pass on record after events[from], and not fail after?
 * The proof is the ledger's (`verification_recorded` exit 0 or a reuse), under
 * the command's key or `demo_probe.<story>`; a red command_run of it takes it back.
 */
function ownProbeGreenAfter(dataDir, story, events, from, opts) {
  let text = null;
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.endsWith(".md") && (x === `${story}.md` || x.startsWith(`${story}-`)));
    if (n) { text = readIf(join(dataDir, "spec", sub, n)); break; }
  }
  const probe = text ? readProbeCommand(text) : null;
  if (!probe?.command) return false;
  const keys = new Set([commandKey(probe.command), `demo_probe.${story}`]);
  const cmd = probe.command.trim();
  let state = null;
  for (let i = from + 1; i < events.length; i++) {
    const e = events[i];
    if ((e.type === "verification_recorded" && Number(e.exit) === 0) || e.type === "verification_reused") { if (keys.has(String(e.key ?? ""))) state = "green"; }
    else if (e.type === "verification_recorded" && keys.has(String(e.key ?? ""))) state = "red";
    else if (e.type === "command_run" && !isMutationRun(e) && String(e.command ?? "").trim() === cmd.slice(0, 160) && Number(e.exit) !== 0) state = "red";
  }
  return state === "green";
}

// ---------------------------------------------------------------- map

const git = (args, cwd) => {
  try {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return r.status === 0 ? r.stdout : null;
  } catch { return null; }
};

function projectRoot(dataDir) {
  const root = (readIf(join(dataDir, ".project-root")) ?? "").trim();
  return root && existsSync(root) ? root : process.cwd();
}

const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

/**
 * Strip a trailing `:line:col` (and stray `:` / `.`) from a token. A loop from
 * the end, not a regex: `/(?::\d+)+:?$/` re-scanned from every start on a long
 * `:1:2:3…x` token (80 KB took over five seconds).
 */
function stripLineCol(tok) {
  let end = tok.length;
  let first = true;
  for (;;) {
    let i = end;
    if (first && i > 0 && tok[i - 1] === ":") i--; // the one trailing `:` the old pattern allowed
    first = false;
    let j = i;
    while (j > 0 && tok.charCodeAt(j - 1) >= 48 && tok.charCodeAt(j - 1) <= 57) j--;
    if (j < i && j > 0 && tok[j - 1] === ":") { end = j - 1; continue; }
    break;
  }
  while (end > 0 && (tok[end - 1] === ":" || tok[end - 1] === ".")) end--;
  return tok.slice(0, end);
}

/**
 * Path-like tokens on one line that name a file in the project folder.
 * Linear and tool-agnostic: split on characters that never sit inside a path
 * we care about, strip a trailing `:line:col`, and keep what exists.
 */
function pathsOnLine(line, root) {
  const out = [];
  for (let tok of line.split(/[\s()\[\]{}<>"'`,;=|]+/)) {
    if (!tok || !/[./\\]/.test(tok)) continue;
    tok = tok.replace(/\\/g, "/").replace(/^file:\/\//, "");
    tok = stripLineCol(tok);
    if (!tok || tok.length > 1024) continue; // no real path is this long; a stack line glued together is not one
    let rel = tok;
    if (isAbsolute(tok) || /^[A-Za-z]:\//.test(tok)) {
      const r = relative(root, tok).replace(/\\/g, "/");
      if (!r || r.startsWith("..") || isAbsolute(r)) continue;
      rel = r;
    }
    // Normalise before the check: `src/../../secret.txt` starts inside and ends outside the project.
    rel = posix.normalize(rel);
    if (rel === ".." || rel.startsWith("../") || rel.startsWith("/")) continue;
    if (isFile(join(root, rel))) out.push(rel);
  }
  return out;
}

/** For each file, the step(s) named in the newest commit of base..head that changed it. */
function stepsByCommits(root, files, stepIds, base, head) {
  const out = new Map();
  if (!files.length) return out;
  const range = base ? `${base}..${head || "HEAD"}` : head || "HEAD";
  const args = ["log", "--no-merges", "--relative", "--name-only", "--format=%x00%s", range];
  if (!base) args.splice(1, 0, "-n", "200"); // no base: look at recent history only
  const text = git(args, root);
  if (text === null) return out;
  const want = new Set(files);
  let named = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith("\u0000")) {
      named = [...new Set((raw.slice(1).match(/\bP\d+\b/g) || []).filter((id) => stepIds.has(id)))];
      continue;
    }
    const f = raw.trim();
    if (!f || !want.has(f) || out.has(f) || !named.length) continue;
    out.set(f, named);
  }
  return out;
}

/**
 * Turn a failed build or test run into the steps to fix.
 * @returns {{ mapped: Array<{story, steps, files, acs, evidence, ambiguous}>, unmapped: string[], failures: number }}
 */
export function mapFailures(dataDir, { text = "", files = [], base = null, head = null, opts = {} } = {}) {
  const root = projectRoot(dataDir);
  const waves = planWaves(dataDir, opts) ?? [];
  const ids = waves.flatMap((w) => w.tasks);
  const stepIds = new Set(ids);
  const owners = stepOwners(dataDir, ids);
  const touches = planTouches(dataDir, opts);
  const prefix = (git(["rev-parse", "--show-prefix"], root) ?? "").trim();

  // What the run names: files (with the lines that named them) and AC ids.
  const fileLines = new Map();
  const acLines = new Map();
  const note = (map, key, line) => { if (!map.has(key)) map.set(key, []); if (line && map.get(key).length < 3) map.get(key).push(line); };
  for (const f of files) {
    const rel = String(f).trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (rel) note(fileLines, rel, null);
  }
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    for (const f of pathsOnLine(t, root)) note(fileLines, f, t.slice(0, 200));
    for (const m of t.matchAll(/\bAC-(\d+)\b/g)) note(acLines, `AC-${m[1]}`, t.slice(0, 200));
  }

  const groups = new Map();
  const group = (story) => {
    const key = story || "(no story)";
    if (!groups.has(key)) groups.set(key, { story: key, steps: new Set(), files: new Set(), acs: new Set(), evidence: [], ambiguous: false });
    return groups.get(key);
  };
  const addEvidence = (g, lines) => { for (const l of lines) if (g.evidence.length < 3 && !g.evidence.includes(l)) g.evidence.push(l); };

  // Files: the steps whose `touches` cover it, else the step whose commits changed it.
  const unmapped = [];
  const needCommits = [];
  const byTouches = new Map();
  for (const f of fileLines.keys()) {
    const forms = spellings(f, prefix); // --files may be written from the repository root
    const hits = [...touches].filter(([, r]) => forms.some((s) => r.touches.some((t) => covers(t, s)))).map(([id]) => id);
    if (hits.length) byTouches.set(f, hits); else needCommits.push(f);
  }
  const byCommits = stepsByCommits(root, needCommits, stepIds, base, head);
  for (const f of fileLines.keys()) {
    const steps = byTouches.get(f) ?? byCommits.get(f);
    if (!steps || !steps.length) { unmapped.push(f); continue; }
    for (const id of steps) {
      const g = group(owners.get(id)?.story);
      g.steps.add(id); g.files.add(f); addEvidence(g, fileLines.get(f));
    }
  }

  // AC ids are numbered per story: an id held by steps of two stories is ambiguous and all are listed.
  const proofs = new Map();
  for (const id of ids) {
    const rec = readStep(dataDir, id);
    if (rec) proofs.set(id, new Set([...listOf(rec.block, "proves"), ...listOf(rec.block, "proved_by")].map((x) => x.toUpperCase())));
  }
  const unmappedAcs = [];
  for (const [ac, lines] of acLines) {
    const holders = ids.filter((id) => proofs.get(id)?.has(ac));
    if (!holders.length) { unmappedAcs.push(ac); continue; }
    const stories = new Set(holders.map((id) => owners.get(id)?.story || "(no story)"));
    for (const id of holders) {
      const g = group(owners.get(id)?.story);
      g.steps.add(id); g.acs.add(ac); addEvidence(g, lines);
      if (stories.size > 1) g.ambiguous = true;
    }
  }

  const mapped = [...groups.values()].map((g) => ({
    story: g.story, steps: [...g.steps].sort(), files: [...g.files].sort(), acs: [...g.acs].sort(), evidence: g.evidence, ambiguous: g.ambiguous,
  })).sort((a, b) => a.story.localeCompare(b.story));
  return { mapped, unmapped: unmapped.sort(), unmapped_acs: unmappedAcs.sort(), failures: fileLines.size + acLines.size };
}

// ---------------------------------------------------------------- CLI

function usage(msg) {
  process.stderr.write(
    `shipyard-data milestone: ${msg}\n` +
      "  Usage: milestone status [--json]\n" +
      "         milestone map (--capture <file> | --files a,b) [--base <ref>] [--head <ref>] [--json]\n" +
      "         milestone run (--wave <n> | --sprint-end) [--only build|tests] [--failed-only] [--base <ref>] [--head <ref>] [--json]\n" +
      "         milestone accept --answer \"<the owner's words>\"   the owner lets the sprint's returned stories count as green\n",
  );
  process.exit(2);
}

/** The setting, the mode in force and why. */
function modeWhy(dataDir) {
  const setting = readVerifyMode(dataDir);
  const effective = effectiveVerifyMode(dataDir);
  let why;
  if (!existsSync(join(dataDir, "config.md"))) why = "step: no config.md was found";
  else if (setting === "step") why = "step: execution.verify is step";
  else if (effective === "step") why = "step: no test command is configured (test_commands.unit, integration or e2e)";
  else why = "milestone: a test command is configured, so the suite runs at each milestone";
  return { setting, effective, why };
}

/** The event `milestone run` writes, once per call that finished or queued. */
export const RUN_EVENT = "milestone_run";

/**
 * planB C2: a mutant's run (`shipyard-data mutation run`) is named `mut-…`. It
 * runs the story's probe on mutated code, so its exit says nothing about the
 * story: a killed mutant is red by design. Every reader of runs skips it.
 */
export const MUTATION_RUN_PREFIX = "mut-";
export const isMutationRun = (e) => String(e?.name ?? "").startsWith(MUTATION_RUN_PREFIX);

/** The running sprint's id from SPRINT.md, or null. */
export function currentSprintId(dataDir) {
  const text = readIf(join(dataDir, "sprints", "current", "SPRINT.md"));
  if (!text) return null;
  try { return String(parseFrontmatter(text).id ?? "").trim() || null; } catch { return null; }
}

/** The last finished `milestone run` per wave and at the sprint end, in this sprint. A queued call is not a run. Never throws. */
export function lastRuns(dataDir) {
  const out = { waves: new Map(), sprintEnd: null };
  try {
    const id = currentSprintId(dataDir);
    for (const e of readEventsWithArchive(dataDir).events) {
      if (e.type !== RUN_EVENT || (e.result === "queued" || e.result === "runner_down") || (id && e.sprint !== id)) continue;
      const row = { result: e.result, at: e.ts, capture: e.tests_capture || e.build_capture || null, exit: e.exit };
      if (e.sprint_end === true) out.sprintEnd = row;
      else if (Number.isInteger(e.wave)) out.waves.set(e.wave, row);
    }
  } catch { /* none */ }
  return out;
}

const runText = (r) => (r ? `last run: ${r.result} ${r.at ?? ""}${r.capture ? ` (${r.capture})` : ""}` : "last run: none");

function status(dataDir) {
  const m = modeWhy(dataDir);
  const cache = {};
  const waves = planWaves(dataDir, { cache });
  const runs = lastRuns(dataDir);
  const rows = (waves ?? []).map((w) => {
    // Each step's verify value, so a wrapper copies it into the brief instead of working it out.
    const steps = w.tasks.map((id) => ({ id, verify: stepVerify(dataDir, id, { waves, cache }) }));
    const deferred = steps.filter((x) => x.verify === "deferred").length;
    return {
      wave: w.wave,
      kind: milestoneSkips(dataDir, w.wave, { waves }) ? "code only" : "milestone",
      foundation: isMilestoneWave(dataDir, w.wave, { waves }),
      steps: w.tasks.length,
      deferred,
      self_proving: w.tasks.length - deferred,
      steps_verify: steps,
      last_run: runs.waves.get(w.wave) ?? null,
    };
  });
  return { ...m, plan: waves ? planFile(dataDir) : null, waves: rows, sprint_end_run: runs.sprintEnd };
}

function renderStatus(s) {
  const L = [`verify: ${s.setting} (setting) -> ${s.effective} (in force)`, `  why: ${s.why}`];
  if (!s.waves.length) L.push("  no sprint plan with waves was found");
  for (const w of s.waves) L.push(`  wave ${String(w.wave).padStart(2)}  ${w.kind.padEnd(9)}  ${w.deferred} deferred · ${w.self_proving} self-proving${w.foundation ? " · foundation" : ""} · ${runText(w.last_run)}`);
  if (s.waves.length) L.push(`  sprint end  ${runText(s.sprint_end_run)}`);
  return L.join("\n") + "\n";
}

export function renderMap(r, given) {
  const L = [];
  if (!r.failures && !given) return "milestone map: nothing failed (the capture is empty and no file was named)\n";
  if (!r.failures) return "milestone map: the capture names no project file and no AC id, so it cannot be mapped: read it and name the files with --files\n";
  for (const g of r.mapped) {
    L.push(`${g.story}${g.ambiguous ? " (ambiguous: an AC id held by more than one story)" : ""}`);
    L.push(`  steps: ${g.steps.join(", ")}`);
    if (g.files.length) L.push(`  files: ${g.files.join(", ")}`);
    if (g.acs.length) L.push(`  criteria: ${g.acs.join(", ")}`);
    for (const e of g.evidence) L.push(`    | ${e}`);
  }
  if (r.unmapped.length) L.push(`unmapped: ${r.unmapped.join(", ")}`);
  if (r.unmapped_acs.length) L.push(`unmapped criteria: ${r.unmapped_acs.join(", ")}`);
  if (r.mapped.length) L.push(`milestone map: mapped: ${r.mapped.length} stor${r.mapped.length === 1 ? "y" : "ies"} to fix${r.unmapped.length ? `, plus ${r.unmapped.length} unmapped file(s) for a fix of their own` : ""}`);
  else if (r.unmapped.length) L.push(`milestone map: unmapped only: ${r.unmapped.length} project file(s) no step of this sprint touched; fix them as one fix of their own (fix-unmapped)`);
  else L.push("milestone map: nothing found: failures were given but none names a step of this sprint or a project file");
  return L.join("\n") + "\n";
}

export function main(dataDir, args = []) {
  const [sub, ...rest] = args;
  if (sub === "status") {
    const bad = rest.find((a) => a !== "--json");
    if (bad) usage(`unknown argument "${bad}"`);
    const s = status(dataDir);
    process.stdout.write(rest.includes("--json") ? JSON.stringify(s) + "\n" : renderStatus(s));
    return;
  }
  if (sub === "run") return import("./milestone-run.mjs").then((mod) => mod.main(dataDir, rest));
  if (sub === "accept") {
    // rev-E F7: the owner's way through a story held by an unrecorded milestone, in their own words.
    // It was an `events emit`, which any session could write; now only this verb writes it.
    const o = parseFlags(rest, usage);
    if (o._.length) usage(`unknown argument "${o._[0]}"`);
    const unknown = Object.keys(o).find((k) => !["_", "answer"].includes(k));
    if (unknown) usage(`unknown flag --${unknown}`);
    const answer = String(o.answer ?? "").trim();
    if (!answer || answer === "true") usage("accept needs --answer \"<the owner's words>\": only the owner lets a story through without a recorded green run");
    const sprint = currentSprintId(dataDir);
    if (!sprint) usage("accept needs a running sprint (sprints/current/SPRINT.md with an id)");
    logEvent(dataDir, GREEN_ACCEPTED_EVENT, { sprint, answer: answer.slice(0, 500), reason: answer.slice(0, 500) });
    process.stdout.write(`milestone: the owner's acceptance is recorded for ${sprint}: stories whose steps all came back count as green ("${answer.slice(0, 120)}")\n`);
    return;
  }
  if (sub === "map") {
    const o = parseFlags(rest, usage);
    if (o._.length) usage(`unknown argument "${o._[0]}"`);
    const known = new Set(["_", "json", "capture", "files", "base", "head"]);
    const unknown = Object.keys(o).find((k) => !known.has(k));
    if (unknown) usage(`unknown flag --${unknown}`);
    if (!o.capture && !o.files) usage("map needs --capture <file> or --files a,b");
    let text = "";
    if (o.capture) {
      const t = readIf(o.capture);
      if (t === null) usage(`cannot read the capture file ${o.capture}`);
      text = t;
    }
    const files = o.files ? String(o.files).split(",").map((x) => x.trim()).filter(Boolean) : [];
    const r = mapFailures(dataDir, { text, files, base: o.base ?? null, head: o.head ?? null });
    const steps = new Set(r.mapped.flatMap((g) => g.steps));
    logEvent(dataDir, "milestone_failures_mapped", { stories: r.mapped.length, steps: steps.size, unmapped: r.unmapped.length });
    // Text that names nothing we recognise is still a failure we could not map:
    // a red run must never read as "nothing failed".
    const given = r.failures > 0 || text.trim().length > 0 || files.length > 0;
    // What was found decides the exit, not whether a step owns it: a red
    // existing test in a file no step touched is the most common regression,
    // and it is fixed (fix-unmapped), never escalated. Exit 3 only when
    // failures were given and nothing at all was found.
    const found = r.mapped.length ? "mapped" : r.unmapped.length ? "unmapped_only" : "nothing";
    process.stdout.write(o.json ? JSON.stringify({ ...r, found }) + "\n" : renderMap(r, given));
    if (given && found === "nothing") process.exit(3);
    return;
  }
  usage(sub ? `unknown subcommand "${sub}"` : "a subcommand is needed");
}
