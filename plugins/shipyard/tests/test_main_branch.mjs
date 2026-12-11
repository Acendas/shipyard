/**
 * 4.1.0, seen live: config.md said `git.main_branch: main` (the template's default) in a repository with no
 * branch of that name, and nothing said so until a planning session noticed by hand. `doctor` and the status
 * dashboard report it with the command that fixes it; neither changes the value itself.
 *
 * Run: node --test tests/test_main_branch.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mainBranchProblem } from "../bin/main-branch.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const CONTEXT = join(ROOT, "bin", "shipyard-context.mjs");

function project(branch, { commit = true, sub = "" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "main-branch-"));
  const repo = join(root, "repo"); const data = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(data, { recursive: true });
  const g = (...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", branch);
  if (commit) g("commit", "-q", "--allow-empty", "-m", "init");
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data };
  delete env.SHIPYARD_DATA; delete env.CLAUDE_SESSION_ID; delete env.CLAUDE_CODE_SESSION_ID; delete env.CLAUDE_PROJECT_DIR; delete env.CLAUDE_PID;
  const cwd = sub ? join(repo, sub) : repo;
  if (sub) mkdirSync(cwd, { recursive: true });
  const run = (args) => { const r = spawnSync("node", [CLI, ...args], { cwd, env, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  const ctx = (args) => { const r = spawnSync("node", [CONTEXT, ...args], { cwd, env, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  const init = run(["init"]);
  const d = init.out.trim();
  if (init.code !== 0 || !isAbsolute(d)) throw new Error(`fixture: init failed ${init.err}`);
  assert.equal(run(["onboarding", "bootstrap"]).code, 0);
  return { root, repo, d, g, run, ctx, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const configured = (d) => (readFileSync(join(d, "config.md"), "utf8").match(/^ {2}main_branch:\s*(\S+)/m) || [])[1];

test("doctor and the dashboard report a main branch the repository does not have, with the fix; the value is left alone", () => {
  const p = project("trunk");
  try {
    assert.equal(configured(p.d), "main", "the template's default");
    assert.deepEqual(mainBranchProblem(p.d), { configured: "main", current: "trunk" });
    let r = p.run(["doctor", "--data-dir", p.d]);
    // a warning, never a finding: an unattended /ship-execute stops on an unfixable doctor finding
    assert.equal(r.code, 0, `doctor exits 0 with only this problem:\n${r.out}`);
    assert.match(r.out, /no issues found/);
    assert.match(r.out, /^warning: \[config-main-branch\] git\.main_branch names a branch this repository does not have \(main\); the checked-out branch is trunk/m);
    assert.match(r.out, /shipyard-data config set main-branch trunk/);
    assert.match(p.ctx(["status-dashboard"]).out, /^SHIPYARD_MAIN_BRANCH_MISSING: git\.main_branch names a branch this repository does not have \(main\); the checked-out branch is trunk\. Fix: shipyard-data config set main-branch trunk$/m);
    assert.equal(configured(p.d), "main", "reporting never changes the value");

    // the owner's fix, through the CLI
    r = p.run(["config", "set", "main-branch", "trunk", "--data-dir", p.d]);
    assert.equal(r.code, 0, r.err);
    assert.equal(configured(p.d), "trunk");
    assert.equal(mainBranchProblem(p.d), null);
    assert.doesNotMatch(p.run(["doctor", "--data-dir", p.d]).out, /config-main-branch/);
    assert.doesNotMatch(p.ctx(["status-dashboard"]).out, /SHIPYARD_MAIN_BRANCH_MISSING/);
    r = p.run(["config", "set", "main-branch", "a..b", "--data-dir", p.d]);
    assert.equal(r.code, 2); assert.match(r.err, /"a\.\.b" is not a valid main-branch/, "a name git would not take is refused");
  } finally { p.cleanup(); }
});

test("a branch that exists, a remote-tracking copy, an unborn branch, a detached head and an unreadable repository", () => {
  // the configured branch exists while another is checked out: nothing to say
  let p = project("main");
  try {
    p.g("switch", "-q", "-c", "feature/x");
    assert.equal(mainBranchProblem(p.d), null);
    // only a remote-tracking copy: the name is real, nothing to say
    p.g("update-ref", "refs/remotes/origin/develop", "HEAD");
    p.run(["config", "set", "main-branch", "develop", "--data-dir", p.d]);
    assert.equal(mainBranchProblem(p.d), null);
    // a detached head names no branch to suggest; the problem is still reported
    p.run(["config", "set", "main-branch", "release", "--data-dir", p.d]);
    p.g("switch", "-q", "--detach", "HEAD");
    assert.deepEqual(mainBranchProblem(p.d), { configured: "release", current: "" });
    assert.match(p.run(["doctor", "--data-dir", p.d]).out, /the checked-out commit is on no branch[\s\S]*shipyard-data config set main-branch <the branch your work merges into>/);
    // a repository that cannot be read reports nothing
    writeFileSync(join(p.d, ".project-root"), join(p.root, "nowhere") + "\n");
    assert.equal(mainBranchProblem(p.d), null);
  } finally { p.cleanup(); }
  // a new repository with no commits: HEAD names main before the branch exists
  p = project("main", { commit: false });
  try { assert.equal(mainBranchProblem(p.d), null); } finally { p.cleanup(); }
});

test("a project in a folder of its repository is checked against that repository", () => {
  const p = project("trunk", { sub: "app" });
  try {
    assert.deepEqual(mainBranchProblem(p.d), { configured: "main", current: "trunk" });
  } finally { p.cleanup(); }
});
