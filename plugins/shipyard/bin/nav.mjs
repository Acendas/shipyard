/**
 * `shipyard-data nav [--json]`: everything a navigator draws, in one read.
 *
 * Why: a person who wants to look around (the spec as a tree, the backlog in
 * its order, the sprint's waves, what a release holds) had to ask the model,
 * which read dozens of files and retyped them. A pane beside the chat can draw
 * all of it with no model turn, but only from one answer: four verbs and a
 * walk over the spec folders on every redraw is slow and would be a second
 * reader of every record. This verb is that one answer.
 *
 * It only reads. It takes no lock, writes no file and logs no event, so it is
 * safe on a timer and beside any running command.
 *
 * One reader per fact: the backlog and the sprint come from buildBoard, a
 * record's release from version.mjs, the ticket name from display-id.mjs,
 * the criteria from acList, the waves from parseWaves.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter, parseWaves, sprintStoryIds, readEvents, readSprintEvents, liveAgents } from "./terminal-gate.mjs";
import { buildProgress } from "./progress.mjs";
import { needsYou } from "./person-steps.mjs";
import { status as buildStatus } from "./build-gate.mjs";
import { parseFrontmatterList } from "./frontmatter-list.mjs";
import { buildBoard } from "./backlog-board.mjs";
import { items as versionItems, listVersions, versionView } from "./version.mjs";
import { displayIds, ticketOf } from "./display-id.mjs";
import { acList } from "./spec-state-cli.mjs";

export const NAV_SCHEMA = 3;
const DONE = new Set(["done", "deployed", "released", "landed"]);
const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
const clean = (v) => String(v ?? "").replace(/^["']|["']$/g, "").trim();
const num = (v) => { const n = Number(clean(v)); return Number.isFinite(n) && clean(v) !== "" ? n : null; };
const byNumber = (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true });

function records(dataDir, dirs) {
  const out = [];
  for (const sub of dirs) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)).sort(); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith(".md") || n.startsWith(".")) continue;
      const text = readIf(join(dataDir, "spec", sub, n));
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) continue;
      const fm = parseFrontmatter(text);
      const id = clean(fm.id);
      if (id) out.push({ id, fm, block: m[1], text, dir: sub });
    }
  }
  return out;
}

/**
 * The address of a record's own ticket: `url:` under its `upstream:` block (written by a
 * tracker pull). Read line by line: only the indented lines right under the key belong to it.
 * An address that is not http(s) is dropped, so a pane never draws a link to anything else.
 */
/** http or https, with no space, quote, angle bracket or control character: the only address a mod may link or open. */
export const WEB_ADDRESS = /^https?:\/\/[^\s"'<>\x00-\x1f\x7f]+$/;

export function ticketUrl(block) {
  const lines = String(block).split(/\r?\n/);
  const at = lines.findIndex((l) => /^upstream:\s*$/.test(l));
  if (at === -1) return "";
  let indent = null;
  for (let i = at + 1; i < lines.length; i++) {
    if (!/^[ \t]+\S/.test(lines[i])) break;
    const pad = lines[i].match(/^[ \t]+/)[0].length;
    if (indent === null) indent = pad;
    if (pad !== indent) continue; // a key nested deeper belongs to another block
    const m = lines[i].match(/^[ \t]+url:[ \t]*(.*)$/);
    if (m) { const u = clean(m[1]); return WEB_ADDRESS.test(u) ? u : ""; }
  }
  return "";
}

/** The first sentence a person wrote about a story: its "As a ... I want ... so that ..." line, markup removed. */
function summaryOf(text) {
  const m = String(text).match(/^\*\*As an?\*\*.*$/m);
  return m ? m[0].replace(/\*\*/g, "").trim() : "";
}

/** A sprint file as the panes draw it. No sprint: no file, no id, or one that was cancelled or replaced (the rule `planInfo` uses). */
function sprintAt(dataDir, folder, stepById, name = "SPRINT.md") {
  const text = readIf(join(dataDir, "sprints", folder, name));
  if (!text) return null;
  const fm = parseFrontmatter(text);
  if (!clean(fm.id) || ["cancelled", "superseded"].includes(clean(fm.status))) return null;
  const waves = parseWaves(text).map((w) => ({ wave: w.wave, milestone: Boolean(w.milestone), steps: w.tasks }));
  const all = waves.flatMap((w) => w.steps);
  return {
    id: clean(fm.id), goal: clean(fm.goal), status: clean(fm.status), stories: sprintStoryIds(text), waves,
    steps_done: all.filter((s) => DONE.has(stepById.get(s)?.status ?? "")).length, steps: all.length,
  };
}

/** Everything the navigator draws. Pure over the files it reads. */
export function buildNav(dataDir, { today = new Date() } = {}) {
  const board = buildBoard(dataDir, { today });
  const tix = displayIds(dataDir);
  const versionOf = new Map(versionItems(dataDir).map((i) => [i.id, i.version]));
  const link = (r) => {
    const ticket = ticketOf(tix, r.id);
    const url = ticketUrl(r.block);
    return { ...(ticket ? { ticket } : {}), ...(url ? { url } : {}) };
  };

  const stepRecs = [...records(dataDir, ["steps"]), ...records(dataDir, ["tasks"]).filter((t) => clean(t.fm.type) === "step" || clean(t.fm.story) || clean(t.fm.feature))];
  const steps = stepRecs.map((s) => ({
    id: s.id, title: clean(s.fm.title), status: clean(s.fm.status), story: clean(s.fm.story) || clean(s.fm.feature),
    kind: clean(s.fm.kind), effort: clean(s.fm.effort), fix: clean(s.fm.patch) === "true",
    waits_for: parseFrontmatterList(s.block, "dependencies").items,
    needs_person: clean(s.fm.needs_person), attention: clean(s.fm.attention_reason),
  })).sort(byNumber);
  const stepById = new Map(steps.map((s) => [s.id, s]));
  const stepsOf = new Map();
  for (const s of steps) { if (!s.story) continue; if (!stepsOf.has(s.story)) stepsOf.set(s.story, []); stepsOf.get(s.story).push(s.id); }

  const sprint = sprintAt(dataDir, "current", stepById);
  const next = sprintAt(dataDir, "next", stepById, "SPRINT-DRAFT.md"); // the plan drafted ahead (sprint-ahead.mjs)
  const waveOf = new Map();
  for (const w of sprint?.waves ?? []) for (const id of w.steps) waveOf.set(id, w.wave);
  for (const s of steps) if (waveOf.has(s.id)) s.wave = waveOf.get(s.id);
  const inSprint = new Set(sprint?.stories ?? []);
  const rank = new Map(board.backlog.map((i, n) => [i.id, n + 1]));
  const boardItem = new Map([...(board.sprint?.items ?? []), ...board.backlog, ...board.unranked, ...board.proposed].map((i) => [i.id, i]));

  const stories = records(dataDir, ["stories", "features", "bugs"]).map((s) => {
    const listed = [...parseFrontmatterList(s.block, "steps").items, ...parseFrontmatterList(s.block, "tasks").items];
    const own = [...new Set([...listed.filter((id) => stepById.has(id)), ...(stepsOf.get(s.id) ?? [])])];
    const b = boardItem.get(s.id);
    return {
      id: s.id, title: b?.title ?? clean(s.fm.title), status: clean(s.fm.status), kind: clean(s.fm.type) === "bug" ? "bug" : "story",
      epic: clean(s.fm.epic), points: num(s.fm.story_points), version: versionOf.get(s.id) ?? "",
      refined: clean(s.fm.refined) !== "false", ui: clean(s.fm.ui) === "true", design: Boolean(clean(s.fm.design)) || /^design:\s*$/m.test(s.block),
      waits_for: b?.waits_for ?? [], rice: b?.rice ?? null, summary: summaryOf(s.text), acs: acList(s.text),
      steps: own, steps_done: own.filter((id) => DONE.has(stepById.get(id).status)).length,
      ...(inSprint.has(s.id) ? { in_sprint: true } : {}), ...(rank.has(s.id) ? { rank: rank.get(s.id), why: b?.why ?? "" } : {}), ...link(s),
    };
  }).sort(byNumber);

  const epics = records(dataDir, ["epics"]).map((e) => {
    const mine = stories.filter((s) => s.epic === e.id);
    return {
      id: e.id, title: clean(e.fm.title), status: clean(e.fm.status), version: versionOf.get(e.id) ?? "",
      stories: mine.map((s) => s.id), stories_done: mine.filter((s) => DONE.has(s.status)).length,
      points: mine.reduce((n, s) => n + (s.points ?? 0), 0), points_done: mine.filter((s) => DONE.has(s.status)).reduce((n, s) => n + (s.points ?? 0), 0), ...link(e),
    };
  }).sort(byNumber);

  const stepIds = new Set(steps.map((s) => s.id));
  const tasks = records(dataDir, ["tasks"]).filter((t) => !stepIds.has(t.id)).map((t) => ({
    id: t.id, title: clean(t.fm.title), status: clean(t.fm.status), kind: clean(t.fm.kind), parent: clean(t.fm.parent), version: versionOf.get(t.id) ?? "", ...link(t),
  })).sort(byNumber);
  const ideas = records(dataDir, ["ideas"]).map((i) => ({
    id: i.id, title: clean(i.fm.title), status: clean(i.fm.status) || "captured", source: clean(i.fm.source), version: versionOf.get(i.id) ?? "", ...link(i),
  })).sort(byNumber);

  let versions = [];
  try {
    versions = listVersions(dataDir).map((v) => {
      const w = versionView(dataDir, v.name);
      return {
        name: v.name, title: v.title, target_date: v.target_date, status: v.status, released_at: v.released_at,
        items: w.rows.map((r) => r.id), done: w.done.length, total: w.done.length + w.open.length,
        points_done: w.points.done, points: w.points.total, not_refined: w.not_refined.map((r) => r.id), checks: v.checks,
      };
    });
  } catch { versions = []; }

  // What waits for the person, in the words the progress line uses (person-steps.mjs is the one reader).
  let you = { now: false, phrase: "", waiting: [], checks: [], at_review: 0 };
  try {
    const y = needsYou(dataDir);
    const check = (c, when) => ({ id: c.id, task: clean(c.task), where: clean(c.where), when });
    you = { now: Boolean(y.now), phrase: y.phrase, at_review: y.at_review ?? 0, waiting: (y.waiting ?? []).map((c) => check(c, "now")),
      checks: [...(y.after ?? []).map((c) => check(c, "review")), ...(y.earlier ?? []).map((c) => check(c, "earlier"))] };
  } catch { /* no plan to read */ }
  // One rule for "is there a sprint": a cancelled or id-less file asks nothing of the person now.
  if (!sprint) you = { now: false, phrase: `you: no sprint is running${you.checks.some((c) => c.when === "earlier") ? " · checks still open from earlier sprints" : ""}`, at_review: 0, waiting: [], checks: you.checks.filter((c) => c.when === "earlier") };

  // Where the build is: the execute cursor's own words.
  const cursorText = readIf(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"));
  const cfm = cursorText ? parseFrontmatter(cursorText) : {};
  const stage = cursorText && sprint ? { stage: clean(cfm.stage), status: clean(cfm.status), next_action: clean(cfm.next_action) } : null;

  let agents = [];
  try { agents = liveAgents(readEvents(dataDir)).map((a) => ({ name: a.name, step: a.step ?? "", wave: a.wave ?? null, since: a.since ?? "" })); } catch { agents = []; }

  // Decisions the build made without asking, newest first (the review lists the same events).
  let decisions = [];
  if (sprint?.id) {
    try {
      decisions = readSprintEvents(dataDir, sprint.id).filter((e) => e.type === "execute_decision").slice(-60).reverse()
        .map((e) => ({ at: String(e.ts ?? ""), stage: String(e.stage ?? ""), subject: String(e.subject ?? ""), source: String(e.source ?? ""), decision: String(e.decision ?? ""), rationale: String(e.rationale ?? "") }));
    } catch { decisions = []; }
  }

  let build = null;
  try { const b = buildStatus(dataDir); if (b?.enabled) build = { limit: b.local?.limit ?? null, running: (b.local?.running ?? []).length, waiting: (b.local?.waiting ?? []).length }; } catch { build = null; }

  // A hint, not a gate: the command a person would most likely run next.
  const built = Boolean(sprint && sprint.steps > 0 && sprint.steps_done === sprint.steps) || (stage?.status === "complete");
  const nextCommand = !sprint ? (board.backlog.length ? "/ship-sprint" : "/ship-discuss") : built ? "/ship-review" : "/ship-execute";

  return {
    schema: NAV_SCHEMA, project: board.project, generated_at: today.toISOString(), you, stage, agents, decisions, build, next: nextCommand,
    progress: buildProgress(dataDir, { stories, sprint, agents, you }, { now: today.getTime() }),
    epics, stories, steps, tasks, ideas,
    backlog: { owner_order: board.owner_order, ranked: board.backlog.map((i) => i.id), unranked: board.unranked.map((i) => i.id), proposed: board.proposed.map((i) => i.id) },
    sprint, next_sprint: next, versions, velocity: board.velocity,
  };
}

export function main(dataDir, args = []) {
  const nav = buildNav(dataDir);
  if (args.includes("--json")) { process.stdout.write(JSON.stringify(nav) + "\n"); return; }
  const open = nav.stories.filter((s) => !DONE.has(s.status)).length;
  process.stdout.write([
    `${nav.project}: ${nav.epics.length} epic(s), ${nav.stories.length} stories (${open} open), ${nav.steps.length} step(s), ${nav.ideas.length} idea(s)`,
    `backlog: ${nav.backlog.ranked.length} in order (${nav.backlog.owner_order ? "the owner's order" : "by score"}), ${nav.backlog.unranked.length} approved and not placed, ${nav.backlog.proposed.length} proposed`,
    nav.sprint ? `sprint: ${nav.sprint.id} · ${nav.sprint.status} · ${nav.sprint.steps_done} of ${nav.sprint.steps} step(s) done in ${nav.sprint.waves.length} wave(s)` : "sprint: none running",
    `releases: ${nav.versions.length ? nav.versions.map((v) => `${v.name} ${v.done}/${v.total}`).join(", ") : "none"}`,
    "", "The whole answer as data: shipyard-data nav --json", "",
  ].join("\n"));
}
