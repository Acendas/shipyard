/**
 * cursor-cli — deterministic pipeline-cursor state machine for
 * `shipyard-data cursor <advance|pause|escalate|noop>`.
 *
 * v2.9.0 moved cursor authorship out of the model. Before this, skills
 * Wrote EXECUTE-CURSOR.md / REVIEW-CURSOR.md freeform and the
 * auto-approve PreToolUse hook retroactively policed the writes
 * (terminal-evidence gate + stale-cycle guard). That worked, but it meant
 * the cursor and the event log encoded the same progress twice, with a
 * hook proving they matched. This CLI writes both in lockstep:
 *
 *   validate transition (pipeline-stages.mjs graph)
 *     → run stale-cycle guard + terminal-evidence gate IN-PROCESS
 *     → append the pipeline event
 *     → atomically rewrite the cursor
 *     → re-render PROGRESS.md
 *     → print the tick/terminal marker (stop marker LAST — v2.8.2 rule)
 *
 * A failed gate is exit 3 with the same structured reasons the hook used
 * to put in the deny message. The auto-approve hook now simply denies all
 * model writes to cursor paths, pointing here.
 *
 * Subcommands:
 *   advance <execute|review> <stage> [k=v ...] [--note "..."] [--force]
 *       Advance the cursor to <stage>. k=v pairs set frontmatter fields
 *       (sprint, wave_number, iteration, next_action, status, mode,
 *       working_branch, stuck_counter, pending_subagents=<json>).
 *       An unset `sprint` backfills from SPRINT.md's own `id:` when
 *       resolvable, never fabricated otherwise. A `wave_N_dispatch` target
 *       stage REPLACES pending_subagents with exactly what this call
 *       passes (empty if none) rather than inheriting a prior wave's
 *       leftovers; wave_N_waiting self-loops keep the merge/carry
 *       semantics. --force skips transition-graph validation ONLY — the
 *       evidence gates always run. Terminal stages emit pipeline_terminal
 *       and print the stop marker as the final line; a non-terminal
 *       advance prints a goal-oriented tick marker.
 *   pause <execute|review> --note "..." [k=v ...]
 *       Keep the current stage, set status: paused, record the note in the
 *       cursor body. Replaces HANDOFF.md (v2.9.0): one resume source.
 *   escalate <execute|review> reason=<short> [k=v ...] [--note "..."]
 *       Terminal escalation from any stage: terminal: true,
 *       status: escalated, pipeline_terminal outcome=escalated. Bypasses
 *       the evidence gate by design (matches the hook-era classify()).
 *   noop <execute|review> [sprint=<id>] [reason=<r>]
 *       The idempotent already-complete/awaiting-user sweep: emits
 *       pipeline_terminal outcome=noop FIRST, then repeat-noop detection
 *       on the same sprint/reason. Never writes a cursor.
 */

import { strayChanges } from "./stray.mjs";
import { normalizeCursorKey, tutorialBlock } from "./tutorial.mjs";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { logEvent, atomicWrite } from "./_hook_lib.mjs";
import { ensureLock, releaseLock, resolveSessionIdentity } from "./skill-lock.mjs";
import {
  canonicalPipeline,
  isTerminalStage,
  normalizeStage,
  validateTransition,
} from "./pipeline-stages.mjs";
import {
  evaluateLoopLeakGuard,
  evaluateTerminalGate,
  parseFrontmatter,
  readEvents,
  readSprintEvents,
  liveAgents,
  parseWaves,
  sprintStoryIds,
} from "./terminal-gate.mjs";
import { writeProgress } from "./progress-render.mjs";
import { readEscalation, readQuickDecisions, readUnattended } from "./config-read.mjs";
import { effectiveVerifyMode, hasConfiguredCommand, readMaxSessionMinutes, readPresumedDeadMinutes, readRefactorScope, readPatchWaveTests, readOverlapWaves, readExecutionIsolation, readTriageSprintFindings, resolveIsolationValue } from "./config-read.mjs";
import { sprintFindings } from "./sprint-findings.mjs";
import { checkReviewDocument } from "./review-pack.mjs";
import { detectPresumedDeadForDataDir } from "./presumed-dead.mjs";
import { evaluateSessionBudget } from "./session-budget.mjs";
import { reconcileSessionClock } from "./session-clock.mjs";
import { readyOwed, readySettled } from "./build-gate.mjs";
import { noteIsolation, runOwnIsolation } from "./readiness-check.mjs";
import { milestoneSkips } from "./milestone.mjs";
import { reviewRoundsNote } from "./story-review.mjs";
import { roundFindings } from "./review-rounds.mjs";
import { isStoryId } from "./vocab.mjs";

/** Edges of the sprint end that only milestone mode may take (4.1, review after green). */
const MILESTONE_ONLY_EDGES = new Set([
  "sprint_full_tests->sprint_code_review",
  "sprint_code_review->sprint_full_tests",
  "sprint_tests_fix_iter->sprint_code_review",
]);

const CURSOR_FILE = {
  "ship-execute": "EXECUTE-CURSOR.md",
  "ship-review": "REVIEW-CURSOR.md",
};

/**
 * Which stage keys a `--via` chain may collapse — CONFIG-DEPENDENT.
 *
 * `--via` emits each hop's `pipeline_tick_completed`, and downstream readers
 * (terminal-gate, wave invariants, PROGRESS.md, event-log resume) treat that as
 * proof the stage ran. So a stage may only be collapsed when it genuinely does
 * nothing — and for these stages that depends on config, not on the stage name:
 * `sprint_full_build` runs a real cross-module build when `build_commands.full`
 * is set, and `wave_refactor` dispatches a real agent under
 * `execution.refactor_scope: wave`. A static allowlist declared them always
 * collapsible and would have logged proof for work that never happened.
 *
 * `wave_boundary` is absent unconditionally: it rebases and ff-merges every task
 * branch, runs verify-wave-integrated, and tears down worktrees.
 *
 * Every read failure resolves toward NOT collapsible — a wrongly-refused
 * collapse costs one /goal re-entry; a wrongly-allowed one fabricates evidence.
 */
function collapsibleKeys(dataDir) {
  const keys = new Set();
  if (!hasConfiguredCommand(dataDir, "build_commands", "scoped") && !hasConfiguredCommand(dataDir, "build_commands", "full")) {
    keys.add("wave_build");
  }
  if (!hasConfiguredCommand(dataDir, "build_commands", "full")) keys.add("sprint_full_build");
  if (readRefactorScope(dataDir) === "sprint") keys.add("wave_refactor");
  return keys;
}

/**
 * Is wave N made only of fix steps (4.0)? Then its build and its test run may
 * be collapsed: each fix step's own check already ran in its builder, and the
 * sprint's full build and full suite run once at the end over everything.
 *
 * Why: a one-story sprint grew five small fix steps, found at five different
 * boundaries, so each became its own wave and each wave paid a full build and
 * a five-minute suite. About 40 of 110 minutes went to re-proving one-line
 * test and document changes. `execution.patch_wave_tests: wave` restores a
 * run per fix wave. Any read failure means "not a fix wave" (run the suite).
 */
/** Does step `id`'s own file (spec/steps, legacy spec/tasks) say it is a fix step (`fix_from:`)? Unreadable: no. */
function stepIsFix(dataDir, id) {
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.endsWith(".md") && (x === `${id}.md` || x.startsWith(`${id}-`)));
    if (!n) continue;
    try { return String(parseFrontmatter(readFileSync(join(dataDir, "spec", sub, n), "utf8")).fix_from ?? "").replace(/^["']|["']$/g, "").trim() !== ""; } catch { return false; }
  }
  return false;
}

function fixOnlyWave(dataDir, n) {
  try {
    if (readPatchWaveTests(dataDir) !== "sprint") return false;
    const text = readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8");
    const wave = parseWaves(text).find((w) => w.wave === n);
    if (!wave || !wave.tasks.length) return false;
    // A fix wave marked a milestone (fix-step add, for a story whose milestone ran red) runs its tests:
    // that run is what lets the story's review happen before the sprint's end.
    if (wave.milestone) return false;
    const fixes = new Set();
    for (const e of readEvents(dataDir, 20000)) {
      if (e.type === "patch_step_created" || e.type === "patch_task_created") fixes.add(String(e.step ?? e.task_id ?? e.task ?? ""));
    }
    // rev-F G3: the event alone is never enough (`events emit patch_step_created step=<planned>`
    // can still write it): the step's own record must be a fix step too. `sprint fix-step add` and
    // `adopt` write `fix_from:` into the step file (4.1.1 did as well).
    return wave.tasks.every((id) => fixes.has(id) && stepIsFix(dataDir, id));
  } catch { return false; }
}

const STOP_MARKER = "▶ CYCLE COMPLETE — pipeline terminal. /goal should stop.";

/** Frontmatter keys the CLI accepts via k=v and their render order. */
const FIELD_ORDER = [
  "pipeline",
  "sprint",
  "stage",
  "wave_number",
  "iteration",
  "last_advance_at",
  "session_started_at",
  "session_id",
  "session_key",
  "status",
  "next_action",
  "terminal",
  "stuck_counter",
  "hard_ceiling",
  "mode",
  "working_branch",
  "task",
];
const SETTABLE_FIELDS = new Set([
  "sprint",
  "wave_number",
  "iteration",
  "status",
  "next_action",
  "mode",
  "working_branch",
  "stuck_counter",
  "hard_ceiling",
  "pending_subagents",
  "task",
]);

/**
 * `task=<id>`: the one unit a `--task` run is about, recorded at `single_task`
 * only. The orchestrator-hands-off hook reads it: a land-now task is built in
 * the session itself, and nothing else on disk says which unit a run is for.
 */
function checkTaskField(verb, cursorFields, stage) {
  if (cursorFields.task === undefined) return;
  if (stage !== "single_task") usageFail(`cursor ${verb}: task= is recorded only at the single_task stage (this is ${stage || "no stage"})`);
  if (!/^[A-Z][A-Z0-9-]{0,30}$/.test(cursorFields.task)) usageFail(`cursor ${verb}: task= takes one id such as T042 or P007 (got "${cursorFields.task}")`);
}

// `cursor set` may not touch lifecycle fields — status transitions belong
// to resume/pause/escalate (which emit their events); a `cursor set
// status=in_progress` would be a silent un-pause backdoor.
const SET_ONLY_EXCLUDED = new Set(["status"]);

function usageFail(msg) {
  process.stderr.write(msg.endsWith("\n") ? msg : msg + "\n");
  process.exit(2);
}

function gateFail(header, reasons) {
  process.stderr.write(`✗ ${header}\n`);
  for (const r of reasons) process.stderr.write(`  - ${r}\n`);
  process.exit(3);
}

/**
 * Parse an existing cursor file: flat frontmatter via the shared
 * terminal-gate parser, plus the one nested field (`pending_subagents:`)
 * extracted structurally, plus the narrative body.
 */
export function readCursor(dataDir, pipeline) {
  const path = join(dataDir, "sprints", "current", CURSOR_FILE[pipeline]);
  if (!existsSync(path)) return null;
  let content;
  try {
    content = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  const fm = parseFrontmatter(content);
  delete fm.pending_subagents; // flat parser mangles the nested list

  const pending = [];
  const fmBlock = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (fmBlock) {
    const lines = fmBlock[1].split(/\r?\n/);
    let inPending = false;
    let current = null;
    for (const line of lines) {
      if (/^pending_subagents:\s*$/.test(line)) {
        inPending = true;
        continue;
      }
      if (inPending) {
        const item = line.match(/^\s+-\s+(\w+):\s*(.+)$/);
        const cont = line.match(/^\s+(\w+):\s*(.+)$/);
        if (item) {
          current = { [item[1]]: coerce(item[2].trim()) };
          pending.push(current);
        } else if (cont && current && !/^\S/.test(line)) {
          current[cont[1]] = coerce(cont[2].trim());
        } else if (/^\S/.test(line)) {
          inPending = false;
          current = null;
        }
      }
    }
  }

  const bodyMatch = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
  return {
    path,
    fm,
    pending,
    body: bodyMatch ? bodyMatch[1].trim() : "",
  };
}

function coerce(v) {
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+$/.test(v)) return parseInt(v, 10);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  return v;
}

function yamlValue(v) {
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  const s = String(v);
  // Quote when the value could parse ambiguously.
  if (s === "" || /[:#'"\n]|^\s|\s$/.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

export function renderCursor(fields, pending, body) {
  const lines = ["---"];
  for (const key of FIELD_ORDER) {
    if (fields[key] === undefined || fields[key] === null || fields[key] === "") continue;
    lines.push(`${key}: ${yamlValue(fields[key])}`);
  }
  if (pending && pending.length > 0) {
    lines.push("pending_subagents:");
    for (const entry of pending) {
      const keys = Object.keys(entry);
      keys.forEach((k, i) => {
        lines.push(`${i === 0 ? "  - " : "    "}${k}: ${yamlValue(entry[k])}`);
      });
    }
  }
  lines.push("---", "");
  if (body) lines.push(body.trim(), "");
  return lines.join("\n");
}

function writeCursorFile(dataDir, pipeline, content) {
  const dir = join(dataDir, "sprints", "current");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, CURSOR_FILE[pipeline]);
  const tmp = path + ".tmp";
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, path);
  return path;
}

/** Why a wave entered redispatch (AC-18). Absent is logged as trigger_missing, never guessed (AC-20). */
const REDISPATCH_TRIGGERS = ["verify_findings", "blocked", "gate_failure", "recovery"];

/** Parse trailing `k=v` args + flags. Returns { fields, note, force }. */
function parseArgs(rest) {
  const fields = {};
  const via = [];
  let note = null;
  let force = false;
  let trigger = null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--trigger") {
      const v = rest[++i];
      if (!v || !REDISPATCH_TRIGGERS.includes(v)) {
        usageFail(`cursor: --trigger must be one of ${REDISPATCH_TRIGGERS.join("|")} (got "${v ?? ""}")`);
      }
      trigger = v;
      continue;
    }
    if (a === "--force") {
      force = true;
      continue;
    }
    if (a === "--note") {
      note = rest[++i] ?? "";
      continue;
    }
    if (a === "--via") {
      const v = rest[++i];
      if (!v) usageFail("cursor: --via requires a stage name");
      via.push(v);
      continue;
    }
    const eq = a.indexOf("=");
    if (eq <= 0) usageFail(`cursor: unrecognized argument "${a}" — expected k=v, --note <text>, --via <stage>, or --force`);
    const k = a.slice(0, eq);
    const v = a.slice(eq + 1);
    fields[k] = v;
  }
  return { fields, note, force, via, trigger };
}

function splitEventFields(fields) {
  // outcome/reason ride the event, not the cursor.
  const { outcome, reason, ...rest } = fields;
  for (const k of Object.keys(rest)) {
    if (!SETTABLE_FIELDS.has(k)) {
      usageFail(
        `cursor: unknown field "${k}". Settable: ${[...SETTABLE_FIELDS].join(", ")} (plus outcome=/reason= for the event)`,
      );
    }
  }
  return { outcome, reason, cursorFields: rest };
}

/**
 * Best-effort clear of the execute-skill advisory lock when the execute
 * pipeline reaches a resting state (terminal / paused / noop). The lock
 * and the cursor used to flip on the same transition but with split
 * ownership (CLI wrote the cursor, the model hand-Wrote the lock JSON) —
 * a forgettable model step. Review has no per-pipeline lock file.
 */
function clearExecutionLock(dataDir, pipeline) {
  if (pipeline !== "ship-execute") return;
  // v3.7.0: skill-lock.mjs is the single writer of both lock files now.
  // {force:true} unconditionally soft-deletes regardless of holder;
  // {bestEffort:true} swallows any error internally (returns null) so a
  // lock-file hiccup never fails the cursor's state transition over it —
  // same never-fail contract the old inline try/catch had.
  releaseLock(dataDir, "execution", { force: true, bestEffort: true });
}

/** Reconcile the session clock against CLAUDE_CODE_SESSION_ID (see session-clock.mjs). */
function sessionClockFor(priorFm, now) {
  return reconcileSessionClock({
    now,
    envId: process.env.CLAUDE_CODE_SESSION_ID,
    storedId: priorFm?.session_id,
    storedStartedAt: priorFm?.session_started_at,
  });
}

function buildProposed({ pipeline, stage, prior, cursorFields, note, terminal, nowIso, dataDir }) {
  const priorFm = prior?.fm ?? {};
  const clock = sessionClockFor(priorFm, new Date(nowIso));
  // Every reset outside preflight is observable (T093): a silently restarted
  // clock disables the budget, so the log must show when and why.
  if (clock.reset && stage !== "preflight" && dataDir) {
    logEvent(dataDir, "session_clock_reset", {
      key: clock.key,
      prior_started_at: priorFm.session_started_at ?? "",
      prior_session_id: priorFm.session_id ?? "",
    });
  }

  // F4: backfill from SPRINT.md when neither this call nor the prior
  // cursor carries a sprint id — see resolveSprintIdFromFile above.
  let sprint = cursorFields.sprint ?? priorFm.sprint ?? "";
  if (!sprint && dataDir) {
    const resolved = resolveSprintIdFromFile(dataDir);
    if (resolved) sprint = resolved;
  }

  const merged = {
    pipeline,
    sprint,
    stage,
    wave_number: cursorFields.wave_number ?? deriveWave(pipeline, stage) ?? undefined,
    iteration: cursorFields.iteration ?? deriveIter(pipeline, stage) ?? 1,
    last_advance_at: nowIso,
    // session_started_at is CLI-owned (not in SETTABLE_FIELDS): stamped on
    // entering preflight (a new session), carried untouched otherwise. An
    // absent field (pre-existing cursor) means the session budget is off.
    // session_id/session_key: CLI-owned too (T033). Reconciled BEFORE the
    // budget check below reads it; preflight always starts a fresh clock.
    session_started_at: stage === "preflight" ? nowIso : clock.startedAt,
    session_id: clock.sessionId,
    session_key: clock.key,
    status: cursorFields.status ?? (terminal ? terminalDefaultStatus(stage) : "in_progress"),
    next_action: cursorFields.next_action ?? "",
    terminal: terminal,
    // stuck_counter is CLI-owned (v3.1.0): a self-loop advance without an
    // explicit stuck_counter= auto-INCREMENTS (forgetting now counts as
    // stuck — the safe direction; pass stuck_counter=0 when the self-loop
    // made real progress). Stage change resets to 0. Exception:
    // wave_N_waiting is a poll stage — "no progress yet" is its normal
    // state and its stuck protection is the per-task timeout machinery,
    // so it carries the counter without incrementing.
    stuck_counter:
      cursorFields.stuck_counter ??
      (prior && priorFm.stage === stage
        ? normalizeStage(pipeline, stage)?.key === "wave_waiting"
          ? (parseInt(priorFm.stuck_counter, 10) || 0)
          : (parseInt(priorFm.stuck_counter, 10) || 0) + 1
        : 0),
    hard_ceiling: cursorFields.hard_ceiling ?? priorFm.hard_ceiling ?? 50,
    mode: cursorFields.mode ?? priorFm.mode ?? "",
    working_branch: cursorFields.working_branch ?? priorFm.working_branch ?? "",
    // Kept only while the cursor stands at single_task: the next run's cursor never inherits it.
    task: stage === "single_task" ? (cursorFields.task ?? priorFm.task ?? "") : "",
  };

  // F5: an advance whose TARGET stage is a wave_N_dispatch REPLACES
  // pending_subagents with exactly what this call passes (empty if none),
  // rather than inheriting whatever a prior wave's waiting/recovery cycle
  // left behind. Without this, entries from a wave that already finished
  // (and was never re-passed on the dispatch→dispatch hop across wave
  // boundaries) sit in the cursor with a stale spawned_at forever, and the
  // NEXT wave's wave_N_waiting reconciliation marks tasks that no longer
  // exist as needs-attention. Self-loops on wave_N_waiting are NOT dispatch
  // stages — they keep today's merge/carry semantics (a poll tick that
  // doesn't repeat the list must not appear to drop it).
  const isDispatchStage = normalizeStage(pipeline, stage)?.key === "wave_dispatch";
  let pending = isDispatchStage ? [] : (prior?.pending ?? []);
  if (cursorFields.pending_subagents !== undefined) {
    const raw = cursorFields.pending_subagents;
    if (raw === "" || raw === "[]") {
      pending = [];
    } else {
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error("not an array");
        pending = parsed;
      } catch (err) {
        usageFail(`cursor: pending_subagents must be a JSON array (${err.message})`);
      }
    }
  }

  const body = note !== null && note !== undefined ? note : (prior?.body ?? "");
  return { merged, pending, body };
}

function deriveWave(pipeline, stage) {
  return normalizeStage(pipeline, stage)?.wave ?? null;
}
function deriveIter(pipeline, stage) {
  return normalizeStage(pipeline, stage)?.iter ?? null;
}

function terminalDefaultStatus(stage) {
  if (stage === "terminal_issues" || stage === "terminal_changes") return "escalated";
  return "complete";
}

function terminalDefaultOutcome(stage) {
  switch (stage) {
    case "terminal_handoff_to_review":
      return "success";
    case "terminal_hotfix":
    case "terminal_single_task":
    case "terminal":
      return "success";
    case "terminal_issues":
      return "issues";
    case "terminal_changes":
      return "changes";
    default:
      return "success";
  }
}

function sprintIdOf(fields, prior) {
  return fields.sprint || prior?.fm?.sprint || "unknown";
}

/**
 * The sprint the pipeline's own latest event names, or "" when none does.
 * After the release archives the sprint there is no cursor to read it from;
 * the cycle's ticks, written just before, still name it (#36).
 */
export function lastPipelineSprint(events, pipeline) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const sprint = String(e?.sprint ?? "").trim();
    if (e?.pipeline === pipeline && sprint && sprint !== "unknown") return sprint;
  }
  return "";
}

/**
 * IDEA-009 helper: the type of the last wave_integration_verified /
 * wave_integration_failed event emitted after the tick that entered
 * `boundaryStage` for `sprint` (integration events carry no sprint field, so
 * the window scopes them). null when no integration event is in the window.
 */
export function latestIntegrationVerdict(events, boundaryStage, sprint) {
  let start = -1;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === "pipeline_tick_completed" && e.next_stage === boundaryStage && (!e.sprint || !sprint || e.sprint === sprint || sprint === "unknown")) start = i;
  }
  // No tick into this boundary = no window: never scan the whole tail, where a
  // stale failure from an earlier sprint/wave would lock the exit forever.
  if (start === -1) return null;
  let verdict = null;
  for (let i = start + 1; i < events.length; i++) {
    const e = events[i];
    const t = e.type;
    if ((t === "wave_integration_verified" || t === "wave_integration_failed") && (!e.sprint || !sprint || sprint === "unknown" || e.sprint === sprint)) verdict = t;
  }
  return verdict;
}

/**
 * F4: resolve a sprint id from SPRINT.md's own `id:` frontmatter when a
 * cursor advance carries no `sprint` field at all (neither passed on this
 * call nor already on the prior cursor). Without this a cursor can go a
 * whole sprint with `sprint:` absent, and every event it emits tags
 * `sprint:"unknown"` — which breaks the noop repeat-leak detector's and the
 * wave-waiting reconciliation filter's sprint-scoping (they key off the
 * cursor's sprint id). Never fabricate: an absent or unreadable SPRINT.md
 * leaves the field exactly as it was, same as today.
 */
function resolveSprintIdFromFile(dataDir) {
  try {
    const sprintPath = join(dataDir, "sprints", "current", "SPRINT.md");
    if (!existsSync(sprintPath)) return null;
    const fm = parseFrontmatter(readFileSync(sprintPath, "utf8"));
    const id = (fm.id || "").trim();
    return id || null;
  } catch {
    return null;
  }
}

/** ---- advance ------------------------------------------------------- */

export function cursorAdvance(dataDir, pipelineArg, stage, rest, { now = new Date() } = {}) {
  const pipeline = canonicalPipeline(pipelineArg);
  if (!pipeline) usageFail(`cursor advance: unknown pipeline "${pipelineArg}" — expected execute|review`);
  if (!stage) usageFail("cursor advance: missing <stage>");

  const { fields, note, force, via, trigger } = parseArgs(rest);
  const { outcome, reason, cursorFields } = splitEventFields(fields);
  checkTaskField("advance", cursorFields, stage);
  let prior = readCursor(dataDir, pipeline);
  // A finished single task or hotfix is its own short run (4.0). Its terminal
  // cursor sits in the folder the sprint's run reads, and the sprint's first
  // step was refused as "already terminal": a live sprint start read the
  // plugin source for two minutes and then forced its way past. A new run
  // that begins at `preflight` replaces such a cursor.
  const priorStage = String(prior?.fm?.stage ?? "");
  const finishedShortRun = prior && String(prior.fm.terminal).toLowerCase() === "true"
    && ["terminal_hotfix", "terminal_single_task"].includes(priorStage)
    && String(prior.fm.status ?? "").toLowerCase() === "complete"
    // `single_task` and `hotfix` too: with no sprint a `--task` or `--hotfix` run
    // enters there, and the second such run was refused over the first one's cursor.
    && (stage === "preflight" || stage === "single_task" || stage === "hotfix");
  if (finishedShortRun) {
    logEvent(dataDir, "finished_short_run_cursor_replaced", { pipeline, was: priorStage });
    prior = null;
  }
  const from = prior?.fm?.stage ?? null;

  // Multi-hop advance (v3.24.0). `--via <stage>` collapses pass-through
  // stages — an unconfigured `wave_N_build`, or `wave_N_refactor` under
  // `execution.refactor_scope: sprint` — into the tick that precedes them,
  // instead of paying a full /goal re-entry per stage to do nothing.
  //
  // Evidence is unaffected: the terminal gate and the wave invariants read
  // the EVENT LOG, never cursor history, so emitting each hop's
  // tick_completed/tick_started pair below makes a collapsed chain
  // byte-equivalent to having ticked through it one stage at a time. Only
  // the cursor FILE write and the /goal round-trips are saved.
  //
  // Terminals are excluded from chains on purpose: a terminal advance
  // prints the stop marker that /goal reads, and burying it mid-chain (or
  // reaching it without its own deliberate tick) makes the stop signal
  // ambiguous. Terminals stay one explicit call.
  if (via.length > 0) {
    // Target check first: a terminal target is a more specific (and more
    // confusing) mistake than a non-collapsible hop, so report it directly.
    if (isTerminalStage(pipeline, stage)) {
      usageFail(
        `cursor advance: cannot chain --via into terminal stage ${stage} — advance to the last non-terminal stage first, then run the terminal advance on its own`,
      );
    }
    for (const v of via) {
      if (isTerminalStage(pipeline, v)) {
        usageFail(`cursor advance: --via ${v} is a terminal stage — terminals must be their own deliberate advance`);
      }
      const key = normalizeStage(pipeline, v)?.key;
      const allowed = collapsibleKeys(dataDir);
      const waveNo = Number((/^wave_(\d+)_/.exec(v) ?? [])[1]);
      // A wave's build and tests may also be skipped when every step of the
      // wave is code-only and left its proof to the next milestone (4.1,
      // execution.verify: milestone). Its code is built and tested at the
      // milestone; running a build and suite here would only re-prove nothing.
      const laneKey = key === "wave_tests" || key === "wave_build";
      const fixWave = laneKey && Number.isInteger(waveNo) && fixOnlyWave(dataDir, waveNo);
      const codeOnlyWave = laneKey && Number.isInteger(waveNo) && !fixWave && milestoneSkips(dataDir, waveNo);
      if (!key || (!allowed.has(key) && !fixWave && !codeOnlyWave)) {
        usageFail(
          `cursor advance: --via ${v} is not collapsible in this project. Collapsing emits its ` +
            `pipeline_tick_completed event — which downstream gates read as proof the stage ran — so a stage ` +
            `may only be chained when its command/agent is unconfigured and it genuinely does nothing. ` +
            `Collapsible here: ${[...allowed].join(", ") || "(none)"}; the build and tests of a wave made only of fix steps (not one whose heading says (milestone): run its tests with \`shipyard-data milestone run --wave <n>\`); ` +
            `and the build and tests of a wave whose steps are all code-only, waiting for the next milestone (execution.verify: milestone, no foundation step in the wave). Advance to ${v} on its own tick.`,
        );
      }
    }
  }

  // Archive→terminal seam (v3.4.0). ship-review's release path runs
  // archive-sprint BEFORE its terminal advance, which rotates current/
  // away — the cursor is gone by design, and there is nothing left to
  // write a cursor INTO (writing one would plant a stale terminal cursor
  // that noops the NEXT sprint and false-trips the leak alarm). For a
  // terminal advance with no cursor: run the evidence gate against the
  // (persistent) event log, emit pipeline_terminal, print the markers —
  // and write nothing.
  if (!prior && isTerminalStage(pipeline, stage)) {
    const proposed = renderCursor(
      { pipeline, sprint: cursorFields.sprint ?? "", stage, terminal: true, status: cursorFields.status ?? terminalDefaultStatus(stage) },
      [],
      note ?? "",
    );
    const gate = evaluateTerminalGate({ dataDir, proposedContent: proposed });
    if (!gate.allowed) {
      gateFail("cursor advance refused — terminal-evidence gate (post-archive terminal)", gate.reasons);
    }
    logEvent(dataDir, "pipeline_terminal", {
      pipeline,
      sprint: cursorFields.sprint || lastPipelineSprint(readEvents(dataDir, 5000), pipeline) || "unknown",
      outcome: outcome || terminalDefaultOutcome(stage),
      reason: reason || stage,
    });
    clearExecutionLock(dataDir, pipeline);
    process.stdout.write(`cursor: (archived) → ${stage} — terminal recorded in the event log; no cursor written (current/ already rotated).\n`);
    process.stdout.write(STOP_MARKER + "\n");
    return;
  }

  if (prior && String(prior.fm.terminal).toLowerCase() === "true" && !force) {
    gateFail(
      `cursor advance refused — the ${pipeline} cursor is already terminal`,
      [
        `stage: ${prior.fm.stage}, status: ${prior.fm.status}`,
        "A terminal cursor means the pipeline finished. Use `shipyard-data cursor noop` for the idempotent already-complete sweep, or archive the sprint.",
      ],
    );
  }

  // The full path this advance traverses: from → via… → stage. With no
  // --via this is the single hop it has always been.
  const chain = [...via, stage];

  if (!force) {
    let hopFrom = from;
    for (const hopTo of chain) {
      const verdict = validateTransition(pipeline, hopFrom, hopTo);
      if (!verdict.ok) {
        gateFail(`cursor advance refused — illegal stage transition`, [
          verdict.reason,
          ...(via.length > 0 ? [`(hop ${hopFrom ?? "(fresh)"} → ${hopTo} of chain ${[from ?? "(fresh)", ...chain].join(" → ")})`] : []),
          "If this is deliberate recovery (crash mid-pipeline, hand-repair), re-run with --force. The evidence gates still apply.",
        ]);
      }
      // The review-after-green edges (4.1) exist for milestone mode only. In
      // step mode every step proved itself, and these edges would let the
      // sprint end skip its refactor and full build (code review straight
      // back to the suite).
      const edgeKey = `${normalizeStage(pipeline, hopFrom)?.key ?? hopFrom}->${normalizeStage(pipeline, hopTo)?.key ?? hopTo}`;
      if (pipeline === "ship-execute" && MILESTONE_ONLY_EDGES.has(edgeKey) && effectiveVerifyMode(dataDir) !== "milestone") {
        gateFail(`cursor advance refused — ${hopFrom} → ${hopTo} is a milestone-mode edge`, [
          "This project is on the per-step cycle (execution.verify: step, or no test command configured; `shipyard-data milestone status` says why).",
          "Take the step-mode route: sprint_full_tests → sprint_demo_probes (or the fix loop), and sprint_code_review → sprint_refactor | sprint_full_build.",
          "If this is deliberate recovery (crash mid-pipeline, hand-repair), re-run with --force. The evidence gates still apply.",
        ]);
      }
      hopFrom = hopTo;
    }
  }

  const terminal = isTerminalStage(pipeline, stage);

  const nowIso = now.toISOString();
  const { merged, pending, body } = buildProposed({
    pipeline,
    stage,
    prior,
    cursorFields,
    note,
    terminal,
    nowIso,
    dataDir,
  });

  const proposedContent = renderCursor(merged, pending, body);

  // The same two structural gates the PreToolUse hook enforced, now
  // in-process and unavoidable (the hook denies model cursor writes, so
  // this CLI is the only writer). --force does NOT bypass these.
  const leak = evaluateLoopLeakGuard({
    dataDir,
    proposedContent,
    cursorBasename: CURSOR_FILE[pipeline],
  });
  if (!leak.allowed) {
    gateFail("cursor advance refused — stale-cycle guard", [
      ...leak.reasons,
      "Run `shipyard-data cursor noop " + (pipeline === "ship-execute" ? "execute" : "review") + "` instead; the active /goal should stop.",
    ]);
  }

  const gate = evaluateTerminalGate({ dataDir, proposedContent });
  if (!gate.allowed) {
    gateFail(
      "cursor advance refused — terminal-evidence gate (the claim of success is missing event-log evidence)",
      [
        ...gate.reasons,
        "Fix the gap (re-run the relevant skill stage so the events are emitted) and retry, or escalate via `shipyard-data cursor escalate`.",
      ],
    );
  }

  // The ready check (after 4.0.4): the first builders are not dispatched until
  // the project's build has been shown to start. On a real sprint readiness
  // said "all gates pass" while the build could not even configure (an expired
  // token); five builders found that out one by one, six minutes in.
  if (pipeline === "ship-execute" && prior && !terminal && normalizeStage(pipeline, from)?.key === "readiness" && normalizeStage(pipeline, stage)?.key === "wave_dispatch") {
    let owed = false, settled = true;
    try {
      owed = readyOwed(dataDir);
      if (owed) settled = readySettled(readEvents(dataDir, 5000), sprintIdOf(cursorFields, prior));
    } catch { owed = false; }
    if (owed && !settled) {
      gateFail("cursor advance refused — the build has not been shown to start", [
        "Run `shipyard-data build-gate check`. It runs the project's quick build command once, through the build gate, and records the result.",
        "When it fails, the cause is the person's to fix (an expired login, a missing tool): show them the output and ask once. Their answer to start anyway is recorded with `shipyard-data build-gate check --accept \"<answer>\"`.",
      ]);
    }
  }

  // The run's isolation is on record before the first builders go out (review 413 #11). The 4.1.0 texts call
  // `resolve-isolation` only after this edge, so instead of refusing, the edge resolves it here (from the
  // config) when the run gave no word of its own since the execution lock was taken (readiness's own
  // config-only record does not count), and says how to pass the person's flag. A record the run made
  // (`resolve-isolation`, `queue`, or one carrying a flag) is kept. A sprint already past this edge is never touched.
  if (pipeline === "ship-execute" && prior && !terminal && normalizeStage(pipeline, from)?.key === "readiness" && normalizeStage(pipeline, stage)?.key === "wave_dispatch") {
    try {
      if (!runOwnIsolation(dataDir)) {
        const iso = resolveIsolationValue(dataDir, null);
        if (iso) {
          noteIsolation(dataDir, iso, { by: "cursor" });
          process.stderr.write(`isolation: this run gave no --isolation of its own, so it was resolved from the config: ${iso}. When the person gave --isolation, run shipyard-data resolve-isolation --flag <value> now, before the builders start.\n`);
        }
      }
    } catch { /* no record: check-dirty-tree then hides nothing, the safe side */ }
  }

  // IDEA-009: leaving wave_N_boundary is refused while the latest integration
  // verdict in this boundary window is wave_integration_failed. The gate
  // (verify-wave-integrated) only ever emitted the event; nothing stopped the
  // advance, and sprint-002 wave 1 moved on past two failures with dangling
  // commits. Like the evidence gates above, --force does not bypass it.
  if (pipeline === "ship-execute" && prior && !terminal && normalizeStage(pipeline, from)?.key === "wave_boundary") {
    const verdict = latestIntegrationVerdict(readEvents(dataDir, 5000), from, sprintIdOf(cursorFields, prior));
    if (verdict === "wave_integration_failed") {
      gateFail("cursor advance refused — wave integration gate failed in this boundary", [
        `The latest wave_integration_* event since entering ${from} is wave_integration_failed (un-integrated shipyard/wt-* branch or dangling return commit).`,
        `Integrate the named branches (or \`shipyard-data anchor-commit <task> <sha> --data-dir "${dataDir}"\` a dangling return: it writes this run's own anchor and moves no other run's), then re-run \`shipyard-data verify-wave-integrated\` until it exits 0. Its wave_integration_verified event clears this gate.`,
        "Do not remove worktrees before the gate passes.",
      ]);
    }
  }

  // Overlap is enforced here, not requested in prose (4.7.1). With
  // execution.overlap_waves on and builders isolated in worktrees, wave N's
  // trailing lane (build → … → gate) may not start until wave N+1 has been
  // dispatched: the wave is merged, so the next one has nothing to wait for.
  // Found live: an orchestrator held wave 3 behind eleven fix-and-confirm
  // suite runs of waves 1 and 2 because the rule was only a paragraph.
  // In-place (isolation none) work is sequential by construction — exempt.
  // 4.1: the gate looks at the whole chain, not only the target. A code-only
  // wave skips its build with `--via wave_N_build`, and a chain that passed
  // THROUGH the build to a later stage used to walk around this check.
  if (
    pipeline === "ship-execute" && prior && !terminal &&
    normalizeStage(pipeline, from)?.key === "wave_boundary" &&
    chain.some((h) => normalizeStage(pipeline, h)?.key === "wave_build" && normalizeStage(pipeline, h)?.wave === normalizeStage(pipeline, from)?.wave) &&
    readOverlapWaves(dataDir) && readExecutionIsolation(dataDir) !== "none"
  ) {
    const waveNo = normalizeStage(pipeline, from)?.wave;
    let nextExists = false;
    try {
      const sprintText = readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8");
      nextExists = !/^execution_mode:\s*solo\b/m.test(sprintText) && parseWaves(sprintText).some((w) => w.wave === waveNo + 1 && w.tasks.length > 0);
    } catch { nextExists = false; }
    if (nextExists) {
      const dispatched = readEvents(dataDir, 5000).some((e) => e.pipeline === "ship-execute" && e.stage === `wave_${waveNo + 1}_dispatch` && (e.type === "pipeline_tick_started" || e.type === "pipeline_tick_completed"));
      if (!dispatched) {
        gateFail(`cursor advance refused — dispatch wave ${waveNo + 1} first (overlap)`, [
          `Wave ${waveNo} is merged, so wave ${waveNo + 1}'s builders start now and wave ${waveNo}'s build, tests, review and fixes run beside them.`,
          `Run: shipyard-data cursor advance execute wave_${waveNo + 1}_dispatch wave_number=${waveNo + 1} iteration=1 stuck_counter=0 — enqueue and spawn its builders — then: shipyard-data cursor advance execute wave_${waveNo}_build wave_number=${waveNo}`,
          "To run waves strictly in series set execution.overlap_waves: false.",
        ]);
      }
    }
  }

  // Agent ledger (4.5): a wave's builders are kept resumable until its gate
  // (spec-verify and story-review findings go back to them as warm fixes), and
  // no later. Leaving wave_N_gate with a wave-N agent still live is refused,
  // so finished builders never pile up across waves.
  if (pipeline === "ship-execute" && prior && normalizeStage(pipeline, from)?.key === "wave_gate") {
    const waveNo = normalizeStage(pipeline, from)?.wave;
    const stale = liveAgents(readEvents(dataDir, 5000)).filter((a) => a.wave === waveNo);
    if (stale.length) {
      gateFail(`cursor advance refused — wave ${waveNo} still has live agents`, [
        `${stale.map((a) => `${a.name}${a.step ? ` (${a.step})` : ""}`).join(", ")} — the wave's gate has passed, so nothing can come back to them.`,
        "TaskStop each one, then `shipyard-data agents stopped <name> ...` and retry the advance.",
      ]);
    }
  }

  // The sprint review is shown whole (4.12): leaving the pack stage for the
  // owner's question is refused while the written review has a section
  // missing or a FILL marker left. The first real review printed a status
  // report and left what went badly, the actions and what is next unseen.
  if (pipeline === "ship-review" && prior && normalizeStage(pipeline, from)?.key === "review_pack" && normalizeStage(pipeline, stage)?.key === "demo_user") {
    let problems = ["sprints/current/REVIEW-PACK.md does not exist — run `shipyard-data review-pack --write`"];
    try { problems = checkReviewDocument(readFileSync(join(dataDir, "sprints", "current", "REVIEW-PACK.md"), "utf8")); } catch { /* keep the missing-file problem */ }
    if (problems.length) {
      gateFail("cursor advance refused — the sprint review is not complete", [
        ...problems,
        "Write it with `shipyard-data review-pack --write`, fill every <!-- FILL: ... --> marker, run `shipyard-data review-pack check`, then show the file as the review, whole and in order.",
      ]);
    }
  }

  // Findings captured so far in the sprint are decided before the wave closes
  // (4.7.2): each idea is triaged, and a defect above low severity names its
  // fix step. The step need not have returned yet — the terminal checks that.
  if (pipeline === "ship-execute" && prior && normalizeStage(pipeline, from)?.key === "wave_gate" && readTriageSprintFindings(dataDir)) {
    let open = [];
    try {
      const sprintText = readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8");
      open = sprintFindings({ dataDir, events: readEvents(dataDir, 20000), sprintId: String(parseFrontmatter(sprintText).id || "").trim() || null, sprintStoryIds: sprintStoryIds(sprintText), stepStatus: () => "complete" })
        .filter((f) => f.state === "untriaged" || f.state === "needs-fix");
    } catch { open = []; }
    if (open.length) {
      gateFail(`cursor advance refused — ${open.length} finding(s) captured in this sprint are undecided`, [
        ...open.map((f) => f.detail),
        "A defect found in the sprint is fixed in the sprint; only a low-severity one may wait in the backlog. To turn this check off: execution.triage_sprint_findings: false.",
      ]);
    }
  }

  // Session budget (F005): gate the DECISION to start another wave, never
  // the recording of work. Only a transition INTO wave_N_dispatch is gated —
  // mid-wave stages, boundary/verify and sprint_* stages never are. Like the
  // gates above, --force does not bypass it. The outcome is a PAUSE with
  // exit 0: a non-zero exit would make /goal retry the advance forever.
  if (
    pipeline === "ship-execute" &&
    prior &&
    !terminal &&
    normalizeStage(pipeline, stage)?.key === "wave_dispatch"
  ) {
    const cfg = readMaxSessionMinutes(dataDir);
    const verdict = evaluateSessionBudget({
      now,
      startedAt: merged.session_started_at,
      maxMinutes: cfg.value,
    });
    if (verdict.exceeded) {
      const elapsed = Math.round(verdict.elapsedMinutes);
      logEvent(dataDir, "session_budget_reached", {
        pipeline,
        sprint: sprintIdOf(prior.fm, prior),
        elapsed,
        max: verdict.maxMinutes,
        stage,
      });
      pauseCursorInternal(dataDir, pipeline, prior, {
        now,
        note: `Session budget reached (${elapsed} of ${verdict.maxMinutes} min) before ${stage}. Resume with \`shipyard-data cursor resume execute\` (resets the clock).`,
        by: "budget",
      });
      process.stdout.write(
        `cursor: session budget reached (${elapsed} of ${verdict.maxMinutes} min, execution.max_session_minutes) — paused at stage ${prior.fm.stage} instead of starting ${stage}. Work in flight is unaffected.\n`,
      );
      process.stdout.write("▶ To continue: `shipyard-data cursor resume execute` (starts a fresh budget clock), then re-enter /ship-execute.\n");
      process.stdout.write(STOP_MARKER + "\n");
      return;
    }
  }

  // Stuck detection is CLI-owned: warn at 5, refuse at the hard ceiling.
  const stuck = parseInt(merged.stuck_counter, 10) || 0;
  const ceiling = parseInt(merged.hard_ceiling, 10) || 50;
  if (!terminal && from === stage && stuck >= ceiling) {
    logEvent(dataDir, "pipeline_stuck", {
      pipeline,
      sprint: sprintIdOf(merged, prior),
      stage,
      iterations: stuck,
      reason: "hard-ceiling",
    });
    gateFail(`cursor advance refused — hard ceiling (${ceiling}) reached on self-looping stage ${stage}`, [
      `${stuck} self-loop ticks without progress. This is a runaway loop with broken state-change detection.`,
      `Escalate instead: shipyard-data cursor escalate ${pipeline === "ship-execute" ? "execute" : "review"} reason=hard_ceiling_stage_${stage}`,
    ]);
  }

  const sprint = sprintIdOf(merged, prior);
  if (terminal) {
    logEvent(dataDir, "pipeline_terminal", {
      pipeline,
      sprint,
      outcome: outcome || terminalDefaultOutcome(stage),
      reason: reason || stage,
    });
  } else {
    if (from === stage && stuck >= 5) {
      logEvent(dataDir, "pipeline_stuck", {
        pipeline,
        sprint,
        stage,
        iterations: stuck,
        reason: "re-entry-without-progress",
      });
    }
    // One tick_completed/tick_started pair PER HOP. With no --via this is
    // the single pair it has always been; with --via the collapsed chain
    // leaves exactly the same event trail as ticking through it stage by
    // stage, which is what keeps the terminal-evidence gate and the wave
    // invariants (both event-log readers) whole.
    let hopFrom = from;
    for (const hopTo of chain) {
      const isFinal = hopTo === chain[chain.length - 1];
      // Intermediate hops take their wave from the stage name; the final
      // hop keeps merged.wave_number so an explicit wave_number= still wins.
      const hopWave = isFinal ? merged.wave_number : normalizeStage(pipeline, hopTo)?.wave;
      logEvent(dataDir, "pipeline_tick_completed", {
        pipeline,
        sprint,
        stage: hopFrom ?? "(fresh)",
        outcome: hopFrom === hopTo ? "self_loop" : "advanced",
        next_stage: hopTo,
        ...(hopWave != null ? { wave: hopWave } : {}),
        ...(via.length > 0 ? { collapsed: true } : {}),
        ...(isFinal && normalizeStage(pipeline, hopTo)?.key === "wave_redispatch_iter"
          ? (trigger ? { trigger } : { trigger_missing: true })
          : {}),
      });
      // The CLI also emits the next tick's started event — the last
      // pipeline-lifecycle event that used to be a model-side ritual
      // (forgettable, never verified). Zero consumers gate on it; it exists
      // for audit-log readability.
      logEvent(dataDir, "pipeline_tick_started", {
        pipeline,
        sprint,
        stage: hopTo,
        ...(isFinal && merged.iteration != null ? { iteration: merged.iteration } : {}),
        ...(via.length > 0 ? { collapsed: true } : {}),
      });
      // What was already uncommitted when the cycle began (4.15.1): the review
      // compares at its end, so only files IT changed must be committed.
      if (hopTo === "preflight") {
        try {
          const st = strayChanges(dataDir);
          const dir = join(dataDir, "sprints", "current");
          if (st && existsSync(dir)) {
            // a file, not an event field: event values are capped and scrubbed
            atomicWrite(join(dir, `.tree-baseline-${pipeline}.json`), JSON.stringify({ at: new Date().toISOString(), dirty: st.tracked }) + "\n");
            logEvent(dataDir, "tree_baseline", { pipeline, sprint, count: st.tracked.length });
          }
        } catch { /* best-effort */ }
      }
      hopFrom = hopTo;
    }
  }

  const path = writeCursorFile(dataDir, pipeline, proposedContent);

  // HANDOFF.md is retired (v2.9.0) — pause state lives in the cursor. If a
  // pre-2.9 HANDOFF.md is still lying around, consume it so resume logic
  // never sees two sources.
  try {
    rmSync(join(dataDir, "sprints", "current", "HANDOFF.md"), { force: true });
  } catch { /* best-effort */ }

  try {
    writeProgress(dataDir);
  } catch { /* rendering is best-effort; next advance retries */ }
  if (terminal) clearExecutionLock(dataDir, pipeline);

  // F013: read-only stale-agent report. Quiet when nothing is stale; once per
  // (pipeline, stage, task, attempt). Never mutates the queue or cursor.
  try {
    const dead = detectPresumedDeadForDataDir(dataDir, Date.now(), {
      presumed_dead_minutes: readPresumedDeadMinutes(dataDir).value,
    });
    for (const d of dead) {
      logEvent(dataDir, "subagent_presumed_dead", {
        pipeline: d.pipeline, stage: d.stage, task: d.task, attempt: d.attempt,
        claimed_by: d.claimed_by, minutes: d.minutes,
        ...(d.completed_unacked ? { completed_unacked: true } : {}),
      });
      process.stdout.write(
        d.completed_unacked
          ? `⚠ presumed dead: ${d.task} (claimed_by ${d.claimed_by ?? "unknown"}, ${d.minutes} min) completed but not acknowledged: reconcile via the return gate (queue reconcile), do not TaskStop or salvage.\n`
          : `⚠ presumed dead: ${d.task} (claimed_by ${d.claimed_by ?? "unknown"}, ${d.minutes} min, no completion or recent heartbeat). TaskStop, anchor and park are the wrapper's call.\n`,
      );
    }
  } catch { /* detector is advisory; never fail a tick */ }

  const pathText = via.length > 0 ? [from ?? "(fresh)", ...chain].join(" → ") : `${from ?? "(fresh)"} → ${stage}`;
  process.stdout.write(`cursor: ${pathText} (${path})\n`);
  if (via.length > 0) {
    process.stdout.write(`  (collapsed ${chain.length} stages into one tick — ${via.length} pass-through stage(s) skipped)\n`);
  }
  // Leaving a review stage: how many rounds each story took (a count, never a stop).
  if (from && from !== stage && (from === "sprint_code_review" || /^wave_\d+_boundary$/.test(from))) {
    try { const line = reviewRoundsNote(dataDir); if (line) process.stdout.write(`${line}\n`); } catch { /* a note never fails a tick */ }
  }
  // A tutorial run says what this stage is, before the tick line (the stop marker stays the final line).
  try { const block = tutorialBlock(dataDir, `cursor:${normalizeCursorKey(stage)}`); if (block) process.stdout.write(block); } catch { /* narration never fails a tick */ }
  if (terminal) {
    if (stage === "terminal_handoff_to_review") {
      // NEXT-UP first, stop marker LAST — the v2.8.2 handoff-seam rule,
      // now enforced by construction.
      process.stdout.write(
        "▶ NEXT UP: /ship-review — a SEPARATE cycle you start yourself (tip: /clear first for a fresh window).\n",
      );
    }
    process.stdout.write(STOP_MARKER + "\n");
  } else {
    const waveBit = merged.wave_number != null ? ` wave ${merged.wave_number},` : "";
    const pacing =
      normalizeStage(pipeline, stage)?.key === "wave_waiting"
        ? " Background workers are running. Before you end the turn to wait, start your own wake-up unless one is already running: `shipyard-data wake` as a Bash call with run_in_background: true."
        : "";
    process.stdout.write(`▶ TICK COMPLETE —${waveBit} stage ${stage}. /goal continues.${pacing}\n`);
  }
}

/** ---- set (field-only, no transition) -------------------------------- */

/**
 * Update cursor frontmatter fields WITHOUT a stage transition: no graph
 * traversal, no gates, no tick events. Exists because a "same-stage
 * advance just to set a field" (the pre-v3.1 auto-loop sentinel recipe)
 * was an illegal transition on every non-self-looping stage AND polluted
 * the event log with a phantom tick. Field sets cannot start work — the
 * stage and terminal flag are not settable here.
 */
export function cursorSet(dataDir, pipelineArg, rest) {
  const pipeline = canonicalPipeline(pipelineArg);
  if (!pipeline) usageFail(`cursor set: unknown pipeline "${pipelineArg}" — expected execute|review`);
  const { fields, note } = parseArgs(rest);
  if (Object.keys(fields).length === 0 && note === null) {
    usageFail("cursor set: nothing to set — pass k=v fields and/or --note");
  }
  const prior = readCursor(dataDir, pipeline);
  if (!prior) {
    gateFail("cursor set refused — no cursor exists", [
      `Expected sprints/current/${CURSOR_FILE[pipeline]}. Field sets update an existing cursor; use \`cursor advance\` to create one at an entry stage.`,
    ]);
  }
  const { cursorFields } = splitEventFields(fields);
  for (const k of Object.keys(cursorFields)) {
    if (SET_ONLY_EXCLUDED.has(k)) {
      usageFail(
        `cursor set: "${k}" is a lifecycle field — use cursor resume/pause/escalate (they emit the matching events); a raw set would be a silent state change`,
      );
    }
  }
  checkTaskField("set", cursorFields, String(prior.fm.stage ?? ""));
  let pending = prior.pending;
  if (cursorFields.pending_subagents !== undefined) {
    const raw = cursorFields.pending_subagents;
    if (raw === "" || raw === "[]") pending = [];
    else {
      try {
        pending = JSON.parse(raw);
        if (!Array.isArray(pending)) throw new Error("not an array");
      } catch (err) {
        usageFail(`cursor set: pending_subagents must be a JSON array (${err.message})`);
      }
    }
    delete cursorFields.pending_subagents;
  }
  const merged = { ...prior.fm, ...cursorFields, pipeline };
  const content = renderCursor(merged, pending, note ?? prior.body);
  writeCursorFile(dataDir, pipeline, content);
  process.stdout.write(
    `cursor: fields updated at stage ${merged.stage} (${Object.keys(cursorFields).join(", ") || "note"})\n`,
  );
}

/** ---- resume (escalated/paused → in_progress) ------------------------ */

/**
 * Documented recovery from an escalated (or paused) cursor: flip
 * terminal/status back to in_progress at the SAME stage so normal
 * advances work again. Without this, an escalated sprint was bricked —
 * the entry recipe noop'd on any `terminal: true` cursor and `advance`
 * refused it, with `--force` as the only (undocumented) escape.
 */
export function cursorResume(dataDir, pipelineArg, rest, { now = new Date() } = {}) {
  const pipeline = canonicalPipeline(pipelineArg);
  if (!pipeline) usageFail(`cursor resume: unknown pipeline "${pipelineArg}" — expected execute|review`);
  const { fields, note } = parseArgs(rest);
  const prior = readCursor(dataDir, pipeline);
  if (!prior) {
    gateFail("cursor resume refused — no cursor exists", [
      `Expected sprints/current/${CURSOR_FILE[pipeline]}.`,
    ]);
  }
  const status = (prior.fm.status || "").toLowerCase();
  if (status !== "escalated" && status !== "paused") {
    gateFail(`cursor resume refused — cursor status is "${prior.fm.status}"`, [
      "Resume applies to escalated or paused cursors only. A status: complete terminal means the pipeline finished — start the next cycle instead.",
    ]);
  }
  // A pause gives the execution lock back, and the build goes on under it or not at all (after 4.0.2, live: a
  // sprint paused to ask its owner two questions, was resumed by this command in the same session ten minutes
  // later, and ran its last six hours with no lock. Every check that is keyed on the lock went quiet: the agent
  // list stopped recording builders, the model of a builder was no longer checked at its start, a question in
  // the middle of the build was no longer held, and a second /ship-execute could have started beside it).
  if (pipeline === "ship-execute") {
    const { sessionId, unverified } = resolveSessionIdentity([]);
    const lock = ensureLock(dataDir, "execution", { skill: "ship-execute", sprint: sprintIdOf(prior.fm, prior) || null, sessionId, unverified });
    if (!lock.ok) {
      gateFail("cursor resume refused — the sprint is being built by another session", [
        String(lock.message || "").trim() || "Another session holds the execution lock.",
        "Resume it there, or wait until that session ends.",
      ]);
    }
  }
  const merged = {
    ...prior.fm,
    pipeline,
    status: "in_progress",
    terminal: false,
    last_advance_at: now.toISOString(),
    session_started_at: now.toISOString(),
    session_id: process.env.CLAUDE_CODE_SESSION_ID?.trim() || prior.fm.session_id,
    session_key: process.env.CLAUDE_CODE_SESSION_ID?.trim() ? "env" : "gap",
    next_action: fields.next_action ?? `Resumed from ${status} at stage ${prior.fm.stage}`,
    stuck_counter: 0,
  };
  const content = renderCursor(merged, prior.pending, note ?? prior.body);
  writeCursorFile(dataDir, pipeline, content);
  logEvent(dataDir, "pipeline_resumed", {
    pipeline,
    sprint: sprintIdOf(merged, prior),
    stage: merged.stage,
    from_status: status,
  });
  try {
    writeProgress(dataDir);
  } catch { /* best-effort */ }
  process.stdout.write(`cursor: resumed at stage ${merged.stage} (was ${status}). Normal advances apply again.\n`);
}

/**
 * Shared pause mechanics (cursorPause and the session-budget gate): keep the
 * stage, set status paused, record the note, emit pipeline_paused, refresh
 * PROGRESS.md and release the execution lock. Prints nothing — callers own
 * their output and must print the stop marker last. Returns the merged fields.
 */
function pauseCursorInternal(dataDir, pipeline, prior, { now, note, nextAction, by = "" } = {}) {
  const merged = {
    ...prior.fm,
    pipeline,
    status: "paused",
    terminal: false,
    last_advance_at: now.toISOString(),
    next_action: nextAction ?? prior.fm.next_action ?? "",
  };
  const content = renderCursor(merged, prior.pending, note);
  writeCursorFile(dataDir, pipeline, content);
  // Who paused (the ask hook holds a question only from the session that paused its own build), and whether the CLI did.
  logEvent(dataDir, "pipeline_paused", {
    pipeline,
    sprint: sprintIdOf(merged, prior),
    stage: merged.stage,
    session: process.env.CLAUDE_CODE_SESSION_ID?.trim() || "",
    ...(by ? { by } : {}),
  });
  try {
    rmSync(join(dataDir, "sprints", "current", "HANDOFF.md"), { force: true });
  } catch { /* best-effort */ }
  try {
    writeProgress(dataDir);
  } catch { /* best-effort */ }
  clearExecutionLock(dataDir, pipeline);
  return merged;
}

/** ---- pause --------------------------------------------------------- */

export function cursorPause(dataDir, pipelineArg, rest, { now = new Date() } = {}) {
  const pipeline = canonicalPipeline(pipelineArg);
  if (!pipeline) usageFail(`cursor pause: unknown pipeline "${pipelineArg}" — expected execute|review`);
  const { fields, note } = parseArgs(rest);
  if (!note) usageFail('cursor pause: --note "<why paused / what next>" is required — it is the resume context');

  const prior = readCursor(dataDir, pipeline);
  if (!prior) {
    gateFail("cursor pause refused — no active cursor to pause", [
      `Expected sprints/current/${CURSOR_FILE[pipeline]} to exist.`,
    ]);
  }

  const merged = pauseCursorInternal(dataDir, pipeline, prior, { now, note, nextAction: fields.next_action });
  process.stdout.write(`cursor: paused at stage ${merged.stage}. Resume is a USER decision (\`shipyard-data cursor resume\`) — /goal must stop until the user resumes.\n`);
  process.stdout.write(STOP_MARKER + "\n");
}

/** ---- escalate ------------------------------------------------------ */

/** Stages where a person is at the keyboard or nothing has started: a park there is free. */
const PARK_FREE_STAGES = /^(preflight|salvage|load|readiness|single_task|hotfix|terminal_)/;
/**
 * Stops a written rule sends the build to, after its own bounded attempts: no decision is open, so no
 * ladder is owed. Exact words, never a prefix a session could type its way into
 * (`stale_question_for_owner` used to pass). The hard ceiling names the stage the cursor is on.
 */
const PARK_RULE_REASONS = new Set(["milestone_red", "milestone_build_red", "milestone_unmapped", "tree_unreadable", "user_flow_probe_missing", "user_flow_probe_failed", "risk_cap_reached"]);

/**
 * Parking is the ladder's last step, not a way around it (the owner's run of 2026-12-23: an
 * unattended sprint stopped twice for the owner, the log held no quick decision and no consult,
 * and both calls were ones the ladder settles). For a running unattended sprint build, a park
 * needs the last rung on record for the thing it parks: a think-tier consult that was
 * dispatched and came back or failed (whatever it said: a consult may itself say "park"), or,
 * when no consult can run, a quick decision that could not decide (or whose choice was recorded
 * as failed).
 *
 * The record is kept per subject, because a decision about one thing must not use up, or stand
 * in for, the consult about another. A consult is used up by a decision the build logs for the
 * same subject (when the consult was sure; a low one keeps the park it allows), by
 * `story-review decide` for the findings it names, and by a park that was taken. The park names
 * what it parks (`subject=<id>`); without a name, only a record newer than the last stage change
 * counts. Read over the sprint's own events, never a fixed tail. Returns the text to refuse
 * with, or null.
 */
/** Ids of the running sprint's review findings whose class is `choice` (decided or not). Unreadable ledger: none. */
function reviewChoiceIds(dataDir) {
  const out = new Set();
  try {
    const ledger = JSON.parse(readFileSync(join(dataDir, "sprints", "current", ".story-reviews.json"), "utf8"));
    for (const [story, entry] of Object.entries(ledger?.stories ?? {})) for (const r of (Array.isArray(entry?.rounds) ? entry.rounds : [])) for (const f of roundFindings(story, r)) if (f.finding_class === "choice") out.add(f.id);
  } catch { /* none */ }
  return out;
}

export function parkNeedsLadder(dataDir, pipeline, prior, reason, events = null, subject = "") {
  if (pipeline !== "ship-execute" || !prior) return null;
  // A park of several things needs the last rung for each of them: one consult about P1 does not park P2.
  const each = (Array.isArray(subject) ? subject : String(subject ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);
  if (each.length > 1) { for (const s of each) { const r = parkNeedsLadder(dataDir, pipeline, prior, reason, events, s); if (r) return r; } return null; }
  const status = String(prior.fm?.status ?? "");
  if (status !== "in_progress" && status !== "paused") return null;
  const stage = String(prior.fm?.stage ?? "");
  const why = String(reason);
  if (PARK_FREE_STAGES.test(stage) || PARK_RULE_REASONS.has(why) || why === `hard_ceiling_stage_${stage}`) return null;
  try { if (!readUnattended(dataDir)) return null; } catch { return null; }
  if (!events) {
    try { events = readSprintEvents(dataDir, sprintIdOf(prior.fm ?? {}, prior)); } catch { events = null; }
    if (!events) { try { events = readEvents(dataDir, 5000); } catch { return null; } }
  }
  const exec = (e) => /execute/.test(String(e?.pipeline ?? ""));
  let start = -1;
  for (let i = events.length - 1; i >= 0; i--) if (/^pipeline_tick_/.test(String(events[i].type)) && exec(events[i]) && String(events[i].stage ?? "") === "wave_1_dispatch") { start = i; break; }
  if (start < 0) return null; // the builders never started: nothing was built on
  const yes = (v) => v === true || v === "true";
  const list = (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);
  const subjects = (e) => { const s = list(e.subject); return s.length ? s : [""]; };
  const st = new Map();
  const of = (s) => { if (!st.has(s)) st.set(s, { inFlight: false, open: false, sure: false, ever: false, quick: null, at: -1 }); return st.get(s); };
  const close = (g) => { g.open = false; g.sure = false; g.quick = null; };
  let lastTick = -1;
  events.slice(start + 1).forEach((e, i) => {
    const t = String(e?.type ?? "");
    if (/^pipeline_tick_/.test(t) && exec(e)) lastTick = i;
    else if (t === "pipeline_terminal" && exec(e)) {
      // A park that was taken used what allowed it, and only that: the consult about another step is still that step's.
      const outcome = String(e.outcome ?? "");
      if (outcome === "noop") return;
      if (outcome !== "escalated") { st.clear(); return; }
      if (PARK_RULE_REASONS.has(String(e.reason ?? "")) || /^hard_ceiling_stage_/.test(String(e.reason ?? ""))) return; // a rule stop used no consult
      const parked = list(e.subject);
      if (parked.length) { for (const s of parked) if (st.has(s)) close(st.get(s)); }
      else for (const g of st.values()) close(g);
    }
    else if (t === "escalation_consult_dispatched") for (const s of subjects(e)) { const g = of(s); g.inFlight = true; g.ever = true; g.open = false; g.sure = false; } // a new consult replaces the old answer
    else if (t === "task_dispatch_returned" && String(e.status ?? "") === "complete") { for (const s of list(e.task ?? e.task_id)) if (st.has(s)) { const g = st.get(s); close(g); g.inFlight = false; g.ever = false; } } // the step was built: what was open about it is over
    else if (t === "escalation_consult_returned") { for (const s of subjects(e)) { const g = of(s); if (g.inFlight) { g.inFlight = false; g.open = true; g.sure = String(e.confidence ?? "").trim().toLowerCase() !== "low"; g.at = i; } } }
    else if (t === "escalation_consult_failed") { for (const s of subjects(e)) { const g = of(s); if (g.ever || g.quick?.decided) { g.inFlight = false; g.open = true; g.sure = false; g.at = i; } } }
    else if (t === "quick_decision") for (const s of subjects(e)) { const g = of(s); if (yes(e.decided)) { g.open = false; g.sure = false; } g.quick = { decided: yes(e.decided), choice: String(e.choice ?? ""), at: i }; }
    else if (t === "story_decided") { for (const s of list(e.findings)) if (st.has(s)) close(st.get(s)); }
    else if (t === "execute_decision") {
      const src = String(e.source ?? "");
      if (src === "parked") return;
      // The review's own lines (a decided choice, a disposition) are about a finding, never about the story's or a step's consult.
      // Only the lines the review CLI writes itself: about a story, or a finding closed with no change.
      if (String(e.stage ?? "") === "story_review" && subjects(e).every((s) => isStoryId(s) || s === "story_review_no_change")) return;
      const mine = subjects(e).filter((s) => st.has(s)).map((s) => st.get(s));
      // A consult's decision logged with no subject the consult had: it is the latest sure consult's.
      if (!mine.length && src === "consult") { const g = [...st.values()].filter((x) => x.open && x.sure).sort((a, b) => b.at - a.at)[0]; if (g) mine.push(g); }
      for (const g of mine) {
        if (src === "quick" && g.quick?.decided) continue; // the quick decision's own record
        if (g.open && !g.sure) continue; // a low consult settled nothing: no later line about the subject (its own record, a disposition) takes away the park it allows
        close(g);
      }
    }
  });
  const namedList = list(subject);
  const named = namedList.join(",");
  // A choice a review found is never parked, so the consult about one opens no park. A defect finding is parked like a step.
  const choiceIds = reviewChoiceIds(dataDir);
  const isChoice = (s) => choiceIds.has(s);
  const namedChoices = namedList.filter(isChoice);
  if (namedChoices.length) return `cursor escalate: ${namedChoices.join(", ")} ${namedChoices.length === 1 ? "is a choice" : "are choices"} the story does not make, and a choice is never parked: record it with \`shipyard-data story-review decide\` (\`--provisional\` keeps what is built and shows it to the owner at the review). Nothing was changed.`;
  const mineNow = [...st.entries()].filter(([s]) => !isChoice(s) && (!namedList.length || namedList.includes(s))).map(([, g]) => g);
  const fresh = (at) => named || at > lastTick;
  if (mineNow.some((g) => g.open && fresh(g.at))) return null;
  let esc = { enabled: true, cap: 6 }, quickOn = true;
  try { esc = readEscalation(dataDir); quickOn = readQuickDecisions(dataDir); } catch { /* defaults */ }
  const possible = esc.enabled && events.filter((e) => e?.type === "escalation_consult_dispatched").length < esc.cap;
  const out = mineNow.some((g) => g.inFlight);
  const quick = mineNow.map((g) => g.quick).filter((q) => q && fresh(q.at)).sort((a, b) => b.at - a.at)[0] ?? null;
  if (!possible && !out && (!quickOn || (quick && !quick.decided))) return null;
  const id = named || "<id>";
  const next = out
    ? "a consult is out and has not come back: wait for it; what it recommends is the decision, and when it says to park or comes back low, this park is accepted"
    : quick?.decided
      ? `the quick decision already chose "${quick.choice}": apply it. When it cannot be applied, record that (\`shipyard-data events emit escalation_consult_failed pipeline=ship-execute subject=${id} reason=recommendation_failed\`) and this park is accepted`
      : possible
        ? `run the think-tier consult (escalating-to-thinker) on it, with the story's text in its brief and subject=${id} on its events; what it recommends is the decision, and when it says to park, comes back low, or its recommendation fails, this park is accepted`
        : `no consult can run (off, or the sprint's consults are used up): try \`shipyard-data decide --story <S###> --subject ${id} --question … --option … --option …\`; when it cannot decide, this park is accepted`;
  return `cursor escalate: this unattended build would stop for the owner (${why}) and the decision ladder has not run for ${named ? named : "it since the last stage change"}. Parking is the ladder's last step: ${next}.${named ? "" : " Name what is parked (`subject=<the step, story or finding id>`), so the record of that id counts whenever it was made."} A choice a review found is never parked: \`shipyard-data story-review decide\` records it (\`--provisional\` keeps what is built). A tidy step a builder could not build waits for nothing. Nothing was changed.`;
}

export function cursorEscalate(dataDir, pipelineArg, rest, { now = new Date() } = {}) {
  const pipeline = canonicalPipeline(pipelineArg);
  if (!pipeline) usageFail(`cursor escalate: unknown pipeline "${pipelineArg}" — expected execute|review`);
  const { fields, note } = parseArgs(rest);
  const reason = fields.reason;
  if (!reason) usageFail("cursor escalate: reason=<short> is required");

  const prior = readCursor(dataDir, pipeline);
  const held = parkNeedsLadder(dataDir, pipeline, prior, reason, null, fields.subject ?? "");
  if (held) {
    try { logEvent(dataDir, "park_refused", { pipeline, stage: prior?.fm?.stage ?? "", reason, ...(fields.subject ? { subject: fields.subject } : {}) }); } catch { /* best-effort */ }
    process.stderr.write(`${held}\n`);
    process.exit(3);
  }
  const merged = {
    ...(prior?.fm ?? {}),
    pipeline,
    stage: prior?.fm?.stage ?? "preflight",
    status: "escalated",
    terminal: true,
    last_advance_at: now.toISOString(),
    next_action: fields.next_action ?? `Escalated: ${reason}`,
  };
  // Nothing was in flight (4.0): a single task that outgrew its lane escalates
  // before any stage was advanced. Writing an escalated cursor then leaves a
  // marker with nothing to resume, in the folder the sprint's own run reads:
  // seen live, a sprint could not start until someone ran `cursor resume`
  // for a task that had already gone back to discussion. The event and the
  // lock release below are the whole record.
  if (!prior) {
    logEvent(dataDir, "pipeline_terminal", { pipeline, sprint: fields.sprint || "none", outcome: "escalated", reason });
    clearExecutionLock(dataDir, pipeline);
    process.stdout.write(`cursor: escalated (${reason}); nothing was in flight, so no cursor is left behind. Next: ${merged.next_action}\n`);
    process.stdout.write("▶ CYCLE COMPLETE — pipeline terminal (escalated). /goal should stop.\n");
    return;
  }
  // status: escalated bypasses the evidence gate by design — it is not a
  // claim of success (mirrors the hook-era classify()).
  const content = renderCursor(merged, prior?.pending ?? [], note ?? prior?.body ?? "");
  writeCursorFile(dataDir, pipeline, content);
  logEvent(dataDir, "pipeline_terminal", {
    pipeline,
    sprint: sprintIdOf(merged, prior),
    outcome: "escalated",
    reason,
    ...(fields.subject ? { subject: fields.subject } : {}),
  });
  try {
    writeProgress(dataDir);
  } catch { /* best-effort */ }
  clearExecutionLock(dataDir, pipeline);
  process.stdout.write(`cursor: escalated at stage ${merged.stage} (${reason}). Resume later with \`shipyard-data cursor resume\` once the cause is fixed.\n`);
  process.stdout.write("▶ CYCLE COMPLETE — pipeline terminal (escalated). /goal should stop.\n");
}

/** ---- noop ---------------------------------------------------------- */

export function cursorNoop(dataDir, pipelineArg, rest) {
  const pipeline = canonicalPipeline(pipelineArg);
  if (!pipeline) usageFail(`cursor noop: unknown pipeline "${pipelineArg}" — expected execute|review`);
  const { fields } = parseArgs(rest);

  const prior = readCursor(dataDir, pipeline);
  const sprint = fields.sprint || prior?.fm?.sprint || "unknown";
  const alias = pipeline === "ship-execute" ? "execute" : "review";
  const skillName = pipeline === "ship-execute" ? "ship-execute" : "ship-review";

  // PAUSED and ESCALATED are "awaiting the user" — the sprint is NOT
  // complete, and a goal driver must not resume it (resume is an explicit
  // user decision via `cursor resume`). These noops still get accounting:
  // emit a noop with an awaiting_user reason FIRST, then run repeat
  // detection so a misbehaving driver is visible.
  const priorStatus = (prior?.fm?.status || "").toLowerCase();
  const awaitingUser =
    prior && (priorStatus === "escalated" || priorStatus === "paused");

  const reason =
    fields.reason ||
    (awaitingUser
      ? `awaiting_user_${priorStatus}`
      : prior && String(prior.fm.terminal).toLowerCase() === "true"
        ? "cursor_already_terminal"
        : pipeline === "ship-review"
          ? "sprint_already_archived"
          : "sprint_already_complete");

  // Emit FIRST, unconditionally — a silent no-op makes stale driver
  // behavior invisible in the audit log.
  logEvent(dataDir, "pipeline_terminal", { pipeline, sprint, outcome: "noop", reason });
  clearExecutionLock(dataDir, pipeline);

  // Repeat-leak detection over the tail (the event just emitted included).
  // Same-reason-class scoping so post-archive noops from a different dead
  // cycle don't aggregate with this one.
  const events = readEvents(dataDir, 500);
  const noops = events.filter(
    (ev) =>
      ev.type === "pipeline_terminal" &&
      ev.pipeline === pipeline &&
      ev.outcome === "noop" &&
      (ev.sprint || "unknown") === sprint &&
      (ev.reason || "") === reason,
  ).length;

  if (noops >= 2) {
    logEvent(dataDir, "pipeline_repeated_noop_detected", { pipeline, sprint, noop_count: noops });
    const tail = awaitingUser
      ? `The sprint is ${priorStatus.toUpperCase()} awaiting the user — /goal cannot resume it. The user resumes with \`shipyard-data cursor resume ${alias}\` when ready.`
      : "There is no further work — /goal should stop now.";
    process.stdout.write(
      `⛔ REPEATED NOOP — /shipyard:${skillName} is still being invoked against a ${awaitingUser ? priorStatus : "already-complete"} sprint (${noops} no-op calls). ${tail}\n`,
    );
    return;
  }

  if (awaitingUser) {
    process.stdout.write(
      `cursor: the ${pipeline} pipeline is ${priorStatus.toUpperCase()} at stage ${prior.fm.stage} — the sprint is NOT complete.\n` +
        `${priorStatus === "paused" ? `Pause note: ${String(prior.body || "").slice(0, 200)}\n` : ""}` +
        `Resume (a user decision, never a wakeup's) with: shipyard-data cursor resume ${alias}\n` +
        `▶ CYCLE COMPLETE — pipeline ${priorStatus} awaiting user. /goal should stop.\n`,
    );
    return;
  }
  process.stdout.write(
    `▶ CYCLE COMPLETE — sprint already complete${pipeline === "ship-review" ? " and archived" : ""}. /goal should stop.\n`,
  );
}

/** ---- dispatcher ---------------------------------------------------- */

export function cursorCmd(dataDir, args) {
  const sub = args[0];
  const rest = args.slice(1);
  switch (sub) {
    case "advance":
      cursorAdvance(dataDir, rest[0], rest[1], rest.slice(2));
      break;
    case "set":
      cursorSet(dataDir, rest[0], rest.slice(1));
      break;
    case "resume":
      cursorResume(dataDir, rest[0], rest.slice(1));
      break;
    case "pause":
      cursorPause(dataDir, rest[0], rest.slice(1));
      break;
    case "escalate":
      cursorEscalate(dataDir, rest[0], rest.slice(1));
      break;
    case "noop":
      cursorNoop(dataDir, rest[0], rest.slice(1));
      break;
    default:
      usageFail(
        `shipyard-data cursor: unknown subcommand "${sub ?? ""}".\n` +
          `  Usage:\n` +
          `    cursor advance <execute|review> <stage> [k=v ...] [--note "..."] [--force]\n` +
          `    cursor set <execute|review> k=v [...] [--note "..."]      (field-only, no transition)\n` +
          `    cursor resume <execute|review>                            (escalated/paused → in_progress)\n` +
          `    cursor pause <execute|review> --note "..."\n` +
          `    cursor escalate <execute|review> reason=<short> [--note "..."]\n` +
          `    cursor noop <execute|review> [sprint=<id>] [reason=<r>]\n`,
      );
  }
}
