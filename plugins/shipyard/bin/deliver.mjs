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
 *   deliver plan [--base <ref>] [--head <ref>] [--onto <branch>] [--json]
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
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, sprintStoryIds } from "./terminal-gate.mjs";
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
function gitRun(args, cwd, env = undefined) {
  try {
    const out = execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000, maxBuffer: 256 * 1024 * 1024 });
    return { ok: true, out: out.replace(/\r?\n$/, ""), err: "" };
  } catch (e) {
    return { ok: false, out: String(e.stdout ?? ""), err: one(e.stderr ?? e.message).slice(0, 300) };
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
 */
export function planUnits(commits, ownerOf) {
  const named = commits.map((c) => [...new Set((c.subject.match(STEP_IN_SUBJECT) || []).map((id) => ownerOf(id)).filter(Boolean))]);
  let lastStory = -1;
  named.forEach((ks, i) => { if (ks.length) lastStory = i; });
  const keyOf = named.map((ks, i) => (ks.length ? ks : [lastStory !== -1 && i > lastStory ? "tail" : "base"]));
  const keys = [...new Set(keyOf.flat())];
  const g = groups(keys);
  const reasons = [];
  // A commit naming steps of two stories ties them together on its own.
  keyOf.forEach((ks, i) => { for (const k of ks.slice(1)) if (g.union(ks[0], k)) reasons.push({ a: ks[0], b: k, why: `commit ${short(commits[i].sha)} names steps of both` }); });
  const unitOf = (i) => g.find(keyOf[i][0]);
  for (let changed = true; changed;) {
    changed = false;
    const first = new Map();
    commits.forEach((_, i) => { const u = unitOf(i); if (!first.has(u)) first.set(u, i); });
    const pos = (u) => (u === "base" ? -1 : first.get(u));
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
  return [...units.values()].sort((a, b) => (a.root === "base" ? -1 : b.root === "base" ? 1 : a.firstIndex - b.firstIndex));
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
 * Lay the plan down: { sprint, base, head, target, units: [...] } or { error }.
 * `nothing: true` marks the errors that mean the sprint has nothing to deliver.
 * Pure over the repository and data folder; writes nothing.
 */
export function buildPlan(dataDir, { base: baseFlag = null, head: headFlag = null, onto = null } = {}) {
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
  // A merge commit cannot be replayed as one pick; refusing is the honest answer.
  const merge = commits.find((c) => c.merge);
  if (merge) return { error: `the sprint's history has a merge commit (${short(merge.sha)} ${merge.subject}); one branch per story needs a straight line of commits` };
  const ids = [...new Set(commits.flatMap((c) => c.subject.match(STEP_IN_SUBJECT) || []))];
  const owners = stepOwners(dataDir, ids);
  const parents = taskParents(dataDir, ids.filter((id) => !owners.get(id)?.story));
  const ownerOf = (id) => owners.get(id)?.story || parents.get(id) || null;
  const tickets = displayIds(dataDir);
  const cfg = readDeliver(dataDir);
  const raw = planUnits(commits, ownerOf);
  const storiesOf = (u) => [...u.members].filter((m) => m !== "base" && m !== "tail").sort((x, y) => (x < y ? -1 : 1));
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
    return { id: keys.join("+"), stories, tickets: stories.map((s) => ticketOf(tickets, s)).filter(Boolean), commits: u.commits, files: [...u.files].sort(), branch: cfg.prefix + names.map(slug).join("-"), together };
  });
  const seen = new Map();
  for (const u of units) {
    if (seen.has(u.branch)) return { error: `units ${seen.get(u.branch)} and ${u.id} would both be cut as ${u.branch}; give one of the stories another ticket key` };
    seen.set(u.branch, u.id);
  }
  // The branch the head was read from, so a commit added after the plan (a late review fix) is noticed.
  const headBranch = headRef === "HEAD" ? git(["symbolic-ref", "-q", "HEAD"], repo) : git(["rev-parse", "--symbolic-full-name", headRef], repo);
  return { sprint, repo, base: b.sha, head, head_ref: headBranch || head, head_tree: treeOf(head, repo), target: onto || b.target || null, onto: onto || null, units };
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
  return {
    sprint: plan.sprint, base: plan.base, head: plan.head, head_ref: plan.head_ref, head_tree: plan.head_tree,
    target: plan.target, onto: plan.onto, planned_at: new Date().toISOString(), cut_at: null,
    cut_branches: ok ? old.cut_branches ?? [] : [],
    cut_shas: ok ? old.cut_shas ?? {} : {},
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
  const keys = String(u.id).split("+");
  if (keys.includes("base")) parts.unshift("## Shared changes", "", "Commits of the sprint that belong to no single story (conflict fixes, refactoring). The story branches stack on these.", "");
  if (keys.includes("tail")) parts.push("## Later changes", "", "Commits made after the last story's (a changelog, a late fix) that name no story. They stack on the story branches.", "");
  const title = titles.length
    ? `${titles.map((t) => t.name).join(", ")}: ${titles.map((t) => t.title).join("; ")}`
    : `${sprint ?? "sprint"}: ${keys.includes("tail") && !keys.includes("base") ? "later changes" : "shared changes"}`;
  const builtFrom = short(state?.head ?? "");
  const stack = below ? `stacks on ${below}` : state?.target ? `goes into ${state.target}, from the sprint's base ${short(state?.base ?? "")}` : `stacks on ${short(state?.base ?? "")} (the sprint's base)`;
  const body = [
    ...parts,
    ...(u.together ? [`Note: ${u.together}.`, ""] : []),
    "## How it was built", "",
    `Built and tested as part of ${builtFrom}; ${stack}.`,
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
  "         deliver plan [--base <ref>] [--head <ref>] [--onto <branch>] [--json]\n" +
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
  const plan = buildPlan(dataDir, { base: o.base ?? null, head: o.head ?? null, onto });
  if (plan.error) refuse(plan.error);
  const prior = readState(dataDir, plan.sprint);
  const state = mergeState(prior, plan);
  writeState(dataDir, state);
  if (prior?.parked_sprint && !o.json) say(`The owner's park of ${plan.sprint} ("${prior.parked_sprint.answer}") is lifted: the delivery is planned again.`);
  logEvent(dataDir, "deliver_planned", { sprint: plan.sprint, base: plan.base, head: plan.head, target: state.target, units: state.units.length, together: state.units.filter((u) => u.together).length });
  if (o.json) {
    // Each unit's pull request text, so the session uses it word for word. The stored `pr` is the link; it is `pr.url` here.
    // `target`: the branch each pull request goes into (the bottom one's main line, then the branch below), as deliver.md reads it.
    say(JSON.stringify({ ...state, units: state.units.map((u, i) => { const t = prText(dataDir, u); return { ...u, target: i === 0 ? state.target ?? null : state.units[i - 1].branch, pr: { title: t?.title ?? null, body: t?.body ?? null, url: u.pr ?? null } }; }) }));
    return;
  }
  const lines = [`DELIVER PLAN ${plan.sprint}: ${state.units.length} unit(s), ${short(plan.base)}..${short(plan.head)}, stacked in this order, the bottom one into ${state.target ?? "a branch not known yet (deliver plan --onto <branch>)"}`, "| # | Unit | Branch | Commits | Files |", "|---|---|---|---|---|"];
  state.units.forEach((u, i) => lines.push(`| ${i + 1} | ${u.id}${u.tickets.length ? ` (${u.tickets.join(", ")})` : ""} | ${u.branch} | ${u.commits.length} | ${u.files.length} |`));
  for (const u of state.units) if (u.together) lines.push(`  ${u.together}`);
  lines.push(`Next: shipyard-data deliver cut${readDeliver(dataDir).mode === "off" ? " (needs the owner's go first: shipyard-data deliver allow)" : ""}`);
  say(lines.join("\n"));
}

/** A temporary worktree this file made (a killed cut leaves one): only such a path is ever removed. */
function ourTemp(path) {
  if (!path) return false;
  const p = resolve(String(path));
  return p.startsWith(resolve(tmpdir())) && basename(dirname(p)).startsWith("shipyard-deliver-") && basename(p) === "wt";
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
  const moved = headMoved(dataDir, state);
  if (moved) refuse(`${moved}: shipyard-data deliver plan, then cut`);
  const names = state.units.map((u) => u.branch);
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
  const tmp = mkdtempSync(join(tmpdir(), "shipyard-deliver-"));
  const wt = join(tmp, "wt");
  state.cutting = { worktree: wt, branches: leftBranches };
  writeState(dataDir, state);
  let failure = null;
  const cuts = [];
  try {
    const add = gitRun(["worktree", "add", "--detach", "-q", wt, state.base], repo);
    if (!add.ok) { failure = `could not make a temporary worktree: ${add.err}`; }
    let below = state.target ?? null;
    for (const u of failure ? [] : state.units) {
      for (const sha of u.commits) {
        const who = (git(["log", "-1", "--format=%cn%x1f%ce%x1f%cI", sha], repo) ?? "").split("\x1f");
        const env = who.length === 3 ? { ...process.env, GIT_COMMITTER_NAME: who[0], GIT_COMMITTER_EMAIL: who[1], GIT_COMMITTER_DATE: who[2] } : undefined;
        // Unsigned on purpose: a signature carries the time it was made, so with commit.gpgSign on every
        // re-cut gave an unchanged unit a new sha and moved its branch (and its pull request) for nothing.
        // Probed: with a time-stamping signer, the story below a fixed one moved; with this, it stays.
        // Only deliver's own picks in its temporary worktree; the project's config is not changed.
        const pick = gitRun(["-c", "commit.gpgsign=false", "cherry-pick", "--allow-empty", "--keep-redundant-commits", sha], wt, env);
        if (!pick.ok) { gitRun(["cherry-pick", "--abort"], wt); failure = `unit ${u.id}: commit ${short(sha)} does not apply on the units before it (${pick.err})`; break; }
      }
      if (failure) break;
      const tip = git(["rev-parse", "HEAD"], wt);
      if (!tip) { failure = `unit ${u.id}: the picked commits could not be read back`; break; }
      cuts.push({ id: u.id, branch: u.branch, sha: tip, stacks_on: below });
      below = u.branch;
    }
    if (!failure) {
      const top = treeOf("HEAD", wt);
      if (!top || top !== treeOf(state.head, repo)) failure = `the top of the stack does not have the reviewed tree of ${short(state.head)}; the split would ship something nobody tested`;
    }
  } finally {
    gitRun(["worktree", "remove", "--force", wt], repo);
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* temp folder: best effort */ }
    gitRun(["worktree", "prune"], repo);
  }
  const ontoText = (c) => c.stacks_on ?? `${short(state.base)}, no target branch known`;
  if (failure || dryRun) {
    restoreLeft();
    writeState(dataDir, state);
    if (failure) refuse(`nothing was cut: ${failure}`);
    say([`DRY RUN: ${cuts.length} branch(es) would be cut and the top matches ${short(state.head)}. Nothing was kept.`, ...cuts.map((c) => `  ${c.branch} -> ${short(c.sha)} (stacks on ${ontoText(c)})`)].join("\n"));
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
  say([`CUT: ${cuts.length} branch(es), each on top of the one before; the top matches ${short(state.head)}. Nothing was pushed.`, ...cuts.map((c) => `  ${c.branch} -> ${short(c.sha)} (stacks on ${ontoText(c)})`), "Next: shipyard-data deliver next"].join("\n"));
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
  const lines = [`DELIVER ${label} · ${sprint} · ${state.parked_sprint ? `parked by the owner ("${state.parked_sprint.answer}")` : state.cut_at ? "cut" : "planned, not cut"} · ${ticketLine}`, "| Unit | Branch | PR | State | Rounds |", "|---|---|---|---|---|"];
  for (const u of state.units) lines.push(`| ${u.id} | ${u.branch} | ${u.pr ?? "-"} | ${u.parked ? `parked (${u.state ?? "no pull request"})` : u.state ?? "-"}${u.needs_push ? ", push again" : ""} | ${u.rounds ?? 0}/${cfg.max_rounds} |`);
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
  const fixHow = (u) => `file a land-now task with --parent ${u.stories?.[0] ?? u.id} and build it on the sprint's working branch, never on ${u.branch}; then shipyard-data deliver plan, deliver cut, and the push deliver next names`;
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
  const o = parseFlags(args.filter((a) => a !== "--dry-run"), usage);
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
