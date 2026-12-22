/** fixG: a confirming round must confirm a fix that happened; the ways forward are CLI verbs. Run: node --test tests/test_fixG_story_review.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fixture, RET, commit, git } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";

const BUG = ["[bugs][confidence:90]", "src/a.ts", 4, "off by one", ["  kind: defect"]];
const settledOf = (f, story = "S001") => storySettled(f.events(), story, "sprint-001");

/** Round 1 with one defect, dispositioned to fix steps: the story awaits a confirming round. */
function awaiting(f) {
  let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [BUG])));
  assert.equal(r.status, 0, r.stderr);
  r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(settledOf(f).settled, false);
  return f.head();
}
/** A fix step for finding S001-r1-1, its commit, and its status. */
function fixStep(f, status = "done") {
  const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix off by one", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "npm test");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const id = r.stdout.match(/^(P\d+)/m)[1];
  commit(f.repo, { "src/a.ts": "fixed\n" }, `fix(${id}): off by one`);
  f.setStatus(id, status);
  return id;
}
const approve = (f, name, extra = [], read = ["src/a.ts"], ...more) => f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret(name, RET(read, [], extra)), ...more);

test("#1 a round on a head that is not a commit confirms nothing, and says which head is wrong", () => {
  const f = fixture();
  try {
    awaiting(f);
    fixStep(f, "done");
    const r = approve(f, "r2.md", [], ["src/a.ts"], "--head", "abcdef1234567");
    assert.equal(r.status, 0, "record never refuses");
    assert.match(r.stdout + r.stderr, /confirms nothing/);
    assert.match(r.stdout + r.stderr, /abcdef1234567 is not a commit/);
    assert.equal(settledOf(f).settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#2 a confirming round settles only when every defect is held by a fix step that is done", () => {
  const f = fixture();
  try {
    awaiting(f);
    commit(f.repo, { "src/z.ts": "other story\n" }, "feat(P002): unrelated");
    let r = approve(f, "r2.md");
    assert.match(r.stdout + r.stderr, /S001-r1-1 has no fix step/);
    assert.equal(settledOf(f).settled, false, "HEAD moved for another reason: no fix happened");
    const id = fixStep(f, "blocked");
    r = approve(f, "r3.md");
    assert.match(r.stdout + r.stderr, new RegExp(`waits for ${id} \\(blocked\\)`));
    assert.equal(settledOf(f).settled, false, "a blocked fix step confirms nothing");
    f.setStatus(id, "done");
    r = approve(f, "r4.md");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true, r.stdout + r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#2 a parked fix step is named, and does not hold the round as still open", () => {
  const f = fixture();
  try {
    awaiting(f);
    const id = fixStep(f, "parked");
    const r = approve(f, "r2.md");
    assert.match(r.stdout + r.stderr, new RegExp(`waits for ${id} \\(parked\\)`));
    assert.doesNotMatch(r.stderr, /still open/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#1 a head that does not descend from the awaited head confirms nothing", () => {
  const f = fixture();
  try {
    const awaited = awaiting(f);
    const id = fixStep(f, "done");
    git(f.repo, "checkout", "-q", "-b", "elsewhere", f.b0);
    const other = commit(f.repo, { "src/q.ts": "q\n" }, `fix(${id}): elsewhere`);
    git(f.repo, "checkout", "-q", "-");
    const r = approve(f, "r2.md", [], ["src/a.ts"], "--head", other);
    assert.match(r.stdout + r.stderr, new RegExp(`does not descend from round 1's head ${awaited.slice(0, 12)}`));
    assert.equal(settledOf(f).settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#5 a round on the same head says loudly it confirms nothing and names the way forward", () => {
  const f = fixture();
  try {
    awaiting(f);
    const r = approve(f, "r2.md");
    assert.equal(r.status, 0);
    assert.match(r.stdout + r.stderr, /confirms nothing: no commit since round 1/);
    assert.match(r.stdout + r.stderr, /--via no_change --finding/);
    const c = f.cli("story-review", "check");
    assert.match(c.stdout, /waits for/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#5 no_change: a finding the next round could not reproduce settles with a recorded decision", () => {
  const f = fixture();
  try {
    awaiting(f);
    let r = f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1", "--reason", "the reviewer misread the loop bound");
    assert.equal(r.status, 3, "no later approving round names it as not reproduced yet");
    assert.match(r.stderr, /NOT_REPRODUCED: S001-r1-1/);
    r = approve(f, "r2.md", ["NOT_REPRODUCED: S001-r1-1"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, false);
    r = f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1");
    assert.equal(r.status, 2, "a reason is needed");
    r = f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1", "--reason", "the reviewer misread the loop bound");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true);
    const dec = f.events().filter((e) => e.type === "execute_decision" && e.subject === "story_review_no_change");
    assert.equal(dec.length, 1);
    assert.match(dec[0].decision, /S001-r1-1/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#5 the next round's brief lists the prior findings by id, so a reviewer can name one", () => {
  const f = fixture();
  try {
    awaiting(f);
    const r = f.cli("story-review", "files", "S001");
    assert.match(r.stdout, /S001-r1-1/);
    assert.match(r.stdout, /NOT_REPRODUCED/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#6 --via accepted needs the owner's words; bug_story over a defect too; tidy only goes without", () => {
  const f = fixture();
  try {
    awaiting(f);
    let r = f.cli("story-review", "disposition", "S001", "--via", "accepted");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--answer/);
    assert.equal(settledOf(f).settled, false);
    r = f.cli("story-review", "disposition", "S001", "--via", "bug_story", "--ids", "S009");
    assert.equal(r.status, 2, "a defect leaves the sprint only on the owner's word");
    r = f.cli("story-review", "disposition", "S001", "--via", "accepted", "--answer", "ship it, the bound is fine");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true);
    const e = f.events().filter((x) => x.type === "story_review_dispositioned").pop();
    assert.equal(e.answer, "ship it, the bound is fine");
    // tidy only: a bug story needs no answer
    r = f.cli("story-review", "record", "S002", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("s2.md", RET(["src/c.ts"], [["[naming][confidence:85]", "src/c.ts", 2, "rename x", ["  kind: tidy"]]])));
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("story-review", "disposition", "S002", "--via", "bug_story", "--ids", "S010");
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#6 a disposition recorded by 4.1.1 without an answer still settles (old events are not re-judged)", () => {
  const ev = (type, extra) => ({ type, ts: "2026-11-13T00:00:00Z", sprint: "sprint-001", story: "S001", ...extra });
  assert.equal(storySettled([ev("story_reviewed", { verdict: "changes" }), ev("story_review_dispositioned", { via: "accepted" })], "S001", "sprint-001").settled, true);
  assert.equal(storySettled([ev("story_reviewed", { verdict: "changes" }), ev("story_review_dispositioned", { via: "patch_steps" })], "S001", "sprint-001").settled, true);
});

test("#3 approve over defects the CLI counted is stored as overruled and does not settle", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S002", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("s2.md", RET(["src/c.ts"], [["[bugs][confidence:90]", "src/c.ts", 2, "total is wrong for one item"]])));
    assert.equal(r.status, 0, "record never refuses");
    assert.match(r.stdout + r.stderr, /overruled/);
    const st = settledOf(f, "S002");
    assert.equal(st.settled, false);
    assert.equal(st.verdict, "changes");
    const led = JSON.parse(f.cli("story-review", "rounds", "S002", "--json").stdout);
    assert.equal(led.rounds[0].approve_overruled, true);
    // a return that lists only MET criteria is not overruled
    r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("s1.md", "STATUS: PASS\nFINDINGS: 0\nREAD: src/a.ts, src/b.ts\nNOT_READ: none\n-----\n[P001][MET] AC 1: the cart shows\n  file: src/a.ts:1\n"));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#3 approve while a done rule of class defect fails is overruled", async () => {
  const f = fixture();
  try {
    const { writeFileSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    writeFileSync(join(f.d, "done.md"), "# Done rules\n\n- no debug output `absent:console\\.log`\n");
    const h = commit(f.repo, { "src/a.ts": "console.log('debug')\n" + readFileSync(join(f.repo, "src/a.ts"), "utf8") }, "feat(P001): debug");
    f.ev({ type: "task_commit_anchored", task: "P001", sha: h });
    const r = approve(f, "r1.md", [], ["src/a.ts", "src/b.ts"]);
    assert.equal(r.status, 0);
    assert.equal(settledOf(f).settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("(e) a return whose findings do not parse is recorded as unknown, warned with its own count", () => {
  const f = fixture();
  try {
    const ret = f.ret("odd.md", "STATUS: FINDINGS\nFINDINGS: 9\nREAD: src/a.ts, src/b.ts\nNOT_READ: none\n1. src/a.ts:3 wrong total\n2. src/b.ts:4 missing check\n");
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "9", "--returns", ret);
    assert.equal(r.status, 0);
    assert.match(r.stderr, /9 findings/);
    assert.match(r.stderr, /not in the block shape/);
    const j = JSON.parse(f.cli("story-review", "rounds", "S001", "--json").stdout);
    assert.equal(j.rounds[0].findings, null);
    assert.match(j.line, /not parsed/);
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /not parsed/);
    assert.doesNotMatch(r.stderr, /record it with --returns/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("(j) the sweep list says how many step anchors cannot be read, and is then not attributed", () => {
  const f = fixture();
  try {
    f.ev({ type: "task_commit_anchored", task: "P001", sha: "1234567890abcdef1234567890abcdef12345678" });
    const r = f.cli("story-review", "files", "S001", "--json");
    const j = JSON.parse(r.stdout);
    assert.equal(j.attributed, false);
    assert.equal(j.unreadable_anchors, 1);
    const t = f.cli("story-review", "files", "S001");
    assert.match(t.stdout, /1 of 1 step anchor/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// #22: a round split between fix steps and the owner's acceptance.
const BUG_B = ["[bugs][confidence:90]", "src/b.ts", 5, "null deref", ["  kind: defect"]];
function splitRound(f, order) {
  let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [BUG, BUG_B])));
  assert.equal(r.status, 0, r.stderr);
  const fix = () => { const x = f.cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", "S001-r1-1"); assert.equal(x.status, 0, x.stderr); };
  const accept = () => { const x = f.cli("story-review", "disposition", "S001", "--via", "accepted", "--ids", "S001-r1-2", "--answer", "the owner keeps the null check as it is"); assert.equal(x.status, 0, x.stderr); return x; };
  if (order === "fix-first") { fix(); accept(); } else { accept(); fix(); }
}

for (const order of ["fix-first", "accept-first"]) {
  test(`#22 (${order}) accepting part of a round keeps the wait for the fix steps, and the confirming round waits only on them`, () => {
    const f = fixture();
    try {
      splitRound(f, order);
      const id = fixStep(f, "approved"); // not built yet
      assert.deepEqual(settledOf(f), { verdict: "changes", settled: false, awaiting: true });
      f.setStatus(id, "done");
      const r = approve(f, "r2.md", [], ["src/a.ts", "src/b.ts"]);
      assert.equal(r.status, 0, r.stderr);
      const ev = f.events().filter((e) => e.type === "story_reviewed").at(-1);
      assert.deepEqual(ev.confirm_waits ?? [], [], JSON.stringify(ev));
      assert.deepEqual(settledOf(f), { verdict: "approve", settled: true });
    } finally { rmSync(f.base, { recursive: true, force: true }); }
  });
}

test("#22 the ledger keeps the round's disposition to fix steps beside the accepted ids", () => {
  const f = fixture();
  try {
    splitRound(f, "fix-first");
    const r = JSON.parse(f.cli("story-review", "rounds", "S001", "--json").stdout).rounds[0];
    assert.equal(r.disposition.via, "patch_steps");
    assert.deepEqual(r.accepted.map((a) => a.ids), ["S001-r1-2"]);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#22 storySettled: accepting named ids of a round whose defects are unknown keeps the wait", () => {
  const ev = (o) => ({ story: "S001", sprint: "sprint-001", ...o });
  const events = [
    ev({ type: "story_reviewed", verdict: "changes", head: "aaaaaaa", round: 1 }),
    ev({ type: "story_review_dispositioned", via: "patch_steps", ids: ["P001"], round: 1, confirm: "round" }),
    ev({ type: "story_review_dispositioned", via: "accepted", ids: ["S001-r1-2"], round: 1, answer: "keep it" }),
  ];
  const s = storySettled(events, "S001", "sprint-001");
  assert.equal(s.settled, false, JSON.stringify(s));
});

test("#22 storySettled: a round that waited only on findings the owner then accepted settles as approve", () => {
  const ev = (o) => ({ story: "S001", sprint: "sprint-001", ...o });
  const events = [
    ev({ type: "story_reviewed", verdict: "changes", head: "aaaaaaa", round: 1 }),
    ev({ type: "story_review_dispositioned", via: "patch_steps", ids: ["S001-r1-1"], round: 1, confirm: "round", defects: ["S001-r1-1", "S001-r1-2"] }),
    ev({ type: "story_reviewed", verdict: "approve", head: "bbbbbbb", round: 2, confirm_head: "moved", confirm_waits: ["S001-r1-2"], confirm_note: "S001-r1-2 has no fix step" }),
  ];
  assert.equal(storySettled(events, "S001", "sprint-001").settled, false);
  events.push(ev({ type: "story_review_dispositioned", via: "accepted", ids: ["S001-r1-2"], round: 2, answer: "keep it" }));
  assert.deepEqual(storySettled(events, "S001", "sprint-001"), { verdict: "approve", settled: true });
  // the owner's word with no ids still ends the wait, as before
  const plain = events.slice(0, 2).concat([ev({ type: "story_review_dispositioned", via: "accepted", round: 1, answer: "keep all" })]);
  assert.deepEqual(storySettled(plain, "S001", "sprint-001"), { verdict: "changes", settled: true });
});

test("#21 a finding on a data-folder file gets no fix step, stays owed, and a data-only fix step is refused", () => {
  const f = fixture();
  try {
    const stepFile = join(f.d, "spec/steps", "P002-x.md");
    const STALE = ["[patterns][confidence:90]", stepFile, 3, "the step file holds a stale section", ["  kind: defect"]];
    let r = f.cli("story-review", "record", "S002", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/c.ts"], [["[bugs][confidence:90]", "src/c.ts", 4, "off by one", ["  kind: defect"]], STALE])));
    assert.equal(r.status, 0, r.stderr);
    const round = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8")).stories.S002.rounds[0];
    assert.deepEqual([round.findings_list.length, round.defects], [2, 2], "the round is recorded as before: both are findings");
    // Only the code finding gets a fix step; the other is named with the ways to decide it.
    r = f.cli("story-review", "fixes", "S002", "--probe", "npm test");
    assert.equal(r.status, 0, r.stderr);
    const fixes = JSON.parse(r.stdout.slice(0, r.stdout.lastIndexOf("}") + 1)).fixes;
    assert.equal(fixes.length, 1);
    assert.deepEqual([fixes[0].touches, fixes[0].finding], [["src/c.ts"], "S002-r1-1"]);
    assert.match(r.stdout, /1 finding left out, no fix step \(S002-r1-2\)/);
    assert.match(r.stdout, /--via no_change --finding <id>/);
    // By hand: a fix step whose every file is in the data folder is refused.
    r = f.cli("sprint", "fix-step", "add", "--story", "S002", "--title", "tidy the step file", "--from", "review", "--finding", "S002-r1-2", "--touches", stepFile, "--probe", "npm test");
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stderr, /could not return a commit/);
    // The finding is still owed: an approve over it does not settle the story.
    assert.equal(f.cli("story-review", "disposition", "S002", "--via", "patch_steps").status, 0);
    assert.equal(storySettled(f.events(), "S002", "sprint-001").settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#21 a round whose only finding is on a data-folder file: nothing is written, and it settles through no_change, never by itself", () => {
  const f = fixture();
  try {
    const STALE = ["[patterns][confidence:90]", join(f.d, "spec/steps", "P001-x.md"), 3, "the step file holds a stale section", ["  kind: defect"]];
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [STALE])));
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("story-review", "fixes", "S001", "--probe", "npm test");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /nothing written/);
    assert.match(r.stdout, /1 finding left out, no fix step \(S001-r1-1\)/);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    // A plain approve does not make it go away: a defect is owed.
    r = approve(f, "r2.md", [], ["src/a.ts", "src/b.ts"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, false, "an owed defect is never settled by an approve alone");
    // The reviewer of the next round says it no longer holds, and the decision is recorded: settled, with no commit.
    r = approve(f, "r3.md", ["NOT_REPRODUCED: S001-r1-1"], ["src/a.ts", "src/b.ts"]);
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1", "--reason", "the step file was corrected; no code is involved");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settledOf(f).settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#21 a spec or gap finding that cites the spec file is owed like any other: it never turns green by its path", () => {
  const f = fixture();
  try {
    const MISSING = ["[P001][MISSING]", join(f.d, "spec/stories", "S001-x.md"), 5, "AC 2: the refund path is not implemented anywhere"];
    const r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [MISSING])));
    assert.equal(r.status, 0, r.stderr);
    const round = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8")).stories.S001.rounds[0];
    assert.equal(round.findings_list.length, 1);
    assert.equal(settledOf(f).settled, false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#21 inDataFolder: a path that leaves the data folder, or lies inside the project, is the project's", async () => {
  const { inDataFolder, touchesMapper } = await import("../bin/fix-step.mjs");
  const f = fixture();
  try {
    const rel = touchesMapper(f.d);
    assert.equal(inDataFolder(f.d, join(f.d, "spec/steps/P001-x.md") + ":3", rel), true);
    assert.equal(inDataFolder(f.d, f.d + "/../repo/src/a.ts", rel), false);
    assert.equal(inDataFolder(f.d, join(f.repo, "src/a.ts"), rel), false);
    assert.equal(inDataFolder(f.d, ".shipyard/../src/a.ts", rel), false);
    assert.equal(inDataFolder(f.d, ".shipyard/spec/steps/P001-x.md", rel), false, "the project has no .shipyard link to this folder");
    assert.equal(inDataFolder(f.d, "src/a.ts", rel), false);
    for (const odd of [null, undefined, "", "no implementation found", 5]) assert.equal(inDataFolder(f.d, odd, rel), false);
    // Through the project's own link to the data folder, absolute or relative: the data folder's file.
    symlinkSync(f.d, join(f.repo, ".shipyard"));
    const rel2 = touchesMapper(f.d);
    assert.equal(inDataFolder(f.d, join(f.repo, ".shipyard/spec/steps/P001-x.md"), rel2), true);
    assert.equal(inDataFolder(f.d, ".shipyard/spec/steps/P001-x.md:3", rel2), true);
    assert.equal(inDataFolder(f.d, join(f.repo, "src/a.ts"), rel2), false);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
