/**
 * `shipyard-data deliver …` (4.1): one branch per story at the end of a sprint.
 *
 * Why: several tracker stories built in one sprint came out as one line of
 * commits, and the customer reviews one story at a time. So the sprint's
 * commits are sorted back into stories and cut as a stack of branches, one per
 * story, each on top of the one before it.
 *
 * History inside a sprint is linear (builders are rebased and fast-forwarded),
 * so the anchors recorded during the build are shas from BEFORE the rebase and
 * name nothing on the final line. A commit is tied to a story only by the step
 * id in its subject (`P012: ...`), through the step's `story:` field.
 *
 *   deliver allow --mode off|branches|pr --answer "<the owner's words>" [--prefix <p>] [--max-rounds <n>]
 *   deliver plan [--base <ref>] [--head <ref>] [--onto <branch>] [--together|--split|--as-is] [--json]
 *   deliver cut [--dry-run]
 *   deliver record <unit> --pr <url> --state open|ci_failed|changes_requested|ready|merged [--note "..."]
 *   deliver pushed <unit...|all>
 *   deliver park <unit|all> --answer "<the owner's words>"
 *   deliver status [--json]
 *   deliver next
 *
 * A fix for a failed check or a review comment is made on the sprint's working
 * branch, never on a cut branch: the cut branches are copies, and work left on
 * them is on no line the next sprint starts from. After the fix, `plan` and
 * `cut` again; `cut` refuses to move a branch someone committed on.
 *
 * The CLI never contacts a remote. It cuts local branches in a temporary
 * worktree and never touches the person's checkout, index or current branch.
 * What happens on the host (a pull request opened, CI red, a review) is
 * reported by the session with `record`; the CLI only counts and decides what
 * comes next.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, parseWaves, sprintStoryIds } from "./terminal-gate.mjs";
import { stepRecords } from "./plan-score.mjs";
import { stepOwners } from "./story-review.mjs";
import { repoFor } from "./branches.mjs";
import { displayIds, ticketOf } from "./display-id.mjs";
import { WAVE_UNIT_ID_SRC, isStoryId } from "./vocab.mjs";
import { parseFlags } from "./cli-flags.mjs";

export const DELIVER_BASENAME = "deliver.json";
export const MODES = ["off", "branches", "pr"];
export const PR_STATES = ["open", "ci_failed", "changes_requested", "ready", "merged"];
const SETTLED = new Set(["ready", "merged"]);
export const WAITING = 75; // same meaning as `wake`: nothing to do now, run again later
const DEFAULT_PREFIX = "story/";
const DEFAULT_ROUNDS = 3;
const STEP_IN_SUBJECT = new RegExp(`\\b(${WAVE_UNIT_ID_SRC})\\b`, "g");
const STORY_DIRS = ["stories", "features", "bugs"];

const one = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const clean = (v) => String(v ?? "").replace(/^["']|["']$/g, "").trim();
const short = (sha) => String(sha ?? "").slice(0, 10);

// ── git ──────────────────────────────────────────────────────────────────────
/**
 * Variables that make git work on another repository than the one in `cwd`
 * (review 412 #5). A hook, an IDE task or a wrapper can export them; git then
 * prefers them over `cwd`, and a `reset --hard` or `clean -ffdxq` meant for
 * the temporary worktree would hit the owner's checkout. Every deliver git
 * call runs without them.
 */
export const FOREIGN_GIT_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_PREFIX", "GIT_NAMESPACE"];
const DEFAULT_TIMEOUT_MS = 120000;
/**
 * One run of picks may take long on a big repository; it gets its own limit
 * (review 412 #4): 30 minutes, or `SHIPYARD_DELIVER_PICK_SECONDS` for a
 * repository where even that is short.
 */
export const PICK_TIMEOUT_MS = (() => {
  const n = Number(process.env.SHIPYARD_DELIVER_PICK_SECONDS);
  return Number.isFinite(n) && n >= 1 ? Math.round(n * 1000) : 30 * 60 * 1000;
})();
export const PICK_RUN = 20;
/** Temporary worktree -> its empty hooks folder: every git call there runs with the owner's hooks, rerere, gc and LFS off. */
const TEMP_HOOKS = new Map();
function envFor(env, temp) {
  const e = { ...(env ?? process.env) };
  for (const k of FOREIGN_GIT_ENV) delete e[k];
  // Only trees are compared, so LFS pointer files are enough: nothing is downloaded (review 412 #3).
  if (temp) e.GIT_LFS_SKIP_SMUDGE = "1";
  return e;
}
/**
 * The config a temporary worktree's git calls run with (review 412 #3): no
 * hook of the owner's (`post-checkout`, `prepare-commit-msg`, `post-commit`
 * can fail or reach the network), no rerere (it would settle a conflict and
 * write the owner's rr-cache), no automatic gc or maintenance, and no
 * `core.fsmonitor` script (a program of the owner's, run on every status;
 * review 413 closure). Clean and smudge filters other than LFS are left on:
 * they decide the bytes a checkout writes and a pick reads, and turning one
 * off would make the tree compared differ from the owner's own tree.
 */
const tempConfig = (hooks) => ["-c", `core.hooksPath=${hooks}`, "-c", "rerere.enabled=false", "-c", "rerere.autoUpdate=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "core.fsmonitor=false"];
function gitRun(args, cwd, env = undefined, { hooks = null, timeout = DEFAULT_TIMEOUT_MS } = {}) {
  const h = hooks ?? TEMP_HOOKS.get(cwd) ?? null;
  const argv = h ? [...tempConfig(h), ...args] : args;
  try {
    const out = execFileSync("git", argv, { cwd, env: envFor(env, Boolean(h)), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout, maxBuffer: 256 * 1024 * 1024 });
    return { ok: true, out: out.replace(/\r?\n$/, ""), err: "", status: 0, signal: null };
  } catch (e) {
    // status and signal tell a command that ended on its own from one that was killed (a timeout).
    return { ok: false, out: String(e.stdout ?? ""), err: one(e.stderr ?? e.message).slice(0, 300), status: typeof e.status === "number" ? e.status : null, signal: e.signal ?? null, timedOut: e.code === "ETIMEDOUT" || e.signal === "SIGTERM" };
  }
}
const git = (args, cwd) => { const r = gitRun(args, cwd); return r.ok ? r.out.trim() : null; };
const commitOf = (ref, cwd) => git(["rev-parse", "--verify", "-q", `${ref}^{commit}`], cwd);
const treeOf = (ref, cwd) => git(["rev-parse", "--verify", "-q", `${ref}^{tree}`], cwd);

// ── settings and state ───────────────────────────────────────────────────────
/**
 * The owner's recorded choice. A missing or unreadable file is `off`: off is
 * the side on which nothing is cut and nothing may be sent anywhere. An
 * unreadable one also says `broken: true`, because for the archive "off"
 * would be the side that skips the check (see owed).
 */
export function readDeliver(dataDir) {
  const off = { mode: "off", prefix: DEFAULT_PREFIX, max_rounds: DEFAULT_ROUNDS, answer: "", at: "" };
  const path = join(dataDir, DELIVER_BASENAME);
  if (!existsSync(path)) return off;
  try {
    const o = JSON.parse(readFileSync(path, "utf8"));
    if (!o || !MODES.includes(o.mode)) return { ...off, broken: true };
    const rounds = Number(o.max_rounds);
    return {
      mode: o.mode,
      prefix: prefixProblem(o.prefix) ? DEFAULT_PREFIX : String(o.prefix),
      max_rounds: Number.isInteger(rounds) && rounds > 0 ? rounds : DEFAULT_ROUNDS,
      answer: String(o.answer ?? ""),
      at: String(o.at ?? ""),
    };
  } catch { return { ...off, broken: true }; }
}

/** Why a branch prefix is not allowed, or "". `shipyard/` is refused: those branches are swept at the end of a sprint. */
function prefixProblem(p) {
  const s = String(p ?? "");
  if (!s) return "the prefix is empty";
  if (/^shipyard\//i.test(s)) return "branches under shipyard/ are Shipyard's own and are swept when a sprint ends";
  if (!/^[A-Za-z0-9._/-]+$/.test(s) || s.startsWith("/") || s.startsWith("-") || s.includes("..") || s.includes("//")) return "use letters, digits, '.', '_', '-' and '/' only";
  return "";
}

const statePath = (dataDir, sprint) => join(dataDir, "deliver", `${sprint}.json`);
/**
 * Does a unit read back the way this file writes it? A record with a unit
 * that is not an object with an id and a list of commits is not one deliver
 * wrote, and every reader would trip on it (the archive gate once read
 * `[null]` as "nothing owed").
 */
const unitShapeOk = (u) => Boolean(u) && typeof u === "object" && typeof u.id === "string" && u.id !== "" && Array.isArray(u.commits);

/**
 * The sprint's delivery record, `null` when there is none, `{ broken: true }`
 * when it cannot be read. A record with no units is broken unless the owner
 * parked the whole sprint (`park all`): `plan` never writes an empty one, so
 * an empty one would otherwise be a way past the archive gate.
 */
export function readState(dataDir, sprint) {
  const p = statePath(dataDir, sprint);
  if (!existsSync(p)) return null;
  try {
    const o = JSON.parse(readFileSync(p, "utf8"));
    if (!o || typeof o !== "object" || !Array.isArray(o.units) || !o.units.every(unitShapeOk)) return { broken: true };
    if (!o.units.length && !o.parked_sprint) return { broken: true };
    return o;
  } catch { return { broken: true }; }
}
const writeState = (dataDir, state) => atomicWrite(statePath(dataDir, state.sprint), JSON.stringify(state, null, 2) + "\n");

function sprintFm(dataDir) {
  try { return parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")); } catch { return null; }
}
const sprintIdOf = (dataDir) => clean(sprintFm(dataDir)?.id) || null;

// ── the plan ─────────────────────────────────────────────────────────────────
/** Branch names that count as the main line: a sprint built there has no line of its own to split. */
function mainLineNames(repo) {
  const names = new Set(["main", "master"]);
  const origin = git(["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"], repo);
  if (origin) names.add(origin.replace(/^origin\//, ""));
  const cfg = git(["config", "--get", "init.defaultBranch"], repo);
  if (cfg) names.add(cfg);
  return [...names];
}

/**
 * Where the sprint started. The recorded `base_sha` first; else where head
 * left the main line. A sprint built ON the main line with no record has no
 * such point, and guessing one could hand a reviewer someone else's commits.
 */
function resolveBase(repo, fm, headRef, headSha, baseFlag) {
  const mains = mainLineNames(repo);
  // The branch the bottom pull request goes into: the first main line that holds the base.
  // A pull request's base must be a branch, so the sha is never offered in its place.
  const targetOf = (sha) => {
    for (const m of mains) {
      for (const ref of [`refs/heads/${m}`, `refs/remotes/origin/${m}`]) {
        const tip = commitOf(ref, repo);
        if (tip && gitRun(["merge-base", "--is-ancestor", sha, tip], repo).ok) return m;
      }
    }
    return null;
  };
  if (baseFlag) {
    const b = commitOf(baseFlag, repo);
    return b ? { sha: b, target: targetOf(b) } : { error: `--base ${baseFlag} is not a commit in this repository` };
  }
  const recorded = clean(fm?.base_sha);
  if (recorded) {
    const b = commitOf(recorded, repo);
    return b ? { sha: b, target: targetOf(b) } : { error: `the sprint's recorded base_sha ${recorded} is not a commit in this repository` };
  }
  const current = headRef === "HEAD" ? git(["symbolic-ref", "--short", "-q", "HEAD"], repo) : null;
  const onMain = mains.includes(headRef) || (current && mains.includes(current)) || mains.some((m) => commitOf(`refs/heads/${m}`, repo) === headSha);
  if (onMain) return { error: "the sprint was built on the main line and no base is recorded (SPRINT.md base_sha), so there is no point to split the stories from. Give one: deliver plan --base <sha>" };
  for (const m of mains) {
    const tip = commitOf(`refs/heads/${m}`, repo);
    if (!tip) continue;
    const mb = git(["merge-base", headSha, tip], repo);
    if (mb) return { sha: mb, target: m };
  }
  return { error: "no main line found to measure from and no base recorded. Give one: deliver plan --base <sha>" };
}

/** Commits base..head, oldest first, with subject and changed files. */
function sprintCommits(repo, base, head) {
  const log = git(["log", "--reverse", "--format=%H%x1f%P%x1f%s", `${base}..${head}`], repo);
  if (log === null) return null;
  const out = [];
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    const [sha, parents, subject] = line.split("\x1f");
    const files = git(["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "--root", sha], repo);
    out.push({ sha, subject: subject ?? "", merge: String(parents ?? "").trim().split(/\s+/).length > 1, files: files === null ? null : files.split("\0").filter(Boolean) });
  }
  return out;
}

/** sha -> { subject, author and committer with dates } for base..head, in a Map whose order is oldest first; null when git fails. */
function commitInfo(repo, base, head) {
  if (!repo || !base || !head) return null;
  const log = git(["log", "--reverse", "--format=%H%x1f%s%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI", `${base}..${head}`], repo);
  if (log === null) return null;
  const out = new Map();
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    const [sha, subject, an, ae, ad, cn, ce, cd] = line.split("\x1f");
    out.set(sha, { subject: subject ?? "", an, ae, ad, cn, ce, cd });
  }
  return out;
}

/** Union-find over unit keys ("base", "tail" and story ids). */
function groups(keys) {
  const parent = new Map(keys.map((k) => [k, k]));
  const find = (k) => { while (parent.get(k) !== k) k = parent.get(k); return k; };
  // "base" stays the root (it is cut first); "tail" never is (it is cut last).
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra === rb) return false; if (rb === "base" || ra === "tail" || (ra !== "base" && rb !== "tail" && ra > rb)) parent.set(ra, rb); else parent.set(rb, ra); return true; };
  return { find, union };
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "x";

/**
 * Sort the sprint's commits into units.
 *
 * A unit is one story, or the commits that name no step. Those made before
 * the last story commit ("base": conflict fixes, a refactor) are cut first.
 * Those made after it ("tail": a changelog, a late fix) are cut last: put
 * under the stack, one late commit would re-cut every story branch, the
 * merged ones too. Units are stacked in the order
 * of each one's first commit. Two units are joined when a file shows they
 * cannot be told apart by order: a commit of an EARLIER unit in the stack
 * changes a file after a LATER unit already changed it. Picking the earlier
 * unit alone would then apply a change to text it has never seen. This is
 * repeated until no file says so, because a join moves units in the stack.
 *
 * `ticketOwner(subject)` names the story of a commit that names no step (its
 * subject starts with that story's ticket key); `joinByFile: false` skips the
 * file joins, which is the plan a replay cut uses (see buildPlan).
 */
export function planUnits(commits, ownerOf, { ticketOwner = null, joinByFile = true } = {}) {
  // A commit that names no step at all may still name its story by the ticket key at the start of its subject.
  const named = commits.map((c) => {
    const ids = c.subject.match(STEP_IN_SUBJECT) || [];
    const owned = [...new Set(ids.map((id) => ownerOf(id)).filter(Boolean))];
    // An id-shaped word that no step or task answers to (a review note's "P05", a spec row) names nothing:
    // such a commit is still its ticket's story, never "base".
    if (!owned.length && ticketOwner) { const t = ticketOwner(c.subject); return t ? [t] : []; }
    return owned;
  });
  // A commit of a step marked `cross_story` is owned by "tail" (the unit for changes that cross stories):
  // it does not mark where the story commits end.
  let lastStory = -1;
  named.forEach((ks, i) => { if (ks.some((k) => k !== "tail")) lastStory = i; });
  const keyOf = named.map((ks, i) => (ks.length ? ks : [lastStory !== -1 && i > lastStory ? "tail" : "base"]));
  const keys = [...new Set(keyOf.flat())];
  const g = groups(keys);
  const reasons = [];
  // A commit naming steps of two stories ties them together on its own.
  keyOf.forEach((ks, i) => { for (const k of ks.slice(1)) if (g.union(ks[0], k)) reasons.push({ a: ks[0], b: k, why: `commit ${short(commits[i].sha)} names steps of both` }); });
  const unitOf = (i) => g.find(keyOf[i][0]);
  for (let changed = joinByFile; changed;) {
    changed = false;
    const first = new Map();
    commits.forEach((_, i) => { const u = unitOf(i); if (!first.has(u)) first.set(u, i); });
    // "tail" is cut last, whenever its first commit was made.
    const pos = (u) => (u === "base" ? -1 : u === "tail" ? Infinity : first.get(u));
    const byFile = new Map();
    commits.forEach((c, i) => { for (const f of c.files ?? []) { if (!byFile.has(f)) byFile.set(f, []); byFile.get(f).push(i); } });
    for (const [file, idx] of byFile) {
      for (let j = 1; j < idx.length && !changed; j++) {
        const late = unitOf(idx[j]);
        for (let k = 0; k < j; k++) {
          const early = unitOf(idx[k]);
          if (early !== late && pos(early) > pos(late)) {
            g.union(early, late);
            reasons.push({ a: late, b: early, why: `both change ${file} in turn` });
            changed = true;
            break;
          }
        }
      }
      if (changed) break;
    }
  }
  const units = new Map();
  commits.forEach((c, i) => {
    const u = unitOf(i);
    if (!units.has(u)) units.set(u, { root: u, members: new Set(), commits: [], files: new Set(), firstIndex: i });
    const unit = units.get(u);
    keyOf[i].forEach((k) => unit.members.add(k));
    unit.commits.push(c.sha);
    for (const f of c.files ?? []) unit.files.add(f);
  });
  for (const r of reasons) { const u = units.get(g.find(r.a)); if (u) (u.reasons ??= []).push(r); }
  return [...units.values()].sort((a, b) => (a.root === "base" ? -1 : b.root === "base" ? 1 : a.root === "tail" ? 1 : b.root === "tail" ? -1 : a.firstIndex - b.firstIndex));
}

/** A ticket key at the start of a subject, bare (`PROJ-12: ...`) or in a leading bracket (`[PROJ-12] ...`). */
const LEADING_TICKET = /^\s*(?:\[\s*([A-Za-z][A-Za-z0-9_]*-\d+)\s*\]|([A-Za-z][A-Za-z0-9_]*-\d+)(?![A-Za-z0-9]))/;

/**
 * subject -> the sprint story whose own ticket starts it, or null.
 *
 * Why: review fixes are committed as `[PROJ-12] fix(...): ...` with no step id,
 * so they went to the tail unit and the story's pull request never got them.
 * Only the record's own `ticket:` counts (display-id.mjs), and only for the
 * sprint's stories; a key two of them share names neither.
 */
function ticketOwnerOf(dataDir, tickets, ...storyLists) {
  let listed = [];
  try { listed = sprintStoryIds(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")); } catch { listed = []; }
  const byKey = new Map();
  for (const s of new Set([...listed, ...storyLists.flat()].filter(Boolean))) {
    const t = ticketOf(tickets, s).toUpperCase();
    if (t) byKey.set(t, byKey.has(t) && byKey.get(t) !== s ? null : s);
  }
  return (subject) => {
    const m = String(subject).match(LEADING_TICKET);
    return m ? byKey.get((m[1] || m[2]).toUpperCase()) ?? null : null;
  };
}

/** A replay plan cuts the commits that name no story with the bottom story: they may edit any story's files. */
function foldBase(units, commits) {
  if (units.length < 2 || units[0].root !== "base" || units[1].members.has("tail")) return units;
  const [b, first, ...rest] = units;
  const at = new Map(commits.map((c, i) => [c.sha, i]));
  return [{ ...first, members: new Set([...b.members, ...first.members]), commits: [...b.commits, ...first.commits].sort((x, y) => at.get(x) - at.get(y)), files: new Set([...b.files, ...first.files]), firstIndex: b.firstIndex }, ...rest];
}

/** Files a unit changes after a unit above it in the stack already did: the reason a plain pick could not split them. */
function takenInTurn(units, commits) {
  const unitAt = new Map();
  units.forEach((u, i) => u.commits.forEach((sha) => unitAt.set(sha, i)));
  const highest = new Map();
  const out = new Set();
  for (const c of commits) {
    const i = unitAt.get(c.sha);
    for (const f of c.files ?? []) {
      const h = highest.get(f);
      if (h !== undefined && h > i) out.add(f);
      highest.set(f, Math.max(h ?? -1, i));
    }
  }
  return [...out].sort();
}

/** "a, b, c, d, e and 3 more": at most five names. */
const fewFiles = (files) => (files.length > 5 ? `${files.slice(0, 5).join(", ")} and ${files.length - 5} more` : files.join(", "));
const replayLine = (state) => `cut by replay: one commit per story (stories took turns on ${state.shared_files?.length ?? 0} shared files)`;
/** "1 commit" / "3 commits". */
const nCommits = (n) => `${n} commit${n === 1 ? "" : "s"}`;
/** Up to five subjects, then a count. */
const fewSubjects = (subjects, indent = "    ") => [...subjects.slice(0, 5).map((x) => `${indent}- ${x}`), ...(subjects.length > 5 ? [`${indent}and ${subjects.length - 5} more`] : [])];

/** A raw unit's id: "base", the stories in order, "tail", joined by "+". The same id the plan writes. */
const rawStories = (u) => [...u.members].filter((m) => m !== "base" && m !== "tail").sort((x, y) => (x < y ? -1 : 1));
const rawId = (u) => [...(u.members.has("base") ? ["base"] : []), ...rawStories(u), ...(u.members.has("tail") ? ["tail"] : [])].join("+");

// ── the temporary worktree ──────────────────────────────────────────────────
/**
 * A temporary worktree at <tmp>/shipyard-deliver-*\/wt, with the pid of the
 * process that made it beside it, so a later plan or cut can remove one whose
 * maker was killed. A worktree with no pid file is never touched here.
 */
function makeTemp(repo, base) {
  const tmp = mkdtempSync(join(tmpdir(), "shipyard-deliver-"));
  const wt = join(tmp, "wt");
  const hooks = join(tmp, "hooks");
  try { writeFileSync(join(tmp, "pid"), String(process.pid)); } catch { /* best effort */ }
  try { mkdirSync(hooks); } catch (e) { return { tmp, wt, error: `could not make the empty hooks folder of the temporary worktree (${one(e.message)})` }; }
  // `worktree add` runs post-checkout and the LFS smudge filter: both off here too.
  const add = gitRun(["worktree", "add", "--detach", "-q", wt, base], repo, undefined, { hooks });
  if (!add.ok) return { tmp, wt, error: `could not make a temporary worktree: ${add.err}` };
  TEMP_HOOKS.set(wt, hooks);
  // Before any reset or clean: git must answer for this worktree and nothing else (review 412 #5).
  const top = git(["rev-parse", "--show-toplevel"], wt);
  if (!top || !samePath(top, wt)) {
    const t = { tmp, wt, error: `the temporary worktree's git answers for ${top ?? "nothing"}, not for ${wt}; nothing was reset or cleaned` };
    dropTemp(repo, t);
    return { ...t, dropped: true };
  }
  return { tmp, wt, error: null };
}
function dropTemp(repo, t) {
  gitRun(["worktree", "remove", "--force", t.wt], repo);
  TEMP_HOOKS.delete(t.wt);
  try { rmSync(t.tmp, { recursive: true, force: true }); } catch { /* temp folder: best effort */ }
  gitRun(["worktree", "prune"], repo);
}
/**
 * A temporary worktree that cannot be put back (a pick killed by the time
 * limit can leave its index.lock): drop it and make a new one at `base`.
 * Only deliver's own worktree is touched; the lock is never removed by path,
 * because a linked worktree's lock lives in the owner's .git folder.
 */
function remakeTemp(repo, t, base) {
  dropTemp(repo, t);
  return makeTemp(repo, base);
}
/** Two spellings of one folder: real paths (8.3 short names expanded on Windows), case ignored on Windows. */
function samePath(a, b) {
  const real = (p) => { try { return realpathSync.native(resolve(p)); } catch { try { return realpathSync(resolve(p)); } catch { return resolve(p); } } };
  const x = real(a), y = real(b);
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; } };
/** Remove deliver's temporary worktrees whose maker is gone (a killed plan or cut). */
function sweepDeadTemps(repo) {
  const list = git(["worktree", "list", "--porcelain"], repo) ?? "";
  for (const line of list.split(/\r?\n/)) {
    const path = line.startsWith("worktree ") ? line.slice(9) : null;
    if (!path || !ourTemp(path)) continue;
    let pid = NaN;
    try { pid = Number(readFileSync(join(dirname(resolve(path)), "pid"), "utf8").trim()); } catch { continue; }
    if (!Number.isInteger(pid) || pid <= 0 || alive(pid)) continue;
    dropTemp(repo, { wt: path, tmp: dirname(resolve(path)) });
  }
}

// ── picking ─────────────────────────────────────────────────────────────────
/**
 * Pick `shas` in order on the worktree's HEAD, in runs of 100. Judged by exit
 * codes only, never by what git prints. A run that stops is a conflict only
 * when CHERRY_PICK_HEAD names a commit of the run and HEAD moved by exactly
 * the picks before it; anything else (a timeout, a lock) is an error, so a
 * commit is never moved for a reason that is not its own.
 *
 * `stop: false` (the proof): a commit that does not apply is aborted, the
 * worktree goes back hard to where the run had got, and the next commits go
 * on. Returns { skipped }. `stop: true` (the cut): returns { conflict, files }.
 * No conflict is ever settled by taking a side.
 */
function pickInOrder(wt, shas, env, { stop }) {
  const skipped = [];
  for (let i = 0; i < shas.length;) {
    // Runs of PICK_RUN with their own time limit: one process for 100 picks met the 120 s limit on a big repository (review 412 #4).
    const run = shas.slice(i, i + PICK_RUN);
    const start = git(["rev-parse", "HEAD"], wt);
    if (!start) return { error: "the temporary worktree's HEAD could not be read", broken: true };
    // Unsigned, as the stack cut's picks are (see cmdCut).
    const pick = gitRun(["-c", "commit.gpgsign=false", "cherry-pick", "--allow-empty", "--keep-redundant-commits", ...run], wt, env, { timeout: PICK_TIMEOUT_MS });
    if (pick.ok) { i += run.length; continue; }
    const at = git(["rev-parse", "-q", "--verify", "CHERRY_PICK_HEAD"], wt);
    const mid = git(["rev-parse", "HEAD"], wt);
    const done = mid ? Number(git(["rev-list", "--count", `${start}..${mid}`], wt)) : NaN;
    const files = (git(["diff", "--name-only", "--diff-filter=U"], wt) ?? "").split(/\r?\n/).filter(Boolean);
    gitRun(["cherry-pick", "--abort"], wt);
    const j = at ? run.indexOf(at) : -1;
    // A conflict: git ended on its own with a non-zero status, left unmerged paths, and stopped on a commit of the run.
    const conflict = !pick.signal && Number.isInteger(pick.status) && pick.status > 0 && files.length > 0;
    if (!conflict || j === -1 || done !== j) {
      // A killed git can leave index.lock in the temporary worktree: the reset is checked, and a worktree
      // that cannot be put back is reported as broken, so the caller makes a new one.
      const back = gitRun(["reset", "-q", "--hard", start], wt).ok;
      if (pick.timedOut || pick.signal) {
        return { error: `git was stopped after ${Math.round(PICK_TIMEOUT_MS / 1000)} s, deliver's time limit for one run of ${run.length} picks (not a conflict). Plan again when the machine is less busy`, timedOut: true, broken: !back };
      }
      return { error: `a pick stopped for a reason other than a conflict (${pick.err || "no reason given"})`, broken: !back };
    }
    if (stop) return { conflict: at, files };
    if (!gitRun(["reset", "-q", "--hard", mid], wt).ok || !gitRun(["clean", "-ffdxq"], wt).ok) return { error: "the temporary worktree could not be put back after a pick that did not apply", broken: true };
    skipped.push(at);
    i += j + 1;
  }
  return { skipped };
}

/** The committer every replay pick is made with: only their tree is kept, so one is enough. */
function pickEnvOf(info, order) {
  const last = info.get(order[order.length - 1]) ?? {};
  return { ...process.env, GIT_COMMITTER_NAME: last.cn, GIT_COMMITTER_EMAIL: last.ce, GIT_COMMITTER_DATE: last.cd };
}

/**
 * Where a commit goes when it does not apply in unit k's prefix: the next
 * unit up, but the top story takes nothing from below. What would move into
 * the top story, or does not apply in its prefix, goes to the catch-all above
 * every story ("Changes that cross stories"). The one place this rule lives.
 */
const CATCH = -1;
const homeAbove = (k, top) => (k + 1 < top ? k + 1 : CATCH);

/** Units with the ownership `own` (sha -> unit index or CATCH): commits in history order, files again, the catch-all made when needed, empty units dropped. */
function regroup(raw, commits, own) {
  const units = raw.map((u) => ({ ...u, members: new Set(u.members), commits: [], files: new Set() }));
  let tail = units.findIndex((u) => u.members.has("tail"));
  if (tail === -1 && [...own.values()].includes(CATCH)) {
    units.push({ root: "tail", members: new Set(["tail"]), commits: [], files: new Set(), firstIndex: commits.length });
    tail = units.length - 1;
  }
  for (const c of commits) {
    const i = own.get(c.sha);
    const u = units[i === CATCH ? tail : i];
    u.commits.push(c.sha);
    for (const f of c.files ?? []) u.files.add(f);
  }
  return { units: units.filter((u) => u.commits.length), emptied: units.filter((u) => !u.commits.length).map(rawId) };
}

/** The input a proof answers for: the base, the head and each unit's commits before any move. */
const PROOF_RULE = "top-story-takes-nothing-from-below";
const proofKeyOf = (base, head, raw) => createHash("sha256").update(JSON.stringify([PROOF_RULE, base, head, raw.map((u) => [rawId(u), u.commits])])).digest("hex").slice(0, 16);

/**
 * Prove a replay plan before it is printed (promotion). For each story unit k,
 * from the bottom: start from the base and pick, in the order they were made,
 * every commit owned by a unit <= k. A commit that does not apply moves up
 * (homeAbove) and the rest go on, so after the pass every remaining commit of
 * units <= k applied cleanly and the tree of branch k is real. A last pass
 * with every commit must apply whole and give head's tree, or the plan is
 * refused. Nothing is kept: one temporary worktree, removed at the end.
 *
 * Returns { units, moves, emptied } or { error }. `moves`: one per moved
 * commit, { sha, subject, named, landed }, oldest first.
 */
function proveReplay(repo, base, head, raw, commits, { progress = () => {}, prior = null, key }) {
  const order = commits.map((c) => c.sha);
  const subjectOf = new Map(commits.map((c) => [c.sha, c.subject]));
  const own = new Map();
  raw.forEach((u, i) => u.commits.forEach((sha) => own.set(sha, i)));
  const named = new Map(order.map((sha) => [sha, rawId(raw[own.get(sha)])]));
  const result = () => {
    const { units, emptied } = regroup(raw, commits, own);
    const landedOf = new Map();
    units.forEach((u) => u.commits.forEach((sha) => landedOf.set(sha, rawId(u))));
    const moves = order.filter((sha) => landedOf.get(sha) !== named.get(sha)).map((sha) => ({ sha, subject: subjectOf.get(sha), named: named.get(sha), landed: landedOf.get(sha) }));
    return { units, moves, emptied };
  };
  // Nothing changed since the last proved plan for the same base, head and units: its moves stand.
  if (prior && !prior.broken && prior.proof_key === key && prior.proved_head === head && Array.isArray(prior.moves)) {
    const at = new Map(raw.map((u, i) => [rawId(u), i]));
    if (prior.moves.every((m) => own.has(m.sha) && (m.landed === "tail" || at.has(m.landed)))) {
      for (const m of prior.moves) own.set(m.sha, m.landed === "tail" && !at.has("tail") ? CATCH : at.get(m.landed));
      const r = result();
      if (JSON.stringify(r.moves) === JSON.stringify(prior.moves)) return { ...r, reused: true };
      raw.forEach((u, i) => u.commits.forEach((sha) => own.set(sha, i)));
    }
  }
  const info = commitInfo(repo, base, head);
  if (!info) return { error: "git could not list the sprint's commits" };
  const env = pickEnvOf(info, order);
  let top = -1;
  raw.forEach((u, i) => { if (rawStories(u).length) top = i; });
  sweepDeadTemps(repo);
  let t = makeTemp(repo, base);
  try {
    if (t.error) return { error: t.error };
    // Back to the base; a worktree that cannot be put back (a lock left by a killed git) is made again.
    const fresh = () => {
      if (gitRun(["reset", "-q", "--hard", base], t.wt).ok && gitRun(["clean", "-ffdxq"], t.wt).ok) return true;
      t = remakeTemp(repo, t, base);
      return !t.error;
    };
    for (let k = 0; k <= top; k++) {
      const picks = order.filter((sha) => own.get(sha) !== CATCH && own.get(sha) <= k);
      progress(`proving ${rawId(raw[k])}: ${nCommits(picks.length)}`);
      if (!fresh()) return { error: `the temporary worktree could not be reset to the base${t.error ? ` (${t.error})` : ""}` };
      const r = pickInOrder(t.wt, picks, env, { stop: false });
      if (r.error) return { error: `proving ${rawId(raw[k])}: ${r.error}`, timedOut: r.timedOut };
      // A commit of a lower unit that applied in its own pass may not apply among a higher unit's commits.
      // Its unit's prefix then changed, so the proof goes back to that unit. Commits only move up: this ends.
      // A commit skipped in its own unit's pass changes no lower prefix: pickInOrder already went on past it,
      // so running pass k again would pick the same list minus it, for nothing (review 412 #9).
      let again = k + 1;
      for (const sha of r.skipped) { const was = own.get(sha); if (was < k) again = Math.min(again, was); own.set(sha, homeAbove(k, top)); }
      if (again <= k) k = again - 1;
    }
    // With every commit in, the history is picked whole, in order: it must apply and give head's tree.
    if (!fresh()) return { error: `the temporary worktree could not be reset to the base${t.error ? ` (${t.error})` : ""}` };
    const all = pickInOrder(t.wt, order, env, { stop: true });
    if (all.error || all.conflict) return { error: `the whole history does not replay on the base (${all.error ?? `commit ${short(all.conflict)}`}); one branch per story cannot be proved`, timedOut: all.timedOut };
    if (treeOf("HEAD", t.wt) !== treeOf(head, repo)) return { error: "the whole history replayed on the base does not give the head's tree; one branch per story cannot be proved" };
  } finally {
    if (!t.error) dropTemp(repo, t);
    else try { rmSync(t.tmp, { recursive: true, force: true }); } catch { /* temp folder: best effort */ }
  }
  return result();
}

function storyFile(dataDir, id) {
  for (const sub of STORY_DIRS) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => (x === `${id}.md` || x.startsWith(`${id}-`)) && x.endsWith(".md"));
    if (n) { try { return readFileSync(join(dataDir, "spec", sub, n), "utf8"); } catch { return null; } }
  }
  return null;
}

/**
 * Fix steps written `cross_story: true` (`sprint fix-step add`): a fix whose
 * files belong to steps of two stories. Its commit is owned by the unit for
 * changes that cross stories, never by the step's `story:` and never by
 * "base". A step file that cannot be read marks nothing.
 */
function crossStorySteps(dataDir, ids) {
  const out = new Set();
  if (!ids.length) return out;
  let names = [];
  try { names = readdirSync(join(dataDir, "spec", "steps")); } catch { return out; }
  for (const n of names) {
    const id = (n.match(new RegExp(`^(${WAVE_UNIT_ID_SRC})(?=-|\\.md$)`)) || [])[1];
    if (!id || !ids.includes(id)) continue;
    try { if (clean(parseFrontmatter(readFileSync(join(dataDir, "spec", "steps", n), "utf8")).cross_story).toLowerCase() === "true") out.add(id); } catch { /* unreadable: not marked */ }
  }
  return out;
}

/**
 * The story a land-now task was filed under (`parent: S###` in spec/tasks),
 * for task ids that are not builder steps. A fix for one story's failed check
 * or review is such a task, committed as `fix(T###): ...` on the working
 * branch; without this rule it named no story and went to the tail unit, so
 * the story's own pull request never got the fix. A task with no story parent
 * (or an epic) still belongs to no story.
 */
function taskParents(dataDir, ids) {
  const out = new Map();
  if (!ids.length) return out;
  let names = [];
  try { names = readdirSync(join(dataDir, "spec", "tasks")); } catch { return out; }
  for (const n of names) {
    const id = (n.match(new RegExp(`^(${WAVE_UNIT_ID_SRC})(?=-|\\.md$)`)) || [])[1];
    if (!id || !ids.includes(id) || out.has(id)) continue;
    try {
      const parent = clean(parseFrontmatter(readFileSync(join(dataDir, "spec", "tasks", n), "utf8")).parent);
      if (parent && isStoryId(parent)) out.set(id, parent);
    } catch { /* unreadable: no story */ }
  }
  return out;
}

/**
 * Steps of a lower branch that need a step of a higher one. Such a branch's
 * pull request cannot build alone: what its step depends on only arrives
 * with a branch above it. A warning, never a refusal: the owner may accept a
 * stack that only builds from the top. Steps are the plan's waves plus the
 * ids the commits name; a dependency inside one unit, or on a step that is in
 * no unit, is no case.
 *
 * Returns { upward: [{ unit, story, step, needs, of_unit, of_story }], order }.
 * `order` is a stack order with no case (base first, tail last), when one
 * exists and differs from the plan's; deliver keeps its own order, because the
 * commits are picked in the order they were made.
 */
export function upwardNeeds(dataDir, units, ownerOf, commitIds = []) {
  let waveIds = [];
  try { waveIds = parseWaves(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")).flatMap((w) => w.tasks); } catch { /* no plan: the commit ids alone */ }
  const recs = stepRecords(dataDir, new Set([...waveIds, ...commitIds]));
  const storyOf = (id) => ownerOf(id) || recs.get(id)?.story || null;
  const unitAt = new Map();
  units.forEach((u, i) => { for (const st of u.stories) unitAt.set(st, i); });
  const upward = [];
  const edges = new Map(units.map((_, i) => [i, new Set()]));
  for (const [id, r] of [...recs].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const story = storyOf(id);
    const at = unitAt.get(story);
    if (at === undefined) continue;
    for (const dep of r.dependencies) {
      const depStory = storyOf(dep);
      const depAt = unitAt.get(depStory);
      if (depAt === undefined || depAt === at) continue;
      edges.get(depAt).add(at);
      if (depAt > at) upward.push({ unit: units[at].id, story, step: id, needs: dep, of_unit: units[depAt].id, of_story: depStory });
    }
  }
  if (!upward.length) return { upward, order: null };
  // Kahn's order, always taking the earliest unit the plan has that is free; null on a cycle.
  const indeg = new Map(units.map((_, i) => [i, 0]));
  for (const to of edges.values()) for (const t of to) indeg.set(t, indeg.get(t) + 1);
  const order = [];
  const free = units.map((_, i) => i).filter((i) => indeg.get(i) === 0);
  while (free.length) {
    free.sort((a, b) => a - b);
    const i = free.shift();
    order.push(units[i].id);
    for (const t of edges.get(i)) { indeg.set(t, indeg.get(t) - 1); if (indeg.get(t) === 0) free.push(t); }
  }
  return { upward, order: order.length === units.length ? order : null };
}

/** The "Needs a later branch" lines; none when there is no case. */
export function upwardLines(state) {
  const up = Array.isArray(state?.upward) ? state.upward : [];
  if (!up.length) return [];
  const lines = ["Needs a later branch (this branch's pull request cannot build alone; a warning, nothing is refused):"];
  for (const c of up) lines.push(`  ${c.story} step ${c.step} needs ${c.needs} of ${c.of_story}`);
  lines.push(state.upward_order
    ? `  A stack order with none of these: ${state.upward_order.join(", ")}. Deliver keeps the order the commits were made in; whether the commits apply in that order is not checked.`
    : "  No stack order removes them: the stories need each other.");
  return lines;
}

/**
 * Lay the plan down: { sprint, base, head, target, units: [...] } or { error }.
 * `nothing: true` marks the errors that mean the sprint has nothing to deliver.
 * Pure over the repository and data folder; writes nothing.
 */
export function buildPlan(dataDir, { base: baseFlag = null, head: headFlag = null, onto = null, together = false, asIs = false, prove = false, prior = null, progress = undefined } = {}) {
  const repo = repoFor(dataDir);
  if (!repo) return { error: "no project repository is known for this data folder (.project-root)" };
  const fm = sprintFm(dataDir);
  const sprint = clean(fm?.id);
  if (!sprint) return { error: "no current sprint (sprints/current/SPRINT.md with an id)" };
  const headRef = headFlag || "HEAD";
  const head = commitOf(headRef, repo);
  if (!head) return { error: `${headRef} is not a commit in this repository` };
  if (onto && !commitOf(`refs/heads/${onto}`, repo) && !commitOf(`refs/remotes/origin/${onto}`, repo)) return { error: `--onto ${onto} is not a branch here (a local branch or one on origin)` };
  const b = resolveBase(repo, fm, headRef, head, baseFlag);
  if (b.error) return { error: b.error };
  if (b.sha === head) return { error: `nothing to deliver: the base ${short(b.sha)} is the head`, nothing: true };
  if (git(["merge-base", "--is-ancestor", b.sha, head], repo) === null) return { error: `the base ${short(b.sha)} is not an ancestor of ${headRef}` };
  const commits = sprintCommits(repo, b.sha, head);
  if (commits === null || commits.some((c) => c.files === null)) return { error: "git could not list the sprint's commits" };
  if (!commits.length) return { error: "nothing to deliver: no commits between the base and the head", nothing: true };
  // A merge commit cannot be replayed as one pick; refusing is the honest answer. As it is, nothing is picked.
  const merge = asIs ? null : commits.find((c) => c.merge);
  if (merge) return { error: `the sprint's history has a merge commit (${short(merge.sha)} ${merge.subject}); one branch per story needs a straight line of commits` };
  const ids = [...new Set(commits.flatMap((c) => c.subject.match(STEP_IN_SUBJECT) || []))];
  const owners = stepOwners(dataDir, ids);
  const parents = taskParents(dataDir, ids.filter((id) => !owners.get(id)?.story));
  const cross = crossStorySteps(dataDir, ids);
  const ownerOf = (id) => (cross.has(id) ? "tail" : owners.get(id)?.story || parents.get(id) || null);
  const tickets = displayIds(dataDir);
  const cfg = readDeliver(dataDir);
  const ticketOwner = ticketOwnerOf(dataDir, tickets, [...owners.values()].map((o) => o?.story), [...parents.values()]);
  // The branch the head was read from, so a commit added after the plan (a late review fix) is noticed.
  const headBranch = headRef === "HEAD" ? git(["symbolic-ref", "-q", "HEAD"], repo) : git(["rev-parse", "--symbolic-full-name", headRef], repo);
  if (asIs) return asIsPlan({ repo, sprint, b, head, headBranch, onto, commits, ownerOf, ticketOwner, tickets });
  const plain = planUnits(commits, ownerOf, { ticketOwner });
  const split = planUnits(commits, ownerOf, { ticketOwner, joinByFile: false });
  // Replay when a file alone joined two stories: picking each story's commits in the order they were made,
  // and leaving out the later stories', keeps the files' history, so the stories need not travel together.
  const storyUnits = (us) => us.filter((u) => [...u.members].some((m) => m !== "base" && m !== "tail")).length;
  const strategy = !together && storyUnits(split) > storyUnits(plain) ? "replay" : "stack";
  let raw = strategy === "replay" ? foldBase(split, commits) : plain;
  // A replay plan is proved here, so what plan prints is what cut makes. Only `deliver plan` proves:
  // the archive gate and `next` read buildPlan too, and must not start a worktree for it.
  let proof = null;
  if (strategy === "replay" && prove) {
    const key = proofKeyOf(b.sha, head, raw);
    const p = proveReplay(repo, b.sha, head, raw, commits, { progress, prior, key });
    if (p.error) return { error: p.error };
    raw = p.units;
    proof = { key, moves: p.moves, emptied: p.emptied, at: p.reused ? prior.proved_at : new Date().toISOString() };
  }
  const sharedFiles = strategy === "replay" ? takenInTurn(raw, commits) : [];
  const subjectOf = new Map(commits.map((c) => [c.sha, c.subject]));
  const storiesOf = rawStories;
  // One ticket split into two stories is common; the ticket alone would name both branches the same,
  // and the second cut would silently take the first one's place. Such a story's branch gets its id too.
  const ticketUse = new Map();
  for (const u of raw) for (const s of storiesOf(u)) { const t = ticketOf(tickets, s); if (t) ticketUse.set(t, (ticketUse.get(t) ?? 0) + 1); }
  const nameOf = (s) => { const t = ticketOf(tickets, s); return t ? (ticketUse.get(t) > 1 ? `${t}-${s}` : t) : s; };
  const units = raw.map((u) => {
    const stories = storiesOf(u);
    const hasBase = u.members.has("base");
    const hasTail = u.members.has("tail");
    const keys = [...(hasBase ? ["base"] : []), ...stories, ...(hasTail ? ["tail"] : [])];
    const names = [...(hasBase ? [`${sprint}-base`] : []), ...stories.map(nameOf), ...(hasTail ? [`${sprint}-tail`] : [])];
    const together = u.reasons?.length
      ? `${keys.join(" + ")} delivered together: ${[...new Set(u.reasons.map((r) => r.why))].join("; ")}`
      : null;
    const id = keys.join("+");
    const moved = proof ? { taken_in: proof.moves.filter((m) => m.landed === id).length, given_up: proof.moves.filter((m) => m.named === id).length } : {};
    // Commits of fix steps marked cross_story: shown as changes that cross stories.
    const crossing = hasTail && cross.size ? u.commits.filter((sha) => (subjectOf.get(sha)?.match(STEP_IN_SUBJECT) || []).some((x) => cross.has(x))).length : 0;
    return { id, stories, ...(crossing ? { cross: crossing } : {}), tickets: stories.map((s) => ticketOf(tickets, s)).filter(Boolean), commits: u.commits, files: [...u.files].sort(), branch: cfg.prefix + names.map(slug).join("-"), together, ...moved };
  });
  const seen = new Map();
  for (const u of units) {
    if (seen.has(u.branch)) return { error: `units ${seen.get(u.branch)} and ${u.id} would both be cut as ${u.branch}; give one of the stories another ticket key` };
    seen.set(u.branch, u.id);
  }
  const up = upwardNeeds(dataDir, units, ownerOf, ids);
  return { sprint, repo, base: b.sha, head, head_ref: headBranch || head, head_tree: treeOf(head, repo), target: onto || b.target || null, onto: onto || null, together: Boolean(together), strategy, shared_files: sharedFiles, units, upward: up.upward, upward_order: up.order,
    ...(proof ? { moves: proof.moves, emptied: proof.emptied, proof_key: proof.key, proved_at: proof.at, proved_head: head } : {}) };
}

/** The one unit id of a plan as it is. Never `all`, which `park` and `pushed` read as every unit. */
export const AS_IS_ID = "as-is";

/**
 * The sprint's working branch as it is, one pull request (`deliver plan
 * --as-is`, the owner's words "raise the sprint branch as it is"). Nothing is
 * cut and nothing is picked: the unit's branch IS the working branch, so
 * `cut` only records it (and the push rule reads it from `cut_branches`).
 * Refused for a detached head, a main-line branch and a branch of Shipyard's
 * own: none of those is a sprint's line, and the push rule would let it out.
 */
function asIsPlan({ repo, sprint, b, head, headBranch, onto, commits, ownerOf, ticketOwner, tickets }) {
  const branch = headBranch && headBranch.startsWith("refs/heads/") ? headBranch.slice("refs/heads/".length) : null;
  if (!branch) return { error: "deliver plan --as-is needs the sprint's working branch checked out (or --head <branch>), not a detached head or a bare sha: that branch is the one pull request" };
  if (mainLineNames(repo).includes(branch)) return { error: `deliver plan --as-is: ${branch} is the main line, not a sprint's working branch; a pull request goes from the working branch into it` };
  if (/^shipyard\//i.test(branch)) return { error: `deliver plan --as-is: ${branch} is one of Shipyard's own branches, swept when a sprint ends; check out the sprint's working branch` };
  const raw = planUnits(commits, ownerOf, { ticketOwner, joinByFile: false });
  const stories = [...new Set(raw.flatMap(rawStories))].sort((x, y) => (x < y ? -1 : 1));
  const files = [...new Set(commits.flatMap((c) => c.files ?? []))].sort();
  const unit = { id: AS_IS_ID, stories, tickets: stories.map((st) => ticketOf(tickets, st)).filter(Boolean), commits: commits.map((c) => c.sha), files, branch, together: null };
  return { sprint, repo, base: b.sha, head, head_ref: headBranch, head_tree: treeOf(head, repo), target: onto || b.target || null, onto: onto || null, together: false, as_is: true, strategy: "as-is", shared_files: [], units: [unit], upward: [], upward_order: null };
}

/**
 * Keep what the session already reported for each unit, by unit id. A fix
 * re-plans the sprint and changes the fixed unit's commits; dropping its pull
 * request and rounds then would lose the link and restart the round count.
 * What was settled on other commits is not settled now: a `ready` unit whose
 * commits changed goes back to `open`, and a `merged` one needs a pull request
 * of its own for what is new. Which branches deliver made, and at which sha,
 * is kept too: `cut` reads it to tell its own branches from someone's work.
 * A park of the whole sprint (`park all`) is not kept: planning again is how
 * the delivery is taken up again.
 */
function mergeState(old, plan) {
  const ok = old && !old.broken;
  const prior = new Map((ok ? old.units : []).map((u) => [u.id, u]));
  // Leaving a plan as it is: the working branch is no longer a branch deliver "cut", so the push rule stops letting it out.
  const asIsBranch = ok && old.as_is && !plan.as_is ? old.units.find((u) => u.id === AS_IS_ID)?.branch ?? null : null;
  const cutBranches = (ok ? old.cut_branches ?? [] : []).filter((b) => b !== asIsBranch);
  const cutShas = { ...(ok ? old.cut_shas ?? {} : {}) };
  if (asIsBranch) delete cutShas[asIsBranch];
  // A unit that had a pull request or a branch and is not in this plan is named, never dropped in silence (review 412 #1b).
  const ids = new Set(plan.units.map((u) => u.id));
  const nowDropped = (ok ? old.units : []).filter((u) => (u.pr || u.cut) && !ids.has(u.id)).map((u) => ({ id: u.id, pr: u.pr ?? null, state: u.state ?? null, branch: u.cut?.branch ?? u.branch ?? null, at: new Date().toISOString() }));
  const dropped = [...(ok && Array.isArray(old.dropped) ? old.dropped.filter((d) => !ids.has(d?.id)) : []), ...nowDropped];
  return {
    sprint: plan.sprint, base: plan.base, head: plan.head, head_ref: plan.head_ref, head_tree: plan.head_tree,
    target: plan.target, onto: plan.onto, together: plan.together ?? false, ...(plan.as_is ? { as_is: true } : {}), strategy: plan.strategy ?? "stack", shared_files: plan.shared_files ?? [],
    ...(dropped.length ? { dropped } : {}),
    planned_at: new Date().toISOString(), cut_at: null,
    upward: plan.upward ?? [], upward_order: plan.upward_order ?? null,
    ...(plan.proved_at ? { moves: plan.moves, emptied: plan.emptied, proof_key: plan.proof_key, proved_at: plan.proved_at, proved_head: plan.proved_head } : {}),
    cut_branches: cutBranches,
    cut_shas: cutShas,
    ...(ok && old.cutting ? { cutting: old.cutting } : {}),
    units: plan.units.map((u) => {
      const p = prior.get(u.id);
      if (!p) return { ...u, cut: null, pr: null, state: null, rounds: 0, parked: false, notes: [] };
      const same = JSON.stringify(p.commits) === JSON.stringify(u.commits);
      let pr = p.pr ?? null, state = p.state ?? null, rounds = p.rounds ?? 0;
      const notes = [...(p.notes ?? [])];
      if (!same && state === "ready") { state = "open"; notes.push("new commits since it was ready: look at it again"); }
      if (!same && state === "merged") { notes.push(`merged earlier as ${pr}; its new commits need a pull request of their own`); pr = null; state = null; rounds = 0; }
      return {
        ...u, cut: p.cut ?? null, pr, state, rounds,
        // the owner's word stands; a park by the round count is for commits that are no longer the same
        parked: Boolean(p.parked) && (same || Boolean(p.park_answer)),
        ...(p.park_answer ? { park_answer: p.park_answer } : {}),
        ...(p.needs_push && pr ? { needs_push: true } : {}),
        notes,
      };
    }),
  };
}

// ── PR text ──────────────────────────────────────────────────────────────────
/**
 * The story's criteria as `{ id, name }`, read the way `story acs` reads them
 * (spec-state-cli.mjs acList). Kept local: importing that module loads most of
 * the CLI, and this file is also loaded by the archive gate.
 */
function criteria(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/);
    if (!m) continue;
    let tags = "";
    for (let j = i - 1; j >= 0 && j >= i - 4; j--) { const t = lines[j].trim(); if (t.startsWith("@")) tags = `${t} ${tags}`; else if (t && !t.startsWith("#")) break; }
    out.push({ id: (tags.match(/@(AC-\d+)/) || [])[1] ?? `#${out.length + 1}`, name: m[1] });
  }
  return out;
}

/** The first line under a heading, or "". */
function firstLineUnder(text, heading) {
  const lines = String(text).split(/\r?\n/);
  const at = lines.findIndex((l) => new RegExp(`^##\\s+${heading}\\s*$`, "i").test(l));
  if (at === -1) return "";
  for (let i = at + 1; i < lines.length && !/^#{1,2}\s/.test(lines[i]); i++) {
    const t = lines[i].trim();
    if (t && !t.startsWith("<!--")) return t;
  }
  return "";
}

/**
 * A replay-cut branch is one commit: say so, and list what it folds, oldest
 * first. A read failure keeps the line and drops the list.
 */
function foldedLines(dataDir, state, u) {
  const n = u.commits?.length ?? 0;
  const out = ["## Commits", "", `This branch is one commit that folds the ${nCommits(n)} below, replayed in the order they were made (stories took turns on shared files).`, ""];
  const info = commitInfo(repoFor(dataDir), state.base, state.head);
  if (!info) return out;
  const MAX = 100;
  for (const sha of (u.commits ?? []).slice(0, MAX)) out.push(`- ${short(sha)} ${info.get(sha)?.subject ?? ""}`.trimEnd());
  if (n > MAX) out.push(`- and ${n - MAX} more (the branch's commit message lists them all)`);
  out.push("");
  return out;
}

/**
 * Title and body of a unit's pull request. `unit` is the unit's id (`S012`,
 * `base`, `S012+S014`) or the unit object itself. Returns null when unknown.
 */
export function prText(dataDir, unit) {
  const sprint = sprintIdOf(dataDir);
  const state = sprint ? readState(dataDir, sprint) : null;
  const units = state && !state.broken ? state.units : [];
  const u = typeof unit === "string" ? units.find((x) => x.id === unit) : unit;
  if (!u) return null;
  const at = units.findIndex((x) => x.id === u.id);
  const below = at > 0 ? units[at - 1].branch : null;
  const tickets = displayIds(dataDir);
  const parts = [];
  const titles = [];
  for (const s of u.stories ?? []) {
    const text = storyFile(dataDir, s) ?? "";
    const fm = parseFrontmatter(text);
    const title = clean(fm.title) || s;
    const name = ticketOf(tickets, s) || s;
    titles.push({ name, title });
    const what = firstLineUnder(text, "What changes") || firstLineUnder(text, "User Story") || title;
    const acs = criteria(text);
    parts.push(
      ...(u.stories.length > 1 ? [`### ${name}: ${title}`, ""] : []),
      "## What it does", "", what, "",
      "## Acceptance criteria", "",
      ...(acs.length ? acs.map((a) => `- [ ] ${a.id}: ${a.name}`) : ["- (none written)"]),
      "",
    );
  }
  const asIs = u.id === AS_IS_ID;
  // As it is: one pull request for the sprint, so the stories and their tickets come first, one line each.
  if (asIs) parts.unshift("## Stories", "", ...(titles.length ? titles.map((t, i) => `- ${t.name}${t.name !== u.stories[i] ? ` (${u.stories[i]})` : ""}: ${t.title}`) : ["- (no story named by a commit)"]), "");
  const keys = String(u.id).split("+");
  if (keys.includes("base")) parts.unshift("## Shared changes", "", "Commits of the sprint that belong to no single story (conflict fixes, refactoring). The story branches stack on these.", "");
  const moves = state?.strategy === "replay" && Array.isArray(state.moves) ? state.moves : [];
  const movedIn = moves.filter((m) => m.landed === u.id);
  const movedOut = moves.filter((m) => m.named === u.id);
  const nCross = Number(u.cross) || 0;
  const crossing = keys.includes("tail") && (movedIn.length > 0 || nCross > 0);
  const ownTail = keys.includes("tail") && (u.commits?.length ?? 0) > movedIn.length + nCross;
  if (crossing) parts.push("## Changes that cross stories", "", "Commits that could not be shown inside one story because they change other stories' lines. They stack on the story branches.", "", ...movedIn.map((m) => `- ${short(m.sha)} ${m.subject} (names ${m.named})`), ...(nCross ? [`- ${nCommits(nCross)} of fix steps written for more than one story (cross_story)`] : []), "");
  if (ownTail) parts.push("## Later changes", "", "Commits made after the last story's (a changelog, a late fix) that name no story. They stack on the story branches.", "");
  if (movedIn.length && !crossing) parts.push(`Also here, named for another story: ${nCommits(movedIn.length)} that change${movedIn.length === 1 ? "s" : ""} this story's lines.`, "", ...movedIn.map((m) => `- ${short(m.sha)} ${m.subject} (names ${m.named})`), "");
  if (movedOut.length) {
    const byBranch = new Map();
    for (const m of movedOut) byBranch.set(m.landed, (byBranch.get(m.landed) ?? 0) + 1);
    for (const [to, n] of byBranch) {
      const branch = units.find((x) => x.id === to)?.branch ?? to;
      parts.push(`Not here: ${nCommits(n)} of this story that change${n === 1 ? "s" : ""} later stories' lines ${n === 1 ? "is" : "are"} in ${branch}.`, "");
    }
  }
  if (state?.strategy === "replay" && units.some((x) => x.id === u.id)) parts.push(...foldedLines(dataDir, state, u));
  const title = asIs
    ? `${sprint ?? "sprint"}: ${titles.length ? titles.map((t) => t.name).join(", ") : "the sprint's work"}`
    : titles.length
    ? `${titles.map((t) => t.name).join(", ")}: ${titles.map((t) => t.title).join("; ")}`
    : `${sprint ?? "sprint"}: ${crossing ? "changes that cross stories" : keys.includes("tail") && !keys.includes("base") ? "later changes" : "shared changes"}`;
  const builtFrom = short(state?.head ?? "");
  const stack = below ? `stacks on ${below}` : state?.target ? `goes into ${state.target}, from the sprint's base ${short(state?.base ?? "")}` : `stacks on ${short(state?.base ?? "")} (the sprint's base)`;
  const body = [
    ...parts,
    ...(u.together ? [`Note: ${u.together}.`, ""] : []),
    "## How it was built", "",
    ...(asIs
      ? [`The sprint's working branch as it is (${u.branch}), built and tested as ${builtFrom}; ${state?.target ? `goes into ${state.target}` : `from the sprint's base ${short(state?.base ?? "")}`}.`]
      : state?.strategy === "replay"
      ? [`${at === units.length - 1 ? "Built and tested as" : "Cut from the work of"} ${builtFrom}; ${stack}.`, "Only the top of the stack was built and tested. The branches below it are cuts of that work, for reading in order."]
      : [`Built and tested as part of ${builtFrom}; ${stack}.`]),
    `Shipyard: ${u.id} (${sprint ?? "no sprint"})`,
  ].join("\n") + "\n";
  return { title, body };
}

/**
 * "<branch> has moved since the plan" when the branch the plan was read from
 * now points elsewhere, else "". A fix committed after the plan would
 * otherwise be left out of every branch while the cut still matched the old
 * head. A branch that is gone (merged and deleted) cannot be compared and is
 * not reported here; `cut` refuses that case on its own.
 */
function headMoved(dataDir, state) {
  const ref = state.head_ref;
  if (!ref || ref === state.head) return "";
  const repo = repoFor(dataDir);
  if (!repo) return "";
  const now = commitOf(ref, repo);
  return now && now !== state.head ? `${ref.replace(/^refs\/heads\//, "")} has moved since the plan (${short(state.head)} -> ${short(now)})` : "";
}

// ── what is still owed ───────────────────────────────────────────────────────
/**
 * Does the sprint have no commits of its own? Judged on the working branch the
 * execute cursor recorded, so a checkout of the main line does not make a built
 * sprint look empty. With no such record it falls back to what is checked out.
 */
function nothingToDeliver(dataDir) {
  let wb = "";
  try { wb = clean(parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"), "utf8")).working_branch); } catch { wb = ""; }
  const repo = wb ? repoFor(dataDir) : null;
  const head = wb && repo && commitOf(`refs/heads/${wb}`, repo) ? wb : null;
  return buildPlan(dataDir, { head }).nothing === true;
}

const isSettled = (u) => SETTLED.has(u.state) || Boolean(u.parked);

/**
 * A one-line reason the sprint's delivery is not finished, or null.
 * Off: never owed. Branches: owed until the branches are cut (the pull
 * requests are the person's then). Pr: owed while a unit is not ready, merged
 * or parked. An unreadable record is owed: the archive must not pass on it.
 */
const PARK_HINT = 'or, if it is to wait, the owner\'s word: shipyard-data deliver park all --answer "<their words>"';

export function owed(dataDir, sprintId) {
  // Anything unexpected is owed, never passed: this answer is what lets the archive close the sprint.
  try { return owedOrThrow(dataDir, sprintId); } catch (e) { return `the delivery record could not be checked (${one(e?.message).slice(0, 120)}): plan again with shipyard-data deliver plan, ${PARK_HINT}`; }
}

function owedOrThrow(dataDir, sprintId) {
  const cfg = readDeliver(dataDir);
  if (cfg.broken) return `the delivery setting (${DELIVER_BASENAME}) cannot be read: the owner sets it again with shipyard-data deliver allow`;
  if (cfg.mode === "off") return null;
  const current = sprintIdOf(dataDir);
  const sprint = sprintId || current;
  if (!sprint) return null;
  const state = readState(dataDir, sprint);
  if (!state) {
    // A sprint with no commits of its own has nothing to deliver; any other reason plan stops is still owed.
    if (sprint === current && nothingToDeliver(dataDir)) return null;
    return `delivery is on (${cfg.mode}) and ${sprint} was never planned: shipyard-data deliver plan, ${PARK_HINT}`;
  }
  if (state.broken) return `the delivery record of ${sprint} cannot be read (deliver/${sprint}.json): plan again with shipyard-data deliver plan, ${PARK_HINT}`;
  if (state.parked_sprint) return null;
  const moved = headMoved(dataDir, state);
  if (moved) return `${moved}: shipyard-data deliver plan, then deliver cut`;
  if (!state.cut_at) return `the branches of ${sprint} are not cut yet: shipyard-data deliver cut`;
  if (cfg.mode === "branches") return null;
  const open = state.units.filter((u) => !isSettled(u));
  return open.length ? `${open.length} unit(s) of ${sprint} not ready yet: ${open.map((u) => `${u.id} (${u.state ?? "no pull request"})`).join(", ")}; one that is to wait takes the owner's word: shipyard-data deliver park <unit> --answer "<their words>"` : null;
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const USAGE =
  "  Usage: deliver allow --mode off|branches|pr --answer \"<the owner's words>\" [--prefix <p>] [--max-rounds <n>]\n" +
  "         deliver plan [--base <ref>] [--head <ref>] [--onto <branch>] [--together|--split|--as-is] [--json]\n" +
  "         deliver cut [--dry-run]\n" +
  "         deliver record <unit> --pr <url> --state open|ci_failed|changes_requested|ready|merged [--note \"...\"]\n" +
  "         deliver pushed <unit...|all>\n" +
  "         deliver park <unit|all> --answer \"<the owner's words>\"\n" +
  "         deliver status [--json]\n" +
  "         deliver next\n";
function usage(msg) { process.stderr.write(`shipyard-data deliver: ${msg}\n${USAGE}`); process.exit(2); }
function refuse(msg) { process.stderr.write(`shipyard-data deliver: ${msg}\n`); process.exit(3); }
const say = (s) => process.stdout.write(s.endsWith("\n") ? s : s + "\n");

function cmdAllow(dataDir, o) {
  const mode = o.mode;
  if (!MODES.includes(mode)) usage("--mode takes off, branches or pr");
  const answer = one(o.answer);
  if (answer.length < 2) refuse('allow records the owner\'s decision: add --answer "<their words>". Whether stories leave as branches or pull requests is theirs to say; ask them');
  const prefix = o.prefix === undefined ? DEFAULT_PREFIX : String(o.prefix);
  const bad = prefixProblem(prefix);
  if (bad) refuse(`--prefix ${prefix}: ${bad}`);
  let rounds = DEFAULT_ROUNDS;
  if (o["max-rounds"] !== undefined) {
    rounds = Number(o["max-rounds"]);
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) usage("--max-rounds takes a whole number from 1 to 20");
  }
  const rec = { mode, prefix, max_rounds: rounds, answer: answer.slice(0, 500), at: new Date().toISOString() };
  atomicWrite(join(dataDir, DELIVER_BASENAME), JSON.stringify(rec, null, 2) + "\n");
  logEvent(dataDir, "deliver_allowed", { mode, prefix, max_rounds: rounds, answer: rec.answer });
  say(`DELIVER: ${mode}${mode === "off" ? " (nothing is cut; pushing stays refused)" : `, branches named ${prefix}<ticket or story>, at most ${rounds} round(s) per pull request`}. Recorded with the owner's words.`);
}

function cmdPlan(dataDir, o) {
  const sprint = sprintIdOf(dataDir);
  const old = sprint ? readState(dataDir, sprint) : null;
  // --onto is the owner's answer to "which branch does the bottom pull request go into"; a plain re-plan keeps it.
  const onto = o.onto ?? (old && !old.broken ? old.onto ?? null : null);
  const ok = Boolean(old && !old.broken);
  // --together is the owner's answer to "these stories can only go out as one"; --as-is to "raise the sprint
  // branch as it is, one pull request". Each stays until the owner says otherwise; --split lifts both.
  const asIs = o.asIs ? true : o.split || o.together ? false : Boolean(ok && old.as_is);
  let together = o.together ? true : o.split ? false : Boolean(ok && old.together);
  // A delivery planned before 4.1.1 (no `strategy` on record) keeps its shape until the owner says --split:
  // a plain re-plan would otherwise split a joined unit that has a pull request into new branches (review 412 #1b).
  let kept = [];
  if (!o.together && !o.split && !asIs && ok && !old.strategy && !old.as_is) {
    const held = old.units.filter((u) => u.pr || u.cut);
    if (held.length) {
      const probe = buildPlan(dataDir, { base: o.base ?? null, head: o.head ?? null, onto, together: false });
      const ids = new Set((probe.units ?? []).map((u) => u.id));
      if (!probe.error && held.some((u) => !ids.has(u.id))) { together = true; kept = held.filter((u) => !ids.has(u.id)); }
    }
  }
  const plan = buildPlan(dataDir, { base: o.base ?? null, head: o.head ?? null, onto, together, asIs, prove: true, prior: old, progress: (line) => process.stderr.write(`${line}\n`) });
  if (plan.error) refuse(plan.error);
  const prior = readState(dataDir, plan.sprint);
  const state = mergeState(prior, plan);
  writeState(dataDir, state);
  const before = new Set((prior && !prior.broken && Array.isArray(prior.dropped) ? prior.dropped : []).map((d) => `${d.id}@${d.at}`));
  const fresh = (state.dropped ?? []).filter((d) => !before.has(`${d.id}@${d.at}`));
  for (const d of fresh) logEvent(dataDir, "deliver_unit_dropped", { sprint: plan.sprint, unit: d.id, pr: d.pr, branch: d.branch });
  if (prior?.parked_sprint && !o.json) say(`The owner's park of ${plan.sprint} ("${prior.parked_sprint.answer}") is lifted: the delivery is planned again.`);
  logEvent(dataDir, "deliver_planned", { sprint: plan.sprint, base: plan.base, head: plan.head, target: state.target, units: state.units.length, together: state.units.filter((u) => u.together).length, strategy: state.strategy, moves: state.moves?.length ?? 0, kept_shape: kept.length || undefined });
  if (o.json) {
    // Each unit's pull request text, so the session uses it word for word. The stored `pr` is the link; it is `pr.url` here.
    // `target`: the branch each pull request goes into (the bottom one's main line, then the branch below), as deliver.md reads it.
    say(JSON.stringify({ ...state, units: state.units.map((u, i) => { const t = prText(dataDir, u); return { ...u, target: i === 0 ? state.target ?? null : state.units[i - 1].branch, pr: { title: t?.title ?? null, body: t?.body ?? null, url: u.pr ?? null } }; }) }));
    return;
  }
  const lines = [`DELIVER PLAN ${plan.sprint}: ${state.units.length} unit(s), ${short(plan.base)}..${short(plan.head)}, stacked in this order, the bottom one into ${state.target ?? "a branch not known yet (deliver plan --onto <branch>)"}`, "| # | Unit | Branch | Commits | Files |", "|---|---|---|---|---|"];
  state.units.forEach((u, i) => lines.push(`| ${i + 1} | ${u.id}${u.tickets.length ? ` (${u.tickets.join(", ")})` : ""} | ${u.branch} | ${u.commits.length} | ${u.files.length} |`));
  for (const u of state.units) if (u.together) lines.push(`  ${u.together}`);
  if (state.strategy === "replay") lines.push(`${replayLine(state)}: ${fewFiles(state.shared_files)}. Each branch is one commit, proved now from clean picks only: ${nCommits(state.moves?.length ?? 0)} moved up to the branch whose lines ${(state.moves?.length ?? 0) === 1 ? "it changes" : "they change"}.`);
  lines.push(...moveLines(state));
  if (state.as_is) lines.push(`As it is, as asked (deliver plan --as-is): ${state.units[0]?.branch} is the one pull request and nothing is cut. deliver plan --split cuts one unit per story again.`);
  else if (kept.length) lines.push(`Kept as planned before this update: ${kept.map((u) => `${u.id}${u.pr ? ` (pull request ${u.pr})` : u.cut?.branch ? ` (branch ${u.cut.branch})` : ""}`).join(", ")} stays one unit. One branch per story instead: shipyard-data deliver plan --split (the owner's call; the open pull request then needs closing by hand).`);
  else if (state.together) lines.push("Stories that took turns on files are one unit, as asked (deliver plan --together). deliver plan --split cuts one unit per story again.");
  for (const d of fresh) lines.push(`No longer in the plan: ${d.id}${d.pr ? ` with its pull request ${d.pr}${d.state ? ` (${d.state})` : ""}` : ""}${d.branch ? `, branch ${d.branch}` : ""}. Nothing closes it on the host: close it there, or plan with the shape that holds it again.`);
  lines.push(...upwardLines(state));
  lines.push(`Next: shipyard-data deliver cut${readDeliver(dataDir).mode === "off" ? " (needs the owner's go first: shipyard-data deliver allow)" : ""}`);
  say(lines.join("\n"));
}

/** What the proof moved, one line per unit that took or gave commits; none for a plan with no moves. */
function moveLines(state) {
  const moves = Array.isArray(state.moves) ? state.moves : [];
  const out = [];
  for (const u of state.units) {
    const inHere = moves.filter((m) => m.landed === u.id);
    if (!inHere.length) continue;
    if (u.id.split("+").includes("tail")) {
      out.push(`${nCommits(inHere.length)} ${inHere.length === 1 ? "crosses stories: it is" : "cross stories: they are"} in ${u.branch}`, ...fewSubjects(inHere.map((m) => m.subject)));
      continue;
    }
    for (const from of [...new Set(inHere.map((m) => m.named))]) {
      const these = inHere.filter((m) => m.named === from);
      out.push(`${u.id} also carries ${nCommits(these.length)} that ${these.length === 1 ? "names" : "name"} ${from}: ${these.length === 1 ? "it changes" : "they change"} ${u.id}'s lines`, ...fewSubjects(these.map((m) => m.subject)));
    }
  }
  for (const u of state.units) if (u.given_up) out.push(`${u.id} gives up ${nCommits(u.given_up)}: ${u.given_up === 1 ? "it changes" : "they change"} a later branch's lines`);
  for (const id of state.emptied ?? []) out.push(`${id} has no branch of its own: every commit of it changes a later branch's lines`);
  return out;
}

/** A temporary worktree this file made (a killed cut leaves one): only such a path is ever removed. */
function ourTemp(path) {
  if (!path) return false;
  const p = resolve(String(path));
  if (basename(p) !== "wt" || !basename(dirname(p)).startsWith("shipyard-deliver-")) return false;
  // git reports real paths (macOS: /private/var/... for /var/...; Windows: long names where tmpdir() may give
  // an 8.3 short one, which only realpathSync.native expands), so the temp folder is matched every way (review 412 #7).
  const roots = new Set([resolve(tmpdir())]);
  try { roots.add(realpathSync(resolve(tmpdir()))); } catch { /* keep the plain path */ }
  try { roots.add(realpathSync.native(resolve(tmpdir()))); } catch { /* keep the others */ }
  const win = process.platform === "win32";
  const norm = (x) => (win ? x.toLowerCase() : x);
  return [...roots].some((r) => norm(p).startsWith(norm(r)));
}

/**
 * Cut every unit's branch, all or nothing, in a temporary worktree.
 * The top of the stack must have exactly head's tree; otherwise the cut
 * did not reproduce what was reviewed, and no branch is kept.
 *
 * Every pick keeps the original commit's committer, so cutting the same
 * commits on the same base gives the same shas: a re-cut after a late fix
 * leaves the branches below it, and their pull requests, where they were.
 *
 * Before a branch is moved, the names and shas about to be set are written to
 * the record (`cutting`). A cut killed half way then leaves branches that the
 * next cut knows as its own, instead of refusing them as the person's.
 */
/**
 * The replay cut. For unit k: start again from the base, pick in the order
 * they were made every commit of units 1..k, take the tree, and fold it into
 * ONE commit on top of branch k-1. Leaving the later stories' commits out
 * keeps each file's history in order, which picking story by story does not
 * (the stories took turns on the same files). Fills `cuts`; returns a failure
 * text or null. The fold takes its author, committer and dates from the last
 * commit it folds, so a rerun on the same head gives the same shas.
 */
function replayCuts(dataDir, repo, holder, state, cuts) {
  const info = commitInfo(repo, state.base, state.head);
  if (!info) return "git could not list the sprint's commits";
  const order = [...info.keys()];
  const unitAt = new Map();
  state.units.forEach((u, i) => u.commits.forEach((sha) => unitAt.set(sha, i)));
  // Every commit of the sprint must be in a unit; checked before any pick, so the answer is "plan again" (review 412 #8).
  const missing = order.find((sha) => !unitAt.has(sha));
  if (missing) return `the plan does not hold commit ${short(missing)} (${info.get(missing)?.subject ?? ""}): plan again (shipyard-data deliver plan), then deliver cut`;
  // The same picks, flags and committer the plan's proof used (pickInOrder, pickEnvOf).
  const pickEnv = pickEnvOf(info, order);
  let parent = state.base;
  let below = state.target ?? null;
  for (let k = 0; k < state.units.length; k++) {
    const u = state.units[k];
    if (!(gitRun(["reset", "-q", "--hard", state.base], holder.t.wt).ok && gitRun(["clean", "-ffdxq"], holder.t.wt).ok)) {
      // A lock left by a killed git: a new temporary worktree, never the owner's lock.
      holder.t = remakeTemp(repo, holder.t, state.base);
      if (holder.t.error) return `unit ${u.id}: the temporary worktree could not be reset to the base (${holder.t.error})`;
    }
    const wt = holder.t.wt;
    const picks = order.filter((sha) => unitAt.get(sha) <= k);
    const r = pickInOrder(wt, picks, pickEnv, { stop: true });
    if (r.error) { if (r.timedOut) holder.timedOut = true; return `unit ${u.id}: ${r.error}`; }
    if (r.conflict) {
      const at = r.conflict;
      return `unit ${u.id}: commit ${short(at)} (${info.get(at)?.subject ?? ""}) does not apply on the commits below it${r.files.length ? ` (${fewFiles(r.files)})` : ""}. The plan proved otherwise, so it is stale: plan again (shipyard-data deliver plan), then deliver cut. If it still fails, these stories can only be delivered together: shipyard-data deliver plan --together`;
    }
    const tree = treeOf("HEAD", wt);
    if (!tree) return `unit ${u.id}: the replayed tree could not be read back`;
    const folded = order.filter((sha) => unitAt.get(sha) === k);
    const end = info.get(folded[folded.length - 1]);
    if (!end) return `unit ${u.id}: it holds no commit of the sprint: plan again`;
    const title = prText(dataDir, u)?.title || u.id;
    const msgFile = join(holder.t.tmp, `fold-${k}.txt`);
    writeFileSync(msgFile, [title, "", `Folds ${folded.length} commits:`, ...folded.map((sha) => `${short(sha)} ${info.get(sha).subject}`)].join("\n") + "\n");
    const env = { ...process.env, GIT_AUTHOR_NAME: end.an, GIT_AUTHOR_EMAIL: end.ae, GIT_AUTHOR_DATE: end.ad, GIT_COMMITTER_NAME: end.cn, GIT_COMMITTER_EMAIL: end.ce, GIT_COMMITTER_DATE: end.cd };
    const made = gitRun(["-c", "commit.gpgsign=false", "commit-tree", tree, "-p", parent, "--no-gpg-sign", "-F", msgFile], repo, env);
    const sha = made.ok ? made.out.trim() : "";
    if (!sha) return `unit ${u.id}: its commit could not be made (${made.err})`;
    cuts.push({ id: u.id, branch: u.branch, sha, stacks_on: below });
    parent = sha;
    below = u.branch;
  }
  return null;
}

function cmdCut(dataDir, o, dryRun) {
  const cfg = readDeliver(dataDir);
  if (cfg.mode === "off") refuse("delivery is off: the owner has not said stories may leave as branches. Ask them, then: shipyard-data deliver allow --mode branches|pr --answer \"<their words>\"");
  const sprint = sprintIdOf(dataDir);
  if (!sprint) refuse("no current sprint");
  const state = readState(dataDir, sprint);
  if (!state || state.broken) refuse(`no readable delivery plan for ${sprint}: shipyard-data deliver plan`);
  if (!state.units.length) refuse(`nothing to cut: the owner parked the delivery of ${sprint}${state.parked_sprint?.answer ? ` ("${state.parked_sprint.answer}")` : ""}`);
  const repo = repoFor(dataDir);
  if (!repo) refuse("no project repository is known for this data folder (.project-root)");
  if (!commitOf(state.head, repo) || !commitOf(state.base, repo)) refuse("the planned base or head is no longer in the repository: plan again");
  if (!commitOf(state.head_ref || state.head, repo)) refuse(`${state.head_ref} no longer exists, so the plan cannot be checked against it: plan again`);
  if (state.strategy === "as-is") return cutAsIs(dataDir, repo, state, sprint, dryRun);
  const moved = headMoved(dataDir, state);
  if (moved) refuse(`${moved}: shipyard-data deliver plan, then cut`);
  if (state.strategy === "replay" && (!state.proved_at || state.proved_head !== state.head)) refuse(`the replay plan was not proved for ${short(state.head)}: plan again (shipyard-data deliver plan), then cut`);
  const names = state.units.map((u) => u.branch);
  // A cut branch is made with `branch -f`: never the sprint's own working branch.
  const working = String(state.head_ref ?? "").replace(/^refs\/heads\//, "");
  if (working && names.includes(working)) refuse(`a unit would be cut as ${working}, the branch the sprint was read from; give it another name (deliver allow --prefix) and plan again`);
  const dup = names.find((b, i) => names.indexOf(b) !== i);
  if (dup) refuse(`two units would both be cut as ${dup}: plan again (shipyard-data deliver plan)`);
  // What a killed cut left: its temporary worktree goes, its branches count as deliver's own.
  const left = state.cutting && typeof state.cutting === "object" ? state.cutting : null;
  if (left && ourTemp(left.worktree)) {
    gitRun(["worktree", "remove", "--force", left.worktree], repo);
    try { rmSync(dirname(resolve(left.worktree)), { recursive: true, force: true }); } catch { /* temp folder: best effort */ }
    gitRun(["worktree", "prune"], repo);
  }
  const leftAt = new Map((Array.isArray(left?.branches) ? left.branches : []).filter((b) => b && b.branch).map((b) => [b.branch, b]));
  const recorded = new Map(Object.entries(state.cut_shas ?? {}));
  for (const u of state.units) if (u.cut?.branch && u.cut?.sha && !recorded.has(u.cut.branch)) recorded.set(u.cut.branch, u.cut.sha);
  // Branches an earlier cut of this sprint made may be moved; anything else with the same name is the person's.
  const ours = new Set([...(state.cut_branches ?? []), ...state.units.map((u) => u.cut?.branch).filter(Boolean), ...leftAt.keys()]);
  for (const u of state.units) {
    const exists = commitOf(`refs/heads/${u.branch}`, repo);
    if (!exists) continue;
    if (!ours.has(u.branch)) refuse(`branch ${u.branch} already exists and was not cut by deliver; rename or remove it, or pick another prefix (deliver allow --prefix)`);
    const at = [recorded.get(u.branch), leftAt.get(u.branch)?.sha, leftAt.get(u.branch)?.prev].filter(Boolean);
    if (at.length && !at.includes(exists)) {
      // Someone committed on a cut branch (a CI fix, a review answer). Moving it would leave that work on no branch.
      const was = recorded.get(u.branch) ?? at[0];
      refuse(
        `${u.branch} has commits deliver did not make (cut at ${short(was)}, now at ${short(exists)}). Nothing was cut.\n` +
        `  A fix belongs on the sprint's working branch, never on a cut branch. To keep that work:\n` +
        `    1. on the working branch: git cherry-pick ${short(was)}..${short(exists)}\n` +
        `    2. put the cut branch back: git branch -f ${u.branch} ${short(was)}   (or keep it under another name: git branch -m ${u.branch} <other name>)\n` +
        `    3. shipyard-data deliver plan, then deliver cut`,
      );
    }
  }
  // What a killed cut left stays on record until a cut finishes: a dry run, a failure or another kill must not forget it.
  const leftBranches = [...leftAt.values()];
  const restoreLeft = () => { if (leftBranches.length) state.cutting = { worktree: null, branches: leftBranches }; else delete state.cutting; };
  sweepDeadTemps(repo);
  const holder = { t: makeTemp(repo, state.base), timedOut: false };
  const wt = holder.t.wt;
  state.cutting = { worktree: wt, branches: leftBranches };
  writeState(dataDir, state);
  let failure = null;
  const cuts = [];
  try {
    if (holder.t.error) failure = holder.t.error;
    let below = state.target ?? null;
    if (!failure && state.strategy === "replay") failure = replayCuts(dataDir, repo, holder, state, cuts);
    for (const u of failure || state.strategy === "replay" ? [] : state.units) {
      for (const sha of u.commits) {
        const who = (git(["log", "-1", "--format=%cn%x1f%ce%x1f%cI", sha], repo) ?? "").split("\x1f");
        const env = who.length === 3 ? { ...process.env, GIT_COMMITTER_NAME: who[0], GIT_COMMITTER_EMAIL: who[1], GIT_COMMITTER_DATE: who[2] } : undefined;
        // Unsigned on purpose: a signature carries the time it was made, so with commit.gpgSign on every
        // re-cut gave an unchanged unit a new sha and moved its branch (and its pull request) for nothing.
        // Probed: with a time-stamping signer, the story below a fixed one moved; with this, it stays.
        // Only deliver's own picks in its temporary worktree; the project's config is not changed.
        const pick = gitRun(["-c", "commit.gpgsign=false", "cherry-pick", "--allow-empty", "--keep-redundant-commits", sha], wt, env, { timeout: PICK_TIMEOUT_MS });
        if (!pick.ok) {
          gitRun(["cherry-pick", "--abort"], wt);
          failure = pick.timedOut || pick.signal
            ? `unit ${u.id}: git was stopped after ${Math.round(PICK_TIMEOUT_MS / 1000)} s while picking ${short(sha)}, deliver's time limit (not a conflict). Cut again when the machine is less busy`
            : `unit ${u.id}: commit ${short(sha)} does not apply on the units before it (${pick.err})`;
          break;
        }
      }
      if (failure) break;
      const tip = git(["rev-parse", "HEAD"], wt);
      if (!tip) { failure = `unit ${u.id}: the picked commits could not be read back`; break; }
      cuts.push({ id: u.id, branch: u.branch, sha: tip, stacks_on: below });
      below = u.branch;
    }
    if (!failure) {
      const top = cuts.length ? treeOf(cuts[cuts.length - 1].sha, repo) : null;
      if (!top || top !== treeOf(state.head, repo)) failure = `the top of the stack does not have the reviewed tree of ${short(state.head)}; the split would ship something nobody tested`;
    }
  } finally {
    if (!holder.t.error) dropTemp(repo, holder.t);
    else try { rmSync(holder.t.tmp, { recursive: true, force: true }); } catch { /* temp folder: best effort */ }
  }
  const ontoText = (c) => c.stacks_on ?? `${short(state.base)}, no target branch known`;
  if (failure || dryRun) {
    restoreLeft();
    // A replay cut that met a conflict proves the proof stale: the next plan proves again instead of reusing it.
    // A time limit says nothing about the plan: the proof stays, or the next plan would prove again and meet the same wall.
    if (failure && state.strategy === "replay" && !holder.timedOut) { delete state.proof_key; delete state.proved_at; delete state.proved_head; }
    writeState(dataDir, state);
    if (failure) refuse(`nothing was cut: ${failure}`);
    say([`DRY RUN: ${cuts.length} branch(es) would be cut and the top matches ${short(state.head)}. Nothing was kept.`, ...cuts.map((c) => `  ${c.branch} -> ${short(c.sha)} (stacks on ${ontoText(c)})`), ...(state.strategy === "replay" ? [replayLine(state)] : []), ...upwardLines(state)].join("\n"));
    return;
  }
  // Every pick passed and the top is the reviewed tree. Now the branches, all or nothing.
  state.cutting = { worktree: null, branches: [...leftBranches.filter((b) => !cuts.some((c) => c.branch === b.branch)), ...cuts.map((c) => ({ branch: c.branch, sha: c.sha, prev: commitOf(`refs/heads/${c.branch}`, repo) }))] };
  writeState(dataDir, state);
  const made = [];
  for (const c of cuts) {
    const prev = commitOf(`refs/heads/${c.branch}`, repo);
    const mk = gitRun(["branch", "-f", c.branch, c.sha], repo);
    if (!mk.ok) {
      for (const m of made.reverse()) gitRun(m.prev ? ["branch", "-f", m.branch, m.prev] : ["branch", "-D", m.branch], repo);
      restoreLeft();
      writeState(dataDir, state);
      refuse(`nothing was cut: could not set branch ${c.branch}: ${mk.err}`);
    }
    made.push({ branch: c.branch, prev });
  }
  state.cut_shas = { ...(state.cut_shas ?? {}) };
  for (const c of cuts) {
    const u = state.units.find((x) => x.id === c.id);
    const before = recorded.get(c.branch) ?? u.cut?.sha ?? null;
    u.cut = { branch: c.branch, sha: c.sha, stacks_on: c.stacks_on };
    // A unit with a pull request whose branch now has other commits: the host shows the old ones until it is pushed.
    if (u.pr && before && before !== c.sha && u.state !== "merged") u.needs_push = true;
    state.cut_shas[c.branch] = c.sha;
    logEvent(dataDir, "deliver_branch_cut", { sprint, unit: c.id, branch: c.branch, sha: c.sha, stacks_on: c.stacks_on });
  }
  delete state.cutting;
  state.cut_at = new Date().toISOString();
  state.cut_branches = [...new Set([...(state.cut_branches ?? []), ...cuts.map((c) => c.branch)])];
  writeState(dataDir, state);
  say([`CUT: ${cuts.length} branch(es), each on top of the one before; the top matches ${short(state.head)}. Nothing was pushed.`, ...cuts.map((c) => `  ${c.branch} -> ${short(c.sha)} (stacks on ${ontoText(c)})`), ...(state.strategy === "replay" ? [replayLine(state)] : []), "Next: shipyard-data deliver next"].join("\n"));
}

/**
 * The cut of a plan as it is: nothing is made and nothing moves. The working
 * branch must still be where the plan read it (else plan again); it is then
 * recorded as the unit's branch at the head, and listed in `cut_branches`,
 * the one list the push rule reads.
 */
function cutAsIs(dataDir, repo, state, sprint, dryRun) {
  const u = state.units[0];
  if (!u || state.units.length !== 1 || u.id !== AS_IS_ID) refuse("the plan as it is does not hold exactly one unit: plan again (shipyard-data deliver plan --as-is)");
  const now = commitOf(`refs/heads/${u.branch}`, repo);
  if (!now) refuse(`${u.branch} no longer exists: plan again (shipyard-data deliver plan), then deliver cut`);
  if (now !== state.head) refuse(`${u.branch} has moved since the plan (${short(state.head)} -> ${short(now)}): plan again (shipyard-data deliver plan), then deliver cut`);
  const stacks = state.target ?? null;
  const onto = stacks ?? `${short(state.base)}, no target branch known`;
  if (dryRun) {
    say([`DRY RUN: as it is, nothing is cut: ${u.branch} at ${short(state.head)} is the one branch (goes into ${onto}). Nothing was kept.`].join("\n"));
    return;
  }
  const before = state.cut_shas?.[u.branch] ?? u.cut?.sha ?? null;
  u.cut = { branch: u.branch, sha: state.head, stacks_on: stacks };
  if (u.pr && before && before !== state.head && u.state !== "merged") u.needs_push = true;
  state.cut_shas = { ...(state.cut_shas ?? {}), [u.branch]: state.head };
  state.cut_at = new Date().toISOString();
  state.cut_branches = [...new Set([...(state.cut_branches ?? []), u.branch])];
  writeState(dataDir, state);
  logEvent(dataDir, "deliver_branch_cut", { sprint, unit: u.id, branch: u.branch, sha: state.head, stacks_on: stacks, as_is: true });
  say([`CUT (as it is): ${u.branch} at ${short(state.head)} is the one branch for ${u.stories.length} stor${u.stories.length === 1 ? "y" : "ies"} (goes into ${onto}). No branch was made or moved. Nothing was pushed.`, "Next: shipyard-data deliver next"].join("\n"));
}

function cmdRecord(dataDir, o) {
  const id = o._[1];
  if (!id) usage("record needs a unit id (deliver status lists them)");
  if (!PR_STATES.includes(o.state)) usage(`--state takes ${PR_STATES.join(", ")}`);
  const sprint = sprintIdOf(dataDir);
  const state = sprint ? readState(dataDir, sprint) : null;
  if (!state || state.broken) refuse("no readable delivery plan for the current sprint: shipyard-data deliver plan");
  const u = state.units.find((x) => x.id === id);
  if (!u) refuse(`no unit ${id} in ${sprint} (deliver status)`);
  if (!u.cut) refuse(`unit ${id} has no branch yet: shipyard-data deliver cut`);
  const pr = one(o.pr);
  if (!pr && !u.pr) usage("--pr <url> is needed the first time a unit is recorded");
  const cfg = readDeliver(dataDir);
  if (pr) u.pr = pr;
  u.state = o.state;
  u.rounds = (u.rounds ?? 0) + 1;
  delete u.needs_push; // what the host shows was looked at after the push
  if (o.note) (u.notes ??= []).push(one(o.note).slice(0, 300));
  logEvent(dataDir, "deliver_pr_recorded", { sprint, unit: id, pr: u.pr, state: u.state, round: u.rounds });
  let line = `RECORDED ${id}: ${u.state}, round ${u.rounds} of ${cfg.max_rounds}.`;
  if (SETTLED.has(u.state)) {
    u.parked = false;
    logEvent(dataDir, "deliver_ready", { sprint, unit: id, pr: u.pr, state: u.state });
    line = `RECORDED ${id}: ${u.state}. Nothing more to do for it.`;
  } else if (!u.parked && u.rounds > cfg.max_rounds) {
    // Bounded on purpose: a pull request that keeps coming back is a question for a person, not another round.
    u.parked = true;
    logEvent(dataDir, "deliver_parked", { sprint, unit: id, pr: u.pr, state: u.state, rounds: u.rounds });
    line = `PARKED ${id}: still ${u.state} after ${cfg.max_rounds} round(s). It is the owner's now; deliver next stops offering it.`;
  }
  writeState(dataDir, state);
  say(line);
}

/**
 * The session pushed re-cut branches. Clears `needs_push` and adds no round:
 * a branch above a fixed one was cut again only because the one below changed,
 * and its review did not come back. A unit that was `ci_failed` or
 * `changes_requested` is `open` again: its fix is out, the host has not
 * answered yet (without this `next` kept saying "fix CI" after the fix).
 */
function cmdPushed(dataDir, o) {
  const ids = o._.slice(1);
  if (!ids.length) usage("pushed needs the unit ids it pushed, or all");
  const sprint = sprintIdOf(dataDir);
  const state = sprint ? readState(dataDir, sprint) : null;
  if (!state || state.broken) refuse("no readable delivery plan for the current sprint: shipyard-data deliver plan");
  const units = ids.includes("all") ? state.units.filter((u) => u.needs_push) : ids.map((id) => state.units.find((x) => x.id === id) ?? refuse(`no unit ${id} in ${sprint} (deliver status)`));
  for (const u of units) {
    if (!u.cut) refuse(`unit ${u.id} has no branch yet: shipyard-data deliver cut`);
    delete u.needs_push;
    if (u.state === "ci_failed" || u.state === "changes_requested") u.state = "open";
    logEvent(dataDir, "deliver_pushed", { sprint, unit: u.id, branch: u.branch, sha: u.cut.sha });
  }
  writeState(dataDir, state);
  say(`PUSHED ${units.map((u) => u.id).join(", ") || "nothing (no unit needed a push)"}. Next: shipyard-data deliver next`);
}

/**
 * The owner's word that a unit, or the whole sprint, waits: a pull request
 * left with a slow reviewer, or a sprint `plan` cannot split (a merge commit).
 * Without it the only way past the archive was turning delivery off for the
 * whole project.
 */
function cmdPark(dataDir, o) {
  const id = o._[1];
  if (!id) usage("park needs a unit id or all (deliver status lists them)");
  const answer = one(o.answer);
  if (answer.length < 2) refuse('park records the owner\'s decision: add --answer "<their words>". Whether this waits is theirs to say; ask them');
  const sprint = sprintIdOf(dataDir);
  if (!sprint) refuse("no current sprint");
  let state = readState(dataDir, sprint);
  const at = new Date().toISOString();
  const words = answer.slice(0, 500);
  if (id === "all") {
    // No plan (or an unreadable one) is parked as a whole: the record says so and holds the words.
    if (!state || state.broken) state = { sprint, units: [], cut_branches: [], cut_shas: {} };
    // The sprint as a whole waits; the units keep their own state, so planning again (which lifts this) picks up where they were.
    state.parked_sprint = { answer: words, at };
    writeState(dataDir, state);
    logEvent(dataDir, "deliver_parked", { sprint, unit: "all", answer: words, by: "owner" });
    say(`PARKED ${sprint}: the delivery waits, in the owner's words. The archive no longer waits on it; deliver next stops offering it. To take it up again: shipyard-data deliver plan.`);
    return;
  }
  if (!state || state.broken) refuse(`no readable delivery plan for ${sprint}: shipyard-data deliver plan, or park the whole sprint: deliver park all --answer "<their words>"`);
  const u = state.units.find((x) => x.id === id);
  if (!u) refuse(`no unit ${id} in ${sprint} (deliver status)`);
  u.parked = true;
  u.park_answer = words;
  writeState(dataDir, state);
  logEvent(dataDir, "deliver_parked", { sprint, unit: id, pr: u.pr ?? null, state: u.state ?? null, answer: words, by: "owner" });
  say(`PARKED ${id}: it waits, in the owner's words. deliver next stops offering it.`);
}

/** Sprint stories, and how many of them have a ticket: the question "per-story pull requests?" is only worth asking then. */
function sprintTickets(dataDir) {
  let ids = [];
  try { ids = sprintStoryIds(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")); } catch { ids = []; }
  const map = displayIds(dataDir);
  return { stories: ids.length, tickets: ids.filter((id) => ticketOf(map, id)).length };
}

function cmdStatus(dataDir, o) {
  const sprint = sprintIdOf(dataDir);
  const state = sprint ? readState(dataDir, sprint) : null;
  const cfg = readDeliver(dataDir);
  // Never asked is not "off": "off" is an answer the owner gave, "never set" is a question still to ask once.
  const set = existsSync(join(dataDir, DELIVER_BASENAME));
  const label = set ? cfg.mode : "never set";
  const { stories, tickets } = sprintTickets(dataDir);
  if (o.json) { say(JSON.stringify({ set, mode: cfg.mode, sprint, stories, tickets, state: state && !state.broken ? state : null, owed: owed(dataDir, sprint) })); return; }
  const ticketLine = `${tickets} of ${stories} sprint stories have a ticket`;
  if (!state) { say(`DELIVER ${label}: ${sprint ?? "no sprint"} not planned (shipyard-data deliver plan) · ${ticketLine}`); return; }
  if (state.broken) refuse(`the delivery record of ${sprint} cannot be read: plan again`);
  const nMoved = state.moves?.length ?? 0;
  const how = state.as_is ? ` · as it is: one pull request from ${state.units[0]?.branch ?? "the working branch"}` : state.strategy === "replay" ? ` · cut by replay, one commit per story · ${nCommits(nMoved)} moved to a later branch` : state.together ? " · stories joined as asked (--together)" : "";
  const lines = [`DELIVER ${label} · ${sprint} · ${state.parked_sprint ? `parked by the owner ("${state.parked_sprint.answer}")` : state.cut_at ? "cut" : "planned, not cut"}${how} · ${ticketLine}`, "| Unit | Branch | PR | State | Rounds |", "|---|---|---|---|---|"];
  for (const u of state.units) lines.push(`| ${u.id} | ${u.branch} | ${u.pr ?? "-"} | ${u.parked ? `parked (${u.state ?? "no pull request"})` : u.state ?? "-"}${u.needs_push ? ", push again" : ""}${u.taken_in ? `, took ${u.taken_in}` : ""}${u.given_up ? `, gave ${u.given_up}` : ""} | ${u.rounds ?? 0}/${cfg.max_rounds} |`);
  say(lines.join("\n"));
}

function cmdNext(dataDir) {
  const cfg = readDeliver(dataDir);
  const sprint = sprintIdOf(dataDir);
  if (cfg.mode === "off") { say("done: delivery is off (the owner turns it on with deliver allow)"); return; }
  if (!sprint) { say("done: no current sprint"); return; }
  const state = readState(dataDir, sprint);
  if (!state) {
    if (nothingToDeliver(dataDir)) { say("done: nothing to deliver (the sprint has no commits of its own)"); return; }
    say("plan the units: shipyard-data deliver plan"); return;
  }
  if (state.broken) { say("plan the units: shipyard-data deliver plan"); return; }
  if (state.parked_sprint) { say("done: the owner parked this sprint's delivery"); return; }
  // The same answer the archive gate gives, so "done" here is never "refused" there.
  const moved = headMoved(dataDir, state);
  if (moved) { say(`${moved}: shipyard-data deliver plan, then deliver cut`); return; }
  if (!state.cut_at) { say("cut the branches: shipyard-data deliver cut"); return; }
  if (cfg.mode === "branches") { say("done: the branches are cut; opening pull requests is the person's"); return; }
  const open = state.units.filter((u) => !isSettled(u));
  if (!open.length) { say("done: every unit is ready, merged or parked"); return; }
  // A re-cut rewrites the fixed branch and every branch above it, so the push is not a fast-forward.
  // --force-with-lease, never --force: it refuses when the host has commits nobody here has seen.
  const again = state.units.filter((u) => u.needs_push && u.pr && !isSettled(u));
  if (again.length) { say(`push the branches cut again (not a fast-forward): git push --force-with-lease origin ${again.map((u) => u.branch).join(" ")}\nthen: shipyard-data deliver pushed ${again.map((u) => u.id).join(" ")}`); return; }
  const fixHow = (u) => u.id === AS_IS_ID
    ? `file a land-now task with --parent <the story it is about> and build it on the sprint's working branch (${u.branch}); then shipyard-data deliver plan, deliver cut, and the push deliver next names`
    : `file a land-now task with --parent ${u.stories?.[0] ?? u.id} and build it on the sprint's working branch, never on ${u.branch}; then shipyard-data deliver plan, deliver cut, and the push deliver next names`;
  for (const u of open) {
    const below = u.cut?.stacks_on ?? null;
    if (!u.pr) {
      if (!below) { say(`the pull request of ${u.id} needs the branch it goes into, and none is known: ask the person which, then shipyard-data deliver plan --onto <branch> and deliver cut`); return; }
      // The session opens it; the text is the CLI's so every story's pull request says the same things.
      const t = prText(dataDir, u);
      say(`open the pull request for ${u.id}: push it (git push -u origin ${u.branch}), open it from ${u.branch} onto ${below}, then deliver record ${u.id} --pr <url> --state open`);
      if (t) say(`TITLE: ${t.title}\nBODY:\n${t.body}`);
      return;
    }
    if (u.state === "ci_failed") { say(`fix CI on ${u.id} (${u.pr}): ${fixHow(u)}. Then deliver record ${u.id} --state <what you see>`); return; }
    if (u.state === "changes_requested") { say(`answer the review on ${u.id} (${u.pr}): ${fixHow(u)}. Then deliver record ${u.id} --state <what you see>`); return; }
  }
  say(`waiting on CI or review: ${open.map((u) => `${u.id} (${u.pr})`).join(", ")}. Look again later and record what you see. A unit that is to wait longer takes the owner's word: deliver park <unit> --answer "<their words>"`);
  process.exitCode = WAITING;
}

export function main(dataDir, args = []) {
  if (args.includes("--help") || args.includes("-h")) { process.stdout.write(`shipyard-data deliver: usage (nothing was run):\n${USAGE}`); return; }
  const dryRun = args.includes("--dry-run");
  const switches = new Set(["--dry-run", "--together", "--split", "--as-is"]);
  const o = parseFlags(args.filter((a) => !switches.has(a)), usage);
  o.together = args.includes("--together");
  o.split = args.includes("--split");
  o.asIs = args.includes("--as-is");
  if ([o.together, o.split, o.asIs].filter(Boolean).length > 1) usage("--together, --split and --as-is are three different shapes: give one");
  const sub = o._[0];
  if (!sub) usage("needs a verb");
  if (!dataDir) refuse("no Shipyard data folder for this project");
  if (sub === "allow") return cmdAllow(dataDir, o);
  if (sub === "plan") return cmdPlan(dataDir, o);
  if (sub === "cut") return cmdCut(dataDir, o, dryRun);
  if (sub === "record") return cmdRecord(dataDir, o);
  if (sub === "park") return cmdPark(dataDir, o);
  if (sub === "pushed") return cmdPushed(dataDir, o);
  if (sub === "status") return cmdStatus(dataDir, o);
  if (sub === "next") return cmdNext(dataDir);
  usage(`unknown verb "${sub}"`);
}
