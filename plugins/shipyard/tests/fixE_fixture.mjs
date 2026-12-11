/** Shared fixture for the test_fixE_* mutation tests: a repository, a data folder under a temp plugin data root, a CLI runner. Not a test file. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const BIN = join(ROOT, "bin");
const CLI = join(BIN, "shipyard-data.mjs");
export const sha = (b) => createHash("sha256").update(b).digest("hex");

/** A small module: one branch the tests reach, one constant no test reads. */
export const CALC = ["export function size(n) {", "  if (n > 10) return 'big';", "  return 'small';", "}", "export const LIMIT = 3;", ""].join("\n");
/** Tests of the module; FIXE_RED=1 makes them fail without a mutant (a flaky environment). */
export const TEST = [
  "import { size } from '../src/calc.mjs';",
  "const ms = Number(process.env.FIXE_SLOW_MS || 0); if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);",
  "let bad = 0;",
  "const check = (name, ok) => { console.log(`${ok ? 'ok' : 'not ok'} 1 - ${name}`); if (!ok) bad++; };",
  "check('eleven is big', size(11) === 'big');",
  "check('ten is small', size(10) === 'small');",
  "if (process.env.FIXE_RED) check('environment', false);",
  "process.exitCode = bad ? 1 : 0;",
  "",
].join("\n");

/**
 * A project for one story S001: P001 writes src/calc.mjs, P002 its test.
 * `budget`: execution.mutants_per_story (null leaves the key out: the default).
 * `probe`: the story's user_flow_probe block lines (kind and command).
 */
export function project({ budget = 6, probe = ["  kind: auto", "  command: node test/calc.test.mjs"], calc = CALC, test = TEST, extraConfig = [], sprintEvents = true, extraFiles = {}, provedTouches = ["src/calc.mjs"], codeFile = "src/calc.mjs" } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "fixE-")));
  const repo = join(base, "repo");
  const pd = join(base, "pd");
  for (const p of [repo, pd, join(repo, "src"), join(repo, "test")]) mkdirSync(p, { recursive: true });
  const git = (...a) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" });
  writeFileSync(join(repo, "README.md"), "x\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "base");
  const baseSha = git("rev-parse", "HEAD").stdout.trim();
  mkdirSync(dirname(join(repo, codeFile)), { recursive: true });
  writeFileSync(join(repo, codeFile), calc);
  for (const [p, body] of Object.entries(extraFiles)) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), body); }
  git("add", "-A"); git("commit", "-q", "-m", "P001 calc");
  const unitSha = git("rev-parse", "HEAD").stdout.trim();
  writeFileSync(join(repo, "test", "calc.test.mjs"), test);
  git("add", "-A"); git("commit", "-q", "-m", "P002 tests");
  const testSha = git("rev-parse", "HEAD").stdout.trim();
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "fixE" };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES", "CLAUDE_CONFIG_DIR", "SHIPYARD_MUTATION_BOX_MS", "FIXE_RED", "FIXE_SLOW_MS"]) delete env[k];
  mkdirSync(env.TMPDIR, { recursive: true });
  const d = spawnSync(process.execPath, ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  if (!d.startsWith(pd)) throw new Error(`the data folder escaped the temp plugin data root: ${d}`);
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), ["---", "config_version: 5", "execution:", "  verify: milestone", "  build_gate: false", "  code_review: false", ...(budget === null ? [] : [`  mutants_per_story: ${budget}`]), ...extraConfig, "---", ""].join("\n"));
  const story = (lines) => writeFileSync(join(d, "spec/stories/S001-calc.md"), ["---", "id: S001", "type: feature", "status: in-progress", ...(lines ? ["user_flow_probe:", ...lines] : []), "---", ""].join("\n"));
  story(probe);
  writeFileSync(join(d, "spec/steps/P001-calc.md"), `---\nid: "P001"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nunit: true\nproved_by: ["AC-1"]\ntouches: ${JSON.stringify(provedTouches)}\n---\n`);
  writeFileSync(join(d, "spec/steps/P002-calc.md"), '---\nid: "P002"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\nproves: ["AC-1"]\ntouches: ["test/calc.test.mjs"]\n---\n');
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: active\nbase_sha: ${baseSha}\nstarted_at: 2026-12-10T08:00:00Z\nstories: [S001]\n---\n\n## Waves\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n`);
  const ev = (o) => JSON.stringify({ ts: new Date().toISOString(), ...(sprintEvents ? { sprint: "sprint-001" } : {}), ...o });
  writeFileSync(join(d, ".shipyard-events.jsonl"), [ev({ type: "task_commit_anchored", task: "P001", sha: unitSha }), ev({ type: "task_commit_anchored", task: "P002", sha: testSha })].join("\n") + "\n");
  const data = (args, extraEnv = {}) => { const r = spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { cwd: repo, env: { ...env, ...extraEnv }, encoding: "utf8", timeout: 240000 }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  const mdir = join(d, "sprints/current/mutation");
  const result = () => { try { return JSON.parse(readFileSync(join(mdir, "S001.json"), "utf8")); } catch { return null; } };
  const setResult = (rec) => { mkdirSync(mdir, { recursive: true }); writeFileSync(join(mdir, "S001.json"), JSON.stringify(rec, null, 2)); };
  const file = (fl = "src/calc.mjs") => readFileSync(join(repo, fl));
  const events = () => readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const head = () => git("rev-parse", "HEAD").stdout.trim();
  return { base, repo, pd, d, env, git, data, mdir, result, setResult, file, events, head, story, baseSha, unitSha, testSha, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}
