/** 4.1: one branch per story at the end of a sprint, cut in a temporary worktree, all or nothing. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { owed, prText, planUnits } from "../bin/deliver.mjs";
import { decidePush } from "../bin/hooks/builder-foreground.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MOD = pathToFileURL(join(ROOT, "bin", "deliver.mjs")).href;
const GIT_ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

const STORY = (id, title, ticket) => `---
id: ${id}
title: "${title}"
status: in-progress
${ticket ? `ticket: ${ticket}\n` : ""}---

# ${title}

## User Story

As a shopper I want ${title.toLowerCase()} so that I can pay.

## Acceptance Criteria

@AC-1 @e2e
Scenario: the total shows after adding an item
  Given an empty cart
  When I add an item
  Then the total shows its price

@AC-2 @e2e
Scenario: removing the last item empties the cart
  Given a cart with one item
  When I remove it
  Then the cart is empty
`;

/**
 * A repository on `main` with one commit, a sprint branch checked out, and a data folder that knows it.
 * steps: { P001: "S012", ... } ; stories: [["S012", "Cart", "PROJ-123"], ...]
 */
function project({ steps = {}, stories = [], baseSha = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dlv-")));
  const repo = join(root, "repo"); const data = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(join(data, "sprints", "current"), { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...GIT_ENV } }).trim();
  g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "README.md"), "start\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  const base = g("rev-parse", "HEAD");
  g("checkout", "-q", "-b", "sprint-work");
  writeFileSync(join(data, ".project-root"), repo + "\n");
  writeFileSync(join(data, "sprints", "current", "SPRINT.md"), `---\nid: sprint-007\nstatus: in-progress\n${baseSha ? `base_sha: ${base}\n` : ""}---\n\n## Stories\n\n- ${stories.map((s) => s[0]).join("\n- ")}\n\n### Wave 1\n\nTasks: [${Object.keys(steps).join(", ")}]\n`);
  mkdirSync(join(data, "spec", "steps"), { recursive: true });
  for (const [id, story] of Object.entries(steps)) writeFileSync(join(data, "spec", "steps", `${id}-x.md`), `---\nid: ${id}\nstory: ${story}\nkind: feature\nstatus: done\n---\n`);
  mkdirSync(join(data, "spec", "stories"), { recursive: true });
  for (const [id, title, ticket] of stories) writeFileSync(join(data, "spec", "stories", `${id}-x.md`), STORY(id, title, ticket));
  const commit = (file, content, subject) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), content); g("add", "-A"); g("commit", "-q", "-m", subject);
    return g("rev-parse", "HEAD");
  };
  const run = (args) => {
    const r = spawnSync("node", ["--input-type=module", "-e", `import { main } from ${JSON.stringify(MOD)}; main(process.env.DLV_DATA, JSON.parse(process.env.DLV_ARGS));`], {
      cwd: repo, encoding: "utf8", env: { ...process.env, ...GIT_ENV, DLV_DATA: data, DLV_ARGS: JSON.stringify(args) },
    });
    return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
  const state = () => JSON.parse(readFileSync(join(data, "deliver", "sprint-007.json"), "utf8"));
  const events = () => { try { return readFileSync(join(data, ".shipyard-events.jsonl"), "utf8"); } catch { return ""; } };
  const branches = () => g("branch", "--format=%(refname:short)").split("\n").filter(Boolean).sort();
  return { root, repo, data, base, g, commit, run, state, events, branches, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Two stories in separate files, plus one commit that names no step. */
function twoStories() {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S012" }, stories: [["S012", "Cart", "PROJ-123"], ["S014", "Login", ""]] });
  p.commit("src/cart.ts", "export const cart = [];\n", "P001: add the cart");
  p.commit("src/login.ts", "export const login = 1;\n", "P002: add login");
  p.commit("CHANGELOG.md", "- cart and login\n", "changelog for the sprint");
  p.commit("src/total.ts", "export const total = 0;\n", "P003: cart total");
  return p;
}

const allow = (p, mode, extra = []) => p.run(["allow", "--mode", mode, "--answer", "yes, one branch per story", ...extra]);

test("plan: commits are attributed by the step id in the subject; unnamed commits are the base unit, stacked first", () => {
  const p = twoStories();
  try {
    const r = p.run(["plan", "--json"]);
    assert.equal(r.code, 0, r.err);
    const s = JSON.parse(r.out);
    assert.deepEqual(s.units.map((u) => u.id), ["base", "S012", "S014"]);
    assert.equal(s.base, p.base);
    const cart = s.units.find((u) => u.id === "S012");
    assert.equal(cart.commits.length, 2);
    assert.deepEqual(cart.files, ["src/cart.ts", "src/total.ts"]);
    assert.equal(cart.branch, "story/proj-123", "the ticket key names the branch");
    assert.equal(s.units.find((u) => u.id === "S014").branch, "story/s014", "no ticket: the story id");
    assert.deepEqual(s.units[0].files, ["CHANGELOG.md"]);
    assert.equal(s.units[0].branch, "story/sprint-007-base");
    assert.match(p.events(), /"deliver_planned"/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"], "plan cuts nothing");
  } finally { p.cleanup(); }
});

// Changed with the replay cut: a plain plan of stories that take turns on a file is now a replay plan
// (one unit per story). Joining them into one unit is the owner's choice, `plan --together`.
test("plan --together: stories that change one file in turn become one unit, and the plan says why", () => {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S012" }, stories: [["S012", "Cart", ""], ["S014", "Coupons", ""]] });
  try {
    p.commit("src/cart.ts", "a\n", "P001: cart");
    p.commit("src/cart.ts", "a\nb\n", "P002: coupon on the cart");
    p.commit("src/cart.ts", "a\nb\nc\n", "P003: cart again");
    const r = p.run(["plan", "--together"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /S012 \+ S014 delivered together: both change src\/cart\.ts in turn/);
    const s = p.state();
    assert.deepEqual(s.units.map((u) => u.id), ["S012+S014"]);
    assert.equal(s.units[0].commits.length, 3);
  } finally { p.cleanup(); }
});

test("planUnits: a later story touching a file an earlier story is done with stays separate", () => {
  const c = (sha, subject, files) => ({ sha, subject, files });
  const owner = { P001: "S1", P002: "S2" };
  const units = planUnits([c("a1", "P001: x", ["f"]), c("b1", "P002: y", ["f"])], (id) => owner[id]);
  assert.deepEqual(units.map((u) => [...u.members]), [["S1"], ["S2"]], "A then B on one file is a clean stack");
  const tied = planUnits([c("a1", "P001 P002: both", ["f"])], (id) => owner[id]);
  assert.equal(tied.length, 1, "one commit naming steps of two stories ties them");
});

test("plan: a sprint built on the main line with no recorded base is refused", () => {
  const p = project({ steps: { P001: "S012" }, stories: [["S012", "Cart", ""]], baseSha: false });
  try {
    p.g("checkout", "-q", "main");
    p.commit("src/cart.ts", "a\n", "P001: cart");
    const r = p.run(["plan"]);
    assert.equal(r.code, 3);
    assert.match(r.err, /built on the main line and no base is recorded/);
    // with no recorded base on a sprint branch, the base is where it left the main line
    p.g("checkout", "-q", "-b", "other", "HEAD~1");
    p.commit("src/x.ts", "x\n", "P001: x");
    const ok = p.run(["plan", "--json"]);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(JSON.parse(ok.out).base, p.g("rev-parse", "HEAD~1"));
  } finally { p.cleanup(); }
});

test("allow: needs the owner's words, and refuses a prefix under shipyard/", () => {
  const p = twoStories();
  try {
    let r = p.run(["allow", "--mode", "pr"]);
    assert.equal(r.code, 3); assert.match(r.err, /--answer/);
    r = allow(p, "pr", ["--prefix", "shipyard/x-"]);
    assert.equal(r.code, 3); assert.match(r.err, /swept/);
    r = p.run(["allow", "--mode", "sometimes", "--answer", "ok"]);
    assert.equal(r.code, 2);
    r = allow(p, "branches", ["--prefix", "feature/", "--max-rounds", "2"]);
    assert.equal(r.code, 0, r.err);
    const cfg = JSON.parse(readFileSync(join(p.data, "deliver.json"), "utf8"));
    assert.equal(cfg.mode, "branches"); assert.equal(cfg.prefix, "feature/"); assert.equal(cfg.max_rounds, 2);
    assert.equal(cfg.answer, "yes, one branch per story");
    assert.match(p.events(), /"deliver_allowed"/);
  } finally { p.cleanup(); }
});

test("cut: refused while delivery is off", () => {
  const p = twoStories();
  try {
    assert.equal(p.run(["plan"]).code, 0);
    const r = p.run(["cut"]);
    assert.equal(r.code, 3);
    assert.match(r.err, /deliver allow/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
  } finally { p.cleanup(); }
});

test("cut: a stack of branches whose top has head's tree; the person's checkout is untouched", () => {
  const p = twoStories();
  try {
    assert.equal(allow(p, "pr").code, 0);
    assert.equal(p.run(["plan"]).code, 0);
    const head = p.g("rev-parse", "HEAD");
    writeFileSync(join(p.repo, "notes.txt"), "uncommitted, the person's\n");
    const r = p.run(["cut"]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.branches(), ["main", "sprint-work", "story/proj-123", "story/s014", "story/sprint-007-base"]);
    assert.equal(p.g("rev-parse", "story/s014^{tree}"), p.g("rev-parse", `${head}^{tree}`), "top of the stack = reviewed tree");
    p.g("merge-base", "--is-ancestor", "story/sprint-007-base", "story/proj-123");
    p.g("merge-base", "--is-ancestor", "story/proj-123", "story/s014");
    assert.equal(p.g("log", "--format=%s", "story/sprint-007-base..story/proj-123"), "P003: cart total\nP001: add the cart");
    assert.equal(p.g("rev-parse", "HEAD"), head);
    assert.equal(p.g("symbolic-ref", "--short", "HEAD"), "sprint-work");
    assert.equal(readFileSync(join(p.repo, "notes.txt"), "utf8"), "uncommitted, the person's\n");
    assert.equal(p.g("worktree", "list").split("\n").length, 1, "the temporary worktree is gone");
    const s = p.state();
    assert.ok(s.cut_at);
    assert.equal(s.units[1].cut.stacks_on, "story/sprint-007-base");
    assert.equal(s.units[2].cut.stacks_on, "story/proj-123");
    assert.equal((p.events().match(/"deliver_branch_cut"/g) || []).length, 3);
    // cutting again moves its own branches; a re-plan keeps that knowledge
    assert.equal(p.run(["plan"]).code, 0);
    assert.equal(p.run(["cut"]).code, 0);
  } finally { p.cleanup(); }
});

test("cut --dry-run proves the cut and keeps nothing", () => {
  const p = twoStories();
  try {
    allow(p, "branches"); p.run(["plan"]);
    const r = p.run(["cut", "--dry-run"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /DRY RUN: 3 branch/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
    assert.equal(p.state().cut_at, null);
  } finally { p.cleanup(); }
});

test("cut: a conflict, or a top that differs from head, leaves no branch behind", () => {
  const p = project({ steps: { P001: "S010", P002: "S012", P003: "S014" }, stories: [["S010", "Search", ""], ["S012", "Cart", ""], ["S014", "Coupons", ""]] });
  try {
    p.commit("src/search.ts", "s\n", "P001: search");
    p.commit("src/cart.ts", "a\n", "P002: cart");
    p.commit("src/cart.ts", "a\nb\n", "P003: coupons");
    allow(p, "pr"); p.run(["plan"]);
    p.g("branch", "story/s012", "main"); // a branch the person made with the same name
    let r = p.run(["cut"]);
    assert.equal(r.code, 3); assert.match(r.err, /already exists/);
    p.g("branch", "-D", "story/s012");
    // force the coupons commit to be picked before the cart commit it edits; search is cut first and must be taken back
    const path = join(p.data, "deliver", "sprint-007.json");
    const s = p.state();
    assert.deepEqual(s.units.map((u) => u.id), ["S010", "S012", "S014"]);
    const swap = () => { [s.units[1], s.units[2]] = [s.units[2], s.units[1]]; };
    swap();
    writeFileSync(path, JSON.stringify(s));
    r = p.run(["cut"]);
    assert.equal(r.code, 3, r.out);
    assert.match(r.err, /nothing was cut: unit S014: commit .* does not apply/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"], "story/s010 was made before the conflict and taken back");
    assert.equal(p.g("worktree", "list").split("\n").length, 1);
    // a dropped commit: the stack would not be what was reviewed
    swap(); s.units[2].commits = [];
    writeFileSync(path, JSON.stringify(s));
    r = p.run(["cut"]);
    assert.equal(r.code, 3);
    assert.match(r.err, /does not have the reviewed tree/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
    assert.doesNotMatch(p.events(), /"deliver_branch_cut"/);
  } finally { p.cleanup(); }
});

test("record: every report is a round; past max_rounds without ready the unit is parked and next stops offering it", () => {
  const p = twoStories();
  try {
    allow(p, "pr", ["--max-rounds", "2"]); p.run(["plan"]);
    let r = p.run(["record", "S012", "--pr", "https://git.example/pr/1", "--state", "open"]);
    assert.equal(r.code, 3, "no branch yet"); assert.match(r.err, /deliver cut/);
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(p.run(["record", "S099", "--pr", "u", "--state", "open"]).code, 3);
    assert.equal(p.run(["record", "S012", "--pr", "u", "--state", "lost"]).code, 2);
    assert.equal(p.run(["record", "S012", "--state", "open"]).code, 2, "--pr is needed the first time");
    p.run(["record", "S012", "--pr", "https://git.example/pr/1", "--state", "open"]);
    p.run(["record", "S012", "--state", "ci_failed", "--note", "lint"]);
    r = p.run(["record", "S012", "--state", "ci_failed"]);
    assert.match(r.out, /PARKED S012/);
    const u = p.state().units.find((x) => x.id === "S012");
    assert.equal(u.rounds, 3); assert.equal(u.parked, true); assert.deepEqual(u.notes, ["lint"]);
    assert.match(p.events(), /"deliver_parked"/);
    assert.match(p.events(), /"deliver_pr_recorded"/);
    for (const id of ["base", "S014"]) p.run(["record", id, "--pr", `https://git.example/pr/${id}`, "--state", "ready"]);
    assert.match(p.events(), /"deliver_ready"/);
    r = p.run(["next"]);
    assert.equal(r.code, 0); assert.match(r.out, /^done/);
    assert.equal(owed(p.data, "sprint-007"), null, "parked counts as settled");
  } finally { p.cleanup(); }
});

test("next: something to do (0), waiting on others (75), done (0)", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]);
    let r = p.run(["next"]);
    assert.match(r.out, /^cut the branches/);
    p.run(["cut"]);
    r = p.run(["next"]);
    assert.equal(r.code, 0);
    assert.match(r.out, /^open the pull request for base: push it \(git push -u origin story\/sprint-007-base\), open it from story\/sprint-007-base onto main/);
    assert.match(r.out, /TITLE: sprint-007: shared changes/);
    for (const id of ["base", "S012", "S014"]) p.run(["record", id, "--pr", `https://git.example/pr/${id}`, "--state", "open"]);
    r = p.run(["next"]);
    assert.equal(r.code, 75, r.out);
    assert.match(r.out, /^waiting on CI or review: base .*S012 .*S014/);
    p.run(["record", "S014", "--state", "ci_failed"]);
    r = p.run(["next"]);
    assert.equal(r.code, 0); assert.match(r.out, /^fix CI on S014/);
    p.run(["record", "S014", "--state", "changes_requested"]);
    assert.match(p.run(["next"]).out, /^answer the review on S014/);
    for (const id of ["base", "S012", "S014"]) p.run(["record", id, "--state", id === "base" ? "merged" : "ready"]);
    r = p.run(["next"]);
    assert.equal(r.code, 0); assert.match(r.out, /^done/);
    const st = p.run(["status"]);
    assert.match(st.out, /\| S012 \| story\/proj-123 \| https:\/\/git\.example\/pr\/S012 \| ready \|/);
  } finally { p.cleanup(); }
});

test("owed: null when off; a reason while unplanned, uncut or not ready; branches mode is done once cut", () => {
  const p = twoStories();
  try {
    assert.equal(owed(p.data, "sprint-007"), null, "off owes nothing");
    allow(p, "pr");
    assert.match(owed(p.data, "sprint-007"), /never planned/);
    p.run(["plan"]);
    assert.match(owed(p.data, "sprint-007"), /not cut yet/);
    p.run(["cut"]);
    assert.match(owed(p.data, "sprint-007"), /3 unit\(s\) of sprint-007 not ready yet/);
    writeFileSync(join(p.data, "deliver", "sprint-007.json"), "{ not json");
    assert.match(owed(p.data, "sprint-007"), /cannot be read/, "an unreadable record is owed, never passed");
    // the broken record forgot which branches deliver made, so they now count as the person's: clear them first
    p.g("branch", "-D", "story/sprint-007-base", "story/proj-123", "story/s014");
    p.run(["plan"]); allow(p, "branches");
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(owed(p.data, "sprint-007"), null);
    p.commit("src/late.ts", "fix\n", "P001: a late review fix");
    assert.match(owed(p.data, "sprint-007"), /sprint-work has moved since the plan/, "a commit after the plan is on no branch yet");
    writeFileSync(join(p.data, "deliver.json"), "garbage");
    assert.match(owed(p.data, "sprint-007"), /cannot be read/, "an unreadable setting is owed: the archive must not pass on it");
  } finally { p.cleanup(); }
});

test("prText: ticket key in the title, criteria as a checklist, built-from and stacks-on lines", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    const head = p.g("rev-parse", "HEAD").slice(0, 10);
    const t = prText(p.data, "S012");
    assert.equal(t.title, "PROJ-123: Cart");
    assert.match(t.body, /## What it does\n\nAs a shopper I want cart so that I can pay\./);
    assert.match(t.body, /- \[ \] AC-1: the total shows after adding an item\n- \[ \] AC-2: removing the last item empties the cart/);
    assert.match(t.body, new RegExp(`Built and tested as part of ${head}; stacks on story/sprint-007-base\\.`));
    assert.match(t.body, /Shipyard: S012 \(sprint-007\)/);
    assert.equal(prText(p.data, "S014").title, "S014: Login");
    assert.equal(prText(p.data, "S999"), null);
    assert.ok(readdirSync(join(p.data, "deliver")).includes("sprint-007.json"));
  } finally { p.cleanup(); }
});

test("plan: an unnamed commit that edits a story's file after it folds that story into the base unit", () => {
  const p = project({ steps: { P001: "S012", P002: "S014" }, stories: [["S012", "Cart", ""], ["S014", "Login", ""]] });
  try {
    p.commit("src/cart.ts", "a\n", "P001: cart");
    p.commit("src/cart.ts", "a2\n", "refactor: tidy the cart");
    p.commit("src/login.ts", "l\n", "P002: login");
    const r = p.run(["plan", "--json"]);
    assert.equal(r.code, 0, r.err);
    const s = JSON.parse(r.out);
    // the base is cut first, so a base commit that follows a story's change can only travel with it
    assert.deepEqual(s.units.map((u) => u.id), ["base+S012", "S014"]);
    assert.equal(s.units[0].branch, "story/sprint-007-base-s012");
    assert.match(s.units[0].together, /base \+ S012 delivered together: both change src\/cart\.ts in turn/);
  } finally { p.cleanup(); }
});

test("cut: refused when the sprint branch moved after the plan, so a late fix cannot be left out", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]);
    p.commit("src/total.ts", "export const total = 1;\n", "P003: review fix");
    const r = p.run(["cut"]);
    assert.equal(r.code, 3);
    assert.match(r.err, /sprint-work has moved since the plan/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
    assert.equal(p.run(["plan"]).code, 0);
    assert.equal(p.run(["cut"]).code, 0);
  } finally { p.cleanup(); }
});

// ─── review findings (R3, R4) ───────────────────────────────────────────────

test("plan: two stories with one ticket get two branches, the story id added to each", () => {
  const p = project({ steps: { P001: "S001", P002: "S002" }, stories: [["S001", "Cart", "PROJ-5"], ["S002", "Cart total", "PROJ-5"]] });
  try {
    p.commit("src/cart.ts", "a\n", "P001: cart");
    p.commit("src/total.ts", "t\n", "P002: total");
    allow(p, "pr");
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    assert.deepEqual(s.units.map((u) => u.branch), ["story/proj-5-s001", "story/proj-5-s002"]);
    assert.equal(p.run(["cut"]).code, 0);
    assert.notEqual(p.g("rev-parse", "story/proj-5-s001"), p.g("rev-parse", "story/proj-5-s002"), "S001's own cut is on a branch of its own");
  } finally { p.cleanup(); }
});

test("owed: a record with a malformed unit, or no units, is owed and never throws", () => {
  const p = twoStories();
  try {
    allow(p, "pr");
    mkdirSync(join(p.data, "deliver"), { recursive: true });
    const path = join(p.data, "deliver", "sprint-007.json");
    for (const body of [{ cut_at: "x", units: [null] }, { cut_at: "x", units: [{ state: "merged" }] }, { cut_at: "x", units: [] }]) {
      writeFileSync(path, JSON.stringify({ sprint: "sprint-007", ...body }));
      assert.match(owed(p.data, "sprint-007"), /cannot be read/, JSON.stringify(body));
    }
  } finally { p.cleanup(); }
});

test("owed and next: a sprint with nothing to deliver owes nothing", () => {
  const p = twoStories();
  try {
    allow(p, "pr");
    p.g("checkout", "-q", "-b", "empty", p.base); // the recorded base is the head: no commits of its own
    assert.equal(owed(p.data, "sprint-007"), null);
    const r = p.run(["next"]);
    assert.equal(r.code, 0); assert.match(r.out, /^done: nothing to deliver/);
  } finally { p.cleanup(); }
});

test("park: the owner's word settles one unit, or a sprint that cannot be planned at all", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    assert.equal(p.run(["park", "S012"]).code, 3, "needs the owner's words");
    let r = p.run(["park", "S012", "--answer", "leave S012 with the reviewer"]);
    assert.equal(r.code, 0, r.err); assert.match(r.out, /PARKED S012/);
    assert.equal(p.state().units.find((u) => u.id === "S012").parked, true);
    assert.match(p.events(), /"deliver_parked".*leave S012 with the reviewer/);
    assert.equal(p.run(["park", "S099", "--answer", "x y"]).code, 3);
    r = p.run(["park", "all", "--answer", "these go out next week"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(owed(p.data, "sprint-007"), null);
    assert.match(p.run(["next"]).out, /^done/);
  } finally { p.cleanup(); }
  // a merge commit: plan refuses, so only the owner's word clears it
  const q = twoStories();
  try {
    allow(q, "pr");
    q.g("checkout", "-q", "-b", "side", "HEAD~1"); q.commit("src/side.ts", "s\n", "side");
    q.g("checkout", "-q", "sprint-work"); q.g("merge", "-q", "--no-edit", "side");
    assert.equal(q.run(["plan"]).code, 3);
    assert.match(owed(q.data, "sprint-007"), /never planned.*deliver park all/);
    const r = q.run(["park", "all", "--answer", "this sprint goes out as one branch"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(owed(q.data, "sprint-007"), null);
  } finally { q.cleanup(); }
});

test("status: never set is not off, and it counts the sprint stories with a ticket", () => {
  const p = twoStories();
  try {
    writeFileSync(join(p.data, "sprints", "current", "SPRINT.md"), `---\nid: sprint-007\nstatus: in-progress\nbase_sha: ${p.base}\nstories: [S012, S014]\n---\n`);
    let r = p.run(["status", "--json"]);
    let s = JSON.parse(r.out);
    assert.equal(s.set, false); assert.equal(s.tickets, 1); assert.equal(s.stories, 2);
    assert.match(p.run(["status"]).out, /^DELIVER never set/);
    allow(p, "off");
    s = JSON.parse(p.run(["status", "--json"]).out);
    assert.equal(s.set, true); assert.equal(s.mode, "off");
    assert.match(p.run(["status"]).out, /^DELIVER off/);
  } finally { p.cleanup(); }
});

test("plan --json: each unit carries its pull request title and body; pr.url is the recorded link", () => {
  const p = twoStories();
  try {
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    const cart = s.units.find((u) => u.id === "S012");
    assert.equal(cart.pr.title, "PROJ-123: Cart");
    assert.match(cart.pr.body, /- \[ \] AC-1: the total shows/);
    assert.equal(cart.pr.url, null);
    assert.equal(JSON.parse(readFileSync(join(p.data, "deliver", "sprint-007.json"), "utf8")).units[1].pr, null, "the stored pr stays the link");
  } finally { p.cleanup(); }
});

test("target: the bottom pull request targets the main line, --onto overrides and survives a re-plan, unknown is said", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    let s = p.state();
    assert.equal(s.target, "main");
    assert.equal(s.units[0].cut.stacks_on, "main");
    assert.equal(s.units[1].cut.stacks_on, "story/sprint-007-base");
    assert.match(p.run(["next"]).out, /onto main,/);
    assert.equal(p.run(["plan", "--onto", "nope"]).code, 3);
    p.g("branch", "develop", "main");
    assert.equal(p.run(["plan", "--onto", "develop"]).code, 0);
    assert.equal(p.run(["plan"]).code, 0);
    assert.equal(p.state().target, "develop", "--onto survives a plain re-plan");
    // no main line known: say so, never offer a sha as a branch
    s = p.state(); s.target = null; writeFileSync(join(p.data, "deliver", "sprint-007.json"), JSON.stringify(s));
    p.run(["cut"]);
    const r = p.run(["next"]);
    assert.match(r.out, /--onto <branch>/);
    assert.doesNotMatch(r.out, /onto [0-9a-f]{10}/);
  } finally { p.cleanup(); }
});

test("tail: commits naming no step after the last story commit are cut last; a re-cut keeps unchanged branches where they were", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    const before = Object.fromEntries(["story/sprint-007-base", "story/proj-123", "story/s014"].map((b) => [b, p.g("rev-parse", b)]));
    for (const id of ["base", "S012", "S014"]) p.run(["record", id, "--pr", `https://git.example/pr/${id}`, "--state", "merged"]);
    p.commit("CHANGES.md", "late\n", "docs: release notes");
    const r = p.run(["next"]);
    assert.match(r.out, /sprint-work has moved since the plan/, "next says what owed says");
    assert.match(owed(p.data, "sprint-007"), /has moved/);
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    assert.deepEqual(s.units.map((u) => u.id), ["base", "S012", "S014", "tail"]);
    assert.equal(s.units[3].branch, "story/sprint-007-tail");
    assert.equal(s.units[1].state, "merged", "state survives a re-plan by unit id");
    assert.equal(p.run(["cut"]).code, 0);
    for (const [b, sha] of Object.entries(before)) assert.equal(p.g("rev-parse", b), sha, `${b} was not rewritten`);
    assert.equal(p.g("rev-parse", "story/sprint-007-tail^{tree}"), p.g("rev-parse", "HEAD^{tree}"));
    assert.match(prText(p.data, "tail").body, /## Later changes/);
  } finally { p.cleanup(); }
});

test("a fix goes on the working branch: cut refuses to move a deliver branch someone committed on, and pr, rounds survive by id", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    p.run(["record", "S012", "--pr", "https://git.example/pr/1", "--state", "ready"]);
    p.run(["record", "S014", "--pr", "https://git.example/pr/2", "--state", "ci_failed"]);
    // a fix committed on the cut branch itself
    p.g("checkout", "-q", "story/s014");
    const stray = p.commit("src/login.ts", "export const login = 2;\n", "P002: fix CI");
    p.g("checkout", "-q", "sprint-work");
    let r = p.run(["cut"]);
    assert.equal(r.code, 3);
    assert.match(r.err, /story\/s014 has commits deliver did not make/);
    assert.match(r.err, /git cherry-pick/);
    assert.equal(p.g("rev-parse", "story/s014"), stray, "the person's commit is not moved away");
    // the way the text says: the fix on the working branch, then plan and cut
    p.g("branch", "-f", "story/s014", p.state().units[2].cut.sha);
    p.g("cherry-pick", stray);
    assert.equal(p.run(["plan"]).code, 0);
    const s = p.state();
    const login = s.units.find((u) => u.id === "S014");
    assert.equal(login.pr, "https://git.example/pr/2"); assert.equal(login.rounds, 1); assert.equal(login.state, "ci_failed");
    r = p.run(["cut"]);
    assert.equal(r.code, 0, r.err);
    r = p.run(["next"]);
    assert.match(r.out, /^push the branches cut again \(not a fast-forward\): git push --force-with-lease origin story\/s014\nthen: shipyard-data deliver pushed S014/);
    assert.equal(p.run(["pushed", "S014"]).code, 0);
    assert.equal(p.state().units.find((u) => u.id === "S014").state, "open", "the fix is out: no more 'fix CI'");
    assert.equal(p.state().units.find((u) => u.id === "S014").rounds, 1, "a push is not a round");
    const cart = p.state().units.find((u) => u.id === "S012");
    assert.equal(cart.state, "ready", "an unchanged unit keeps its state");
  } finally { p.cleanup(); }
});

test("a ready unit whose commits changed is not settled any more", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    for (const id of ["base", "S012", "S014"]) p.run(["record", id, "--pr", `https://git.example/pr/${id}`, "--state", "ready"]);
    p.commit("src/total.ts", "export const total = 2;\n", "P003: review fix");
    p.run(["plan"]);
    const cart = p.state().units.find((u) => u.id === "S012");
    assert.equal(cart.state, "open"); assert.equal(cart.pr, "https://git.example/pr/S012");
    p.run(["cut"]);
    assert.match(owed(p.data, "sprint-007"), /S012/);
  } finally { p.cleanup(); }
});

test("a killed cut: the branches it recorded before making them count as deliver's own next time", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]);
    const s = p.state();
    // what a cut killed after its first branch leaves: the branch, and the record written before it
    p.g("branch", "story/sprint-007-base", "HEAD~3");
    s.cutting = { worktree: null, branches: [{ branch: "story/sprint-007-base", sha: p.g("rev-parse", "HEAD~3"), prev: null }] };
    writeFileSync(join(p.data, "deliver", "sprint-007.json"), JSON.stringify(s));
    const r = p.run(["cut"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.state().cutting ?? null, null);
  } finally { p.cleanup(); }
});

test("push rule over a real cut: only the branches deliver cut may go out", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    writeFileSync(join(p.data, ".active-execution.json"), JSON.stringify({ skill: "ship-review", session_id: "s1" }));
    const push = (command) => decidePush({ tool_name: "Bash", session_id: "s1", cwd: p.repo, tool_input: { command } }, p.data);
    assert.equal(push("git push -u origin story/proj-123"), null);
    assert.equal(push("git push origin story/s014 story/proj-123 --force-with-lease"), null);
    assert.equal(push("git push origin main")?.event, "push_refused");
    assert.equal(push("git push origin story/s014 && git push origin main")?.event, "push_refused");
    assert.equal(push("git push")?.event, "push_refused", "the checkout is on sprint-work, not a cut branch");
    p.g("checkout", "-q", "story/s014");
    assert.equal(push("git push origin"), null, "bare push of a cut branch");
    assert.equal(push("cd elsewhere && git push")?.event, "push_refused");
  } finally { p.cleanup(); }
});

test("owed: anything that throws inside the check is owed, never a pass", () => {
  assert.match(owed(null, "sprint-007"), /could not be checked/);
});

test("a killed cut's branches stay deliver's own across a dry run", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]);
    const s = p.state();
    p.g("branch", "story/sprint-007-base", "HEAD~3");
    s.cutting = { worktree: null, branches: [{ branch: "story/sprint-007-base", sha: p.g("rev-parse", "HEAD~3"), prev: null }] };
    writeFileSync(join(p.data, "deliver", "sprint-007.json"), JSON.stringify(s));
    assert.equal(p.run(["cut", "--dry-run"]).code, 0);
    assert.equal(p.state().cutting.branches[0].branch, "story/sprint-007-base", "the dry run did not forget it");
    const r = p.run(["cut"]);
    assert.equal(r.code, 0, r.err);
  } finally { p.cleanup(); }
});

test("nothing to deliver is judged on the recorded working branch, not on what is checked out", () => {
  const p = twoStories();
  try {
    allow(p, "pr");
    writeFileSync(join(p.data, "sprints", "current", "EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nworking_branch: sprint-work\n---\n");
    p.g("checkout", "-q", "main");
    assert.match(owed(p.data, "sprint-007"), /never planned/, "main is checked out, the sprint's branch still has its commits");
  } finally { p.cleanup(); }
});

test("park all is lifted by planning again", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    p.run(["park", "all", "--answer", "these go out next week"]);
    assert.equal(owed(p.data, "sprint-007"), null);
    const r = p.run(["plan"]);
    assert.match(r.out, /park of sprint-007 .* is lifted/);
    assert.equal(p.state().parked_sprint, undefined);
    p.run(["cut"]);
    assert.match(owed(p.data, "sprint-007"), /not ready yet/);
  } finally { p.cleanup(); }
});

test("cut: each pick keeps the original committer, so cutting the same commits again gives the same shas", () => {
  const p = project({ steps: { P001: "S012" }, stories: [["S012", "Cart", ""]] });
  const was = process.env.GIT_COMMITTER_DATE;
  try {
    process.env.GIT_COMMITTER_DATE = "2020-01-02T03:04:05+00:00";
    p.commit("src/cart.ts", "a\n", "P001: cart");
    if (was === undefined) delete process.env.GIT_COMMITTER_DATE; else process.env.GIT_COMMITTER_DATE = was;
    allow(p, "pr"); p.run(["plan"]);
    assert.equal(p.run(["cut"]).code, 0);
    // The raw date is what the commit stores; git versions print the ISO form of UTC differently.
    assert.equal(p.g("log", "-1", "--format=%cd", "--date=raw", "story/s012"), "1577934245 +0000");
  } finally {
    if (was === undefined) delete process.env.GIT_COMMITTER_DATE; else process.env.GIT_COMMITTER_DATE = was;
    p.cleanup();
  }
});

test("a land-now fix task filed under a story lands in that story's unit, not in the tail", () => {
  const p = twoStories();
  try {
    allow(p, "pr"); p.run(["plan"]); p.run(["cut"]);
    mkdirSync(join(p.data, "spec", "tasks"), { recursive: true });
    writeFileSync(join(p.data, "spec", "tasks", "T005-fix-cart.md"), '---\nid: T005\ntitle: "fix"\ntype: task\nkind: chore\nparent: "S012"\nstatus: done\n---\n');
    writeFileSync(join(p.data, "spec", "tasks", "T006-chore.md"), '---\nid: T006\ntitle: "x"\ntype: task\nkind: chore\nparent: ""\nstatus: done\n---\n');
    p.commit("src/cart.ts", "export const cart = [1];\n", "fix(T005): cart lint");
    p.commit("docs/x.md", "x\n", "chore(T006): notes");
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    assert.deepEqual(s.units.map((u) => `${u.id}:${u.commits.length}`), ["base:1", "S012:3", "S014:1", "tail:1"]);
  } finally { p.cleanup(); }
});

test("cut with commit signing on: a re-cut leaves an unchanged branch at its sha", { skip: process.platform === "win32" && "the stand-in signer is a script with a #! line" }, () => {
  const p = twoStories();
  try {
    // A stand-in for gpg whose signature carries the time, as a real one does.
    const signer = join(p.root, "sign.mjs");
    writeFileSync(signer, '#!/usr/bin/env node\nprocess.stdin.resume(); process.stdin.on("end", () => { process.stderr.write("[GNUPG:] SIG_CREATED D 1 8 00 0 X\\n"); process.stdout.write("-----BEGIN PGP SIGNATURE-----\\n" + process.hrtime.bigint() + "\\n-----END PGP SIGNATURE-----\\n"); });\n', { mode: 0o755 });
    p.g("config", "gpg.program", signer); p.g("config", "commit.gpgsign", "true");
    allow(p, "pr"); p.run(["plan"]);
    assert.equal(p.run(["cut"]).code, 0);
    const below = p.g("rev-parse", "story/proj-123");
    p.commit("src/login.ts", "export const login = 3;\n", "P002: review fix on the top story");
    p.run(["plan"]);
    const r = p.run(["cut"]);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.g("rev-parse", "story/proj-123"), below, "the story under the fixed one did not move");
  } finally { p.cleanup(); }
});

/** twoStories with step P001 (S012, lower in the stack) depending on P002 (S014, higher). */
function upwardStories(dep = "P002") {
  const p = twoStories();
  writeFileSync(join(p.data, "spec", "steps", "P001-x.md"), `---\nid: P001\nstory: S012\nkind: feature\nstatus: done\ndependencies: [${dep}]\n---\n`);
  return p;
}

test("plan: a step of a lower branch that needs a step of a higher one is named, with an order that has none", () => {
  const p = upwardStories();
  try {
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Needs a later branch/);
    assert.match(r.out, /S012 step P001 needs P002 of S014/);
    assert.match(r.out, /base, S014, S012/, "a stack order with no such case is named");
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    assert.deepEqual(s.upward, [{ unit: "S012", story: "S012", step: "P001", needs: "P002", of_unit: "S014", of_story: "S014" }]);
    assert.deepEqual(s.units.map((u) => u.id), ["base", "S012", "S014"], "deliver does not reorder on its own");
    allow(p, "branches");
    const d = p.run(["cut", "--dry-run"]);
    assert.equal(d.code, 0, "a warning, never a refusal: " + d.err);
    assert.match(d.out, /Needs a later branch[\s\S]*S012 step P001 needs P002 of S014/);
  } finally { p.cleanup(); }
});

test("plan: a dependency on a lower branch, or within one unit, is no case and prints nothing", () => {
  const p = upwardStories("P003");
  try {
    writeFileSync(join(p.data, "spec", "steps", "P002-x.md"), `---\nid: P002\nstory: S014\nkind: feature\nstatus: done\ndependencies: [P001]\n---\n`);
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.out, /Needs a later branch/);
    assert.deepEqual(JSON.parse(p.run(["plan", "--json"]).out).upward, []);
  } finally { p.cleanup(); }
});

test("plan: two stories that need each other have no stack order without a case, and the plan says so", () => {
  const p = upwardStories();
  try {
    writeFileSync(join(p.data, "spec", "steps", "P002-x.md"), `---\nid: P002\nstory: S014\nkind: feature\nstatus: done\ndependencies: [P003]\n---\n`);
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /S012 step P001 needs P002 of S014/);
    assert.match(r.out, /No stack order removes them/);
    assert.equal(JSON.parse(p.run(["plan", "--json"]).out).upward_order, null);
  } finally { p.cleanup(); }
});

// ─── replay cut and ownership by ticket key ─────────────────────────────────

const SPEC10 = (edits = {}) => Array.from({ length: 10 }, (_, i) => edits[i + 1] ?? `line ${i + 1}`).join("\n") + "\n";

/** Two stories that take turns on one shared file at places far apart, plus a file of each story's own. */
function turnStories() {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S012" }, stories: [["S012", "Cart", "PROJ-12"], ["S014", "Login", ""]] });
  p.commit("docs/spec.md", SPEC10(), "P001: spec for the cart");
  p.commit("src/cart.ts", "export const cart = [];\n", "P001: add the cart");
  p.commit("docs/spec.md", SPEC10({ 9: "login rule" }), "P002: login rule in the spec");
  p.commit("src/login.ts", "export const login = 1;\n", "P002: add login");
  p.commit("docs/spec.md", SPEC10({ 1: "cart rule", 9: "login rule" }), "P003: cart rule in the spec");
  return p;
}

test("replay: stories that take turns on a shared file stay one unit each, and the plan says how it will cut", () => {
  const p = turnStories();
  try {
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /cut by replay/);
    assert.match(r.out, /docs\/spec\.md/);
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    assert.equal(s.strategy, "replay");
    assert.deepEqual(s.shared_files, ["docs/spec.md"]);
    assert.deepEqual(s.units.map((u) => u.id), ["S012", "S014"]);
    assert.equal(s.units[0].together, null);
    assert.match(s.units[0].pr.body, /one commit/);
    assert.match(s.units[0].pr.body, /P003: cart rule in the spec/);
    assert.match(p.run(["status"]).out, /replay/);
  } finally { p.cleanup(); }
});

test("replay cut: one folded commit per story, each branch on the one below, the top is the reviewed tree", () => {
  const p = turnStories();
  try {
    allow(p, "pr"); assert.equal(p.run(["plan"]).code, 0);
    const head = p.g("rev-parse", "HEAD");
    const r = p.run(["cut"]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.branches(), ["main", "sprint-work", "story/proj-12", "story/s014"]);
    assert.equal(p.g("rev-parse", "story/proj-12^"), p.base, "branch 1 is one commit on the base");
    assert.equal(p.g("rev-parse", "story/s014^"), p.g("rev-parse", "story/proj-12"), "branch 2 is one commit on branch 1");
    assert.equal(p.g("rev-parse", "story/s014^{tree}"), p.g("rev-parse", `${head}^{tree}`));
    assert.equal(p.g("diff", "--name-only", "story/proj-12", "story/s014"), "docs/spec.md\nsrc/login.ts");
    const d = p.g("diff", "-U0", "story/proj-12", "story/s014", "--", "docs/spec.md");
    assert.match(d, /\+login rule/); assert.doesNotMatch(d, /cart rule/);
    assert.equal(p.g("show", "story/proj-12:docs/spec.md"), SPEC10({ 1: "cart rule" }).trimEnd(), "story 1 alone: its rule, not story 2's");
    const msg = p.g("log", "-1", "--format=%B", "story/proj-12");
    assert.match(msg, /^PROJ-12: Cart\n\nFolds 3 commits:\n[0-9a-f]{10} P001: spec for the cart\n[0-9a-f]{10} P001: add the cart\n[0-9a-f]{10} P003: cart rule in the spec/);
    assert.equal(p.g("worktree", "list").split("\n").length, 1);
    assert.equal(p.g("rev-parse", "HEAD"), head);
    assert.equal(p.state().units[1].cut.stacks_on, "story/proj-12");
    // a rerun on the same head gives the same shas, whatever the clock says
    const before = [p.g("rev-parse", "story/proj-12"), p.g("rev-parse", "story/s014")];
    assert.equal(p.run(["plan"]).code, 0);
    process.env.GIT_COMMITTER_DATE = "2031-01-01T00:00:00+00:00"; process.env.GIT_AUTHOR_DATE = "2031-01-01T00:00:00+00:00";
    let again;
    try { again = p.run(["cut"]); } finally { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; }
    assert.equal(again.code, 0, again.err);
    assert.deepEqual([p.g("rev-parse", "story/proj-12"), p.g("rev-parse", "story/s014")], before);
  } finally { p.cleanup(); }
});

test("replay cut --dry-run keeps no branch and no worktree and says it cuts by replay", () => {
  const p = turnStories();
  try {
    allow(p, "branches"); p.run(["plan"]);
    const r = p.run(["cut", "--dry-run"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /DRY RUN: 2 branch/);
    assert.match(r.out, /cut by replay: one commit per story \(stories took turns on 1 shared files\)/);
    assert.match(r.out, /story\/s014 -> [0-9a-f]{10} \(stacks on story\/proj-12\)/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
    assert.equal(p.g("worktree", "list").split("\n").length, 1);
    assert.equal(p.state().cut_at, null);
  } finally { p.cleanup(); }
});

test("replay: unnamed commits before the last story commit fold into the bottom unit; a step needing a higher branch is still named", () => {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S012" }, stories: [["S012", "Cart", ""], ["S014", "Login", ""]] });
  try {
    p.commit("docs/spec.md", SPEC10(), "P001: spec");
    p.commit("docs/spec.md", SPEC10({ 5: "tidied" }), "refactor: tidy the spec");
    p.commit("docs/spec.md", SPEC10({ 5: "tidied", 9: "login rule" }), "P002: login rule");
    p.commit("docs/spec.md", SPEC10({ 1: "cart rule", 5: "tidied", 9: "login rule" }), "P003: cart rule");
    writeFileSync(join(p.data, "spec", "steps", "P001-x.md"), "---\nid: P001\nstory: S012\nkind: feature\nstatus: done\ndependencies: [P002]\n---\n");
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Needs a later branch[\s\S]*S012 step P001 needs P002 of S014/);
    const s = p.state();
    assert.equal(s.strategy, "replay");
    assert.deepEqual(s.units.map((u) => u.id), ["base+S012", "S014"]);
    allow(p, "branches");
    const c = p.run(["cut"]);
    assert.equal(c.code, 0, c.err);
    assert.equal(p.g("show", "story/sprint-007-base-s012:docs/spec.md"), SPEC10({ 1: "cart rule", 5: "tidied" }).trimEnd());
  } finally { p.cleanup(); }
});

test("replay: a story commit that needs the top story's lines moves to the catch-all; --together and --split stay the owner's switch", () => {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S012" }, stories: [["S012", "Cart", ""], ["S014", "Login", ""]] });
  try {
    p.commit("src/f.ts", "x\n", "P001: f");
    p.commit("src/f.ts", "x\ny\n", "P002: y in f");
    const dep = p.commit("src/f.ts", "x\ny2\n", "P003: change login's y");
    allow(p, "pr");
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /1 commit crosses stories: it is in story\/sprint-007-tail/);
    const s = p.state();
    assert.equal(s.strategy, "replay");
    assert.deepEqual(s.units.map((u) => `${u.id}:${u.commits.length}`), ["S012:1", "S014:1", "tail:1"]);
    assert.deepEqual(s.moves.map((m) => [m.sha, m.named, m.landed]), [[dep, "S012", "tail"]]);
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(p.g("show", "story/s012:src/f.ts"), "x");
    assert.equal(p.g("rev-parse", "story/sprint-007-tail^"), p.g("rev-parse", "story/s014"), "the catch-all stacks on the top story");
    const t = p.run(["plan", "--together"]);
    assert.equal(t.code, 0, t.err);
    assert.deepEqual(p.state().units.map((u) => u.id), ["S012+S014"]);
    assert.equal(p.run(["plan"]).code, 0);
    assert.deepEqual(p.state().units.map((u) => u.id), ["S012+S014"], "--together stays until the owner lifts it");
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(p.run(["plan", "--split"]).code, 0);
    assert.equal(p.state().strategy, "replay", "--split goes back to one unit per story");
  } finally { p.cleanup(); }
});

test("ownership by ticket key: a commit naming no step belongs to the one sprint story with that ticket", () => {
  const p = project({ steps: { P001: "S012", P002: "S014", P003: "S016" }, stories: [["S012", "Cart", "PROJ-12"], ["S014", "Login", "PROJ-5"], ["S016", "Logout", "PROJ-5"]] });
  try {
    p.commit("src/cart.ts", "a\n", "P001: cart");
    p.commit("src/login.ts", "l\n", "P002: login");
    p.commit("src/logout.ts", "o\n", "P003: logout");
    p.commit("src/cart.ts", "a2\n", "[PROJ-12] fix(cart): total (code review PROJ-12-review/R06)");
    p.commit("src/cart2.ts", "b\n", "PROJ-12: cart part two");
    p.commit("src/x.ts", "x\n", "PROJ-123: not this sprint's ticket");
    p.commit("src/y.ts", "y\n", "PROJ-5: shared by two stories");
    const s = JSON.parse(p.run(["plan", "--json"]).out);
    assert.deepEqual(s.units.map((u) => `${u.id}:${u.commits.length}`), ["S012:3", "S014:1", "S016:1", "tail:2"]);
    assert.equal(s.strategy, "stack", "no two stories were joined: cut as before");
  } finally { p.cleanup(); }
});

test("planUnits: the ticket owner is consulted only for a commit that names no step", () => {
  const c = (sha, subject, files) => ({ sha, subject, files });
  const owner = { P001: "S1", P002: "S2" };
  const byTicket = (subject) => (/^\[?PROJ-1\b/.test(subject) ? "S1" : null);
  const units = planUnits([c("a", "P001: x", ["f"]), c("b", "P002: y", ["g"]), c("d", "[PROJ-1] P002: fix", ["g"]), c("e", "[PROJ-1] fix", ["h"])], (id) => owner[id], { ticketOwner: byTicket });
  assert.deepEqual(units.map((u) => [[...u.members], u.commits]), [[["S1"], ["a", "e"]], [["S2"], ["b", "d"]]]);
});

test("replay cut with commit signing on: the folded commits are unsigned and a rerun keeps their shas", { skip: process.platform === "win32" && "the stand-in signer is a script with a #! line" }, () => {
  const p = turnStories();
  try {
    const signer = join(p.root, "sign.mjs");
    writeFileSync(signer, '#!/usr/bin/env node\nprocess.stdin.resume(); process.stdin.on("end", () => { process.stderr.write("[GNUPG:] SIG_CREATED D 1 8 00 0 X\\n"); process.stdout.write("-----BEGIN PGP SIGNATURE-----\\n" + process.hrtime.bigint() + "\\n-----END PGP SIGNATURE-----\\n"); });\n', { mode: 0o755 });
    p.g("config", "gpg.program", signer); p.g("config", "commit.gpgsign", "true");
    allow(p, "pr"); p.run(["plan"]);
    assert.equal(p.run(["cut"]).code, 0);
    const before = p.g("rev-parse", "story/s014");
    assert.doesNotMatch(p.g("cat-file", "commit", before), /gpgsig/);
    p.run(["plan"]);
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(p.g("rev-parse", "story/s014"), before);
  } finally { p.cleanup(); }
});

test("planUnits: an id-shaped word no step answers to (a review note P05) leaves the commit with its ticket's story, never base", () => {
  const c = (sha, subject, files) => ({ sha, subject, files });
  const owner = { P001: "S1", P002: "S2" };
  const byTicket = (subject) => (/^\[?PROJ-1\b/.test(subject) ? "S1" : null);
  const units = planUnits([c("a", "P001: x", ["f"]), c("b", "P002: y", ["g"]), c("d", "[PROJ-1] fix review note P05", ["f"])], (id) => owner[id], { ticketOwner: byTicket, joinByFile: false });
  assert.deepEqual(units.map((u) => [[...u.members], u.commits]), [[["S1"], ["a", "d"]], [["S2"], ["b"]]]);
});

// ─── promotion: the plan proves what the cut will make ──────────────────────

/** Three stories; S014 writes line 5 of the shared spec. S016 is the top story. */
function threeStories(more = () => {}) {
  const p = project({ steps: { P001: "S012", P003: "S012", P005: "S012", P002: "S014", P004: "S016", P006: "S016" }, stories: [["S012", "Cart", "PROJ-12"], ["S014", "Login", ""], ["S016", "Logout", ""]] });
  p.commit("docs/spec.md", SPEC10({ 1: "cart rule" }), "P001: spec for the cart");
  p.commit("src/cart.ts", "export const cart = [];\n", "P001: add the cart");
  p.commit("docs/spec.md", SPEC10({ 1: "cart rule", 5: "login rule" }), "P002: login rule in the spec");
  p.commit("src/logout.ts", "export const logout = 1;\n", "P004: add logout");
  more(p);
  return p;
}

test("promotion: a late cart commit that edits the login story's line moves to the login branch, and every text says so", () => {
  let moved;
  const p = threeStories((q) => { moved = q.commit("docs/spec.md", SPEC10({ 1: "cart rule", 5: "login rule, checked" }), "P003: check the login rule"); });
  try {
    allow(p, "pr");
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /proving S012: 3 commits/);
    assert.match(r.out, /S014 also carries 1 commit that names S012: it changes S014's lines/);
    assert.match(r.out, /P003: check the login rule/);
    assert.equal(p.g("worktree", "list").split("\n").length, 1, "the proof keeps no worktree");
    const s = p.state();
    assert.equal(s.strategy, "replay");
    assert.deepEqual(s.units.map((u) => `${u.id}:${u.commits.length}`), ["S012:2", "S014:2", "S016:1"]);
    assert.deepEqual(s.moves, [{ sha: moved, subject: "P003: check the login rule", named: "S012", landed: "S014" }]);
    assert.deepEqual(s.units.map((u) => [u.taken_in, u.given_up]), [[0, 1], [1, 0], [0, 0]]);
    assert.equal(s.proved_head, s.head);
    assert.ok(s.proved_at);
    const json = JSON.parse(p.run(["plan", "--json"]).out);
    assert.match(json.units[1].pr.body, /Also here, named for another story[\s\S]*P003: check the login rule/);
    assert.match(json.units[0].pr.body, /Not here: 1 commit of this story that changes later stories' lines is in story\/s014/);
    for (const u of json.units) assert.match(u.pr.body, /Only the top of the stack was built and tested\. The branches below it are cuts of that work, for reading in order\./);
    const head = p.g("rev-parse", "HEAD");
    const c = p.run(["cut"]);
    assert.equal(c.code, 0, c.err);
    assert.equal(p.g("show", "story/proj-12:docs/spec.md"), SPEC10({ 1: "cart rule" }).trimEnd(), "the cart branch has neither the move nor the login line");
    assert.equal(p.g("show", "story/s014:docs/spec.md"), SPEC10({ 1: "cart rule", 5: "login rule, checked" }).trimEnd());
    assert.equal(p.g("rev-parse", "story/s016^{tree}"), p.g("rev-parse", `${head}^{tree}`));
    assert.match(p.run(["status"]).out, /1 commit moved/);
    // a rerun gives the same shas
    const before = p.branches().map((b) => p.g("rev-parse", b));
    assert.equal(p.run(["plan"]).code, 0);
    assert.equal(p.run(["cut"]).code, 0);
    assert.deepEqual(p.branches().map((b) => p.g("rev-parse", b)), before);
  } finally { p.cleanup(); }
});

test("promotion: a commit that edits every story's lines lands in the catch-all, stacked on the top story", () => {
  let moved;
  const p = threeStories((q) => {
    q.commit("docs/spec.md", SPEC10({ 1: "cart rule", 5: "login rule", 9: "logout rule" }), "P004: logout rule in the spec");
    moved = q.commit("docs/spec.md", SPEC10({ 1: "Cart rule", 5: "Login rule", 9: "Logout rule" }), "[PROJ-12] fix: capitalise the rules");
  });
  try {
    allow(p, "branches");
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /1 commit crosses stories: it is in story\/sprint-007-tail/);
    const s = p.state();
    assert.deepEqual(s.units.map((u) => u.id), ["S012", "S014", "S016", "tail"]);
    assert.deepEqual(s.moves.map((m) => [m.sha, m.named, m.landed]), [[moved, "S012", "tail"]]);
    const body = prText(p.data, "tail").body;
    assert.match(body, /## Changes that cross stories/);
    assert.doesNotMatch(body, /## Later changes/);
    assert.match(prText(p.data, "tail").title, /changes that cross stories/);
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(p.g("rev-parse", "story/sprint-007-tail^"), p.g("rev-parse", "story/s016"));
    assert.equal(p.g("show", "story/s016:docs/spec.md"), SPEC10({ 1: "cart rule", 5: "login rule", 9: "logout rule" }).trimEnd());
  } finally { p.cleanup(); }
});

test("promotion: a commit that needs a moved commit moves with it", () => {
  const shas = [];
  const p = threeStories((q) => {
    shas.push(q.commit("docs/spec.md", SPEC10({ 1: "cart rule", 5: "login rule, checked" }), "P003: check the login rule"));
    shas.push(q.commit("docs/spec.md", SPEC10({ 1: "cart rule", 5: "login rule, checked twice" }), "P005: check it again"));
  });
  try {
    allow(p, "branches");
    assert.equal(p.run(["plan"]).code, 0);
    const s = p.state();
    assert.deepEqual(s.moves.map((m) => [m.sha, m.landed]), shas.map((x) => [x, "S014"]));
    assert.deepEqual(s.units.map((u) => u.given_up), [2, 0, 0]);
    assert.equal(p.run(["cut"]).code, 0);
    assert.equal(p.g("show", "story/proj-12:docs/spec.md"), SPEC10({ 1: "cart rule" }).trimEnd());
  } finally { p.cleanup(); }
});

test("promotion: nothing to move keeps the plan as it was, and a plan with no change is not proved again", () => {
  const p = turnStories();
  try {
    const r = p.run(["plan"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /proving S012/);
    const s = p.state();
    assert.deepEqual(s.moves, []);
    assert.deepEqual(s.units.map((u) => u.id), ["S012", "S014"]);
    const again = p.run(["plan"]);
    assert.doesNotMatch(again.err, /proving/, "same base, head and units: the proof is reused");
    assert.equal(p.state().proof_key, s.proof_key);
  } finally { p.cleanup(); }
});

test("promotion: a stale plan, or a replay plan never proved, makes the cut say plan again and keep nothing", () => {
  let moved;
  const p = threeStories((q) => { moved = q.commit("docs/spec.md", SPEC10({ 1: "cart rule", 5: "login rule, checked" }), "P003: check the login rule"); });
  try {
    allow(p, "branches");
    assert.equal(p.run(["plan"]).code, 0);
    const path = join(p.data, "deliver", "sprint-007.json");
    const good = readFileSync(path, "utf8");
    const s = JSON.parse(good);
    s.units[0].commits.push(moved);
    s.units[1].commits = s.units[1].commits.filter((x) => x !== moved);
    writeFileSync(path, JSON.stringify(s));
    const r = p.run(["cut"]);
    assert.equal(r.code, 3, r.out);
    assert.match(r.err, /nothing was cut/);
    assert.match(r.err, new RegExp(moved.slice(0, 10)));
    assert.match(r.err, /plan again/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
    assert.equal(p.g("worktree", "list").split("\n").length, 1);
    assert.equal(p.state().proved_at, undefined, "a stale proof is forgotten, so the next plan proves again");
    const replan = p.run(["plan"]);
    assert.match(replan.err, /proving/);
    assert.deepEqual(p.state().moves.map((m) => m.sha), [moved]);
    assert.equal(p.run(["cut", "--dry-run"]).code, 0, "planning again is the way through");
    const unproved = JSON.parse(good); delete unproved.proved_at;
    writeFileSync(path, JSON.stringify(unproved));
    const u = p.run(["cut", "--dry-run"]);
    assert.equal(u.code, 3);
    assert.match(u.err, /not proved[\s\S]*plan again/);
    assert.deepEqual(p.branches(), ["main", "sprint-work"]);
  } finally { p.cleanup(); }
});

test("promotion: a worktree left by a killed plan is removed by the next plan; a live one is left alone", () => {
  const p = turnStories();
  const dead = spawnSync("node", ["-e", ""]).pid;
  const leftover = mkdtempSync(join(tmpdir(), "shipyard-deliver-"));
  const live = mkdtempSync(join(tmpdir(), "shipyard-deliver-"));
  try {
    writeFileSync(join(leftover, "pid"), String(dead)); p.g("worktree", "add", "--detach", "-q", join(leftover, "wt"), p.base);
    writeFileSync(join(live, "pid"), String(process.pid)); p.g("worktree", "add", "--detach", "-q", join(live, "wt"), p.base);
    assert.equal(p.g("worktree", "list").split("\n").length, 3);
    assert.equal(p.run(["plan"]).code, 0);
    const list = p.g("worktree", "list");
    assert.doesNotMatch(list, new RegExp(leftover.split(/[\\/]/).pop()));
    assert.match(list, new RegExp(live.split(/[\\/]/).pop()), "a worktree whose maker still runs is not touched");
  } finally { p.cleanup(); rmSync(leftover, { recursive: true, force: true }); rmSync(live, { recursive: true, force: true }); }
});
