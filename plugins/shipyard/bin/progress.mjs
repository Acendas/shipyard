#!/usr/bin/env node
/**
 * progress — where each running command is, from what the CLI already has on record.
 *
 * Pure reads. Nothing here is a gate and nothing is stored: a command is "running" while its
 * lock is held by a live session, and its progress is counted from the records that command's
 * own verbs write (the question list, the plan folder and its events, the two cursors, the
 * review document). A count that has no record behind it is left out, never guessed.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lockStatus } from "./skill-lock.mjs";
import { readState, summarize as questionCounts } from "./discuss-questions.mjs";
import { readQueue, summarize as queueCounts } from "./discuss-queue.mjs";
import { planInfo } from "./sprint-ahead.mjs";
import { normalizeStage } from "./pipeline-stages.mjs";
import { parseFrontmatter, readEvents, readSprintEvents, sprintStoryIds } from "./terminal-gate.mjs";
import { storySettled } from "./story-review.mjs";
import { checkReviewDocument, REVIEW_SECTIONS } from "./review-pack.mjs";

const clean = (v) => String(v ?? "").trim().replace(/^["']|["']$/g, "");
const readIf = (p) => { try { return existsSync(p) ? readFileSync(p, "utf8") : null; } catch { return null; } };
const minutesSince = (iso, now) => { const t = Date.parse(iso ?? ""); return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 60000)) : null; };

/** A build stage in words a person would use. */
const EXECUTE_WORDS = {
  preflight: "getting ready", salvage: "picking up earlier work", load: "getting ready", readiness: "checking it can start",
  wave_dispatch: "starting builders", wave_waiting: "building", wave_recovery: "recovering a builder", wave_redispatch_iter: "sending a step back",
  wave_boundary: "merging", wave_build: "running the build", wave_build_fix_iter: "fixing the build", wave_refactor: "tidying",
  wave_tests: "running the tests", wave_tests_fix_iter: "fixing tests", wave_verify: "checking the wave", wave_gate: "reviewing stories",
  sprint_code_review: "reviewing the whole sprint", sprint_refactor: "tidying", sprint_full_build: "final build", sprint_full_tests: "final tests",
  sprint_tests_fix_iter: "fixing tests", sprint_demo_probes: "final checks", sprint_complete_gate: "final checks",
  hotfix: "fixing", single_task: "building one task",
};
/** The sprint review's own path, in order (the scan and fix stages are the older path). */
const REVIEW_PATH = ["preflight", "review_pack", "demo_user", "process", "retro_step", "release_step", "archive"];
const REVIEW_WORDS = {
  preflight: "getting ready", review_pack: "writing the review", demo_user: "waiting for your answer", process: "recording your answer",
  retro_step: "looking back", release_step: "release", archive: "closing the sprint",
  review_scan: "scanning the code", review_plan: "planning fixes", review_fix_wave: "fixing findings", review_validation: "checking fixes",
  code_review_iter: "reviewing code", simplify: "tidying", tests: "running the tests", spec_review: "checking against the spec",
  quality_gates: "quality checks", visual: "checking the screens", goal_verify: "checking the goal", gap_analysis: "looking for gaps",
  critic: "second opinion", final_pass: "final pass", verdict: "verdict", demo_probe: "trying it as a user",
};

function cursorOf(dataDir, name) {
  const text = readIf(join(dataDir, "sprints", "current", name));
  return text ? parseFrontmatter(text) : null;
}

function discuss(dataDir, lock, now) {
  const state = readState(dataDir);
  const topic = state.current ? state.topics[state.current] : null;
  const out = { command: "discuss", since: lock.started ?? null, minutes: minutesSince(lock.started, now), what: "", done: null, total: null, unit: "questions", now: "", needs_you: false };
  const queue = readQueue(dataDir);
  if (queue) { const q = queueCounts(queue); if (q.active) out.what = `item ${q.done + 1} of ${q.total}${q.current ? ` (${q.current})` : ""}`; }
  if (!topic) { out.now = "no question list yet"; return out; }
  const c = questionCounts(topic);
  const settled = c.answered + c.dropped;
  out.what = [out.what, c.story || c.topic].filter(Boolean).join(" · ");
  out.done = settled; out.total = c.total;
  const waiting = c.asked + c.open;
  out.needs_you = waiting > 0;
  out.now = waiting > 0 ? `${waiting} question(s) for you` : c.research === "running" ? "research running" : c.research === "parked" ? "research waiting for answers" : c.total > 0 ? "all questions settled" : "no questions yet";
  if (waiting > 0 && c.research === "running") out.now += ", research running";
  return out;
}

function plan(dataDir, lock, now, { stories }) {
  const info = planInfo(dataDir);
  const out = { command: "plan", since: lock.started ?? null, minutes: minutesSince(lock.started, now), what: info.id, done: 0, total: 0, unit: "planning checks", now: "", needs_you: false };
  // The sprint being planned: the draft written ahead of a running sprint, else a sprint in
  // current/ that has not started (a planner fills it there, and `planInfo` calls it "active").
  const draft = readIf(join(dataDir, "sprints", "next", "SPRINT-DRAFT.md"));
  const current = readIf(join(dataDir, "sprints", "current", "SPRINT.md"));
  const unstarted = current && ["planned", "draft", ""].includes(clean(parseFrontmatter(current).status)) ? current : null;
  const text = info.next ? draft : unstarted;
  if (text) out.what = clean(parseFrontmatter(text).id) || info.id;
  const ids = text ? sprintStoryIds(text) : [];
  const byId = new Map(stories.map((s) => [s.id, s]));
  const broken = ids.filter((id) => (byId.get(id)?.steps?.length ?? 0) > 0).length;
  const start = Date.parse(lock.started ?? "") || 0;
  const seen = new Set(readEvents(dataDir, 3000).filter((e) => (Date.parse(e.ts ?? "") || 0) >= start).map((e) => e.type));
  const status = text ? clean(parseFrontmatter(text).status) : "";
  const checks = [
    ["choosing stories", ids.length > 0],
    [`breaking down stories (${broken}/${ids.length})`, ids.length > 0 && broken === ids.length],
    ["mapping what the change touches", seen.has("impact_recorded")],
    ["running each step's check on today's code", seen.has("probes_at_base_checked")],
    ["reviewing the units against the tickets", seen.has("contract_review_recorded")],
    ["placing the sprint", seen.has("next_sprint_queued") || ["ready", "in-progress"].includes(status)],
  ];
  out.total = checks.length;
  out.done = checks.filter(([, ok]) => ok).length;
  out.now = (checks.find(([, ok]) => !ok) ?? ["plan on record"])[0];
  out.stories = ids.length;
  return out;
}

function settledCount(dataDir, sprintId, storyIds) {
  try { const events = readSprintEvents(dataDir, sprintId); return storyIds.filter((s) => storySettled(events, s, sprintId).settled).length; } catch { return null; }
}

function execute(dataDir, lock, now, { sprint, agents, you }) {
  const cur = cursorOf(dataDir, "EXECUTE-CURSOR.md");
  const out = { command: "execute", since: lock?.started ?? null, minutes: minutesSince(lock?.started, now), what: sprint?.id ?? clean(cur?.sprint), done: sprint?.steps_done ?? null, total: sprint?.steps ?? null, unit: "steps", now: "", needs_you: Boolean(you?.now) };
  const stage = clean(cur?.stage);
  const n = stage ? normalizeStage("ship-execute", stage) : null;
  const wave = n?.wave ? Number(n.wave) : null;
  const waves = sprint?.waves?.length ?? 0;
  if (wave && waves) { out.wave = wave; out.waves = waves; }
  out.stage = stage;
  out.now = clean(cur?.status) === "paused" ? "paused" : (EXECUTE_WORDS[n?.key] ?? (stage ? stage.replace(/_/g, " ") : "starting"));
  out.on_stage_minutes = minutesSince(clean(cur?.last_advance_at), now);
  out.at_work = agents.length;
  if (sprint) { out.stories = sprint.stories.length; out.stories_reviewed = settledCount(dataDir, sprint.id, sprint.stories); }
  return out;
}

function review(dataDir, lock, now, { sprint }) {
  const cur = cursorOf(dataDir, "REVIEW-CURSOR.md");
  const out = { command: "review", since: lock.started ?? null, minutes: minutesSince(lock.started, now), what: sprint?.id ?? clean(cur?.sprint), done: null, total: null, unit: "review sections", now: "", needs_you: false };
  const stage = clean(cur?.stage);
  const key0 = stage ? (normalizeStage("ship-review", stage)?.key ?? stage) : "";
  const key = key0.startsWith("process_") ? "process" : key0.startsWith("retro") ? "retro_step" : key0;
  out.stage = stage;
  out.now = REVIEW_WORDS[key] ?? (stage ? stage.replace(/_/g, " ") : "starting");
  const at = REVIEW_PATH.indexOf(key);
  if (at !== -1) { out.step = at + 1; out.steps = REVIEW_PATH.length; }
  out.needs_you = key === "demo_user";
  const doc = readIf(join(dataDir, "sprints", "current", "REVIEW-PACK.md"));
  if (doc !== null) {
    const open = new Set(checkReviewDocument(doc).map((p) => (/^section (\d+)/.exec(p) ?? [])[1]).filter(Boolean));
    out.total = REVIEW_SECTIONS.length; out.done = REVIEW_SECTIONS.length - open.size;
  }
  if (sprint) { out.stories = sprint.stories.length; out.stories_reviewed = settledCount(dataDir, sprint.id, sprint.stories); }
  return out;
}

/**
 * One entry per running command, the one that needs the person first, then build, review, plan,
 * discuss. `ctx` is what `nav` already read (stories, sprint, agents, you), so nothing is read twice.
 */
export function buildProgress(dataDir, ctx, { now = Date.now() } = {}) {
  let locks = {};
  try { locks = lockStatus(dataDir, { sessionId: "", unverified: true }).json ?? {}; } catch { locks = {}; }
  const live = (k) => (locks[k] && ["held", "mine"].includes(locks[k].state) && locks[k].skill ? locks[k] : null);
  const out = [];
  const safe = (fn) => { try { const r = fn(); if (r) out.push(r); } catch { /* one unreadable record must not hide the others */ } };
  const ex = live("execution");
  if (ex) {
    if (ex.skill === "ship-review") safe(() => review(dataDir, ex, now, ctx));
    else if (ex.skill === "ship-execute") safe(() => execute(dataDir, ex, now, ctx));
    else safe(() => ({ command: ex.skill.replace(/^ship-/, ""), since: ex.started ?? null, minutes: minutesSince(ex.started, now), what: "", done: null, total: null, unit: "", now: "running", needs_you: false }));
  }
  const pl = live("planning");
  if (pl) safe(() => plan(dataDir, pl, now, ctx));
  const di = live("discuss");
  if (di) safe(() => discuss(dataDir, di, now));
  return out.sort((a, b) => Number(b.needs_you) - Number(a.needs_you));
}
