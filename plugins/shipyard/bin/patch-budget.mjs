/**
 * `shipyard-data patch-budget [--json]` (v4.14.1) — how many fix steps this
 * sprint may still add.
 *
 * The cap was a flat `execution.max_patch_tasks` (5) that the orchestrator
 * counted by hand. Story reviews create fix steps by design, so a
 * seven-story sprint spent the budget on healthy work, and the next real
 * defects (a dead pointer that passed its check) could only be parked. The
 * cap now grows with the sprint: the larger of `max_patch_tasks` and
 * `patch_steps_per_story` (default 2) × the sprint's stories. The count comes
 * from the event log, never from memory.
 *   exit 0  budget left        exit 3  budget spent
 *
 * What the budget is for (after 4.1, from a real sprint: "0 left (19 used of
 * 10)" and nothing happened): it is a plan check, never a stop. A fix of a
 * real defect is never refused (a refusal there only moved the work outside
 * the step list, where nothing counted it). Past the budget `fix-step add`
 * still writes, and `noteBudget` records the over-run from the log:
 * `patch_budget_exceeded` once per 25% over (level 1 = over, 2 = 125%, ...)
 * and, at 150%, one `execute_decision` the review lists under "Decisions made
 * for you". A step made for a red milestone (`source: milestone`) is a fix
 * iteration of planned work and is not counted, as before.
 *
 * Tidy steps (after the review of round B) are counted apart and shown, not
 * against the budget: the owner's rule is one tidy step per story per review
 * round, so they grow with the rounds, not with what the plan missed, and a
 * budget that tidying spends would push real defects into the over-run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter, sprintStoryIds } from "./terminal-gate.mjs";
import { readEvents as readEventsWithArchive } from "./event-report.mjs";
import { eventMatches, inSprintWindow } from "./vocab.mjs";
import { logEvent } from "./_hook_lib.mjs";
import { readMaxPatchTasks, readPatchStepsPerStory } from "./config-read.mjs";

export function patchBudget(dataDir, { events = null } = {}) {
  let sprintText = "";
  try { sprintText = readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8"); } catch { return null; }
  const sprintId = String(parseFrontmatter(sprintText).id ?? "").trim();
  const stories = sprintStoryIds(sprintText).length;
  const flat = readMaxPatchTasks(dataDir), perStory = readPatchStepsPerStory(dataDir);
  const cap = flat === Infinity ? Infinity : Math.max(flat, perStory * stories);
  const all = events ?? readEventsWithArchive(dataDir).events;
  const first = all.findIndex((e) => inSprintWindow(e, sprintId));
  const win = first === -1 ? [] : all.slice(first);
  const ids = new Set(), milestone = new Set(), tidy = new Set();
  for (const e of win) {
    if (!eventMatches(e, "patch_step_created")) continue;
    const id = String(e.step ?? e.task_id ?? e.task ?? `#${ids.size + milestone.size + tidy.size}`);
    if (String(e.source ?? "") === "milestone") milestone.add(id);
    else if (e.tidy === true || e.tidy === "true") tidy.add(id);
    else ids.add(id);
  }
  for (const id of ids) { milestone.delete(id); tidy.delete(id); }
  const used = ids.size;
  let level = 0;
  for (const e of win) if (e.type === "patch_budget_exceeded") level = Math.max(level, Number(e.level) || 0);
  const decided = win.some((e) => e.type === "execute_decision" && String(e.subject ?? "") === "patch_budget");
  return { sprint: sprintId, stories, cap, used, milestone_fixes: milestone.size, tidy_steps: tidy.size, left: cap === Infinity ? Infinity : Math.max(0, cap - used), max_patch_tasks: flat, patch_steps_per_story: perStory, level_noted: level, over_decided: decided };
}

/** How far over: 0 within the budget, 1 over it, 2 at 125% or more, 3 at 150% or more, ... */
export function overLevel(used, cap) {
  if (!(cap > 0) || cap === Infinity || used <= cap) return 0;
  return Math.floor(((used - cap) * 4) / cap) + 1;
}

/** One line for the progress line and the review: "fix steps: 19 of 10 planned (190%)". */
export function budgetLine(b) {
  if (!b) return "";
  const tidy = b.tidy_steps ? `; ${b.tidy_steps} tidy step${b.tidy_steps === 1 ? "" : "s"}, counted apart` : "";
  if (b.cap === Infinity) return `fix steps: ${b.used} (no limit set)${tidy}`;
  const pct = b.cap > 0 ? Math.round((b.used * 100) / b.cap) : 0;
  return `fix steps: ${b.used} of ${b.cap} planned${b.used > b.cap ? ` (${pct}%)` : ""}${tidy}`;
}

/**
 * Record an over-run from the log (idempotent: a rerun or a batch never logs a
 * level twice). Returns the budget after the notes, or null with no sprint.
 */
export function noteBudget(dataDir, { stage = "" } = {}) {
  const b = patchBudget(dataDir);
  if (!b || b.cap === Infinity) return b;
  const level = overLevel(b.used, b.cap);
  if (level > b.level_noted) {
    logEvent(dataDir, "patch_budget_exceeded", { sprint: b.sprint, level, used: b.used, cap: b.cap, line: budgetLine(b) });
    b.level_noted = level;
  }
  if (b.used * 2 >= b.cap * 3 && !b.over_decided) {
    logEvent(dataDir, "execute_decision", {
      sprint: b.sprint, stage, subject: "patch_budget", source: "rule",
      decision: `kept fixing past the fix-step budget: ${budgetLine(b)}`,
      rationale: "a fix of a real defect is never refused; the plan was too small for what the reviews found, so look at what the planner or the discussion could have caught",
    });
    b.over_decided = true;
  }
  return b;
}

export function main(dataDir, args = []) {
  const b = patchBudget(dataDir);
  if (!b) { process.stderr.write("shipyard-data patch-budget: no current sprint\n"); process.exit(3); }
  const show = (n) => (n === Infinity ? "unlimited" : String(n));
  if (args.includes("--json")) process.stdout.write(JSON.stringify({ ...b, cap: b.cap === Infinity ? null : b.cap, left: b.left === Infinity ? null : b.left, max_patch_tasks: b.max_patch_tasks === Infinity ? null : b.max_patch_tasks }) + "\n");
  else process.stdout.write(`patch budget: ${show(b.left)} left (${b.used} used of ${show(b.cap)}; ${b.stories} stories × ${b.patch_steps_per_story}, floor ${show(b.max_patch_tasks)})\n${b.used > b.cap ? `${budgetLine(b)}: over the plan. A fix of a real defect still goes in (\`shipyard-data sprint fix-step add\`); the CLI records the over-run.\n` : ""}`);
  if (b.left <= 0) process.exit(3);
}
