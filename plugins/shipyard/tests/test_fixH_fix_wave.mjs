/**
 * fixH (rev-F G3): a wave skips its build and tests as "fix steps only" only
 * when every step's own record is a fix step (`fix_from:`, written by
 * `sprint fix-step add` / `adopt`, 4.1.1 included) AND its creation is on the
 * event log. A `patch_step_created` event alone, which `events emit` can still
 * write, never turns a wave of planned steps into a fix wave.
 *
 * Run: node --test tests/test_fixH_fix_wave.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logEvent } from "../bin/_hook_lib.mjs";

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin", "shipyard-data.mjs");

function project() {
  const root = mkdtempSync(join(tmpdir(), "fixh-wave-"));
  const repo = join(root, "repo"), data = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(data, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: repo });
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID"]) delete env[k];
  const run = (args) => {
    try { return { code: 0, stdout: execFileSync("node", [CLI, ...args], { cwd: repo, env, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }), stderr: "" }; }
    catch (e) { return { code: e.status, stdout: e.stdout ?? "", stderr: e.stderr ?? "" }; }
  };
  const init = run(["init"]);
  const dataDir = init.stdout.trim();
  if (init.code !== 0 || !isAbsolute(dataDir)) throw new Error(`init failed: ${init.stderr}`);
  run(["init-sprint", "sprint-001"]);
  writeFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nfeatures: [F001]\n---\n\n## Waves\n\n### Wave 1\nTasks: [T001, T002]\n");
  mkdirSync(join(dataDir, "spec", "steps"), { recursive: true });
  const step = (id, extra = "") => writeFileSync(join(dataDir, "spec", "steps", `${id}-x.md`), `---\nid: ${id}\ntype: step\nkind: feature\nstory: S001\nstatus: done\n${extra}---\n`);
  for (const s of ["preflight", "salvage", "load", "readiness", "wave_1_dispatch", "wave_1_waiting", "wave_1_recovery", "wave_1_boundary"]) run(["cursor", "advance", "execute", s, "sprint=sprint-001"]);
  const skip = () => run(["cursor", "advance", "execute", "wave_1_verify", "--via", "wave_1_build", "--via", "wave_1_refactor", "--via", "wave_1_tests", "sprint=sprint-001"]);
  return { dataDir, run, step, skip, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("G3: planned steps with an emitted patch_step_created each still run their wave's build and tests", () => {
  const p = project();
  try {
    p.step("T001"); p.step("T002");
    for (const id of ["T001", "T002"]) assert.equal(p.run(["events", "emit", "patch_step_created", `step=${id}`, "source=story-review"]).code, 0);
    const r = p.skip();
    assert.notEqual(r.code, 0, r.stdout);
    assert.match(r.stderr, /--via wave_1_tests is not collapsible/);
  } finally { p.cleanup(); }
});

test("G3: a step with no step file is not a fix step, whatever the log says", () => {
  const p = project();
  try {
    for (const id of ["T001", "T002"]) logEvent(p.dataDir, "patch_step_created", { step: id, source: "story-review", via: "fix-step" });
    assert.notEqual(p.skip().code, 0);
  } finally { p.cleanup(); }
});

test("G3 control: fix steps as `fix-step add` writes them (fix_from + event) still collapse", () => {
  const p = project();
  try {
    p.step("T001", "fix_from: review\n"); p.step("T002", "fix_from: milestone\n");
    for (const id of ["T001", "T002"]) logEvent(p.dataDir, "patch_step_created", { step: id, source: "review", via: "fix-step" });
    const r = p.skip();
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /collapsed 4 stages into one tick/);
  } finally { p.cleanup(); }
});
