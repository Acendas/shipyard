/**
 * `shipyard-data sprint fix-step add …` (after 4.1): fix work gets a verb.
 *
 * Why: on a real twelve-hour sprint the orchestrator added 38 fix steps with
 * its own script, then ran about 90 review-fix "packages" through the
 * project's own planning and agent outside the step list. The step count, the
 * fix-step budget, the builder names, the model check and the slow-worker
 * watch saw none of it; one package ran 68 minutes while everything behind it
 * waited. A thing a session must do many times needs a verb, or it is done by
 * hand and differently each time.
 *
 *   sprint fix-step add --story <id> --title "<t>" --from review|milestone|gap|journey
 *                       [--finding <id>] [--touches a,b] [--depends P012,P013]
 *                       [--probe "<regression test command>"] [--effort S|M|L|XL] [--what "<text>"]
 *                       [--cross-story] [--dry-run] [--json]
 *   sprint fix-step add --input <fixes.json> [--dry-run] [--json]
 *                       fixes.json: {"fixes": [{"story", "title", "from", "finding", "touches": [], "depends": [], "probe", "effort", "what", "cross_story", "tidy"}]}
 *                       a `depends` entry may be `#n`, the n-th fix of the same file (1-based, earlier
 *                       ones only), so a story's defect steps and the tidy step after them go in one call.
 *                       `tidy: true` marks the story's one tidy step: refused while a defect finding
 *                       of the round its findings belong to has no step and is not in this input.
 *
 * Never twice (after the review of round B): a fix whose `finding` ids a live
 * step already holds is refused, naming that step (a step that is blocked,
 * parked, needs attention or out of the plan does not hold: a new step may
 * take the finding over). A `--depends` step must be in the plan's waves.
 * A tidy step is counted apart from the fix budget (`patch-budget` shows it).
 *
 * In one call: ids from `next-id steps`, the step files (rendered by the
 * writer of `sprint write-steps` and read back by the readers every gate
 * uses), each step placed in the earliest wave of the RUNNING sprint that has
 * not been dispatched and where it collides with nothing, else in a new wave
 * at the end (a wave made only of fix steps skips its own build and test run,
 * `fixOnlyWave`), the stories' step lists, one `patch_step_created` per step,
 * and the budget note (`noteBudget`: past the budget it still writes).
 *
 * A fix whose files belong to steps of two stories, or given `--cross-story`,
 * is written `cross_story: true`: its commit names no single story's ticket,
 * and delivery puts it with the changes that cross stories.
 *
 * Also here, read-only: `unledgeredCommits`, the sprint's commits that name no
 * step (work done outside the step list), and the router for the three sprint
 * verbs of this change (fix-step, numbers, branch).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import * as WS from "./write-steps.mjs";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, parseWaves, readEvents, readSprintEvents, sprintStoryIds } from "./terminal-gate.mjs";
import { parseFrontmatterList } from "./frontmatter-list.mjs";
import { touchesOverlap } from "./plan-score.mjs";
import { inSprintWindow, isStoryId, SHA_RE, WAVE_UNIT_ID_SRC, WAVE_UNIT_ID_RE } from "./vocab.mjs";
import { readMaxAgents, readBlockScalar } from "./config-read.mjs";
import { noteBudget, budgetLine } from "./patch-budget.mjs";
import { slug } from "./record-add.mjs";
import { repoFor } from "./branches.mjs";
import { pathContext } from "./review-rounds.mjs";
import { milestoneGreenFor } from "./milestone.mjs";
import { effectiveVerifyMode } from "./config-read.mjs";
import { readProbeCommand } from "./probe-command.mjs";
import { findingsHeld, isDefectClass, roundFindings } from "./review-rounds.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "shipyard-data.mjs");
const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---/;
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const clean = (v) => String(v ?? "").replace(/^["']|["']$/g, "").trim();
const today = () => new Date().toISOString().slice(0, 10);
export const FROM = ["review", "milestone", "gap", "journey", "mutation"];
const EFFORTS = ["S", "M", "L", "XL"];
const err = (code, msg) => Object.assign(new Error(msg), { exitCode: code });
const list = (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);

// ---------------------------------------------------------------- the running sprint

/** The running sprint: { file, text, id, started } or null. "Running" means started: started_at or an execute cursor. */
export function runningSprint(dataDir) {
  const file = join(dataDir, "sprints", "current", "SPRINT.md");
  const text = readIf(file);
  if (!text) return null;
  const fm = parseFrontmatter(text);
  const status = clean(fm.status);
  if (["cancelled", "complete", "completed", "archived"].includes(status)) return null;
  const started = Boolean(clean(fm.started_at) && clean(fm.started_at) !== "null") || existsSync(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"));
  return { file, text, id: clean(fm.id), started, fm };
}

/** Wave numbers whose builders were dispatched (or may have been). A read failure counts every wave as dispatched. */
export function dispatchedWaves(dataDir, sprint) {
  const out = new Set();
  const waves = parseWaves(sprint.text).map((w) => w.wave);
  let events;
  try { events = readEvents(dataDir, 20000); } catch { for (const w of waves) out.add(w); return out; }
  for (const e of events) {
    if (e?.pipeline !== "ship-execute" || e.sprint !== sprint.id) continue;
    if (e.type !== "pipeline_tick_started" && e.type !== "pipeline_tick_completed") continue;
    const m = String(e.stage ?? "").match(/^wave_(\d+)_/);
    if (m) out.add(Number(m[1]));
  }
  // the cursor's own wave and every earlier one are dispatched; past the waves, all of them
  const cursor = readIf(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"));
  if (cursor) {
    const stage = clean(parseFrontmatter(cursor).stage);
    const m = stage.match(/^wave_(\d+)_/);
    if (m) for (const w of waves) { if (w <= Number(m[1])) out.add(w); }
    else if (/^(sprint_|terminal)/.test(stage)) for (const w of waves) out.add(w);
  }
  return out;
}

/** Every step file by id: { path, text, fm, block }. */
function stepFiles(dataDir) {
  const out = new Map();
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    for (const n of names) {
      const id = (n.match(new RegExp(`^(${WAVE_UNIT_ID_SRC})(?=-|\\.md$)`)) || [])[1];
      if (!id || out.has(id) || !n.endsWith(".md")) continue;
      const path = join(dataDir, "spec", sub, n);
      const text = readIf(path) ?? "";
      const m = text.match(FM_RE);
      out.set(id, { path, text, fm: parseFrontmatter(text), block: m ? m[1] : "" });
    }
  }
  return out;
}

function storyFile(dataDir, id) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x === `${id}.md` || x.startsWith(`${id}-`));
    if (n) return join(dataDir, "spec", sub, n);
  }
  return null;
}

function storySteps(text) {
  const m = String(text ?? "").match(FM_RE);
  if (!m) return [];
  const s = parseFrontmatterList(m[1], "steps");
  return (s.form !== "empty" ? s : parseFrontmatterList(m[1], "tasks")).items;
}

const touchesOf = (f) => parseFrontmatterList(f?.block ?? "", "touches").items.map((t) => t.replace(/\\/g, "/").replace(/^\.\//, ""));
const storyOf = (f) => clean(f?.fm?.story || f?.fm?.feature);

/**
 * `touches:` are written relative to the project's folder; a reviewer's return may name a file by
 * its absolute path (#20), and an absolute entry matches no path git prints. The mapper makes an
 * absolute entry inside the project folder (or its repository) relative, and keeps one outside both
 * as written, with `outside: true` so the caller can name it. Relative entries only lose `./`.
 */
export function touchesMapper(dataDir) {
  const norm = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "");
  const real = (p) => { try { return norm(realpathSync(p)); } catch { return null; } };
  const project = norm((readIf(join(dataDir, ".project-root")) ?? "").trim());
  let ctx = {};
  try { ctx = pathContext(dataDir) ?? {}; } catch { ctx = {}; }
  const prefix = ctx.prefix ? `${norm(ctx.prefix)}/` : "";
  const folders = [...new Set([project, project && real(project)].filter(Boolean))];
  const repos = [...new Set([ctx.root, ...(ctx.roots ?? [])].filter(Boolean).flatMap((r) => [norm(r), real(r)]).filter(Boolean))];
  const isAbs = (p) => p.startsWith("/") || /^[A-Za-z]:\//.test(p);
  const under = (p, dir) => (p.startsWith(`${dir}/`) ? p.slice(dir.length + 1) : null);
  const relOf = (p) => {
    for (const f of folders) { const r = under(p, f); if (r) return r; }
    for (const root of repos) { const r = under(p, root); if (r) return prefix && r.startsWith(prefix) ? r.slice(prefix.length) : r; }
    return null;
  };
  return (entry) => {
    const t = String(entry).trim().replace(/\\/g, "/").replace(/^\.\//, "");
    const hash = t.indexOf("#");
    const path = hash === -1 ? t : t.slice(0, hash), part = hash === -1 ? "" : t.slice(hash);
    if (!isAbs(path)) return { entry: t, outside: false };
    const rel = relOf(path) ?? (real(path) ? relOf(real(path)) : null);
    return rel ? { entry: `${rel}${part}`, outside: false } : { entry: t, outside: true };
  };
}

/**
 * Is this file in Shipyard's data folder (a step file, a spec, a sprint note)? Such a file is in no
 * repository, so a change to it makes no commit and no step can return one (#21). Given as written
 * by a reviewer or a `touches:` entry: absolute, or through the checkout's `.shipyard` link.
 * `rel` is `touchesMapper(dataDir)`: a path inside the project is the project's, whatever else
 * holds (a repository kept inside the data folder). The answer only leaves a finding out of fix
 * steps; it never settles one.
 */
export function inDataFolder(dataDir, file, rel = null) {
  const norm = (p) => posix.normalize(String(p).replace(/\\/g, "/")).replace(/\/+$/, "");
  const raw = String(file ?? "").trim().replace(/#.*$/, "").replace(/:\d+$/, "");
  if (!raw) return false;
  const p = norm(raw);
  const real = (x) => { try { return norm(realpathSync(x)); } catch { return null; } };
  const dirs = [...new Set([norm(dataDir), real(dataDir)].filter(Boolean))];
  const inside = (x) => !!x && dirs.some((d) => x.startsWith(`${d}/`));
  if (p.startsWith("/") || /^[A-Za-z]:\//.test(p)) {
    // Judged where the file really is: a path through the project's `.shipyard` link is spelled
    // inside the project and lies in the data folder.
    const at = real(p) ?? p;
    if (rel) { try { if (!rel(at).outside) return false; } catch { /* unknown: judged by the folder */ } }
    return inside(at);
  }
  // Through the link: only when the project's own `.shipyard` really leads to this data folder.
  if (!p.startsWith(".shipyard/")) return false;
  let root = "";
  try { root = readFileSync(join(dataDir, ".project-root"), "utf8").trim(); } catch { return false; }
  return !!root && inside(real(join(root, p)));
}

// ---------------------------------------------------------------- input

function readInput(dataDir, o) {
  if (o.input) {
    let data;
    try { data = JSON.parse(readFileSync(o.input, "utf8")); } catch (e) { throw err(2, `--input ${o.input}: not readable JSON (${e.message})`); }
    const fixes = Array.isArray(data) ? data : data?.fixes;
    if (!Array.isArray(fixes) || !fixes.length) throw err(2, `--input ${o.input}: give {"fixes": [ {story, title, from, ...}, ... ]}`);
    return fixes;
  }
  return [{ story: o.story, title: o.title, from: o.from, finding: o.finding, touches: o.touches, depends: o.depends, probe: o.probe, effort: o.effort, what: o.what, cross_story: o["cross-story"] }];
}

function checkFix(raw, i, label, problems) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) { problems.push(`${label}: must be an object`); return null; }
  const known = new Set(["story", "title", "from", "finding", "touches", "depends", "probe", "effort", "what", "cross_story", "tidy"]);
  for (const k of Object.keys(raw)) if (!known.has(k)) problems.push(`${label}: ${k}: not a fix field (${[...known].join(", ")})`);
  const f = {
    story: clean(raw.story), title: String(raw.title ?? "").replace(/\s+/g, " ").trim(), from: clean(raw.from).toLowerCase(),
    finding: clean(raw.finding), touches: list(raw.touches), depends: list(raw.depends),
    probe: raw.probe == null ? "" : String(raw.probe).replace(/\r\n?/g, "\n").trim(),
    effort: (clean(raw.effort) || "S").toUpperCase(), what: raw.what == null ? "" : String(raw.what), cross: raw.cross_story === true || raw.cross_story === "true",
    tidy: raw.tidy === true || raw.tidy === "true",
  };
  if (!isStoryId(f.story)) problems.push(`${label}: --story: give the story id (S###) whose finding this fixes`);
  if (!f.title) problems.push(`${label}: --title: missing`);
  if (!FROM.includes(f.from)) problems.push(`${label}: --from: one of ${FROM.join(", ")} (where the finding came from)`);
  if (!EFFORTS.includes(f.effort)) problems.push(`${label}: --effort: one of ${EFFORTS.join(", ")}`);
  for (const d of f.depends) {
    // `#n`: the n-th fix of this same input (1-based), so defect steps and the tidy step after them go in one call
    const ref = /^#(\d+)$/.exec(d);
    if (ref) { if (!(Number(ref[1]) >= 1 && Number(ref[1]) <= i)) problems.push(`${label}: --depends: ${d} must name an earlier fix of this input (#1 to #${i}; none for the first)`); continue; }
    if (!WAVE_UNIT_ID_RE.test(d)) problems.push(`${label}: --depends: ${d} is not a step id`);
  }
  return f;
}

// ---------------------------------------------------------------- placement

/**
 * Test files of the project that a probe command names (`node --test tests/a.test.js` → tests/a.test.js).
 * Only a file that looks like a test (its name, or a test folder in its path): a config, a script, a
 * grep target or a redirect target is run or read by the probe, not changed by the fix. A probe that
 * changes folder (`cd app && …`) names files of another place: nothing is taken from it.
 */
const TEST_FILE = /(^|\/)(tests?|specs?|__tests__|e2e)\/|(\.|_)(test|spec)\.[A-Za-z0-9]+$|(^|\/)test_[^/]+$/i;
const NOT_A_SUBJECT = new Set([">", ">>", "<", "2>", "2>>", "&>", "-c", "--config", "-r", "--require", "--import", "--loader", "-p", "--project"]);
const READS_ONLY = new Set(["bash", "sh", "zsh", "cat", "diff", "grep", "rg", "source", ".", "jq", "sed", "awk", "head", "tail", "ls", "test", "[", "markdownlint", "wc", "cmp"]);
const NOT_CODE = /\.(sh|json|txt|md|ya?ml|snap|csv|html|xml|log)$/i;
export function probeFiles(dataDir, probe) {
  const project = (readIf(join(dataDir, ".project-root")) ?? "").trim();
  if (!project || !probe || /(^|[\s;&|(])(cd|pushd)\s|\s(--prefix|-C)[\s=]/.test(String(probe))) return [];
  const out = new Set();
  for (const part of String(probe).split(/&&|\|\||[;|]/)) {
    const words = part.replace(/(\d?>>?|<)(?=\S)/g, "$1 ").split(/[\s()]+/).filter(Boolean);
    const first = words.find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    if (!first || READS_ONLY.has(first.replace(/^.*\//, ""))) continue;
    probePart(words, project, out);
  }
  return [...out];
}
function probePart(words, project, out) {
  for (let i = 0; i < words.length; i++) {
    if (i > 0 && NOT_A_SUBJECT.has(words[i - 1])) continue;
    if (NOT_CODE.test(words[i].replace(/^["']|["']$/g, ""))) continue;
    const t = words[i].replace(/^["']|["']$/g, "").replace(/\\/g, "/").replace(/^\.\//, "");
    if (!t || t.startsWith("-") || t.startsWith("/") || /^[A-Za-z]:\//.test(t) || t.includes("..") || /[*?$`=]/.test(t) || !/\.[A-Za-z0-9]+$/.test(t) || !TEST_FILE.test(t)) continue;
    try { if (statSync(join(project, t)).isFile()) out.add(t); } catch { /* not a file of the project */ }
  }
}

/**
 * Place each fix in the earliest legal wave: not dispatched, after every
 * dependency, no same-file step beside it (a step with no files only shares
 * a wave with nothing), no wider than `execution.max_agents`. Else a new wave
 * at the end; fixes of one call that fit share it.
 */
export function placeFixes({ waves, dispatched, recs, fixes, cap }) {
  const waveOf = new Map();
  for (const w of waves) for (const id of w.tasks) if (!waveOf.has(id)) waveOf.set(id, w.wave);
  const members = new Map(waves.map((w) => [w.wave, w.tasks.map((id) => ({ id, touches: touchesOf(recs.get(id)) }))]));
  let last = Math.max(0, ...waves.map((w) => w.wave));
  const created = [];
  const placed = [];
  for (const f of fixes) {
    const need = Math.max(1, ...f.depends.filter((d) => waveOf.has(d)).map((d) => waveOf.get(d) + 1));
    const fits = (n) => {
      const here = members.get(n) ?? [];
      if (here.length >= cap) return false;
      if (!here.length) return true;
      if (!f.touches.length || here.some((m) => !m.touches.length)) return false;
      return !here.some((m) => m.touches.some((a) => f.touches.some((b) => touchesOverlap(a, b))));
    };
    const open = [...members.keys()].filter((n) => n >= need && !dispatched.has(n)).sort((a, b) => a - b);
    let wave = open.find(fits);
    if (wave === undefined) {
      wave = created.find((n) => n >= need && fits(n));
      if (wave === undefined) { last = Math.max(last, need - 1) + 1; wave = last; created.push(wave); members.set(wave, []); }
    }
    members.get(wave).push({ id: f.ref, touches: f.touches });
    waveOf.set(f.ref, wave);
    placed.push({ ref: f.ref, wave, new_wave: created.includes(wave) });
  }
  return { placed, created };
}

/** Do this fix's files belong to steps of another story than its own? Then it crosses stories. */
function crossesStories(fix, sprintSteps, recs) {
  const owners = new Set([fix.story]);
  for (const id of sprintSteps) {
    const r = recs.get(id);
    if (!r) continue;
    if (touchesOf(r).some((a) => fix.touches.some((b) => touchesOverlap(a, b)))) owners.add(storyOf(r));
  }
  owners.delete("");
  return owners.size > 1 ? [...owners] : null;
}

/** The wave list of SPRINT.md with the new steps added: a Tasks line changed or a wave block added; every other line kept. */
export function withFixWaves(text, adds, marks = new Set()) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const existing = new Set(parseWaves(text).map((w) => w.wave));
  for (const [n, ids] of [...adds].sort((a, b) => a[0] - b[0])) {
    if (existing.has(n)) {
      const at = lines.findIndex((l) => new RegExp(`^###\\s+Wave\\s+${n}\\b`, "i").test(l));
      if (marks.has(n) && !/\(milestone\)/i.test(lines[at])) lines[at] = `${lines[at].trimEnd()} (milestone)`;
      let j = at + 1, done = false;
      for (; j < lines.length && !/^##/.test(lines[j]); j++) {
        const m = lines[j].match(/^(\s*Tasks:\s*)\[?([^\]]*)\]?\s*$/i);
        if (m) { const have = m[2].split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean); lines[j] = `${m[1]}[${[...have, ...ids].join(", ")}]`; done = true; break; }
      }
      if (!done) {
        let k = at + 1;
        while (k < lines.length && !/^#{1,3}\s/.test(lines[k])) k++;
        const bullets = lines.slice(at + 1, k).some((l) => new RegExp(`^\\s*[-*]\\s+(${WAVE_UNIT_ID_SRC})\\b`).test(l));
        lines.splice(k, 0, ...(bullets ? ids.map((id) => `- ${id}`) : [`Tasks: [${ids.join(", ")}]`]));
      }
    } else {
      // after the last wave block, before the next level-2 heading
      const heads = lines.map((l, i) => (/^###\s+Wave\s+\d+/i.test(l) ? i : -1)).filter((i) => i !== -1);
      let k;
      if (heads.length) { k = heads[heads.length - 1] + 1; while (k < lines.length && !/^#{1,3}\s/.test(lines[k])) k++; }
      else { const w = lines.findIndex((l) => /^##\s+Waves\b/i.test(l)); k = w === -1 ? lines.length : w + 1; }
      while (k > 0 && lines[k - 1] === "") k--;
      const after = lines[k] === "" || k >= lines.length ? [] : [""];
      lines.splice(k, 0, "", `### Wave ${n}${marks.has(n) ? " (milestone)" : ""}`, `Tasks: [${ids.join(", ")}]`, ...after);
      existing.add(n);
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- the verb

function allocate(dataDir, n) {
  const r = spawnSync(process.execPath, [CLI, "next-id", "steps", "--count", String(n), "--data-dir", dataDir], { encoding: "utf8" });
  const ids = (r.stdout || "").trim().split(/\r?\n/).filter(Boolean);
  if (r.status !== 0 || ids.length !== n || ids.some((x) => !/^\d+$/.test(x))) throw err(1, `could not allocate ${n} step ids (next-id steps): ${(r.stderr || "").trim().split("\n")[0]}; nothing was written`);
  return ids.map((x) => `P${x}`);
}

/** What `write-steps` must export for this verb; null when it does. */
function writerMissing() {
  const want = ["renderStep", "roundTrip"];
  const gone = want.filter((k) => typeof WS[k] !== "function");
  return gone.length ? gone : null;
}

/** Render one fix step through the write-steps writer, read it back, and add the fix fields. */
function renderFix(f, id, created) {
  const fields = { title: f.title, kind: "feature", effort: f.effort, dependencies: f.depends, touches: f.touches };
  // A fix step proves itself (no unit marker, so `stepVerify` says "step"): its probe is the regression test.
  if (f.probe) fields.acceptance_probe = f.probe;
  if (f.cross) fields.cross_story = true;
  fields.fix_from = f.from;
  if (f.finding) fields.finding = f.finding;
  const notes = [
    `Fix step (\`fix-step add --from ${f.from}\`${f.finding ? `, finding ${f.finding}` : ""}). Built by a Shipyard builder like any step.`,
    f.cross ? `Crosses stories (${(f.crossWith ?? [f.story]).join(", ")}): the commit subject names this step id and no story's ticket.` : "",
  ].filter(Boolean).join("\n\n");
  const s = { id, story: f.story, created, what: f.what || f.title, notes, fields };
  const text = WS.renderStep(s);
  const problems = WS.roundTrip(text, s, `fix "${f.title}"`) ?? [];
  // the fix fields must survive the writer: a writer that drops them would ship a fix delivery cannot place
  const fm = parseFrontmatter(text);
  if (f.cross && String(fm.cross_story) !== "true") problems.push(`fix "${f.title}": cross_story: the step writer does not write it yet (write-steps FM_ORDER)`);
  if (clean(fm.fix_from) !== f.from) problems.push(`fix "${f.title}": fix_from: the step writer does not write it yet (write-steps FM_ORDER)`);
  return { text, problems };
}

/** The agent name a fix step is built by: `fix-<story>-<id>` for a review fix (the docs and the agent-ledger hook), else `builder-<id>`. */
export function builderName(step) {
  return step.from === "review" ? `fix-${step.story}-${step.id}` : `builder-${step.id}`;
}

/** Is the story green (its code passed a milestone, or it has no deferred code)? A read failure is "not known". */
function storyGreen(dataDir, story) {
  try { return milestoneGreenFor(dataDir, story) === true; } catch { return null; }
}

/** The story's own tests (`user_flow_probe` / `demo_probe`, the one reader), or null. */
function storyTests(dataDir, story) {
  try { return readProbeCommand(readIf(storyFile(dataDir, story)))?.command ?? null; } catch { return null; }
}

/**
 * Waves to mark `(milestone)`: the wave of a `--from milestone` fix for a
 * story whose milestone ran red, when that wave holds only fix steps. Such a
 * wave would skip its build and tests (`fixOnlyWave`), and the story's review
 * would wait for the sprint's end; marked, its tests run and the story is
 * released there. Every other fix-only wave keeps skipping its run.
 */
function milestoneFixWaves(dataDir, { fixes, placed, waves }) {
  const marks = new Set();
  let mode = null;
  try { mode = effectiveVerifyMode(dataDir); } catch { mode = null; }
  if (mode !== "milestone") return marks;
  let fixIds = null;
  fixes.forEach((f, i) => {
    if (f.from !== "milestone" || storyGreen(dataDir, f.story) !== false) return;
    const n = placed[i].wave;
    const old = waves.find((w) => w.wave === n)?.tasks ?? [];
    if (old.length) {
      if (fixIds === null) { fixIds = new Set(); try { for (const e of readEvents(dataDir, 20000)) if (e.type === "patch_step_created" || e.type === "patch_task_created") fixIds.add(String(e.step ?? e.task_id ?? "")); } catch { /* unread: not a fix wave */ } }
      if (!old.every((id) => fixIds.has(id))) return; // a planned wave: its own rules decide its run
    }
    marks.add(n);
  });
  return marks;
}

/**
 * `--probe <cmd>` written so it can be pasted: double quotes when the command
 * has none, single quotes when it has double quotes and no single ones, else
 * the command alone on its own line (no shell quoting is safe for both).
 */
export function probeFlag(cmd) {
  const c = String(cmd ?? "");
  if (!c.includes('"')) return `--probe "${c}"`;
  if (!c.includes("'")) return `--probe '${c}'`;
  return `--probe with this command, quoted for your shell:\n    ${c}`;
}

/** A fix with no --probe: on a green story nothing else runs its tests before the sprint's end, so name them. */
function probeWarnings(dataDir, fixes, steps) {
  const L = [];
  const generic = [];
  fixes.forEach((f, i) => {
    if (f.probe) return;
    const id = steps[i]?.id ?? `fix ${i + 1}`;
    if (storyGreen(dataDir, f.story) === true) {
      const t = storyTests(dataDir, f.story);
      L.push(`${id} has no --probe and ${f.story} is already green: no wave test run checks this fix before the sprint's end. Give it the story's tests: ${t ? probeFlag(t) : `${f.story} names none (user_flow_probe), so name the tests by hand`}`);
    } else generic.push(id);
  });
  if (generic.length) L.push(`${generic.length} fix step${generic.length === 1 ? " has" : "s have"} no --probe: the builder must name the regression test it ran (a fix-only wave skips the wave's own test run)`);
  return L;
}

/**
 * A tidy step is built after its story's defect steps, never instead of them:
 * a `tidy: true` fix is refused while a defect finding of the story's last
 * review round has no fix step and is not in this same input. An unreadable
 * ledger refuses nothing (the review record is the evidence; none, no rule).
 */
export function tidyBeforeDefects(dataDir, fixes) {
  const problems = [];
  const tidyStories = [...new Set(fixes.filter((f) => f.tidy).map((f) => f.story))];
  if (!tidyStories.length) return problems;
  let ledger = null;
  try { ledger = JSON.parse(readFileSync(join(dataDir, "sprints", "current", ".story-reviews.json"), "utf8")); } catch { return problems; }
  let events = [];
  try { events = readEvents(dataDir, 20000); } catch { events = []; }
  for (const story of tidyStories) {
    const entry = ledger?.stories?.[story];
    const rounds = Array.isArray(entry?.rounds) ? entry.rounds : [];
    // The round the tidy findings belong to (their ids carry `-r<n>-`), else the last one.
    const named = fixes.filter((f) => f.tidy && f.story === story).flatMap((f) => list(f.finding)).map((id) => Number((id.match(/-r(\d+)-\d+$/) ?? [])[1])).filter((n) => n > 0);
    const want = named.length ? Math.max(...named) : null;
    const last = want ? rounds.find((r) => Number(r.round) === want) ?? rounds[rounds.length - 1] : rounds[rounds.length - 1];
    if (!last) continue;
    const held = findingsHeld(events, story, dataDir);
    const here = new Set(fixes.filter((f) => !f.tidy && f.story === story).flatMap((f) => list(f.finding)));
    const loose = roundFindings(story, last).filter((x) => isDefectClass(x) && !held.has(x.id) && !here.has(x.id)).map((x) => x.id);
    if (loose.length) problems.push(`${story}: the tidy step runs after the story's defect steps, and ${loose.join(", ")} ha${loose.length === 1 ? "s" : "ve"} no fix step: put the defect steps in the same input (\`shipyard-data story-review fixes ${story} --probe "<cmd>" --out <file>\` writes both) or add them first`);
  }
  return problems;
}

/**
 * A choice is decided before it is built: a fix that names a review finding of class `choice`
 * is refused. `story-review decide … --change` turns it into a defect with the decision's words.
 * An unreadable ledger refuses nothing.
 */
export function undecidedChoices(dataDir, fixes) {
  const problems = [];
  let ledger = null;
  try { ledger = JSON.parse(readFileSync(join(dataDir, "sprints", "current", ".story-reviews.json"), "utf8")); } catch { return problems; }
  for (const f of fixes) {
    const rounds = Array.isArray(ledger?.stories?.[f.story]?.rounds) ? ledger.stories[f.story].rounds : [];
    const all = rounds.flatMap((r) => roundFindings(f.story, r));
    const closed = list(f.finding).filter((id) => all.some((x) => x.id === id && x.finding_class === "choice" && x.decided));
    const newWork = closed.filter((id) => all.some((x) => x.id === id && x.decided?.code_differs));
    if (newWork.length) problems.push(`fix "${f.title}": ${newWork.join(", ")} ${newWork.length === 1 ? "is" : "are"} decided, and the change is new work, not a fix of this review: file it as a task or a bug story through /ship-discuss`);
    const asBuilt = closed.filter((id) => !newWork.includes(id));
    if (asBuilt.length) problems.push(`fix "${f.title}": ${asBuilt.join(", ")} ${asBuilt.length === 1 ? "was" : "were"} decided as built, so there is nothing to fix${all.some((x) => closed.includes(x.id) && x.decided?.provisional) ? " (a provisional line changes only on the owner's word: `story-review decide … --source owner --answer \"…\" --change`)" : ""}`);
    const open = list(f.finding).filter((id) => all.some((x) => x.id === id && x.finding_class === "choice" && !x.decided));
    if (open.length) problems.push(`fix "${f.title}": ${open.join(", ")} ${open.length === 1 ? "is a choice" : "are choices"} the story does not make, so there is nothing to fix yet. Decide ${open.length === 1 ? "it" : "each"} once (\`shipyard-data story-review decide ${f.story} --finding <id> --text "<the rule>" --source <story|quick|consult|owner>\`; add --change when the code must change), then add the step`);
  }
  return problems;
}

/** Step states that no longer hold a finding: a new fix step may take it over. */
const RELEASED = ["blocked", "parked", "needs-attention", "cancelled"];

/**
 * Findings of these fixes that a live step already holds: [problem]. A step
 * holds a finding from its `patch_step_created` event (last one wins) while it
 * is in the plan and not blocked, parked, needing attention or cancelled.
 */
export function heldAlready(dataDir, fixes, { recs = stepFiles(dataDir), sprintSteps = null } = {}) {
  let events = [];
  try { events = readEvents(dataDir, 20000); } catch { return []; }
  const out = [];
  for (const f of fixes) {
    const ids = list(f.finding);
    if (!ids.length || !f.story) continue;
    const held = findingsHeld(events, f.story, dataDir);
    const live = ids.map((id) => [id, held.get(id)]).filter(([, step]) => step && (!sprintSteps || sprintSteps.includes(step)) && !RELEASED.includes(clean(recs.get(step)?.fm?.status)));
    if (live.length) out.push(`fix "${f.title}": ${live.map(([id, step]) => `${id} is held by ${step} (${clean(recs.get(step)?.fm?.status) || "no status"})`).join(", ")}: one finding, one live step. A step that is blocked or parked may be replaced; a done one is confirmed by the next review round`);
  }
  return out;
}

export function fixStepAdd(dataDir, o, { out = (s) => process.stdout.write(s) } = {}) {
  const sprint = runningSprint(dataDir);
  if (!sprint) throw err(3, "no running sprint (sprints/current/SPRINT.md). A fix outside a sprint is a task: `shipyard-data task add`");
  if (!sprint.started) throw err(3, `${sprint.id} has not started: change its plan with \`shipyard-data sprint revise-steps\`, which writes the draft`);
  const problems = [];
  const raws = readInput(dataDir, o);
  const fixes = raws.map((r, i) => checkFix(r, i, raws.length > 1 ? `fixes[${i}]` : "fix", problems)).filter(Boolean);
  const rel = touchesMapper(dataDir);
  const outsideNotes = [];
  for (const f of fixes) {
    // #21: a step returns a commit, and a file of the data folder is in no repository.
    if (f.touches.length && f.touches.every((t) => inDataFolder(dataDir, t, rel))) problems.push(`fix "${f.title}": every file it touches is in Shipyard's data folder (${f.touches[0]}), which is in no repository, so the step could not return a commit. A step not started yet is changed with \`shipyard-data sprint revise-steps\`; the file of a started or finished step is a record and stays as it is`);
    const m = f.touches.map(rel);
    f.touches = [...new Set(m.map((x) => x.entry))];
    const away = m.filter((x) => x.outside).map((x) => x.entry);
    if (away.length) outsideNotes.push(`note: fix "${f.title}": ${away.join(", ")} ${away.length === 1 ? "is" : "are"} outside the project folder: \`touches:\` name the project's files, so no overlap or outside-touches check can match ${away.length === 1 ? "it" : "them"}`);
  }
  const recs = stepFiles(dataDir);
  const inSprint = new Set(sprintStoryIds(sprint.text));
  const waves = parseWaves(sprint.text);
  const sprintSteps = waves.flatMap((w) => w.tasks);
  for (const f of fixes) {
    if (f.story && !storyFile(dataDir, f.story)) problems.push(`fix "${f.title}": ${f.story} has no story file`);
    else if (f.story && !inSprint.has(f.story)) problems.push(`fix "${f.title}": ${f.story} is not in ${sprint.id}: a fix belongs to a story of the running sprint (add the story with /ship-sprint extend, or file it as a bug story)`);
    for (const d of f.depends) {
      if (/^#\d+$/.test(d)) continue;
      if (!recs.has(d)) problems.push(`fix "${f.title}": --depends ${d}: no step file`);
      else if (!sprintSteps.includes(d)) problems.push(`fix "${f.title}": --depends ${d}: ${d} is in no wave of ${sprint.id}, so it never runs and the fix would wait for ever: name a step of the plan`);
    }
  }
  problems.push(...heldAlready(dataDir, fixes, { recs, sprintSteps }));
  problems.push(...tidyBeforeDefects(dataDir, fixes));
  problems.push(...undecidedChoices(dataDir, fixes));
  if (problems.length) throw err(3, `nothing was written; ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);

  fixes.forEach((f, i) => {
    f.ref = `#${i + 1}`;
    const crossWith = crossesStories(f, sprintSteps, recs);
    if (crossWith) { f.cross = true; f.crossWith = crossWith; }
  });
  const dispatched = dispatchedWaves(dataDir, sprint);
  const { placed } = placeFixes({ waves, dispatched, recs, fixes, cap: readMaxAgents(dataDir) });
  // Two fixes of one review round once shared a wave and were both written into the story's test file;
  // the second ended as "already covered". Said, not placed apart: every fix of a round carries the
  // story's probe, so keeping them apart would give each fix a wave of its own.
  const sameWave = new Map();
  fixes.forEach((f, i) => { const w = placed[i].wave; if (!sameWave.has(w)) sameWave.set(w, []); sameWave.get(w).push(f); });
  for (const [wave, list] of sameWave) {
    const by = new Map();
    for (const f of list) for (const p of probeFiles(dataDir, f.probe)) { if (!by.has(p)) by.set(p, []); by.get(p).push(f.title); }
    for (const [file, titles] of by) if (titles.length > 1) outsideNotes.push(`note: ${titles.length} fixes of wave ${wave} are proven by ${file}. When more than one of them adds tests there, their branches meet in that file: findings that say the same thing belong in one fix`);
  }

  const gone = writerMissing();
  if (gone) throw err(1, `the step writer (bin/write-steps.mjs) does not export ${gone.join(", ")}; nothing was written (a plugin bug: report it)`);
  const created = today();
  const standIn = (f) => ({ ...f, depends: f.depends.map((d) => (/^#\d+$/.test(d) ? `P${String(998000 + Number(d.slice(1)))}` : d)) });
  for (const f of fixes) problems.push(...renderFix(standIn(f), "P000", created).problems);
  if (problems.length) throw err(3, `nothing was written; ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);

  // a dry run allocates nothing: stand-in ids the wave parser reads, never shown as real ones
  const ids = o["dry-run"] ? fixes.map((_, i) => `P${String(999000 + i)}`) : allocate(dataDir, fixes.length);
  const idOf = new Map(fixes.map((f, i) => [f.ref, ids[i]]));
  const withIds = (f) => ({ ...f, depends: f.depends.map((d) => idOf.get(d) ?? d) });
  const adds = new Map();
  for (const p of placed) { if (!adds.has(p.wave)) adds.set(p.wave, []); adds.get(p.wave).push(idOf.get(p.ref)); }
  const marks = milestoneFixWaves(dataDir, { fixes, placed, waves });
  const planText = withFixWaves(sprint.text, adds, marks);
  // the wave parser must read exactly the old waves plus the new steps
  const want = new Map(waves.map((w) => [w.wave, [...w.tasks]]));
  for (const [n, list2] of adds) want.set(n, [...(want.get(n) ?? []), ...list2]);
  const got = parseWaves(planText).map((w) => `${w.wave}:${w.tasks.join(",")}`).sort().join(" ");
  const exp = [...want].map(([n, l]) => `${n}:${l.join(",")}`).sort().join(" ");
  if (got !== exp) throw err(1, `the wave list would read back as "${got}" instead of "${exp}"; nothing was written (a plugin bug: report it)`);

  const result = {
    ok: true, dry_run: Boolean(o["dry-run"]), sprint: sprint.id,
    steps: fixes.map((f, i) => ({ id: o["dry-run"] ? null : ids[i], story: f.story, title: f.title, from: f.from, finding: f.finding || null, wave: placed[i].wave, new_wave: placed[i].new_wave, milestone_wave: marks.has(placed[i].wave), cross_story: f.cross, cross_with: f.crossWith ?? null })),
    ...(outsideNotes.length ? { notes: outsideNotes } : {}),
  };
  if (!o["dry-run"]) {
    const writes = fixes.map((f, i) => ({ path: join(dataDir, "spec", "steps", `${ids[i]}-${slug(f.title)}.md`), text: renderFix(withIds(f), ids[i], created).text }));
    for (const w of writes) atomicWrite(w.path, w.text);
    atomicWrite(sprint.file, planText);
    const byStory = new Map();
    fixes.forEach((f, i) => { if (!byStory.has(f.story)) byStory.set(f.story, []); byStory.get(f.story).push(ids[i]); });
    const failed = [];
    for (const [sid, newIds] of byStory) {
      const all = [...new Set([...storySteps(readIf(storyFile(dataDir, sid))), ...newIds])];
      const r = spawnSync(process.execPath, [CLI, "story", "set-steps", sid, all.join(","), "--data-dir", dataDir], { encoding: "utf8" });
      if (r.status !== 0) failed.push(`shipyard-data story set-steps ${sid} ${all.join(",")}   (${(r.stderr || "").trim().split("\n")[0]})`);
    }
    fixes.forEach((f, i) => logEvent(dataDir, "patch_step_created", {
      sprint: sprint.id, step: ids[i], task_id: ids[i], story: f.story, feature: f.story, source: f.from, finding: f.finding ? list(f.finding) : undefined,
      wave: placed[i].wave, cross_story: f.cross || undefined, tidy: f.tidy || undefined, via: "fix-step",
    }));
    const b = noteBudget(dataDir, { stage: "fix-step" });
    result.budget = b ? budgetLine(b) : null;
    if (failed.length) result.story_lists_failed = failed;
  }
  if (o.json) { out(JSON.stringify(result) + "\n"); return result; }
  const L = [];
  if (result.dry_run) L.push("dry run: nothing written, no id allocated");
  for (const s of result.steps) L.push(`${s.id ?? "(no id yet)"}  ${s.story}  wave ${s.wave}${s.milestone_wave ? " (milestone: its build and tests run, so the story's review can follow)" : s.new_wave ? " (new, fix steps only)" : ""}${s.cross_story ? `  crosses stories${s.cross_with ? ` (${s.cross_with.join(", ")})` : ""}` : ""}  ${s.title}`);
  L.push(...probeWarnings(dataDir, fixes, result.steps));
  L.push(...outsideNotes);
  if (result.budget) L.push(result.budget);
  for (const f of result.story_lists_failed ?? []) L.push(`not done, run it: ${f}`);
  if (!result.dry_run) L.push(`next: shipyard-data sprint check, then dispatch ${result.steps.map((s) => `${s.id} as ${builderName(s)}`).join(", ")} when its wave opens`);
  out(L.join("\n") + "\n");
  if (result.story_lists_failed) process.exitCode = 1;
  return result;
}

// ---------------------------------------------------------------- work outside the step list

const RESIDUE = /^(?:chore\(shipyard\)|wip\(|docs\(changelog\)|Merge )/;
export const DEFAULT_UNLEDGERED_WARN = 10;

/** `execution.unledgered_commit_warn` (default 10): above this many commits outside the step list, say so. */
export function readUnledgeredWarn(dataDir) {
  let raw;
  try { raw = readBlockScalar(dataDir, "execution", "unledgered_commit_warn"); } catch { raw = null; }
  const s = clean(raw);
  return /^\d+$/.test(s) ? Number(s) : DEFAULT_UNLEDGERED_WARN;
}

/**
 * The sprint's commits that name no step and no fix step: { count, limit, warn, subjects, line } or
 * { unknown: reason } when it cannot be counted (no base, no repository). Merges and Shipyard's own
 * residue commits are left out. A warning only, never a refusal.
 */
export function unledgeredCommits(dataDir, { base = null, head = "HEAD" } = {}) {
  const sprint = runningSprint(dataDir) ?? (() => { const t = readIf(join(dataDir, "sprints", "current", "SPRINT.md")); return t ? { text: t, fm: parseFrontmatter(t), id: clean(parseFrontmatter(t).id) } : null; })();
  if (!sprint) return { unknown: "no current sprint" };
  const b = base || clean(sprint.fm?.base_sha);
  if (!b) return { unknown: "the sprint has no base_sha yet" };
  const repo = repoFor(dataDir);
  if (!repo) return { unknown: "no project repository is known (.project-root)" };
  const r = spawnSync("git", ["log", "--no-merges", "--format=%H%x1f%s", `${b}..${head}`], { maxBuffer: 256 * 1024 * 1024, cwd: repo, encoding: "utf8" });
  if (r.status !== 0) return { unknown: `git log ${b.slice(0, 10)}..${head} failed` };
  const named = namesAStep(dataDir);
  const outside = [];
  for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) {
    const [sha, subject = ""] = line.split("\x1f");
    if (RESIDUE.test(subject) || named(subject)) continue;
    outside.push({ sha: sha.slice(0, 10), subject });
  }
  const limit = readUnledgeredWarn(dataDir);
  const warn = outside.length > limit;
  return { count: outside.length, limit, warn, commits: outside, line: warn ? `work outside the step list: ${outside.length} commits` : "" };
}

/** A test: does a commit subject name a known step (a step file, or a step a `patch_step_created` made)? One rule for both readers. */
function namesAStep(dataDir) {
  const known = new Set(stepFiles(dataDir).keys());
  try { for (const e of readEvents(dataDir, 20000)) if (e.type === "patch_step_created" || e.type === "patch_task_created") known.add(String(e.step ?? e.task_id ?? e.task ?? "")); } catch { /* the files are enough */ }
  const idRe = new RegExp(`\\b(${WAVE_UNIT_ID_SRC})\\b`, "g");
  return (subject) => (String(subject).match(idRe) || []).some((id) => known.has(id));
}

/** The running sprint's events (rev-E F10: `readSprintEvents`, the gate's reader), else the log's tail. */
function sprintWindow(dataDir) {
  const id = clean(parseFrontmatter(readIf(join(dataDir, "sprints", "current", "SPRINT.md")) ?? "").id);
  return id ? readSprintEvents(dataDir, id) : readEvents(dataDir, 20000);
}

const gitOut = (repo, args) => {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", timeout: 15000, maxBuffer: 32 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
};

/** Commits an adoption recorded (`patch_step_created` with `adopted: true`): full or short shas. */
function adoptedShas(events) {
  const out = new Set();
  for (const e of events) if (e.type === "patch_step_created" && (e.adopted === true || e.adopted === "true")) for (const c of list(e.commits)) out.add(c);
  return out;
}

/**
 * Fix work outside the steps for one story (gapD D2): commits on the working
 * branch in `from..head` that touch the story's files and that no step made.
 * A commit is a step's when its subject names a known step id, when a step
 * anchor reaches it (`task_commit_anchored`), or when an adoption recorded it.
 * The story's files: those its own steps changed (`storyOwnFiles`, the risk
 * reader) plus every step's `touches:`. Merges and Shipyard's residue are left out.
 * { commits: [{sha, subject, files}], files: [..] }, or { unknown: reason }.
 */
export async function outsideFixWork(dataDir, story, { from, head = "HEAD", repo = null } = {}) {
  const r0 = repo ?? repoFor(dataDir);
  if (!r0) return { unknown: "no project repository is known (.project-root)" };
  if (!from) return { unknown: "no reviewed head to count from" };
  const log = gitOut(r0, ["log", "--no-merges", "--format=%H%x1f%s", `${from}..${head}`]);
  if (log === null) return { unknown: `git log ${String(from).slice(0, 10)}..${head} failed` };
  // rev-E F10: the sprint's whole window, never a fixed tail.
  let events = [];
  try { events = sprintWindow(dataDir); } catch { events = []; }
  const named = namesAStep(dataDir);
  const adopted = adoptedShas(events);
  const isAdopted = (sha) => [...adopted].some((a) => a && (sha.startsWith(a) || a.startsWith(sha)));
  // Commits a step anchor reaches inside the range.
  const anchors = [...new Set(events.filter((e) => e.type === "task_commit_anchored" && SHA_RE.test(String(e.sha ?? ""))).map((e) => String(e.sha)))]
    .filter((sha) => gitOut(r0, ["cat-file", "-e", `${sha}^{commit}`]) !== null);
  const reached = new Set(anchors.length ? (gitOut(r0, ["rev-list", ...anchors, "--not", from]) ?? "").split("\n").filter(Boolean) : []);
  // The story's files.
  const mine = new Set();
  const sprint = runningSprint(dataDir);
  const base = clean(sprint?.fm?.base_sha);
  if (base) {
    try { const { storyOwnFiles } = await import("./risk.mjs"); for (const f of storyOwnFiles(dataDir, story, { base, head, cwd: r0 }) ?? []) mine.add(f.replace(/\\/g, "/")); } catch { /* touches only */ }
  }
  const recs = stepFiles(dataDir);
  for (const rec of recs.values()) if (storyOf(rec) === story) for (const t of touchesOf(rec)) mine.add(t);
  if (!mine.size) return { unknown: `no file is known to belong to ${story}` };
  const { spellings, covers } = await import("./step-touched.mjs");
  const prefix = (gitOut(r0, ["rev-parse", "--show-prefix"]) ?? "").trim();
  const belongs = (f) => spellings(f, prefix).some((x) => mine.has(x) || [...mine].some((t) => covers(t, x)));
  const commits = [];
  for (const line of log.split(/\r?\n/).filter(Boolean).slice(0, 2000)) {
    const [sha, subject = ""] = line.split("\x1f");
    if (RESIDUE.test(subject) || named(subject) || reached.has(sha) || isAdopted(sha)) continue;
    const files = (gitOut(r0, ["show", "--name-only", "--format=", sha]) ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
    const hit = files.filter(belongs);
    if (hit.length) commits.push({ sha: sha.slice(0, 10), subject, files: hit });
  }
  return { commits, files: [...new Set(commits.flatMap((c) => c.files))] };
}

/** "fix work outside steps: N commits, M files" */
export function outsideLine(o) {
  if (!o || o.unknown || !o.commits?.length) return "";
  const n = o.commits.length, m = o.files.length;
  return `fix work outside steps: ${n} commit${n === 1 ? "" : "s"}, ${m} file${m === 1 ? "" : "s"}`;
}

/**
 * Which asked findings the adopted commits really fixed (rev-E F1): a finding
 * is held only when one adopted commit is after its round's head (a
 * descendant, not the head itself) AND changes the finding's file, or, when
 * the finding names no file, a file of the story's sweep list. Fails closed:
 * an unknown finding, a round head that is not a commit, or no repository
 * holds nothing. { held: [ids], why: Map(id -> reason) }.
 */
async function findingsFixedBy(dataDir, { story, repo, ids, commitFiles, prefix: knownPrefix = null }) {
  const held = [], why = new Map();
  if (!ids.length) return { held, why };
  if (!repo) { for (const id of ids) why.set(id, "no project repository is known, so no commit can be shown to fix it"); return { held, why }; }
  let ledger = null;
  try { ledger = JSON.parse(readIf(join(dataDir, "sprints", "current", ".story-reviews.json")) ?? "null"); } catch { ledger = null; }
  const entry = ledger?.stories?.[story];
  const rounds = !entry ? [] : Array.isArray(entry.rounds) ? entry.rounds : [{ ...entry, round: 1 }];
  const { spellings, covers } = await import("./step-touched.mjs");
  const prefix = knownPrefix ?? (gitOut(repo, ["rev-parse", "--show-prefix"]) ?? "").trim();
  const norm = (f) => String(f ?? "").replace(/\\/g, "/").replace(/^\.\//, "").trim();
  let sweep = null;
  const sweepList = async () => {
    if (sweep) return sweep;
    sweep = new Set();
    const base = clean(runningSprint(dataDir)?.fm?.base_sha);
    if (base) { try { const { storyOwnFiles } = await import("./risk.mjs"); for (const f of storyOwnFiles(dataDir, story, { base, head: "HEAD", cwd: repo }) ?? []) sweep.add(norm(f)); } catch { /* touches only */ } }
    for (const rec of stepFiles(dataDir).values()) if (storyOf(rec) === story) for (const t of touchesOf(rec)) sweep.add(norm(t));
    return sweep;
  };
  for (const id of ids) {
    const m = String(id).match(/^(.+)-r(\d+)-(\d+)$/);
    const r = m && m[1] === story ? rounds.find((x) => Number(x.round) === Number(m[2])) : null;
    const finding = r ? roundFindings(story, r).find((x) => x.id === id) : null;
    if (!finding) { why.set(id, `not a finding of ${story}'s review rounds`); continue; }
    const head = String(r.head ?? "").trim();
    if (!head || gitOut(repo, ["cat-file", "-e", `${head}^{commit}`]) === null) { why.set(id, `round ${r.round}'s head ${head.slice(0, 12) || "(none)"} is not a commit in the repository, so no commit can be shown to come after it`); continue; }
    const want = norm(finding.file).replace(/#.*$/, "");
    // rev-F G1: a finding is held only by a commit on its own file (through spellings()), never by
    // another file whose path ends the same way. A bare name (no '/') is matched only against files
    // of the story's sweep list with exactly that name.
    const bare = Boolean(want) && !want.includes("/");
    const wanted = want && !bare ? null : await sweepList();
    if (!want && !wanted.size) { why.set(id, `it names no file and no file is known to belong to ${story}`); continue; }
    const named = bare ? new Set([...wanted].map((t) => t.replace(/#.*$/, "")).filter((t) => t.split("/").pop() === want)) : null;
    if (bare && !named.size) { why.set(id, `it names only "${want}" and no file of ${story} has that name, so no commit can be shown to change it`); continue; }
    const hits = (files) => files.some((f) => {
      // The commit's file as the repository names it and as the project's folder names it; never the
      // shorter tails spellings() also gives (they made vendor/src/a.ts hold a finding on src/a.ts).
      const sp = spellings(f, prefix).slice(0, prefix && f.startsWith(prefix) ? 2 : 1).map(norm);
      if (bare) return sp.some((x) => named.has(x));
      return want ? sp.includes(want) : sp.some((x) => wanted.has(x) || [...wanted].some((t) => covers(t, x)));
    });
    const after = [...commitFiles].filter(([sha]) => !sha.startsWith(head) && !head.startsWith(sha) && gitOut(repo, ["merge-base", "--is-ancestor", head, sha]) !== null);
    if (after.some(([, files]) => hits(files))) held.push(id);
    else why.set(id, after.length ? `no adopted commit after round ${r.round} changes ${bare ? `${story}'s ${[...named].join(" or ")}` : want || `a file of ${story}`}` : `no adopted commit comes after round ${r.round}'s head ${head.slice(0, 12)}`);
  }
  return { held, why };
}

/**
 * fixI (rev-F2 N-A), adopt only: the repository and the project folder's place in it ("app/"). repoFor
 * wants `.git` in `.project-root` and stays that way (it guards branch sweeps); a project in a
 * sub-folder of its repository is found the way `story-review files` finds it (pathContext, read
 * from `.project-root` only, never from the current directory). prefix null: ask git from `repo`.
 */
function adoptRepo(dataDir) {
  const r = repoFor(dataDir);
  if (r) return { repo: r, prefix: null };
  try { const c = pathContext(dataDir); if (c.root) return { repo: c.root, prefix: c.prefix ? `${c.prefix}/` : "" }; } catch { /* below */ }
  return { repo: null, prefix: null };
}

/**
 * `sprint fix-step adopt --story <id> --commits <a..b|sha,...> [--finding <id,...>] [--answer "<owner's words>"] [--title "<t>"]`:
 * record fix work done outside the steps as a fix step, after the fact
 * (status done, `adopted: true`), so the gates and the counts see it. A
 * record verb: it never refuses (exit 0 with a note); only a usage error is exit 2.
 * A finding is held only when an adopted commit fixed it (findingsFixedBy);
 * the owner's `--answer` is the only override, and it is recorded.
 */
export async function fixStepAdopt(dataDir, o, { out = (s) => process.stdout.write(s) } = {}) {
  if (!o.story || !isStoryId(o.story)) throw err(2, "adopt needs --story <S###>");
  if (!o.commits) throw err(2, "adopt needs --commits <a..b> or <sha,sha,...>");
  const notes = [];
  const { repo, prefix } = adoptRepo(dataDir);
  const shas = [];
  if (!repo) notes.push("no project repository is known (.project-root): no commit can be read");
  else {
    for (const part of list(o.commits)) {
      if (part.includes("..")) {
        const r = gitOut(repo, ["rev-list", "--no-merges", "--reverse", part]);
        if (r === null) { notes.push(`${part}: not a commit range in the repository`); continue; }
        shas.push(...r.split("\n").filter(Boolean));
      } else {
        const r = gitOut(repo, ["rev-parse", "--verify", "--quiet", `${part}^{commit}`]);
        if (r === null) { notes.push(`${part}: not a commit in the repository`); continue; }
        shas.push(r.trim());
      }
    }
  }
  const uniq = [...new Set(shas)].slice(0, 500);
  let events = [];
  try { events = sprintWindow(dataDir); } catch { events = []; }
  const already = adoptedShas(events);
  const fresh = uniq.filter((s) => ![...already].some((a) => s.startsWith(a) || a.startsWith(s)));
  if (uniq.length > fresh.length) notes.push(`${uniq.length - fresh.length} commit${uniq.length - fresh.length === 1 ? " was" : "s were"} adopted before`);
  const asked = list(o.finding);
  const held = findingsHeld(events, o.story, dataDir);
  const recs = stepFiles(dataDir);
  // A finding another step holds stays with that step: the newest holder wins in findingsHeld,
  // so taking it here would move it to this done step and quietly close an open one.
  const live = asked.filter((id) => held.has(id) && !RELEASED.includes(clean(recs.get(held.get(id))?.fm?.status)));
  if (live.length) notes.push(`${live.map((id) => `${id} stays with ${held.get(id)}`).join(", ")}: the commits are adopted without it`);
  const candidates = asked.filter((id) => !live.includes(id));
  if (!storyFile(dataDir, o.story)) notes.push(`${o.story} has no story file: the step is written all the same`);
  if (!fresh.length) {
    out([...notes.map((n) => `note: ${n}`), "nothing adopted"].join("\n") + "\n");
    return { ok: true, adopted: 0 };
  }
  const sprint = runningSprint(dataDir) ?? { id: clean(parseFrontmatter(readIf(join(dataDir, "sprints", "current", "SPRINT.md")) ?? "").id) };
  const subjects = repo ? fresh.map((s) => (gitOut(repo, ["show", "-s", "--format=%s", s]) ?? "").trim()) : [];
  const commitFiles = new Map(repo ? fresh.map((s) => [s, (gitOut(repo, ["show", "--name-only", "--format=", s]) ?? "").split("\n").map((x) => x.trim()).filter(Boolean)]) : []);
  const files = [...new Set([...commitFiles.values()].flat())];
  // rev-E F1: hold a finding only when an adopted commit fixed it; else the owner's recorded words.
  const answer = String(o.answer ?? "").trim();
  let findings = candidates;
  if (!answer && candidates.length) {
    const { held, why } = await findingsFixedBy(dataDir, { story: o.story, repo, ids: candidates, commitFiles, prefix });
    findings = held;
    for (const [id, reason] of why) notes.push(`${id} is not held: ${reason}. The commits are adopted for the count of outside work; the finding stays open until a fix step holds it (\`sprint fix-step add --finding ${id}\`) or the owner's words close it (\`--answer "<their words>"\`)`);
  } else if (answer && candidates.length) notes.push(`${candidates.join(", ")} held on the owner's words: "${answer.slice(0, 200)}"`);
  const [id] = allocate(dataDir, 1);
  const title = o.title || `adopted fix work (${fresh.length} commit${fresh.length === 1 ? "" : "s"})`;
  const created = today();
  const f = { story: o.story, title, from: "review", finding: findings.join(","), depends: [], touches: files.slice(0, 50), effort: "S", what: subjects.slice(0, 5).join("; ") || title };
  let { text } = renderFix(f, id, created);
  text = text.replace(/^status:.*$/m, "status: done");
  if (!/^status:/m.test(text)) text = text.replace(/^---\r?\n/, "---\nstatus: done\n");
  text = text.replace(/^(---\r?\n[\s\S]*?)(\r?\n---)/, (m, a, b) => `${a}\nadopted: true\nadopted_commits: [${fresh.map((s) => s.slice(0, 12)).join(", ")}]${b}`);
  atomicWrite(join(dataDir, "spec", "steps", `${id}-${slug(title)}.md`), text);
  const sf = storyFile(dataDir, o.story);
  if (sf) {
    const all = [...new Set([...storySteps(readIf(sf)), id])];
    const r = spawnSync(process.execPath, [CLI, "story", "set-steps", o.story, all.join(","), "--data-dir", dataDir], { encoding: "utf8" });
    if (r.status !== 0) notes.push(`not done, run it: shipyard-data story set-steps ${o.story} ${all.join(",")}`);
  }
  logEvent(dataDir, "patch_step_created", { sprint: sprint.id, step: id, task_id: id, story: o.story, feature: o.story, source: "review", finding: findings.length ? findings : undefined, adopted: true, commits: fresh.map((s) => s.slice(0, 12)), via: "fix-step adopt" });
  logEvent(dataDir, "fix_outside_adopted", { sprint: sprint.id, story: o.story, step: id, commits: fresh.map((s) => s.slice(0, 12)), findings, ...(answer && findings.length ? { answer: answer.slice(0, 500) } : {}) });
  const b = noteBudget(dataDir, { stage: "fix-step adopt" });
  out([`${id}  ${o.story}  adopted ${fresh.length} commit${fresh.length === 1 ? "" : "s"} (${files.length} file${files.length === 1 ? "" : "s"})${findings.length ? `, holds ${findings.join(", ")}` : ""}: status done`, ...notes.map((n) => `note: ${n}`), ...(b ? [budgetLine(b)] : [])].join("\n") + "\n");
  return { ok: true, adopted: fresh.length, step: id };
}

// ---------------------------------------------------------------- command line

function parseArgs(args) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (["--dry-run", "--json", "--cross-story"].includes(a)) o[a.slice(2)] = true;
    else if (a.startsWith("--")) { const v = args[++i]; if (v === undefined) throw err(2, `${a} needs a value`); o[a.slice(2)] = v; }
    else throw err(2, `unknown argument "${a}"`);
  }
  for (const k of Object.keys(o)) if (!["dry-run", "json", "cross-story", "story", "title", "from", "finding", "touches", "depends", "probe", "effort", "what", "input", "base", "head", "commits", "answer"].includes(k)) throw err(2, `unknown flag --${k}`);
  return o;
}

const USAGE = {
  "fix-step": "usage: sprint fix-step add --story <S###> --title \"<t>\" --from review|milestone|gap|journey|mutation [--finding <id>] [--touches a,b] [--depends P012,P013] [--probe \"<test command>\"] [--effort S|M|L|XL] [--what \"<text>\"] [--cross-story] [--dry-run] [--json]\n       sprint fix-step add --input <fixes.json> [--dry-run] [--json]\n       sprint fix-step outside [--base <sha>] [--json]   commits of the sprint that name no step\n       sprint fix-step adopt --story <S###> --commits <a..b|sha,sha> [--finding <id,...>] [--answer \"<owner's words>\"] [--title \"<t>\"]   record fix work done outside the steps as a done fix step; a finding is held only when an adopted commit after its round changes its file, or on the owner's words\n",
};

/** Router for `sprint fix-step|numbers|branch` (one dispatch line in shipyard-data.mjs). */
export async function main(dataDir, args = []) {
  const [verb, ...rest] = args;
  try {
    if (verb === "numbers") return (await import("./plan-numbers.mjs")).main(dataDir, rest);
    if (verb === "branch") return (await import("./sprint-branch.mjs")).main(dataDir, rest);
    if (verb !== "fix-step") throw err(2, `unknown sprint verb "${verb}"`);
    const [sub, ...more] = rest;
    if (!sub || sub === "--help" || sub === "-h") { process.stdout.write(USAGE["fix-step"]); return; }
    const o = parseArgs(more);
    if (sub === "add") return fixStepAdd(dataDir, o);
    if (sub === "adopt") return await fixStepAdopt(dataDir, o);
    if (sub === "outside") {
      const u = unledgeredCommits(dataDir, { base: o.base, head: o.head });
      if (o.json) process.stdout.write(JSON.stringify(u) + "\n");
      else if (u.unknown) process.stdout.write(`work outside the step list: not counted (${u.unknown})\n`);
      else process.stdout.write(`${u.count} commit${u.count === 1 ? "" : "s"} name no step (warn above ${u.limit})${u.warn ? `\n${u.line}` : ""}\n${u.commits.slice(0, 20).map((c) => `  ${c.sha} ${c.subject}`).join("\n")}${u.commits.length ? "\n" : ""}`);
      return u;
    }
    throw err(2, `unknown fix-step verb "${sub}"`);
  } catch (e) {
    process.stderr.write(`shipyard-data sprint ${verb ?? ""}: ${e.message}\n${e.exitCode === 2 && USAGE[verb] ? USAGE[verb] : ""}`);
    process.exitCode = e.exitCode ?? 1;
  }
}
