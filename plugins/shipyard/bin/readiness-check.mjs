/**
 * readiness-check — deterministic start-of-sprint readiness predicate for
 * /ship-execute's `readiness` stage, plus a path classifier for the
 * wave-boundary "unexpected files" check.
 *
 * WHY THIS IS A CLI AND NOT SKILL PROSE
 *
 * /ship-execute's shell runs on Sonnet under an explicit zero-thinking
 * doctrine (ship-execute/SKILL.md Operating Principles): it executes a
 * checklist and escalates every judgment call. But its readiness stage used
 * to hand that shell four raw conditions and ask it to decide whether each
 * warranted interrupting the user — which is judgment, and which produced
 * an interrupt on nearly every sprint start, including cases with exactly
 * one sensible answer (a leftover `shipyard/wt-*` checkout offered a single
 * option: switch).
 *
 * The fix follows the same absorption pattern as cursor-cli and
 * verify-wave-integrated: compute the decision deterministically here and
 * hand the shell a verdict it can act on without reasoning. `must_ask` is
 * the whole interface — false means proceed and inform, true means the
 * combination is genuinely ambiguous and `ask_reasons` says why.
 *
 * WHAT IS DELIBERATELY *NOT* DERIVED HERE
 *
 * A failing baseline test suite stays a user question. The tempting
 * derivation — "do the failing tests overlap the paths this sprint touches?"
 * — is not computable: task files carry no `paths:` field (see
 * project-files/templates/task.md), and inventing one would mean a
 * plan-time guess at which files a task will touch. Whether a red baseline
 * is tolerable is a judgment about the user's own repo, which is exactly
 * what AskUserQuestion is for. Baseline state is reported here as a
 * pass-through input, never adjudicated.
 *
 * Exit codes: 0 always (this is a predicate, not a gate). Callers branch on
 * the JSON, so a non-zero exit would be indistinguishable from a git failure.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { writeReadinessCommit } from "./readiness-commit.mjs";
import { resolveIsolationValue } from "./config-read.mjs";
import { planTouches } from "./plan-score.mjs";
import { covers, spellings } from "./step-touched.mjs";

/** Run git, returning trimmed stdout, or null when the command fails. */
function git(projectRoot, args) {
  try {
    return execFileSync("git", args, {
      cwd: projectRoot,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
}

/** Generated-but-tracked files whose churn is routine, not a source change. */
const GENERATED_BASENAMES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "Cargo.lock",
  "go.sum",
  "Gemfile.lock",
  "poetry.lock",
  "composer.lock",
  "gradle.lockfile",
  "uv.lock",
]);

const JUNK_BASENAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

const BUILD_DIR_RE = /(^|\/)(dist|build|out|target|node_modules|\.next|\.nuxt|__pycache__|\.gradle)(\/|$)/;

/**
 * Bucket paths into ignored / generated / source. `artifact_only` is true
 * when nothing in the list is a source file — the signal that a caller can
 * clean or commit without asking.
 */
/** Paths Shipyard writes into the user's project and may commit on its own. */
export const SHIPYARD_OWNED_PATHS = new Set(["CHANGELOG.md", ".claude/settings.json", ".claude/settings.local.json"]);

export function classifyPaths(projectRoot, paths, dataDir = null) {
  const ignored = [];
  const generated = [];
  const source = [];
  const left = [];
  // The owner's untracked files readiness left as they are: not churn, not a question.
  const leftSet = dataDir ? readLeftUntracked(dataDir) : new Set();
  for (const p of paths) {
    const base = p.split("/").pop();
    if (leftSet.has(p)) {
      left.push(p);
    } else if (git(projectRoot, ["check-ignore", "-q", "--", p]) !== null) {
      ignored.push(p);
    } else if (JUNK_BASENAMES.has(base) || BUILD_DIR_RE.test(p)) {
      ignored.push(p);
    } else if (GENERATED_BASENAMES.has(base)) {
      generated.push(p);
    } else {
      source.push(p);
    }
  }
  return { ignored, generated, source, left, artifact_only: source.length === 0 };
}

/** Parse `git status --porcelain` into tracked/untracked path lists. */
function readDirty(projectRoot) {
  // Not git(): its trim() ate the first line's leading status column, so
  // " M a.txt" was read as the path ".txt".
  const out = spawnGit(projectRoot, ["-c", "core.quotePath=false", "status", "--porcelain"]);
  const tracked = [];
  const untracked = [];
  // A failed `git status` is never a clean tree (review 411): readiness asks.
  if (out === null) return { tracked, untracked, paths: [], clean: false, unreadable: true };
  if (!out) return { tracked, untracked, paths: [], clean: true };
  for (const line of out.split("\n")) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2);
    // Porcelain v1 renames render as `R  old -> new`; the new path is what matters.
    const raw = line.slice(3);
    const path = raw.includes(" -> ") ? raw.split(" -> ").pop() : raw;
    const clean = path.replace(/^"|"$/g, "");
    (code === "??" ? untracked : tracked).push(clean);
  }
  return { tracked, untracked, paths: [...tracked, ...untracked], clean: false };
}

/** Untracked, not ignored files of the whole repository, one per line (never a bare folder), repository-relative. */
function untrackedFiles(projectRoot) {
  // -z: a name with non-ASCII letters is printed as it is, not C-quoted.
  // null when git fails: the caller then asks, as before (the safe side).
  const out = spawnGit(projectRoot, ["ls-files", "-z", "--others", "--exclude-standard", "--full-name", "--", ":/"]);
  return out === null ? null : out.split("\0").filter(Boolean);
}

/**
 * Which steps of the running plan name this file in `touches:`?
 * Returns null when the plan cannot say: no plan, no step, or a step that
 * declares no `touches:` (its builder may write anywhere). Null is the safe
 * side: the caller asks, as before.
 */
export function planClaims(dataDir, projectRoot) {
  let plan;
  try { plan = planTouches(dataDir); } catch { return null; }
  if (!plan || !plan.size) return null;
  for (const s of plan.values()) if (!s.declared || !s.touches.length) return null;
  const prefix = git(projectRoot, ["rev-parse", "--show-prefix"]) ?? "";
  return (file) => {
    const names = spellings(file, prefix);
    return [...plan].filter(([, s]) => s.touches.some((t) => names.some((n) => covers(t, n)))).map(([id]) => id);
  };
}

export const LEFT_BASENAME = ".readiness-left.json";

/** The untracked files the last readiness left as they are (the owner's, not builder residue). */
export function readLeftUntracked(dataDir) {
  try {
    const o = JSON.parse(readFileSync(join(dataDir, LEFT_BASENAME), "utf8"));
    return new Set(Array.isArray(o?.paths) ? o.paths.filter((x) => typeof x === "string") : []);
  } catch { return new Set(); }
}

/** The event that records which isolation a run resolved (review 412 #6). */
export const ISOLATION_EVENT = "isolation_resolved";

/** The left list and the run's isolation record, one CLI-written file (review 413 #4); null when missing or unreadable. */
export function readLeftRecord(dataDir) {
  try {
    const o = JSON.parse(readFileSync(join(dataDir, LEFT_BASENAME), "utf8"));
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch { return null; }
}

/**
 * Record the isolation this run resolved: by readiness, by `resolve-isolation`
 * (which the wave calls with the run's `--isolation` flag), by `queue enqueue`
 * and by the cursor's wave 1 edge. Logged as an event and written into the
 * same file as the left list (`isolation`, `flag`, `resolved_at`, `by`), which
 * is what `check-dirty-tree` reads (review 413 #4: a record kept only in the
 * event log fell out of its tail in a long sprint). Only into a data folder
 * with a sprint; never creates one. Best effort.
 */
export function noteIsolation(dataDir, isolation, { flag = null, by, paths } = {}) {
  try {
    if (!dataDir || (isolation !== "worktree" && isolation !== "none")) return;
    if (!existsSync(join(dataDir, "sprints", "current"))) return;
    const now = new Date().toISOString();
    const old = readLeftRecord(dataDir) ?? {};
    const rec = {
      ...old,
      isolation,
      flag: flag != null && flag !== "" ? String(flag) : null,
      resolved_at: now,
      by: String(by ?? ""),
      ...(paths !== undefined ? { at: now, made_for: isolation, paths } : {}),
    };
    if (!Array.isArray(rec.paths)) rec.paths = [];
    atomicWrite(join(dataDir, LEFT_BASENAME), JSON.stringify(rec) + "\n");
    logEvent(dataDir, ISOLATION_EVENT, { isolation, ...(flag != null ? { flag: String(flag) } : {}), by });
  } catch { /* no record: check-dirty-tree then hides nothing */ }
}

/** When the execution lock was taken (its `started`), or null when there is no readable lock. */
function executionLockStarted(dataDir) {
  try {
    const o = JSON.parse(readFileSync(join(dataDir, ".active-execution.json"), "utf8"));
    const t = Date.parse(String(o?.started ?? ""));
    return o?.cleared ? null : Number.isFinite(t) ? t : null;
  } catch { return null; }
}

/**
 * The run's record when it was made since the execution lock was taken (or any
 * record, when no lock can be read), else null. Read from the file only.
 */
export function runIsolationRecord(dataDir) {
  const o = readLeftRecord(dataDir);
  if (!o || (o.isolation !== "worktree" && o.isolation !== "none")) return null;
  const started = executionLockStarted(dataDir);
  if (started === null) return o;
  const at = Date.parse(String(o.resolved_at ?? ""));
  return Number.isFinite(at) && at >= started ? o : null;
}

/**
 * The run's own word on isolation since the execution lock was taken: a record made by `resolve-isolation`
 * or `queue enqueue`, or any record that carries the person's flag. A record readiness made from the config
 * alone is not it (review 413 #11). null otherwise.
 */
export function runOwnIsolation(dataDir) {
  const o = runIsolationRecord(dataDir);
  if (!o) return null;
  return o.by === "resolve-isolation" || o.by === "queue" || (o.flag != null && o.flag !== "") ? o : null;
}

/** The isolation the run last recorded ("worktree" | "none"), or null when there is no record. */
export function lastIsolation(dataDir) {
  const o = readLeftRecord(dataDir);
  return o?.isolation === "worktree" ? "worktree" : o?.isolation === "none" ? "none" : null;
}

/**
 * The `--isolation` flag this run gave `resolve-isolation`, when readiness was not given it: the record's flag
 * when it was made since the execution lock was taken. null otherwise (readiness then resolves from config, as before).
 */
export function runIsolationFlag(dataDir) {
  const o = runIsolationRecord(dataDir);
  return o && o.flag != null && o.flag !== "" ? String(o.flag) : null;
}

/**
 * Does the left list apply? Only while builders work in worktrees: readiness made the list for a worktree run
 * (`made_for`) and the run's current isolation is still worktree. An old list without the fields, no record, or a
 * later `none` (the wave resolved in place): nothing is hidden. One file, no event-log window.
 */
function leftApplies(dataDir) {
  const o = readLeftRecord(dataDir);
  return Boolean(o) && (o.made_for ?? o.isolation) === "worktree" && o.isolation === "worktree";
}

/**
 * `git status --porcelain -uall` lines minus the untracked files readiness
 * left as they are, while the run builds in worktrees. What is left is
 * residue a builder made. null when git cannot say (a failure, or output past
 * the buffer): never read as clean.
 */
export function dirtyTreeLines(projectRoot, dataDir) {
  const status = spawnGit(projectRoot, ["-c", "core.quotePath=false", "status", "--porcelain", "-uall"]);
  if (status === null) return null;
  const left = dataDir && leftApplies(dataDir) ? readLeftUntracked(dataDir) : new Set();
  return status.split("\n").filter((l) => l.trim() && !(l.startsWith("?? ") && left.has(l.slice(3).replace(/^"|"$/g, ""))));
}

/** Like git(), without trimming the leading status columns of the first line. */
function spawnGit(projectRoot, args) {
  try {
    // -uall lists every untracked file: a generated folder of 20k files passed the 1 MiB default.
    return execFileSync("git", args, { cwd: projectRoot, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
  } catch { return null; }
}

/** What readiness prints for the files it left: one line each, at most five, then a count. */
export function leftLines(paths, max = 5) {
  const lines = paths.slice(0, max).map((p) => `left as it is: ${p}`);
  if (paths.length > max) lines.push(`left as it is: ${paths.length - max} more untracked file(s) no step touches`);
  return lines;
}

/** Read SPRINT.md's `branch:` frontmatter value, or null. */
function sprintBranch(dataDir) {
  const p = join(dataDir, "sprints", "current", "SPRINT.md");
  if (!existsSync(p)) return null;
  const m = readFileSync(p, "utf8").match(/^branch:\s*(.+)$/m);
  if (!m) return null;
  return m[1].trim().replace(/^["']|["']$/g, "") || null;
}

/** SPRINT.md's `execution_mode:`, or "" when there is none or it cannot be read. */
function sprintMode(dataDir) {
  try {
    const m = readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8").match(/^execution_mode:\s*(\S+)/m);
    return m ? m[1].replace(/^["']|["']$/g, "") : "";
  } catch { return ""; }
}

/** The shapes that give every builder its own worktree; anything else (solo, none, unreadable) builds in place. */
const ISOLATED_MODES = new Set(["task", "track", "subagent", "team"]);

/**
 * Do builders work in worktrees this run? Only then can an untracked file be left: a builder starts from a
 * commit and never sees it. In place, the builder commits in the owner's tree and could take the file into a
 * step's commit, so readiness asks (review 411). Isolation comes from the one resolver (`resolve-isolation`).
 */
export function buildsIsolated(dataDir, isolationFlag = null, modeFlag = null) {
  let iso = null;
  try { iso = resolveIsolationValue(dataDir, isolationFlag); } catch { iso = null; }
  return iso === "worktree" && ISOLATED_MODES.has(modeFlag ?? sprintMode(dataDir));
}

/**
 * The readiness verdict.
 *
 * The decision table, and why each row lands where it does:
 *
 *   tree clean + branch matches          -> proceed (nothing to decide)
 *   on shipyard/wt-* + switch is safe    -> proceed, switch  (only one sane
 *                                           answer; a wt-* branch is never a
 *                                           valid base for a new sprint)
 *   branch mismatch + tree clean + target
 *     exists                             -> proceed, switch  (SPRINT.md IS the
 *                                           record of the sprint's branch, and
 *                                           switching a clean tree is a
 *                                           two-way door)
 *   tree dirty + branch matches          -> proceed, wip commit (uncommitted
 *                                           work is invisible to worktree
 *                                           agents no matter what it contains;
 *                                           `git reset --soft HEAD~1` undoes it)
 *   tree dirty + branch mismatch         -> ASK (committing lands the wip on
 *                                           the wrong branch, so the two safe
 *                                           actions conflict — genuinely
 *                                           ambiguous)
 *   target branch missing                -> ASK (nothing to switch to)
 *   baseline failing                     -> ASK (never derived; see header)
 */
export function readinessCheck(projectRoot, dataDir, opts = {}) {
  const currentBranch = git(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? "HEAD";
  const targetBranch = opts.targetBranch ?? sprintBranch(dataDir);
  const dirty = readDirty(projectRoot);
  const onWtBranch = /^shipyard\/wt-/.test(currentBranch);
  const branchMatches = targetBranch != null && currentBranch === targetBranch;
  const targetExists =
    targetBranch != null &&
    git(projectRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${targetBranch}`]) !== null;
  const needsSwitch = targetBranch != null && !branchMatches;

  const dirtyClass = dirty.clean ? null : classifyPaths(projectRoot, dirty.paths);

  const actions = [];
  const askReasons = [];
  if (dirty.unreadable) {
    askReasons.push({
      code: "tree_unreadable",
      detail: "git status failed, so nothing is known about uncommitted work in this tree. Run `git status` to see why, fix it, and run readiness again.",
    });
  }

  if (needsSwitch) {
    if (!targetExists) {
      askReasons.push({
        code: "target_branch_missing",
        detail: `SPRINT.md names branch "${targetBranch}" but no such local branch exists.`,
      });
    } else if (!dirty.clean) {
      askReasons.push({
        code: "dirty_and_branch_mismatch",
        detail:
          `Working tree has ${dirty.paths.length} uncommitted path(s) and HEAD is "${currentBranch}", ` +
          `not SPRINT.md's "${targetBranch}". Committing would land the work on the wrong branch; ` +
          `switching would carry it across. Both safe actions conflict.`,
      });
    } else {
      actions.push({
        code: "switch_branch",
        detail: `Switch ${currentBranch} -> ${targetBranch}` + (onWtBranch ? " (leftover worktree branch)" : ""),
        command: `git checkout ${targetBranch}`,
      });
    }
  }

  // An untracked file outside every step's `touches:` is the owner's and no
  // builder will write it: it is left as it is and named in one line. Asking
  // about it had one obvious answer and stopped an unattended build (seen
  // live). A tracked change still stops (Shipyard cannot attribute it), and so
  // does an untracked file a step names (a builder's merge would collide).
  // A hotfix has its own target branch and is not judged by the sprint plan.
  // In place (isolation none, or a solo sprint) every untracked file is asked
  // about as before: the builder commits in this tree.
  const untrackedOutsidePlan = [];
  if (!dirty.clean && !dirty.unreadable && !askReasons.some((r) => r.code === "dirty_and_branch_mismatch")) {
    // Only residue Shipyard itself writes into the project (the changelog the
    // release step prepends, settings it ensured) is committed without asking.
    // `git add -A` on a user's dirty tree swept untracked files into a
    // 'wip: pre-sprint' commit in their history — seen live on 2026-11-13.
    const owned = dirty.paths.filter((p) => SHIPYARD_OWNED_PATHS.has(p));
    const listed = opts.targetBranch == null && buildsIsolated(dataDir, opts.isolation ?? null, opts.mode ?? null) ? untrackedFiles(projectRoot) : null;
    const claims = listed ? planClaims(dataDir, projectRoot) : null;
    const foreign = dirty.tracked.filter((p) => !SHIPYARD_OWNED_PATHS.has(p));
    const inPlan = [];
    const untracked = claims ? listed : dirty.untracked;
    for (const p of untracked) {
      if (SHIPYARD_OWNED_PATHS.has(p)) continue;
      const by = claims ? claims(p) : null;
      if (!claims) foreign.push(p);
      else if (by.length) { foreign.push(p); inPlan.push(`${p} (${by.join(", ")})`); }
      else untrackedOutsidePlan.push(p);
    }
    if (foreign.length === 0 && owned.length) {
      actions.push({
        code: "commit_dirty",
        detail:
          `Commit ${owned.length} Shipyard-written path(s) (${owned.join(", ")}) as 'chore(shipyard): pre-sprint residue' — ` +
          `worktree agents start from the last commit. Undo: git reset --soft HEAD~1`,
        command: `git add -- ${owned.map((p) => `'${p}'`).join(" ")} && git commit -m 'chore(shipyard): pre-sprint residue'`,
        paths: owned,
      });
    } else if (foreign.length) {
      askReasons.push({
        code: "dirty_tree",
        detail:
          `Working tree has ${foreign.length} uncommitted path(s) that are yours (${foreign.slice(0, 5).join(", ")}${foreign.length > 5 ? ", …" : ""}). ` +
          (inPlan.length ? `Untracked files a step will write: ${inPlan.slice(0, 5).join("; ")}. ` : "") +
          `Builders start from the last commit, so this work would not reach them. Commit it yourself, stash it, or say continue to build without it — Shipyard never commits your files for you.`,
      });
    }
  }

  if (opts.baselineFailing) {
    askReasons.push({
      code: "baseline_failing",
      detail:
        "Baseline tests are failing. Whether a red baseline is tolerable is a judgment about this repo " +
        "(known-flaky vs real regression) and is never derived — see readiness-check.mjs header.",
    });
  }

  return {
    current_branch: currentBranch,
    target_branch: targetBranch,
    on_wt_branch: onWtBranch,
    branch_matches: branchMatches,
    target_branch_exists: targetExists,
    tree_clean: dirty.clean,
    dirty: dirty.clean
      ? null
      : {
          tracked: dirty.tracked.length,
          untracked: dirty.untracked.length,
          paths: dirty.paths,
          artifact_only: dirtyClass.artifact_only,
        },
    untracked_outside_plan: untrackedOutsidePlan,
    left_lines: leftLines(untrackedOutsidePlan),
    actions,
    must_ask: askReasons.length > 0,
    ask_reasons: askReasons,
  };
}

/**
 * `shipyard-data readiness-check [--target-branch <b>] [--baseline-failing] [--isolation <true|false>] [--mode <solo|task|track>]`
 * `shipyard-data readiness-check --classify <path> [<path> ...]`
 *
 * Always prints one JSON line and exits 0.
 */
export function readinessCheckCmd(projectRoot, dataDir, argv) {
  const classifyIdx = argv.indexOf("--classify");
  if (classifyIdx !== -1) {
    const paths = argv.slice(classifyIdx + 1).filter((a) => !a.startsWith("--"));
    process.stdout.write(JSON.stringify(classifyPaths(projectRoot, paths, dataDir)) + "\n");
    return;
  }
  const tbIdx = argv.indexOf("--target-branch");
  const isoIdx = argv.indexOf("--isolation");
  const isolationFlag = isoIdx !== -1 ? argv[isoIdx + 1] ?? "" : null;
  if (isolationFlag !== null && resolveIsolationValue(dataDir, isolationFlag) === null) {
    process.stderr.write(`shipyard-data readiness-check: --isolation "${isolationFlag}" is not true|false|worktree|none|on|off. Pass the same value as /ship-execute --isolation, or leave it out.\n`);
    process.exit(2);
  }
  const modeIdx = argv.indexOf("--mode");
  const mode = modeIdx !== -1 ? String(argv[modeIdx + 1] ?? "").toLowerCase() : null;
  if (mode !== null && !["solo", ...ISOLATED_MODES].includes(mode)) {
    process.stderr.write(`shipyard-data readiness-check: --mode "${mode}" is not solo|task|track. Pass the same value as /ship-execute --mode, or leave it out.\n`);
    process.exit(2);
  }
  // The run's own flag when it was not passed here: what `resolve-isolation --flag` recorded since the execution
  // lock was taken (review 412 #6). An unreadable record is the config's answer, as before.
  let isolation = isolationFlag;
  if (isolation === null) { try { isolation = runIsolationFlag(dataDir); } catch { isolation = null; } }
  if (isolation !== null && resolveIsolationValue(dataDir, isolation) === null) isolation = null;
  const result = readinessCheck(projectRoot, dataDir, {
    isolation,
    mode,
    targetBranch: tbIdx !== -1 ? argv[tbIdx + 1] : undefined,
    baselineFailing: argv.includes("--baseline-failing"),
  });
  // Remember what was left as it is, so the in-place clean-tree check
  // (shipyard-context check-dirty-tree) does not take the owner's file for
  // builder residue and commit it. Only a sprint readiness writes it.
  if (tbIdx === -1) {
    try {
      let iso = null;
      try { iso = resolveIsolationValue(dataDir, isolation); } catch { iso = null; }
      // The list carries the isolation it was made for; check-dirty-tree applies it only while that still holds.
      if (iso === "worktree" || iso === "none") noteIsolation(dataDir, iso, { flag: isolation, by: "readiness", paths: result.untracked_outside_plan });
      else atomicWrite(join(dataDir, LEFT_BASENAME), JSON.stringify({ at: new Date().toISOString(), isolation: null, paths: result.untracked_outside_plan }) + "\n");
      if (result.untracked_outside_plan.length) logEvent(dataDir, "readiness_untracked_left", { count: result.untracked_outside_plan.length, first: result.untracked_outside_plan[0] });
    } catch { /* a record that cannot be written leaves the file reported: the safe side */ }
  }
  // The hands-off hook lets the session run this printed command, and no other commit
  // of the session's own, while the repository has commits (readiness-commit.mjs).
  const commit = result.actions?.find((a) => a.code === "commit_dirty");
  if (commit) {
    try { writeReadinessCommit(dataDir, commit); } catch { /* no record: the hook refuses the commit, the safe side */ }
  }
  process.stdout.write(JSON.stringify(result) + "\n");
}
