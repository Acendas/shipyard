/**
 * Readiness never asks about an untracked file no step will touch (4.1.1).
 *
 * A real run stopped readiness to ask what to do with one untracked file that
 * no step touched; the answer was obvious ("continue, untouched"), and the
 * build is meant to run unattended after readiness. Now such a file is left as
 * it is and named in one line. A tracked change, or an untracked file inside a
 * step's `touches:`, still stops readiness, and so does a plan that cannot say.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withoutUserSettings } from "./lib/no-user-settings.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const CTX = join(ROOT, "bin", "shipyard-context.mjs");

function project({ touches = "[src/cart.ts]", steps = ["P001"] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "rdy-"));
  const repo = join(root, "repo");
  const data = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(data, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  g("init", "-q", "-b", "main"); writeFileSync(join(repo, "a.txt"), "a\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  const env = withoutUserSettings(root, { ...process.env, CLAUDE_PLUGIN_DATA: data });
  delete env.SHIPYARD_DATA; delete env.CLAUDE_PID; delete env.CLAUDE_CODE_SESSION_ID; delete env.CLAUDE_SESSION_ID;
  const sh = (bin, args) => { const r = spawnSync("node", [bin, ...args], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  assert.equal(sh(CLI, ["onboarding", "bootstrap"]).code, 0);
  const dataDir = sh(CLI, []).out.trim();
  assert.ok(isAbsolute(dataDir), dataDir);
  mkdirSync(join(dataDir, "spec", "steps"), { recursive: true });
  mkdirSync(join(dataDir, "sprints", "current"), { recursive: true });
  writeFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), `---\nid: sprint-001\nstatus: in-progress\nbranch: main\nexecution_mode: task\n---\n\n### Wave 1\n\nTasks: [${steps.join(", ")}]\n`);
  for (const id of steps) writeFileSync(join(dataDir, "spec", "steps", `${id}-x.md`), `---\nid: ${id}\nstory: S001\nkind: feature\nstatus: approved\n${touches === null ? "" : `touches: ${touches}\n`}---\n`);
  const readiness = (...extra) => { const r = sh(CLI, ["readiness-check", ...extra]); assert.equal(r.code, 0, r.err); return JSON.parse(r.out); };
  const put = (file, text = "x\n") => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), text); };
  return { repo, dataDir, g, put, readiness, cli: (args) => sh(CLI, args), ctx: (args) => sh(CTX, args), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("an untracked file outside every step's touches is left as it is, never asked about", () => {
  const p = project();
  try {
    p.put("notes.md");
    const r = p.readiness();
    assert.equal(r.must_ask, false, JSON.stringify(r));
    assert.deepEqual(r.untracked_outside_plan, ["notes.md"]);
    assert.ok(!r.actions.some((a) => a.code === "commit_dirty"), "the owner's file is never committed");
  } finally { p.cleanup(); }
});

test("an untracked file inside a step's touches still stops readiness (a builder would collide with it)", () => {
  const p = project({ touches: "[src/new/]" });
  try {
    p.put("src/new/cart.ts");
    const r = p.readiness();
    assert.equal(r.must_ask, true, JSON.stringify(r));
    assert.ok(r.ask_reasons.some((x) => x.code === "dirty_tree" && /src\/new\/cart\.ts/.test(x.detail) && /P001/.test(x.detail)), JSON.stringify(r));
    assert.deepEqual(r.untracked_outside_plan, []);
  } finally { p.cleanup(); }
});

test("a tracked file with uncommitted changes still stops readiness", () => {
  const p = project();
  try {
    p.put("a.txt", "changed\n");
    p.put("notes.md");
    const r = p.readiness();
    assert.equal(r.must_ask, true);
    const ask = r.ask_reasons.find((x) => x.code === "dirty_tree");
    assert.ok(ask && /a\.txt/.test(ask.detail) && !/notes\.md/.test(ask.detail), JSON.stringify(r));
    assert.deepEqual(r.untracked_outside_plan, ["notes.md"]);
  } finally { p.cleanup(); }
});

test("a plan step with no touches: the plan cannot say, so readiness asks as before", () => {
  const p = project({ touches: null });
  try {
    p.put("notes.md");
    const r = p.readiness();
    assert.equal(r.must_ask, true, JSON.stringify(r));
    assert.ok(r.ask_reasons.some((x) => x.code === "dirty_tree" && /notes\.md/.test(x.detail)));
  } finally { p.cleanup(); }
});

test("a hotfix (--target-branch) is not judged by the sprint plan: an untracked file is asked about as before", () => {
  const p = project();
  try {
    p.put("notes.md");
    const r = p.readiness("--target-branch", "main");
    assert.equal(r.must_ask, true, JSON.stringify(r));
  } finally { p.cleanup(); }
});

test("Shipyard residue is committed by its own path only, never with the owner's untracked file", () => {
  const p = project();
  try {
    p.put("CHANGELOG.md", "# Changelog\n");
    p.put("notes.md");
    const r = p.readiness();
    assert.equal(r.must_ask, false, JSON.stringify(r));
    const c = r.actions.find((a) => a.code === "commit_dirty");
    assert.ok(c && /CHANGELOG\.md/.test(c.command) && !/notes\.md/.test(c.command), JSON.stringify(c));
  } finally { p.cleanup(); }
});

test("readiness records the residue commit it prints, for the orchestrator-hands-off hook", () => {
  const p = project();
  try {
    p.put("CHANGELOG.md", "# Changelog\n");
    const c = p.readiness().actions.find((a) => a.code === "commit_dirty");
    assert.ok(c, "commit_dirty is printed");
    const rec = JSON.parse(readFileSync(join(p.dataDir, ".readiness-commit.json"), "utf8"));
    assert.equal(rec.command, c.command);
    assert.deepEqual(rec.paths, ["CHANGELOG.md"]);
    assert.ok(Number.isFinite(Date.parse(rec.at)), rec.at);
  } finally { p.cleanup(); }
});

test("check-dirty-tree does not report the file readiness left as it is, and still reports new residue", () => {
  const p = project();
  try {
    p.put("notes.md");
    assert.equal(p.readiness().must_ask, false);
    let r = p.ctx(["check-dirty-tree"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trim(), "", "the owner's file is not builder residue");
    p.put("src/left.ts");
    p.put("a.txt", "residue\n");
    r = p.ctx(["check-dirty-tree"]);
    assert.match(r.out, /src\/left\.ts/);
    assert.match(r.out, /a\.txt/);
    assert.doesNotMatch(r.out, /notes\.md/);
  } finally { p.cleanup(); }
});

test("a file name with non-ASCII letters is matched against touches and left out of check-dirty-tree", () => {
  const p = project({ touches: "[src/café.ts]" });
  try {
    p.put("src/café.ts");
    p.put("notes-é.md");
    const r = p.readiness();
    assert.equal(r.must_ask, true, "the file a step names still stops readiness");
    assert.ok(r.ask_reasons.some((x) => /src\/café\.ts \(P001\)/.test(x.detail)), JSON.stringify(r));
    assert.deepEqual(r.untracked_outside_plan, ["notes-é.md"]);
    const out = p.ctx(["check-dirty-tree"]).out;
    assert.match(out, /src\/café\.ts/);
    assert.doesNotMatch(out, /notes-é\.md/);
  } finally { p.cleanup(); }
});

test("many left files: the CLI prints five lines and a count; the wave boundary classifies them as left", () => {
  const p = project();
  try {
    for (let i = 0; i < 8; i++) p.put(`scratch/n${i}.md`);
    const r = p.readiness();
    assert.equal(r.must_ask, false, JSON.stringify(r));
    assert.equal(r.untracked_outside_plan.length, 8);
    assert.equal(r.left_lines.length, 6);
    assert.equal(r.left_lines[0], "left as it is: scratch/n0.md");
    assert.equal(r.left_lines[5], "left as it is: 3 more untracked file(s) no step touches");
    const c = p.cli(["readiness-check", "--classify", "scratch/n0.md", "a.txt"]);
    assert.equal(c.code, 0, c.err);
    const k = JSON.parse(c.out);
    assert.deepEqual(k.left, ["scratch/n0.md"]);
    assert.deepEqual(k.source, ["a.txt"]);
  } finally { p.cleanup(); }
});

// Review 411 finding 2: in place (isolation none, `--isolation false`, or a solo sprint) the builder commits
// in the owner's tree, so an untracked file there could be swept into a step's commit. Readiness asks as before.
test("in place (execution.isolation none): an untracked file outside the plan is asked about, never left", () => {
  const p = project();
  try {
    assert.equal(p.cli(["config", "set-isolation", "none"]).code, 0);
    p.put("notes.md");
    const r = p.readiness();
    assert.equal(r.must_ask, true, JSON.stringify(r));
    assert.ok(r.ask_reasons.some((x) => x.code === "dirty_tree" && /notes\.md/.test(x.detail)), JSON.stringify(r));
    assert.deepEqual(r.untracked_outside_plan, []);
    assert.equal(p.ctx(["check-dirty-tree"]).out.includes("notes.md"), true, "nothing was recorded as left");
  } finally { p.cleanup(); }
});

test("in place (--isolation false or --mode solo for this run, or a solo sprint): asked about; worktree with a task sprint: left", () => {
  const p = project();
  try {
    p.put("notes.md");
    let r = p.readiness("--isolation", "false");
    assert.equal(r.must_ask, true, JSON.stringify(r));
    r = p.readiness("--isolation", "true");
    assert.equal(r.must_ask, false, JSON.stringify(r));
    assert.deepEqual(r.untracked_outside_plan, ["notes.md"]);
    r = p.readiness("--mode", "solo");
    assert.equal(r.must_ask, true, "--mode solo builds in place: " + JSON.stringify(r));
    assert.equal(p.cli(["readiness-check", "--mode", "sideways"]).code, 2);
    const bad = p.cli(["readiness-check", "--isolation", "maybe"]);
    assert.equal(bad.code, 2, "an unknown value is refused, never read as worktree");
    const sp = join(p.dataDir, "sprints", "current", "SPRINT.md");
    writeFileSync(sp, readFileSync(sp, "utf8").replace("execution_mode: task\n", "execution_mode: solo\n"));
    r = p.readiness();
    assert.equal(r.must_ask, true, "a solo sprint builds in place: " + JSON.stringify(r));
  } finally { p.cleanup(); }
});

// Review 411 finding 6: a git failure (or output over the buffer) read as a clean tree, so the in-place gate
// and the sprint invariant passed on a tree nobody looked at. Now it prints why and exits 3.
test("check-dirty-tree: a tree git cannot read is never reported clean", () => {
  const p = project();
  try {
    assert.equal(p.ctx(["check-dirty-tree"]).out.trim(), "", "a clean tree prints nothing");
    writeFileSync(join(p.repo, ".git", "index"), "not an index\n"); // git status fails: "index file corrupt"
    const r = p.ctx(["check-dirty-tree"]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.out, /could not be read/);
    assert.notEqual(r.out.trim(), "", "non-empty output: every caller already stops on it");
    // readiness reads the same tree: a failed read asks, never proceeds as clean
    const v = p.readiness();
    assert.equal(v.must_ask, true, JSON.stringify(v));
    assert.ok(v.ask_reasons.some((x) => x.code === "tree_unreadable"), JSON.stringify(v));
  } finally { p.cleanup(); }
});

// Review 412 finding 6: the left list was applied whatever isolation the run really had. The skill passes
// `--isolation` to readiness only by prose; a run started `--isolation false` whose readiness got no flag left the
// owner's file, the builders then ran in place, and a step that wrote that file went unreported. Now the list
// hides a file only while the run's last recorded isolation (`isolation_resolved`, logged by readiness and by
// `resolve-isolation`) is worktree; with no record nothing is hidden.
test("the left list hides nothing once the run resolves isolation none, or with no isolation record", () => {
  const p = project();
  try {
    p.put("notes/todo.md");
    // 1. Readiness without the run's flag: config says worktree, a task sprint, so the file is left.
    assert.deepEqual(p.readiness().untracked_outside_plan, ["notes/todo.md"]);
    assert.equal(p.ctx(["check-dirty-tree"]).out.trim(), "", "worktree run: the owner's file is not residue");
    // 2. The wave resolves the run's isolation with the flag the person gave: none.
    const r = p.cli(["resolve-isolation", "--flag", "false"]);
    assert.equal(r.out.trim(), "none");
    // 3. A builder in place writes that file and leaves it: the clean-tree check reports it.
    p.put("notes/todo.md", "step output\n");
    assert.match(p.ctx(["check-dirty-tree"]).out, /notes\/todo\.md/, "in place, the file is reported");
    // Resolving worktree again hides it again (the record, not the list, decides).
    assert.equal(p.cli(["resolve-isolation"]).out.trim(), "worktree");
    assert.equal(p.ctx(["check-dirty-tree"]).out.trim(), "");
    // The record lives beside the list (review 413 #4), not in the event log: the log gone changes nothing.
    rmSync(join(p.dataDir, ".shipyard-events.jsonl"), { force: true });
    assert.equal(p.ctx(["check-dirty-tree"]).out.trim(), "");
    // No isolation in the record: the safe side, nothing hidden.
    const f = join(p.dataDir, ".readiness-left.json");
    const o = JSON.parse(readFileSync(f, "utf8")); delete o.isolation; writeFileSync(f, JSON.stringify(o));
    assert.match(p.ctx(["check-dirty-tree"]).out, /notes\/todo\.md/);
  } finally { p.cleanup(); }
});

test("readiness takes the run's recorded flag when it was not passed one; --isolation still wins", () => {
  const p = project();
  try {
    p.put("notes.md");
    assert.equal(p.cli(["lock", "acquire", "execution", "--skill", "ship-execute"]).code, 0);
    assert.equal(p.cli(["resolve-isolation", "--flag", "false"]).out.trim(), "none");
    let r = p.readiness();
    assert.equal(r.must_ask, true, "the run resolved none: in place, the file is asked about: " + JSON.stringify(r));
    r = p.readiness("--isolation", "true");
    assert.equal(r.must_ask, false, "the flag given to readiness wins: " + JSON.stringify(r));
  } finally { p.cleanup(); }
});

// Review 413 #4: the isolation record was read from the last 512 KB of the event log. A long sprint
// writes more than that between readiness and its end; the record fell out, the owner's file came back
// as "builder residue", and the session could only commit it or stop. The record now lives in one
// CLI-written file beside the left list.
test("413 #4: a long sprint (over 600 KB of events after readiness) still hides the owner's file", () => {
  const p = project();
  try {
    p.put("notes/todo.md");
    assert.deepEqual(p.readiness().untracked_outside_plan, ["notes/todo.md"]);
    const line = JSON.stringify({ type: "command_run", ts: new Date().toISOString(), name: "x".repeat(200) }) + "\n";
    writeFileSync(join(p.dataDir, ".shipyard-events.jsonl"), readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8") + line.repeat(Math.ceil(700 * 1024 / line.length)));
    const r = p.ctx(["check-dirty-tree"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trim(), "", "still a worktree run: the owner's file is not residue");
    const rec = JSON.parse(readFileSync(join(p.dataDir, ".readiness-left.json"), "utf8"));
    assert.equal(rec.isolation, "worktree");
    assert.equal(rec.made_for, "worktree");
    // resolve-isolation and queue enqueue update the same field
    p.cli(["resolve-isolation", "--flag", "false"]);
    assert.equal(JSON.parse(readFileSync(join(p.dataDir, ".readiness-left.json"), "utf8")).isolation, "none");
    assert.deepEqual(JSON.parse(readFileSync(join(p.dataDir, ".readiness-left.json"), "utf8")).paths, ["notes/todo.md"], "the list is kept");
  } finally { p.cleanup(); }
});
