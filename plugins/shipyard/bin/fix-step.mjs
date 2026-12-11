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
 *                       fixes.json: {"fixes": [{"story", "title", "from", "finding", "touches": [], "depends": [], "probe", "effort", "what", "cross_story"}]}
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
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as WS from "./write-steps.mjs";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, parseWaves, readEvents, sprintStoryIds } from "./terminal-gate.mjs";
import { parseFrontmatterList } from "./frontmatter-list.mjs";
import { touchesOverlap } from "./plan-score.mjs";
import { inSprintWindow, isStoryId, WAVE_UNIT_ID_SRC, WAVE_UNIT_ID_RE } from "./vocab.mjs";
import { readMaxAgents, readBlockScalar } from "./config-read.mjs";
import { noteBudget, budgetLine } from "./patch-budget.mjs";
import { slug } from "./record-add.mjs";
import { repoFor } from "./branches.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "shipyard-data.mjs");
const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---/;
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const clean = (v) => String(v ?? "").replace(/^["']|["']$/g, "").trim();
const today = () => new Date().toISOString().slice(0, 10);
export const FROM = ["review", "milestone", "gap", "journey"];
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
  const known = new Set(["story", "title", "from", "finding", "touches", "depends", "probe", "effort", "what", "cross_story"]);
  for (const k of Object.keys(raw)) if (!known.has(k)) problems.push(`${label}: ${k}: not a fix field (${[...known].join(", ")})`);
  const f = {
    story: clean(raw.story), title: String(raw.title ?? "").replace(/\s+/g, " ").trim(), from: clean(raw.from).toLowerCase(),
    finding: clean(raw.finding), touches: list(raw.touches), depends: list(raw.depends),
    probe: raw.probe == null ? "" : String(raw.probe).replace(/\r\n?/g, "\n").trim(),
    effort: (clean(raw.effort) || "S").toUpperCase(), what: raw.what == null ? "" : String(raw.what), cross: raw.cross_story === true || raw.cross_story === "true",
  };
  if (!isStoryId(f.story)) problems.push(`${label}: --story: give the story id (S###) whose finding this fixes`);
  if (!f.title) problems.push(`${label}: --title: missing`);
  if (!FROM.includes(f.from)) problems.push(`${label}: --from: one of ${FROM.join(", ")} (where the finding came from)`);
  if (!EFFORTS.includes(f.effort)) problems.push(`${label}: --effort: one of ${EFFORTS.join(", ")}`);
  for (const d of f.depends) if (!WAVE_UNIT_ID_RE.test(d)) problems.push(`${label}: --depends: ${d} is not a step id`);
  return f;
}

// ---------------------------------------------------------------- placement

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
export function withFixWaves(text, adds) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const existing = new Set(parseWaves(text).map((w) => w.wave));
  for (const [n, ids] of [...adds].sort((a, b) => a[0] - b[0])) {
    if (existing.has(n)) {
      const at = lines.findIndex((l) => new RegExp(`^###\\s+Wave\\s+${n}\\b`, "i").test(l));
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
      lines.splice(k, 0, "", `### Wave ${n}`, `Tasks: [${ids.join(", ")}]`, ...after);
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

export function fixStepAdd(dataDir, o, { out = (s) => process.stdout.write(s) } = {}) {
  const sprint = runningSprint(dataDir);
  if (!sprint) throw err(3, "no running sprint (sprints/current/SPRINT.md). A fix outside a sprint is a task: `shipyard-data task add`");
  if (!sprint.started) throw err(3, `${sprint.id} has not started: change its plan with \`shipyard-data sprint revise-steps\`, which writes the draft`);
  const problems = [];
  const raws = readInput(dataDir, o);
  const fixes = raws.map((r, i) => checkFix(r, i, raws.length > 1 ? `fixes[${i}]` : "fix", problems)).filter(Boolean);
  const recs = stepFiles(dataDir);
  const inSprint = new Set(sprintStoryIds(sprint.text));
  const waves = parseWaves(sprint.text);
  const sprintSteps = waves.flatMap((w) => w.tasks);
  for (const f of fixes) {
    if (f.story && !storyFile(dataDir, f.story)) problems.push(`fix "${f.title}": ${f.story} has no story file`);
    else if (f.story && !inSprint.has(f.story)) problems.push(`fix "${f.title}": ${f.story} is not in ${sprint.id}: a fix belongs to a story of the running sprint (add the story with /ship-sprint extend, or file it as a bug story)`);
    for (const d of f.depends) if (!recs.has(d)) problems.push(`fix "${f.title}": --depends ${d}: no step file`);
  }
  if (problems.length) throw err(3, `nothing was written; ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);

  fixes.forEach((f, i) => {
    f.ref = `#${i + 1}`;
    const crossWith = crossesStories(f, sprintSteps, recs);
    if (crossWith) { f.cross = true; f.crossWith = crossWith; }
  });
  const dispatched = dispatchedWaves(dataDir, sprint);
  const { placed } = placeFixes({ waves, dispatched, recs, fixes, cap: readMaxAgents(dataDir) });

  const gone = writerMissing();
  if (gone) throw err(1, `the step writer (bin/write-steps.mjs) does not export ${gone.join(", ")}; nothing was written (a plugin bug: report it)`);
  const created = today();
  for (const f of fixes) problems.push(...renderFix(f, "P000", created).problems);
  if (problems.length) throw err(3, `nothing was written; ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);

  // a dry run allocates nothing: stand-in ids the wave parser reads, never shown as real ones
  const ids = o["dry-run"] ? fixes.map((_, i) => `P${String(999000 + i)}`) : allocate(dataDir, fixes.length);
  const idOf = new Map(fixes.map((f, i) => [f.ref, ids[i]]));
  const adds = new Map();
  for (const p of placed) { if (!adds.has(p.wave)) adds.set(p.wave, []); adds.get(p.wave).push(idOf.get(p.ref)); }
  const planText = withFixWaves(sprint.text, adds);
  // the wave parser must read exactly the old waves plus the new steps
  const want = new Map(waves.map((w) => [w.wave, [...w.tasks]]));
  for (const [n, list2] of adds) want.set(n, [...(want.get(n) ?? []), ...list2]);
  const got = parseWaves(planText).map((w) => `${w.wave}:${w.tasks.join(",")}`).sort().join(" ");
  const exp = [...want].map(([n, l]) => `${n}:${l.join(",")}`).sort().join(" ");
  if (got !== exp) throw err(1, `the wave list would read back as "${got}" instead of "${exp}"; nothing was written (a plugin bug: report it)`);

  const result = {
    ok: true, dry_run: Boolean(o["dry-run"]), sprint: sprint.id,
    steps: fixes.map((f, i) => ({ id: o["dry-run"] ? null : ids[i], story: f.story, title: f.title, from: f.from, finding: f.finding || null, wave: placed[i].wave, new_wave: placed[i].new_wave, cross_story: f.cross, cross_with: f.crossWith ?? null })),
  };
  if (!o["dry-run"]) {
    const writes = fixes.map((f, i) => ({ path: join(dataDir, "spec", "steps", `${ids[i]}-${slug(f.title)}.md`), text: renderFix(f, ids[i], created).text }));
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
      sprint: sprint.id, step: ids[i], task_id: ids[i], story: f.story, feature: f.story, source: f.from, finding: f.finding || undefined,
      wave: placed[i].wave, cross_story: f.cross || undefined, via: "fix-step",
    }));
    const b = noteBudget(dataDir, { stage: "fix-step" });
    result.budget = b ? budgetLine(b) : null;
    if (failed.length) result.story_lists_failed = failed;
  }
  if (o.json) { out(JSON.stringify(result) + "\n"); return result; }
  const L = [];
  if (result.dry_run) L.push("dry run: nothing written, no id allocated");
  for (const s of result.steps) L.push(`${s.id ?? "(no id yet)"}  ${s.story}  wave ${s.wave}${s.new_wave ? " (new, fix steps only)" : ""}${s.cross_story ? `  crosses stories${s.cross_with ? ` (${s.cross_with.join(", ")})` : ""}` : ""}  ${s.title}`);
  const noProbe = fixes.filter((f) => !f.probe).length;
  if (noProbe) L.push(`${noProbe} fix step${noProbe === 1 ? " has" : "s have"} no --probe: the builder must name the regression test it ran (a fix-only wave skips the wave's own test run)`);
  if (result.budget) L.push(result.budget);
  for (const f of result.story_lists_failed ?? []) L.push(`not done, run it: ${f}`);
  if (!result.dry_run) L.push(`next: shipyard-data sprint check, then dispatch each one as builder-<id> when its wave opens`);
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
  const r = spawnSync("git", ["log", "--no-merges", "--format=%H%x1f%s", `${b}..${head}`], { cwd: repo, encoding: "utf8" });
  if (r.status !== 0) return { unknown: `git log ${b.slice(0, 10)}..${head} failed` };
  const known = new Set(stepFiles(dataDir).keys());
  try { for (const e of readEvents(dataDir, 20000)) if (e.type === "patch_step_created" || e.type === "patch_task_created") known.add(String(e.step ?? e.task_id ?? e.task ?? "")); } catch { /* the files are enough */ }
  const idRe = new RegExp(`\\b(${WAVE_UNIT_ID_SRC})\\b`, "g");
  const outside = [];
  for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) {
    const [sha, subject = ""] = line.split("\x1f");
    if (RESIDUE.test(subject)) continue;
    const ids = subject.match(idRe) || [];
    if (ids.some((id) => known.has(id))) continue;
    outside.push({ sha: sha.slice(0, 10), subject });
  }
  const limit = readUnledgeredWarn(dataDir);
  const warn = outside.length > limit;
  return { count: outside.length, limit, warn, commits: outside, line: warn ? `work outside the step list: ${outside.length} commits` : "" };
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
  for (const k of Object.keys(o)) if (!["dry-run", "json", "cross-story", "story", "title", "from", "finding", "touches", "depends", "probe", "effort", "what", "input", "base", "head"].includes(k)) throw err(2, `unknown flag --${k}`);
  return o;
}

const USAGE = {
  "fix-step": "usage: sprint fix-step add --story <S###> --title \"<t>\" --from review|milestone|gap|journey [--finding <id>] [--touches a,b] [--depends P012,P013] [--probe \"<test command>\"] [--effort S|M|L|XL] [--what \"<text>\"] [--cross-story] [--dry-run] [--json]\n       sprint fix-step add --input <fixes.json> [--dry-run] [--json]\n       sprint fix-step outside [--base <sha>] [--json]   commits of the sprint that name no step\n",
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
