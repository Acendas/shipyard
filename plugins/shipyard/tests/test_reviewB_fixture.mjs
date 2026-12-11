/**
 * Shared fixture for the test_reviewB_* files (no tests of its own): a
 * repository with one story (S001, a cart) of two done steps, a started
 * sprint, and a data folder. Neutral names only.
 */
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const LOG = ".shipyard-events.jsonl";

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" }).trim();
}
function commit(repo, files, msg) {
  for (const [p, body] of Object.entries(files)) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), body); }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", msg);
  return git(repo, "rev-parse", "HEAD");
}
export const lines = (n, tag) => Array.from({ length: n }, (_, i) => `${tag} line ${i + 1}`).join("\n") + "\n";

export function fixture({ config = "", dod = "" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "reviewB-"));
  const repo = join(base, "repo");
  const d = join(base, "data");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  const b0 = commit(repo, { "README.md": "x\n" }, "init");
  const p1 = commit(repo, { "src/cart.ts": lines(20, "cart"), "src/pay.ts": lines(20, "pay") }, "feat(P001): cart");
  const p2 = commit(repo, { "test/cart.test.ts": lines(10, "test") }, "test(P002): cart");
  for (const s of ["spec/stories", "spec/steps", "sprints/current"]) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  max_patch_tasks: 20\n${config}---\n`);
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: in-progress\nbase_sha: ${b0}\nstories: [S001]\nstarted_at: 2026-12-01T10:00:00Z\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001, P002]\n`);
  const step = (id, extra = "") => writeFileSync(join(d, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntitle: "s"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\ndependencies: []\n${extra}created: 2026-12-01\n---\n`);
  step("P001", 'touches: ["src/cart.ts", "src/pay.ts"]\nacceptance_probe: "npm test -- cart"\n');
  step("P002", 'touches: ["test/cart.test.ts"]\nproves: [AC-1]\nacceptance_probe: "npm test -- cart.test"\n');
  writeFileSync(join(d, "spec/stories/S001-cart.md"), `---\nid: S001\ntitle: "cart"\ntype: story\nstatus: in-progress\nstory_points: 3\nsteps: [P001, P002]\n---\n${dod ? `\n## Definition of Done\n\n${dod}` : ""}`);
  const ev = (o) => appendFileSync(join(d, LOG), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", ...o }) + "\n");
  ev({ type: "sprint_started" });
  ev({ type: "task_commit_anchored", task: "P001", sha: p1 });
  ev({ type: "task_commit_anchored", task: "P002", sha: p2 });
  ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_1_dispatch" });
  const events = () => readFileSync(join(d, LOG), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { encoding: "utf8", cwd: repo });
  const ret = (name, text) => { const p = join(base, name); writeFileSync(p, text); return p; };
  return { base, repo, d, b0, p1, p2, ev, events, cli, ret, commit: (f, m) => commit(repo, f, m), cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

/** A code-review return; each finding [concern, file, line, summary, kind?, class?]. */
export const RET = (findings, read = ["src/cart.ts", "src/pay.ts", "test/cart.test.ts"], head = []) => [
  findings.length ? "STATUS: FINDINGS" : "STATUS: CLEAN", `FINDINGS: ${findings.length}`, "SCOPE: feature", "TARGETS: S001", ...head,
  `READ: ${read.join(", ")}`, "NOT_READ: none", ...(findings.length ? ["-----"] : []),
  ...findings.flatMap(([concern, file, line, what, kind, cls]) => [`[${concern}][confidence:90] ${what}`, `  file: ${file}:${line}`, ...(kind ? [`  kind: ${kind}`] : []), ...(cls ? [`  class: ${cls}`] : []), "  reason: a case"]),
].join("\n") + "\n";

