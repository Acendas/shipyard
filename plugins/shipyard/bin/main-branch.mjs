/**
 * Does `git.main_branch` name a branch this repository has? (4.1.0)
 *
 * Seen live: config.md said `main_branch: main`, the template's default, in a repository with no branch of
 * that name; nothing said so until a planning session noticed by hand. `doctor` and the status dashboard
 * report it with the fix (`shipyard-data config set main-branch <name>`). It only reports: the value is the
 * owner's, and is never changed here.
 *
 * Quiet on purpose when it cannot be sure: no value, no repository (the `.project-root` breadcrumb only, never
 * the current directory), an unreadable one, an unborn branch HEAD already names, or a name that exists only
 * as a remote-tracking branch.
 */
import { execFileSync } from "node:child_process";
import { repoFor } from "./branches.mjs";
import { readBlockScalar } from "./config-read.mjs";

const git = (root, args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim();

/** null, or { configured, current } (`current` is "" on a detached head). */
export function mainBranchProblem(dataDir) {
  let name;
  try { name = readBlockScalar(dataDir, "git", "main_branch"); } catch { return null; }
  if (!name) return null;
  const root = repoFor(dataDir);
  if (!root) return null;
  let current = "";
  try { current = git(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]); } catch { current = ""; } // detached
  if (current === name) return null;
  try {
    if (git(root, ["for-each-ref", "--format=%(refname)", `refs/heads/${name}`, `refs/remotes/*/${name}`])) return null;
  } catch { return null; } // not a readable repository
  return { configured: name, current };
}

/** One line for a person, with the fix. */
export function mainBranchMessage(p) {
  return `git.main_branch names a branch this repository does not have (${p.configured}); ` +
    (p.current
      ? `the checked-out branch is ${p.current}. Fix: shipyard-data config set main-branch ${p.current}`
      : "the checked-out commit is on no branch. Fix: shipyard-data config set main-branch <the branch your work merges into>");
}
