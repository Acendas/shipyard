/**
 * GitHub issue 14: the anchor `shipyard/keep-<step>` was shared by every run on one repository. Two runs that
 * reuse a step id (two data folders, or a sprint and a quick run) moved each other's anchor, and the earlier
 * run's wave check then called its own returned commit "dangling". An anchor is now scoped to the data folder
 * that wrote it (`shipyard/keep-<scope>.<step>`); an old unscoped anchor still counts for the run that sees it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { anchorRef, anchorScope } from "../bin/branches.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

/** One repository, two data folders (two plugin data roots), each a run of its own. */
function twoRuns() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "anchor-")));
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  g("init", "-q", "-b", "main"); writeFileSync(join(repo, "a.txt"), "a\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  const runner = (name) => {
    const data = join(root, `plugin-data-${name}`);
    mkdirSync(data, { recursive: true });
    const env = { ...process.env, CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: `S-${name}` };
    delete env.SHIPYARD_DATA; delete env.CLAUDE_PID; delete env.CLAUDE_PROJECT_DIR;
    const run = (args) => { const r = spawnSync("node", [CLI, ...args], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
    assert.equal(run(["onboarding", "bootstrap"]).code, 0);
    const dataDir = run([]).out.trim();
    const returned = (task, sha) => {
      const dir = join(dataDir, "sprints", "current", ".subagent-returns");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${task}.json`), JSON.stringify({ task, status: "COMPLETE", commit_sha: sha }));
    };
    return { run, dataDir, returned };
  };
  const A = runner("a"), B = runner("b");
  // a commit that only a ref of Shipyard keeps (the boundary rebase rewrote it; its builder branch is gone)
  const orphan = (file) => { g("checkout", "-q", "-b", "tmp"); writeFileSync(join(repo, file), file); g("add", "-A"); g("commit", "-q", "-m", file); const sha = g("rev-parse", "HEAD"); g("checkout", "-q", "main"); g("branch", "-q", "-D", "tmp"); return sha; };
  return { root, repo, g, A, B, orphan, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("issue 14: run A's wave check still passes after run B anchors its own step with the same id", () => {
  const p = twoRuns();
  try {
    assert.notEqual(p.A.dataDir, p.B.dataDir);
    const a8 = p.orphan("a8.txt");
    assert.equal(p.A.run(["anchor-commit", "P008", a8, "--data-dir", p.A.dataDir]).code, 0);
    p.A.returned("P008", a8);
    const b8 = p.orphan("b8.txt");
    assert.equal(p.B.run(["anchor-commit", "P008", b8, "--data-dir", p.B.dataDir]).code, 0);
    p.B.returned("P008", b8);

    const a = p.A.run(["verify-wave-integrated"]);
    assert.equal(a.code, 0, a.err);
    // the reverse direction: B's own anchor was not moved by A either
    const b = p.B.run(["verify-wave-integrated"]);
    assert.equal(b.code, 0, b.err);
    assert.equal(p.g("rev-parse", anchorRef(p.A.dataDir, "P008")), a8);
    assert.equal(p.g("rev-parse", anchorRef(p.B.dataDir, "P008")), b8);
    assert.notEqual(anchorRef(p.A.dataDir, "P008"), anchorRef(p.B.dataDir, "P008"));
  } finally { p.cleanup(); }
});

test("issue 14: an anchor written before the upgrade (unscoped name) still holds its run's commit", () => {
  const p = twoRuns();
  try {
    const a8 = p.orphan("a8.txt");
    p.g("branch", "shipyard/keep-P008", a8); // what 4.1.0 and earlier wrote
    p.A.returned("P008", a8);
    // after the upgrade another run reuses the id: it writes its own ref and the old one stays put
    const b8 = p.orphan("b8.txt");
    assert.equal(p.B.run(["anchor-commit", "P008", b8, "--data-dir", p.B.dataDir]).code, 0);
    assert.equal(p.g("rev-parse", "shipyard/keep-P008"), a8);
    const r = p.A.run(["verify-wave-integrated"]);
    assert.equal(r.code, 0, r.err);
  } finally { p.cleanup(); }
});

test("issue 14: the remedy for a dangling commit names this run's scoped command and never moves another run's anchor", () => {
  const p = twoRuns();
  try {
    const b9 = p.orphan("b9.txt");
    p.B.run(["anchor-commit", "P009", b9, "--data-dir", p.B.dataDir]);
    const a9 = p.orphan("a9.txt");
    p.A.returned("P009", a9); // A's builder returned, nobody anchored it
    const r = p.A.run(["verify-wave-integrated"]);
    assert.equal(r.code, 3);
    assert.ok(r.err.includes(`shipyard-data anchor-commit P009 ${a9} --data-dir "${p.A.dataDir}"`), r.err);
    // following the remedy leaves B's anchor where it was and clears A's gate
    assert.equal(p.A.run(["anchor-commit", "P009", a9, "--data-dir", p.A.dataDir]).code, 0);
    assert.equal(p.g("rev-parse", anchorRef(p.B.dataDir, "P009")), b9);
    assert.equal(p.A.run(["verify-wave-integrated"]).code, 0);
  } finally { p.cleanup(); }
});

test("issue 14: a sweep in run A leaves run B's anchors in place", () => {
  const p = twoRuns();
  try {
    const a1 = p.orphan("a1.txt"), b1 = p.orphan("b1.txt");
    p.A.run(["anchor-commit", "P001", a1, "--data-dir", p.A.dataDir]);
    p.B.run(["anchor-commit", "P001", b1, "--data-dir", p.B.dataDir]);
    const r = p.A.run(["branches", "sweep", "--label", "sprint-a", "--json"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(r.out).archived, 1, "A's own anchor, unmerged, is kept under the archive");
    assert.equal(p.g("rev-parse", `refs/shipyard/archive/sprint-a/${anchorRef(p.A.dataDir, "P001").slice("shipyard/".length)}`), a1);
    assert.equal(p.g("rev-parse", anchorRef(p.B.dataDir, "P001")), b1, "B's anchor is still there");
    assert.match(p.B.run(["branches", "status", "--json"]).out, /"anchors":1/);
  } finally { p.cleanup(); }
});

test("issue 14: an anchor never proves a merge (an anchored but unmerged builder branch still fails the check)", () => {
  const p = twoRuns();
  try {
    const wt = join(p.root, "wt-x");
    p.g("worktree", "add", "-q", "-b", "shipyard/wt-agent-x", wt);
    writeFileSync(join(wt, "x.txt"), "x\n");
    execFileSync("git", ["add", "-A"], { cwd: wt });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x"], { cwd: wt });
    const tip = execFileSync("git", ["rev-parse", "HEAD"], { cwd: wt, encoding: "utf8" }).trim();
    p.A.run(["anchor-commit", "P002", tip, "--data-dir", p.A.dataDir]);
    p.A.returned("P002", tip);
    const r = p.A.run(["verify-wave-integrated"]);
    assert.equal(r.code, 3);
    assert.match(r.err, /shipyard\/wt-agent-x/);
  } finally { p.cleanup(); }
});

test("issue 14: the scope is the data folder itself, the same through a symlink and different for two folders", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "scope-")));
  try {
    const a = join(root, "projects", "abc"), b = join(root, "other", "projects", "abc");
    mkdirSync(a, { recursive: true }); mkdirSync(b, { recursive: true });
    symlinkSync(a, join(root, "link"), "junction");
    assert.equal(anchorScope(join(root, "link")), anchorScope(a));
    assert.notEqual(anchorScope(a), anchorScope(b), "same project hash, two folders: two scopes");
    assert.match(anchorRef(a, "P008"), /^shipyard\/keep-[0-9a-f]{10}\.P008$/);
    execFileSync("git", ["check-ref-format", `refs/heads/${anchorRef(a, "P008")}`]);
    // a folder not made yet (an anchor written before the run's first event) keeps its scope once it exists,
    // also through an unresolved temp path (/var vs /private/var on macOS)
    const raw = mkdtempSync(join(tmpdir(), "scope-late-"));
    try {
      const later = join(raw, "projects", "def");
      const before = anchorScope(later);
      mkdirSync(later, { recursive: true });
      assert.equal(anchorScope(later), before);
      assert.equal(anchorScope(realpathSync(later)), before);
    } finally { rmSync(raw, { recursive: true, force: true }); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
