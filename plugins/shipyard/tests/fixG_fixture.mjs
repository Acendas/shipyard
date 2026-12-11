/** Shared fixture for the test_fixG_* files: a temp repository, a started sprint of two stories, a CLI runner. Not a test file. */
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, appendFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

export function git(cwd, ...args) { return execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim(); }
export function commit(repo, files, msg) {
  for (const [p, body] of Object.entries(files)) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), body); }
  git(repo, "add", "-A"); git(repo, "commit", "-q", "--allow-empty", "-m", msg);
  return git(repo, "rev-parse", "HEAD");
}
const lines = (n, tag) => Array.from({ length: n }, (_, i) => `${tag} line ${i + 1}`).join("\n") + "\n";

export function fixture({ config = "" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "fixg-"));
  const repo = join(base, "repo"), d = join(base, "data");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  const b0 = commit(repo, { "README.md": "x\n" }, "init");
  const p1 = commit(repo, { "src/a.ts": lines(20, "a"), "src/b.ts": lines(20, "b") }, "feat(P001): cart");
  const p2 = commit(repo, { "src/c.ts": lines(10, "c") }, "feat(P002): pay");
  for (const s of ["spec/stories", "spec/steps", "sprints/current"]) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: in-progress\nbase_sha: ${b0}\nstories: [S001, S002]\nstarted_at: 2026-12-01T10:00:00Z\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001, P002]\n`);
  const step = (id, story, status = "done") => writeFileSync(join(d, "spec/steps", `${id}-x.md`), `---\nid: ${id}\ntype: step\nkind: feature\nstory: ${story}\nstatus: ${status}\n---\n`);
  step("P001", "S001"); step("P002", "S002");
  for (const s of ["S001", "S002"]) writeFileSync(join(d, "spec/stories", `${s}-x.md`), `---\nid: ${s}\ntitle: "story ${s}"\ntype: story\nstatus: in-progress\nstory_points: 3\n---\n`);
  if (config) writeFileSync(join(d, "config.md"), config);
  const ev = (o) => appendFileSync(join(d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", ...o }) + "\n");
  ev({ type: "sprint_started" }); ev({ type: "task_commit_anchored", task: "P001", sha: p1 }); ev({ type: "task_commit_anchored", task: "P002", sha: p2 });
  const events = () => readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { encoding: "utf8", cwd: repo });
  const ret = (name, text) => { const p = join(base, name); writeFileSync(p, text); return p; };
  /** Set a step file's status (the builder's record). */
  const setStatus = (id, status) => {
    const dir = join(d, "spec/steps");
    const n = readdirSync(dir).find((x) => x.startsWith(`${id}-`));
    const p = join(dir, n);
    writeFileSync(p, readFileSync(p, "utf8").replace(/^status:.*$/m, `status: ${status}`));
  };
  const head = () => git(repo, "rev-parse", "HEAD");
  return { base, repo, d, b0, p1, p2, ev, events, cli, ret, step, setStatus, head, exists: (p) => existsSync(join(d, p)) };
}

/** A reviewer return in the code reviewer's shape. findings: [[tag, file, line, what, extraLines?]] */
export const RET = (read, findings = [], extra = []) => [findings.length ? "STATUS: FINDINGS" : "STATUS: CLEAN", `FINDINGS: ${findings.length}`, `READ: ${read.join(", ") || "none"}`, "NOT_READ: none", ...extra, "-----",
  ...findings.flatMap(([tag, file, line, what, more = []]) => [`${tag} ${what}`, `  file: ${file}:${line}`, ...more])].join("\n") + "\n";
