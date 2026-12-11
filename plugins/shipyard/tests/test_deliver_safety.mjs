/**
 * 4.1.1, review 412: deliver's temporary worktree runs none of the owner's
 * hooks and never touches another repository; a long pick run is named as a
 * time limit; a 4.1.0 delivery keeps its shape; a plan as it is; fix steps
 * marked cross_story.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { prText } from "../bin/deliver.mjs";
import { decidePush } from "../bin/hooks/builder-foreground.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MOD = pathToFileURL(join(ROOT, "bin", "deliver.mjs")).href;
const GIT_ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const POSIX = process.platform !== "win32";
const STORY = (id, title, ticket) => `---\nid: ${id}\ntitle: "${title}"\nstatus: in-progress\n${ticket ? `ticket: ${ticket}\n` : ""}---\n\n# ${title}\n\n## Acceptance Criteria\n\n@AC-1\nScenario: it works\n  Given a thing\n  When I use it\n  Then it works\n`;
const SPEC10 = (edits = {}) => Array.from({ length: 10 }, (_, i) => edits[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";

function project({ steps = {}, stories = [] } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dlvs-")));
  const repo = join(root, "repo"); const data = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(join(data, "sprints", "current"), { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...GIT_ENV } }).trim();
  g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "README.md"), "start\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  const base = g("rev-parse", "HEAD");
  g("checkout", "-q", "-b", "sprint-work");
  writeFileSync(join(data, ".project-root"), repo + "\n");
  writeFileSync(join(data, "sprints", "current", "SPRINT.md"), `---\nid: sprint-007\nstatus: in-progress\nbase_sha: ${base}\n---\n\n## Stories\n\n- ${stories.map((s) => s[0]).join("\n- ")}\n\n### Wave 1\n\nTasks: [${Object.keys(steps).join(", ")}]\n`);
  mkdirSync(join(data, "spec", "steps"), { recursive: true });
  for (const [id, story] of Object.entries(steps)) {
    const [st, extra] = Array.isArray(story) ? story : [story, ""];
    writeFileSync(join(data, "spec", "steps", `${id}-x.md`), `---\nid: ${id}\nstory: ${st}\nkind: feature\nstatus: done\n${extra}---\n`);
  }
  mkdirSync(join(data, "spec", "stories"), { recursive: true });
  for (const [id, title, ticket] of stories) writeFileSync(join(data, "spec", "stories", `${id}-x.md`), STORY(id, title, ticket));
  const commit = (file, content, subject) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), content); g("add", "-A"); g("commit", "-q", "-m", subject);
    return g("rev-parse", "HEAD");
  };
  const run = (args, env = {}) => {
    const r = spawnSync("node", ["--input-type=module", "-e", `import { main } from ${JSON.stringify(MOD)}; main(process.env.DLV_DATA, JSON.parse(process.env.DLV_ARGS));`], {
      cwd: repo, encoding: "utf8", env: { ...process.env, ...GIT_ENV, DLV_DATA: data, DLV_ARGS: JSON.stringify(args), ...env },
    });
    return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
  const state = () => JSON.parse(readFileSync(join(data, "deliver", "sprint-007.json"), "utf8"));
  const branches = () => g("branch", "--format=%(refname:short)").split("\n").filter(Boolean).sort();
  return { root, repo, data, base, g, commit, run, state, branches, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Two stories that take turns on one shared file: a replay plan, proved with picks in a temporary worktree. */
function turnStories() {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S012" }, stories: [["S012", "Cart", "PROJ-12"], ["S014", "Login", "PROJ-14"]] });
  p.commit("docs/spec.md", SPEC10(), "P001: spec for the cart");
  p.commit("src/cart.ts", "export const cart = [];\n", "P001: add the cart");
  p.commit("docs/spec.md", SPEC10({ 9: "login rule" }), "P002: login rule in the spec");
  p.commit("src/login.ts", "export const login = 1;\n", "P002: add login");
  p.commit("docs/spec.md", SPEC10({ 1: "cart rule", 9: "login rule" }), "P003: cart rule in the spec");
  return p;
}
const allow = (p, mode) => p.run(["allow", "--mode", mode, "--answer", "yes, one branch per story"]);

// ─── #3 the owner's hooks, rerere, gc and LFS are off in the temporary worktree ───

test("#3: a failing prepare-commit-msg and a post-commit that writes a file: plan and cut succeed and the file is never made", { skip: !POSIX && "the stand-in hooks are shell scripts" }, () => {
  const p = turnStories();
  try {
    const hooks = join(p.repo, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    const ran = join(p.root, "hook-ran");
    for (const [name, body] of [["prepare-commit-msg", "exit 1"], ["post-commit", `touch "${ran}-commit"`], ["post-checkout", `touch "${ran}-checkout"`]]) {
      writeFileSync(join(hooks, name), `#!/bin/sh\n${body}\n`); chmodSync(join(hooks, name), 0o755);
    }
    allow(p, "branches");
    const plan = p.run(["plan"]);
    assert.equal(plan.code, 0, plan.err);
    assert.match(plan.out, /cut by replay/, "the proof picked commits in a temporary worktree");
    const cut = p.run(["cut"]);
    assert.equal(cut.code, 0, cut.err);
    assert.equal(existsSync(`${ran}-commit`), false, "post-commit ran in deliver's worktree");
    assert.equal(existsSync(`${ran}-checkout`), false, "post-checkout ran on deliver's worktree add");
  } finally { p.cleanup(); }
});

test("413 closure: a core.fsmonitor script runs in the owner's checkout only, never in deliver's temporary worktree", { skip: !POSIX && "the stand-in monitor is a shell script" }, () => {
  const p = turnStories();
  try {
    const log = join(p.root, "fsmonitor.log");
    const mon = join(p.root, "fsmonitor.sh");
    writeFileSync(mon, `#!/bin/sh\npwd -P >> "${log}"\nexit 1\n`); chmodSync(mon, 0o755);
    execFileSync("git", ["config", "core.fsmonitor", mon], { cwd: p.repo });
    allow(p, "branches");
    const plan = p.run(["plan"]);
    assert.equal(plan.code, 0, plan.err);
    assert.match(plan.out, /cut by replay/);
    const cut = p.run(["cut"]);
    assert.equal(cut.code, 0, cut.err);
    const dirs = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
    const repo = realpathSync(p.repo);
    assert.deepEqual(dirs.filter((d) => d !== repo), [], "the monitor ran in a temporary worktree");
  } finally { p.cleanup(); }
});

// ─── #5 git variables pointing at another repository are not followed ───

test("#5: GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE pointing at another repository: its untracked file survives plan and cut", () => {
  const p = turnStories();
  const other = realpathSync(mkdtempSync(join(tmpdir(), "dlvs-other-")));
  try {
    execFileSync("git", ["init", "-q"], { cwd: other });
    writeFileSync(join(other, "keep.txt"), "the owner's work\n");
    writeFileSync(join(other, "tracked.txt"), "one\n");
    execFileSync("git", ["add", "tracked.txt"], { cwd: other });
    execFileSync("git", ["commit", "-q", "-m", "x"], { cwd: other, env: { ...process.env, ...GIT_ENV } });
    writeFileSync(join(other, "tracked.txt"), "changed, not committed\n");
    const env = { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, ".git", "index"), GIT_COMMON_DIR: join(other, ".git"), GIT_OBJECT_DIRECTORY: join(other, ".git", "objects") };
    allow(p, "branches");
    const plan = p.run(["plan"], env);
    assert.equal(plan.code, 0, plan.err);
    const cut = p.run(["cut"], env);
    assert.equal(cut.code, 0, cut.err);
    assert.equal(readFileSync(join(other, "keep.txt"), "utf8"), "the owner's work\n", "clean -ffdxq reached the other repository");
    assert.equal(readFileSync(join(other, "tracked.txt"), "utf8"), "changed, not committed\n", "reset --hard reached the other repository");
    assert.deepEqual(p.branches(), ["main", "sprint-work", "story/proj-12", "story/proj-14"]);
  } finally { p.cleanup(); rmSync(other, { recursive: true, force: true }); }
});

// ─── #4 a pick run past its time limit is named as one ───

test("#4: a cut whose pick passes the time limit says so, keeps nothing, and the worktree is gone", { skip: !POSIX && "the slow filter is a shell command" }, () => {
  const p = project({ steps: { P001: "S012", P002: "S014" }, stories: [["S012", "Cart", ""], ["S014", "Login", ""]] });
  try {
    p.g("config", "filter.slow.smudge", "sleep 4; cat");
    p.g("config", "filter.slow.clean", "cat");
    p.commit(".gitattributes", "*.slow filter=slow\n", "P001: attributes");
    p.commit("a.slow", "slow\n", "P001: a slow file");
    p.commit("src/login.ts", "x\n", "P002: login");
    allow(p, "branches");
    assert.equal(p.run(["plan"]).code, 0);
    const r = p.run(["cut"], { SHIPYARD_DELIVER_PICK_SECONDS: "1" });
    assert.equal(r.code, 3);
    assert.match(r.err, /git was stopped after 1 s/);
    assert.match(r.err, /not a conflict/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
    assert.equal(p.g("worktree", "list").split("\n").length, 1);
  } finally { p.cleanup(); }
});

// ─── #8 a commit missing from the plan says "plan again" ───

test("#8: a replay plan that lost a commit is refused before any pick, with plan again", () => {
  const p = turnStories();
  try {
    allow(p, "branches");
    assert.equal(p.run(["plan"]).code, 0);
    const s = p.state();
    s.units[0].commits = s.units[0].commits.slice(1);
    writeFileSync(join(p.data, "deliver", "sprint-007.json"), JSON.stringify(s));
    const r = p.run(["cut"]);
    assert.equal(r.code, 3);
    assert.match(r.err, /the plan does not hold commit [0-9a-f]{10}.*plan again/);
  } finally { p.cleanup(); }
});

// ─── #9 a commit skipped in its own pass does not re-run that pass ───

test("#9: a commit that moves up from its own unit costs no second pass of that unit", () => {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S016", P004: "S012" }, stories: [["S012", "Cart", ""], ["S014", "Login", ""], ["S016", "Search", ""]] });
  try {
    p.commit("docs/spec.md", SPEC10(), "P001: spec");
    p.commit("docs/spec.md", SPEC10({ 5: "login" }), "P002: login rule");
    p.commit("docs/spec.md", SPEC10({ 5: "login", 9: "search" }), "P003: search rule");
    // names S012 but edits the login line: does not apply in S012's own pass, moves up
    p.commit("docs/spec.md", SPEC10({ 5: "login, with cart", 9: "search" }), "P004: cart note on login");
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    const passes = r.err.split("\n").filter((l) => l.startsWith("proving S012"));
    assert.equal(passes.length, 1, `S012 was proved ${passes.length} times:\n${r.err}`);
    assert.match(r.out, /S014 also carries 1 commit that names S012/);
  } finally { p.cleanup(); }
});

// ─── #1b a delivery planned before 4.1.1 keeps its shape ───

test("#1b: a 4.1.0 joined unit with a pull request is kept whole on a plain re-plan, named, and --split names what it drops", () => {
  const p = turnStories();
  try {
    allow(p, "pr");
    // What 4.1.0 wrote: one joined unit, cut and in review, no strategy on record.
    const all = p.g("log", "--reverse", "--format=%H", `${p.base}..HEAD`).split("\n");
    mkdirSync(join(p.data, "deliver"), { recursive: true });
    writeFileSync(join(p.data, "deliver", "sprint-007.json"), JSON.stringify({
      sprint: "sprint-007", base: p.base, head: all[all.length - 1], head_ref: "refs/heads/sprint-work", target: "main", onto: null, together: false,
      planned_at: "x", cut_at: "x", cut_branches: ["story/proj-12-proj-14"], cut_shas: {},
      units: [{ id: "S012+S014", stories: ["S012", "S014"], tickets: ["PROJ-12", "PROJ-14"], commits: all, files: [], branch: "story/proj-12-proj-14", together: "S012 + S014 delivered together: both change docs/spec.md in turn", cut: { branch: "story/proj-12-proj-14", sha: all[all.length - 1], stacks_on: "main" }, pr: "https://host/pr/7", state: "changes_requested", rounds: 2, parked: false, notes: [] }],
    }));
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.state().units.map((u) => u.id), ["S012+S014"]);
    assert.equal(p.state().units[0].pr, "https://host/pr/7");
    assert.equal(p.state().units[0].rounds, 2);
    assert.match(r.out, /Kept as planned before this update: S012\+S014 \(pull request https:\/\/host\/pr\/7\).*deliver plan --split/);
    // sticky: a second plain plan keeps it too
    assert.deepEqual(JSON.parse(p.run(["plan", "--json"]).out).units.map((u) => u.id), ["S012+S014"]);
    const split = p.run(["plan", "--split"]);
    assert.equal(split.code, 0, split.err);
    assert.deepEqual(p.state().units.map((u) => u.id), ["S012", "S014"]);
    assert.match(split.out, /No longer in the plan: S012\+S014 with its pull request https:\/\/host\/pr\/7 \(changes_requested\)/);
    assert.equal(p.state().dropped[0].pr, "https://host/pr/7");
  } finally { p.cleanup(); }
});

// ─── as it is: the sprint branch, one pull request ───

/** Three stories over separate files, with tickets on two. */
function threeStories() {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S016" }, stories: [["S012", "Cart", "PROJ-12"], ["S014", "Login", "PROJ-14"], ["S016", "Search", ""]] });
  p.commit("src/cart.ts", "c\n", "P001: cart");
  p.commit("src/login.ts", "l\n", "P002: login");
  p.commit("src/search.ts", "s\n", "P003: search");
  return p;
}

test("as-is: one unit on the working branch; cut makes no branch and no worktree; the push rule lets that branch out", () => {
  const p = threeStories();
  try {
    allow(p, "pr");
    const head = p.g("rev-parse", "HEAD");
    const r = p.run(["plan", "--as-is"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /As it is, as asked \(deliver plan --as-is\): sprint-work is the one pull request/);
    const s = p.state();
    assert.equal(s.strategy, "as-is");
    assert.equal(s.units.length, 1);
    assert.equal(s.units[0].id, "as-is");
    assert.equal(s.units[0].branch, "sprint-work");
    assert.deepEqual(s.units[0].stories, ["S012", "S014", "S016"]);
    const t = prText(p.data, "as-is");
    assert.match(t.title, /^sprint-007: PROJ-12, PROJ-14, S016$/);
    assert.match(t.body, /## Stories\n\n- PROJ-12 \(S012\): Cart\n- PROJ-14 \(S014\): Login\n- S016: Search/);
    assert.match(t.body, /working branch as it is \(sprint-work\)/);
    const dry = p.run(["cut", "--dry-run"]);
    assert.equal(dry.code, 0, dry.err);
    assert.equal(p.state().cut_at, null);
    const cut = p.run(["cut"]);
    assert.equal(cut.code, 0, cut.err);
    assert.match(cut.out, /CUT \(as it is\): sprint-work at [0-9a-f]{10} is the one branch for 3 stories \(goes into main\)/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
    assert.equal(p.g("worktree", "list").split("\n").length, 1);
    assert.equal(p.g("rev-parse", "sprint-work"), head);
    assert.deepEqual(p.state().cut_branches, ["sprint-work"]);
    assert.equal(p.state().units[0].cut.sha, head);
    assert.match(p.run(["status"]).out, /as it is: one pull request from sprint-work/);
    const next = p.run(["next"]);
    assert.match(next.out, /open the pull request for as-is: push it \(git push -u origin sprint-work\), open it from sprint-work onto main/);
    assert.match(next.out, /TITLE: sprint-007: PROJ-12, PROJ-14, S016/);
    // the hook reads cut_branches: the working branch may go out, nothing else
    writeFileSync(join(p.data, ".active-execution.json"), JSON.stringify({ skill: "ship-review", session_id: "s1" }));
    const push = (command) => decidePush({ tool_name: "Bash", session_id: "s1", cwd: p.repo, tool_input: { command } }, p.data);
    assert.equal(push("git push -u origin sprint-work"), null);
    assert.equal(push("git push origin main")?.event, "push_refused");
    // recorded, then a fix on the working branch: a moved head refuses with plan again
    assert.equal(p.run(["record", "as-is", "--pr", "https://host/pr/9", "--state", "open"]).code, 0);
    p.commit("src/cart.ts", "c2\n", "P001: cart fix");
    const moved = p.run(["cut"]);
    assert.equal(moved.code, 3);
    assert.match(moved.err, /sprint-work has moved since the plan.*plan again/);
    // planning again keeps the shape and the pull request
    assert.equal(p.run(["plan"]).code, 0);
    assert.equal(p.state().units[0].pr, "https://host/pr/9");
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(p.state().units[0].needs_push, true);
    // --split goes back to one unit per story, and the working branch leaves the push list
    const split = p.run(["plan", "--split"]);
    assert.equal(split.code, 0, split.err);
    assert.deepEqual(p.state().units.map((u) => u.id), ["S012", "S014", "S016"]);
    assert.deepEqual(p.state().cut_branches, []);
    assert.match(split.out, /No longer in the plan: as-is with its pull request https:\/\/host\/pr\/9/);
    assert.equal(push("git push -u origin sprint-work")?.event, "push_refused");
  } finally { p.cleanup(); }
});

test("as-is: refused on the main line or a detached head, and exclusive with --together", () => {
  const p = threeStories();
  try {
    p.g("checkout", "-q", "--detach");
    const det = p.run(["plan", "--as-is"]);
    assert.equal(det.code, 3);
    assert.match(det.err, /detached head/);
    p.g("checkout", "-q", "main");
    p.g("merge", "-q", "--ff-only", "sprint-work");
    const main = p.run(["plan", "--as-is"]);
    assert.equal(main.code, 3);
    assert.match(main.err, /main is the main line/);
    assert.equal(p.run(["plan", "--as-is", "--together"]).code, 2);
  } finally { p.cleanup(); }
});

// ─── fix steps marked cross_story ───

test("a commit of a fix step marked cross_story goes to the unit for changes that cross stories, never to its story or base", () => {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: ["S012", "cross_story: true\n"], P004: "S014" }, stories: [["S012", "Cart", ""], ["S014", "Login", ""]] });
  try {
    p.commit("src/cart.ts", "c\n", "P001: cart");
    p.commit("src/login.ts", "l\n", "P002: login");
    p.commit("src/shared.ts", "both\n", "P003: fix that spans cart and login");
    p.commit("src/login2.ts", "l2\n", "P004: more login");
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    assert.deepEqual(s.units.map((u) => u.id), ["S012", "S014", "tail"], "the cross unit is cut last");
    const tail = s.units[2];
    assert.equal(tail.commits.length, 1);
    assert.equal(tail.cross, 1);
    assert.match(tail.pr.body, /## Changes that cross stories/);
    assert.doesNotMatch(tail.pr.body, /## Later changes/);
    assert.equal(s.units[0].commits.length, 1, "the step's story: does not claim it");
  } finally { p.cleanup(); }
});
