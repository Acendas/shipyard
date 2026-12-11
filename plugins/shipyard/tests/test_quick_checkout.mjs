/**
 * GitHub issue 11: `quick start` read the branch from the checkout named in the data folder's `.project-root`
 * breadcrumb, not from the one the person stands in. With several checkouts of one repository sharing a data
 * folder, the breadcrumb named another worktree and the start refused with that worktree's branch.
 * Now the current checkout is used when it is a checkout of the same repository; otherwise nothing changes
 * (`--data-dir A` typed inside repository B still never touches B).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const RESOLVER = join(ROOT, "bin", "shipyard-resolver.mjs");
const genv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

function repo(root, name) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: genv }).trim();
  g("init", "-q", "-b", "main"); writeFileSync(join(dir, "a.txt"), "a\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  return { dir, g };
}

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "quick-co-")));
  const data = join(root, "data");
  mkdirSync(data, { recursive: true });
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: "S1" };
  delete env.SHIPYARD_DATA; delete env.CLAUDE_PID; delete env.CLAUDE_PROJECT_DIR;
  const run = (cwd, args) => { const r = spawnSync("node", [CLI, ...args], { cwd, env, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  const where = (cwd) => spawnSync("node", [RESOLVER, "data-dir"], { cwd, env, encoding: "utf8" }).stdout.trim();
  return { root, run, where, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("issue 11: quick start takes the branch of the checkout the person is in, not the one the breadcrumb names", () => {
  const s = setup();
  try {
    const main = repo(s.root, "main");
    assert.equal(s.run(main.dir, ["onboarding", "bootstrap"]).code, 0);
    const home = s.where(main.dir);
    // another checkout of the same repository, on its own branch, wrote the shared folder's breadcrumb last
    const wt = join(s.root, "wt-a");
    main.g("worktree", "add", "-q", "-b", "feature-a", wt);
    writeFileSync(join(home, ".project-root"), wt + "\n");

    main.g("switch", "-q", "-c", "new-branch");
    const r = s.run(main.dir, ["quick", "start", "export the report"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Started quick-001 on branch new-branch/);
    assert.equal(main.g("config", "--get", "branch.new-branch.shipyard-quick"), "quick-001");
    assert.equal(s.where(main.dir), join(home, "quick", "quick-001"), "the next command in this checkout works in the run's folder");
    assert.equal(spawnSync("git", ["config", "--get", "branch.feature-a.shipyard-quick"], { cwd: wt }).status, 1, "the other worktree's branch is not bound");
  } finally { s.cleanup(); }
});

test("issue 11: --data-dir A typed inside an unrelated repository B still uses A's own checkout and leaves B alone", () => {
  const s = setup();
  try {
    const a = repo(s.root, "repo-a");
    assert.equal(s.run(a.dir, ["onboarding", "bootstrap"]).code, 0);
    const homeA = s.where(a.dir);
    a.g("switch", "-q", "-c", "feat-a");
    const b = repo(s.root, "repo-b");
    b.g("switch", "-q", "-c", "feat-b");

    const r = s.run(b.dir, ["quick", "start", "export the report", "--data-dir", homeA]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /on branch feat-a/);
    assert.equal(a.g("config", "--get", "branch.feat-a.shipyard-quick"), "quick-001");
    assert.equal(spawnSync("git", ["config", "--get", "branch.feat-b.shipyard-quick"], { cwd: b.dir }).status, 1, "B is not touched");
    assert.equal(existsSync(join(homeA, "quick", "quick-001", "quick.json")), true);
  } finally { s.cleanup(); }
});
