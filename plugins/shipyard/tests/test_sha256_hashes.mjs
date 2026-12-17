/** #16: a repository with SHA-256 object names has 64-character commit hashes; each is taken where a 40-character one is. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHA_RE, FULL_SHA_RE } from "../bin/vocab.mjs";

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin", "shipyard-data.mjs");
const SHA1 = "0123456789abcdef0123456789abcdef01234567";
const SHA256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("the hash shapes: abbreviated or whole, SHA-1 or SHA-256", () => {
  for (const ok of ["0123456", SHA1, SHA256, SHA256.toUpperCase(), SHA256.slice(0, 50)]) assert.ok(SHA_RE.test(ok), ok);
  for (const bad of ["012345", `${SHA256}0`, "0123456g", ""]) assert.ok(!SHA_RE.test(bad), bad);
  for (const ok of [SHA1, SHA256]) assert.ok(FULL_SHA_RE.test(ok), ok);
  for (const bad of [SHA1.slice(0, 39), `${SHA1}0`, SHA256.slice(0, 63), "0123456"]) assert.ok(!FULL_SHA_RE.test(bad), bad);
});

test("story-review record takes a 64-character --head", () => {
  const base = mkdtempSync(join(tmpdir(), "sha256-review-"));
  try {
    const d = join(base, "projects", "abc123abc123");
    for (const sub of ["spec/stories", "spec/steps", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
    writeFileSync(join(d, ".project-root"), "/nonexistent\n");
    writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\n- P001\n");
    writeFileSync(join(d, "spec/steps/P001-x.md"), "---\nid: \"P001\"\ntype: step\nkind: feature\nstory: S001\nstatus: done\n---\n");
    const r = spawnSync("node", [CLI, "story-review", "record", "S001", "--verdict", "approve", "--spec", "PASS", "--gaps", "0", "--code", "CLEAN", "--head", SHA256, "--data-dir", d], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").includes(SHA256), "the whole hash is recorded");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

function sha256Repo(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "sha256-repo-")));
  const repo = join(base, "repo");
  mkdirSync(repo); mkdirSync(join(base, "plugindata"));
  const g = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  if (g("init", "-q", "--object-format=sha256", "-b", "main").status !== 0) { rmSync(base, { recursive: true, force: true }); t.skip("this git has no SHA-256 repositories"); return null; }
  g("config", "user.email", "dev@example.com"); g("config", "user.name", "Dev");
  writeFileSync(join(repo, "a.txt"), "1\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: join(base, "plugindata") };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PID", "CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDE_PROJECT_DIR"]) delete env[k];
  const run = (...args) => spawnSync("node", [CLI, ...args], { encoding: "utf8", cwd: repo, env });
  assert.equal(run("onboarding", "bootstrap").status, 0);
  const d = run().stdout.trim();
  mkdirSync(join(d, "sprints", "current"), { recursive: true });
  writeFileSync(join(d, "sprints", "current", "SPRINT.md"), "---\nid: sprint-001\nstatus: planned\n---\n\n## Waves\n");
  return { base, repo, d, g, run, head: () => g("rev-parse", "HEAD").stdout.trim() };
}

test("in a SHA-256 repository the sprint start records base_sha and anchor-commit takes the hash", (t) => {
  const f = sha256Repo(t);
  if (!f) return;
  try {
    const head = f.head();
    assert.equal(head.length, 64);
    let r = f.run("sprint", "set", "started_at", "2026-12-09T10:00:00Z");
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(join(f.d, "sprints", "current", "SPRINT.md"), "utf8"), new RegExp(`^base_sha: ${head}$`, "m"));
    r = f.run("anchor-commit", "P001", head);
    assert.equal(r.status, 0, r.stderr);
    const anchored = readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "task_commit_anchored").pop();
    assert.equal(anchored.sha, head);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
