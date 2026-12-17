/** 4.1: the sprint's starting commit is recorded by the CLI when the sprint starts, once, from the data folder's own repository. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin", "shipyard-data.mjs");

function fixture() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "sprint-base-")));
  const repo = join(base, "repo");
  mkdirSync(repo); mkdirSync(join(base, "plugindata"));
  const g = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "dev@example.com"); g("config", "user.name", "Dev");
  writeFileSync(join(repo, "a.txt"), "1\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  // `sprint set` resolves its data folder the way a session does: from the repository it runs in
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: join(base, "plugindata") };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PID", "CLAUDE_CODE_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDE_PROJECT_DIR"]) delete env[k];
  const run = (...args) => spawnSync("node", [CLI, ...args], { encoding: "utf8", cwd: repo, env });
  assert.equal(run("onboarding", "bootstrap").status, 0);
  const d = run().stdout.trim();
  mkdirSync(join(d, "sprints", "current"), { recursive: true });
  writeFileSync(join(d, "sprints", "current", "SPRINT.md"), "---\nid: sprint-001\nstatus: planned\n---\n\n## Waves\n");
  const head = () => g("rev-parse", "HEAD").stdout.trim();
  const sprint = () => readFileSync(join(d, "sprints", "current", "SPRINT.md"), "utf8");
  return { base, repo, d, g, head, run, sprint };
}

test("sprint set status in-progress records base_sha once", () => {
  const f = fixture();
  try {
    let r = f.run("sprint", "set", "goal", "x");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(f.sprint(), /base_sha/, "only the start records it");
    const first = f.head();
    // the build's first act; a template's empty placeholder is not a recorded base
    writeFileSync(join(f.d, "sprints", "current", "SPRINT.md"), f.sprint().replace("status: planned", "status: planned\nbase_sha: null"));
    r = f.run("sprint", "set", "started_at", "2026-12-09T10:00:00Z");
    assert.equal(r.status, 0, r.stderr);
    assert.match(f.sprint(), new RegExp("^base_sha: " + first + "$", "m"));
    writeFileSync(join(f.repo, "a.txt"), "2\n"); f.g("commit", "-qam", "work");
    f.run("sprint", "set", "status", "paused"); f.run("sprint", "set", "status", "in-progress");
    assert.match(f.sprint(), new RegExp("^base_sha: " + first + "$", "m"), "a later start keeps the first one");
    assert.equal(f.sprint().split("base_sha:").length, 2);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("no repository behind the data folder: the sprint still starts, with no base", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, ".project-root"), join(f.base, "gone") + "\n");
    const r = f.run("sprint", "set", "status", "in-progress");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(f.sprint(), /base_sha/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("sprint set started_at / completed_at: `now` is stamped in UTC by the CLI; a time keeps its zone; text is refused (#30)", () => {
  const f = fixture();
  try {
    const before = Date.now();
    let r = f.run("sprint", "set", "started_at", "now");
    assert.equal(r.status, 0, r.stderr);
    const stamped = (f.sprint().match(/^started_at: (.*)$/m) ?? [])[1];
    assert.match(stamped, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.ok(Math.abs(Date.parse(stamped) - before) < 60_000, `${stamped} is the time of the call`);
    // an offset is kept as the same moment, written in UTC like every event's ts
    r = f.run("sprint", "set", "started_at", "2026-12-16T00:04:17-07:00");
    assert.equal(r.status, 0, r.stderr);
    assert.match(f.sprint(), /^started_at: 2026-12-16T07:04:17Z$/m);
    for (const bad of ["next tuesday", "2026-12-16", "2026-12-16T00:04:17", "2026-13-16T00:04:17Z"]) {
      r = f.run("sprint", "set", "started_at", bad);
      assert.equal(r.status, 2, `${bad} is refused`);
      assert.match(r.stderr, /is not a time\. Use `sprint set started_at now`/);
    }
    assert.match(f.sprint(), /^started_at: 2026-12-16T07:04:17Z$/m, "a refused value writes nothing");
    r = f.run("sprint", "set", "completed_at", "now");
    assert.equal(r.status, 0, r.stderr);
    assert.match(f.sprint(), /^completed_at: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/m);
    r = f.run("sprint", "set", "completed_at", "null");
    assert.equal(r.status, 0, "clearing a time still works");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
