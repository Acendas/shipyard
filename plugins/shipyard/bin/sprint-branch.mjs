/**
 * `shipyard-data sprint branch [--json]` and
 * `shipyard-data sprint branch --create <name> --answer "<the owner's words>"` (after 4.1).
 *
 * Why: on a real sprint the planner made the sprint branch by hand
 * (`git checkout -b`) from origin's tip; no verb existed and no skill said who
 * makes it. The base was right that time by luck of the model.
 *
 * The report: the branch the sprint will run on (the checked-out branch),
 * whether it is the main line, and where the main line's tip is, locally and
 * as last fetched. Read-only; Shipyard never contacts a remote.
 *
 * The create: only on the owner's recorded word (`--answer`, logged as
 * `sprint_branch_created`), never on its own. It branches from the newest
 * main-line tip that git already has (the local branch, or the remote-tracking
 * one when the local branch is behind it and nothing else), and only from a
 * checkout with no changed tracked files (it never carries or touches the
 * owner's work). A main line whose local and fetched tips have parted is not
 * guessed: it says so and creates nothing.
 * It refuses (review 413 #6) when HEAD has commits the main tip does not hold
 * (a feature branch the sprint was planned on): `--from-here` branches from
 * HEAD instead, still on the owner's word, and logs the base it used. It also
 * refuses on a branch a quick run is bound to, and when the sprint's
 * `base_sha` would not be in the new branch.
 *   exit 0 done or reported   exit 2 usage   exit 3 refused (the reason says the way through)
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { logEvent } from "./_hook_lib.mjs";
import { repoFor } from "./branches.mjs";
import { readBlockScalar } from "./config-read.mjs";
import { parseFrontmatter } from "./terminal-gate.mjs";
import { quickRunFor } from "./shipyard-resolver.mjs";
import { dispatchedWaves, runningSprint } from "./fix-step.mjs";

const gitOut = (repo, args) => {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", timeout: 10000 });
  return r.status === 0 ? r.stdout.trim() : null;
};
const ok = (repo, args) => spawnSync("git", args, { cwd: repo, encoding: "utf8", timeout: 10000 }).status === 0;
const err = (code, msg) => Object.assign(new Error(msg), { exitCode: code });

/** The main line's name: `git.main_branch`, else origin's HEAD, else main or master when present. */
function mainName(dataDir, repo) {
  let n = null;
  try { n = readBlockScalar(dataDir, "git", "main_branch"); } catch { n = null; }
  if (n) return n;
  const o = gitOut(repo, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]);
  if (o) return o.replace(/^origin\//, "");
  for (const c of ["main", "master"]) if (gitOut(repo, ["rev-parse", "-q", "--verify", `refs/heads/${c}`])) return c;
  return null;
}

/** The report, or { error }. */
export function sprintBranch(dataDir) {
  const repo = repoFor(dataDir);
  if (!repo) return { error: "no project repository is known for this data folder (.project-root)" };
  const current = gitOut(repo, ["symbolic-ref", "--short", "-q", "HEAD"]) || "";
  const main = mainName(dataDir, repo);
  const local = main ? gitOut(repo, ["rev-parse", "-q", "--verify", `refs/heads/${main}`]) : null;
  const fetched = main ? gitOut(repo, ["rev-parse", "-q", "--verify", `refs/remotes/origin/${main}`]) : null;
  let base = local || fetched, relation = "same";
  if (local && fetched && local !== fetched) {
    if (ok(repo, ["merge-base", "--is-ancestor", local, fetched])) { base = fetched; relation = "local behind"; }
    else if (ok(repo, ["merge-base", "--is-ancestor", fetched, local])) { base = local; relation = "local ahead"; }
    else { base = null; relation = "parted"; }
  }
  let planned = "";
  try { planned = String(parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")).branch ?? "").replace(/^["']|["']$/g, "").trim(); } catch { planned = ""; }
  const dirty = gitOut(repo, ["status", "--porcelain", "--untracked-files=no"]);
  return {
    repo, current, detached: !current, main, on_main: Boolean(main) && current === main,
    main_tip: local ? local.slice(0, 10) : null, fetched_tip: fetched ? fetched.slice(0, 10) : null, relation,
    base: base ? base.slice(0, 10) : null, base_sha: base, planned_branch: planned || null,
    clean: dirty === "", dirty_known: dirty !== null,
  };
}

/** The one line readiness says. */
export function branchLine(r) {
  if (r.error) return `sprint branch: unknown (${r.error})`;
  const where = r.detached ? "no branch (detached head)" : r.current;
  const note = r.on_main ? ` — the main line itself; a branch of its own: \`shipyard-data sprint branch --create <name> --answer "<owner's words>"\`` : r.detached ? "" : ` (main line ${r.main ?? "unknown"})`;
  const stale = r.relation === "local behind" ? `; ${r.main} here is behind origin/${r.main} as last fetched` : r.relation === "parted" ? `; ${r.main} and origin/${r.main} have parted` : "";
  return `sprint branch: ${where}${note}${stale}`;
}

export function createBranch(dataDir, name, answer, { fromHere = false } = {}) {
  if (!name || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || name.includes("..")) throw err(2, "--create takes a branch name (letters, digits, . _ / -)");
  if (!answer || !answer.trim()) throw err(3, "Shipyard makes a branch only on the owner's word: ask, then run it again with --answer \"<their words>\"");
  // Once builders ran, the sprint's work is on the checked-out branch: switching away would strand it.
  let sprint = null;
  try { sprint = runningSprint(dataDir); } catch { sprint = null; }
  if (sprint && dispatchedWaves(dataDir, sprint).size) throw err(3, `${sprint.id} has dispatched builders on this branch: a sprint branch is made at readiness, before wave 1, never mid-sprint`);
  const r = sprintBranch(dataDir);
  if (r.error) throw err(3, r.error);
  // A quick run's branch is bound in git config; leaving it sends every command to the project's records (review 413 #6).
  let quick = null;
  try { quick = quickRunFor(r.repo); } catch { quick = null; }
  if (quick) throw err(3, `a quick run (${quick.run}) is bound to the branch ${quick.branch}: a sprint branch is not made from it. Finish the quick run, or the owner switches branch, then run this again`);
  const head = gitOut(r.repo, ["rev-parse", "-q", "--verify", "HEAD"]);
  if (!head) throw err(3, "this checkout has no commit yet");
  let start, from;
  if (fromHere) {
    start = head; from = r.current || head.slice(0, 10);
  } else {
    if (!r.main) throw err(3, "the main line is not known: `shipyard-data config set main-branch <name>`, then run this again");
    if (!r.base_sha) throw err(3, r.relation === "parted" ? `${r.main} and origin/${r.main} have parted: the owner brings ${r.main} up to date, then run this again` : `the main line ${r.main} has no commit here`);
    // HEAD must be the main tip, or behind it with no commits of its own: anything else would be left behind (review 413 #6).
    if (head !== r.base_sha && !ok(r.repo, ["merge-base", "--is-ancestor", head, r.base_sha])) {
      throw err(3, `${r.current || "HEAD"} has commits that ${r.relation === "local behind" ? `origin/${r.main}` : r.main} does not hold; a branch from the main tip would leave them behind. The owner switches to ${r.main} first, or makes the branch from here: \`shipyard-data sprint branch --create ${name} --from-here --answer "<their words>"\``);
    }
    start = r.base_sha; from = r.relation === "local behind" ? `origin/${r.main}` : r.main;
  }
  // The sprint was planned on base_sha: the new branch must hold it, or deliver, fix-step outside and risk count from a point it never had.
  let planned = "";
  try { planned = String(parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")).base_sha ?? "").replace(/^["']|["']$/g, "").trim(); } catch { planned = ""; }
  if (planned && planned !== "null" && planned !== "~" && !ok(r.repo, ["merge-base", "--is-ancestor", planned, start])) {
    throw err(3, `the sprint's base_sha ${planned.slice(0, 10)} is not in ${from} at ${start.slice(0, 10)}: the plan was made on code this branch would not have. Switch to the branch the sprint was planned on and use --from-here, or re-plan the sprint`);
  }
  if (gitOut(r.repo, ["rev-parse", "-q", "--verify", `refs/heads/${name}`])) throw err(3, `a branch ${name} already exists: pick another name, or the owner switches to it`);
  if (!r.dirty_known || !r.clean) throw err(3, "the checkout has changed tracked files: commit them or set them aside (`shipyard-data stray set-aside --reason \"...\"`), then run this again; Shipyard never carries them across");
  const s = spawnSync("git", ["switch", "-c", name, start], { cwd: r.repo, encoding: "utf8", timeout: 20000 });
  if (s.status !== 0) throw err(3, `git switch -c ${name} refused: ${(s.stderr || "").trim().split("\n")[0]}`);
  logEvent(dataDir, "sprint_branch_created", { branch: name, base: start, from, ...(fromHere ? { from_here: true } : {}), answer: answer.trim() });
  return { ...sprintBranch(dataDir), created: name, from_ref: from };
}

export function main(dataDir, args = []) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") o.json = true;
    else if (a === "--from-here") o.fromHere = true;
    else if (a === "--create" || a === "--answer") { o[a.slice(2)] = args[++i]; if (o[a.slice(2)] === undefined) { process.stderr.write(`shipyard-data sprint branch: ${a} needs a value\n`); process.exitCode = 2; return; } }
    else { process.stderr.write(`shipyard-data sprint branch: unknown argument "${a}"\n  usage: sprint branch [--json] | sprint branch --create <name> [--from-here] --answer "<owner's words>"\n`); process.exitCode = 2; return; }
  }
  try {
    const r = o.create !== undefined ? createBranch(dataDir, o.create, o.answer, { fromHere: o.fromHere === true }) : sprintBranch(dataDir);
    if (r.error) { process.stderr.write(`shipyard-data sprint branch: ${r.error}\n`); process.exitCode = 3; return; }
    if (o.json) process.stdout.write(JSON.stringify(r) + "\n");
    else process.stdout.write((r.created ? `created ${r.created} from ${r.from_ref} at ${r.base}\n` : "") + branchLine(r) + "\n");
    return r;
  } catch (e) {
    process.stderr.write(`shipyard-data sprint branch: ${e.message}\n`);
    process.exitCode = e.exitCode ?? 1;
  }
}
