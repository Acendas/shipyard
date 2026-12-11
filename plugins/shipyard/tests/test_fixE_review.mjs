/**
 * fixE: the confirm rule is not opt-in, defects owe the owner's word over every
 * round, the sprint window (never a fixed tail) is read, and a killed survivor
 * holds its finding. Ported from the review of round C (N1, N2, N3, N6, N12-N14).
 * Run: node --test tests/test_fixE_review.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, RET, commit, git } from "./fixG_fixture.mjs";
import { storySettled, readEvents, evaluateExecuteTerminal } from "../bin/terminal-gate.mjs";

const settledOf = (f) => storySettled(f.events(), "S001", "sprint-001");
const TWO = [["[bugs]", "src/a.ts", 3, "null deref"], ["[security]", "src/a.ts", 5, "injection"]];
const changes1 = (f, findings = TWO) => f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], findings)));
const approve = (f, name = "r2.md", extra = []) => f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret(name, RET(["src/a.ts", "src/b.ts"], [], extra)));
const done = (f) => rmSync(f.base, { recursive: true, force: true });

/** A fix step for one finding, its commit, its status. */
function fixStep(f, finding, { status = "done", file = "src/a.ts" } = {}) {
  const r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", `fix ${finding}`, "--from", "review", "--finding", finding, "--touches", file, "--probe", "node test/a.test.mjs");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const id = r.stdout.match(/^(P\d+)/m)[1];
  commit(f.repo, { [file]: `fixed by ${id} ${finding}\n` }, `fix(${id}): ${finding}`);
  f.setStatus(id, status);
  return id;
}

// ---------------------------------------------------------------- N1: the confirm rule is not opt-in

test("N1: an approve after a changes round with defects and no disposition, on the same head, does not settle (with and without returns)", () => {
  for (const withReturns of [true, false]) {
    const f = fixture();
    try {
      assert.equal(changes1(f).status, 0);
      const r = withReturns ? approve(f) : f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN");
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /overruled/, r.stdout);
      assert.match(r.stdout, /S001-r1-1/, "the reason names the defect still owed");
      assert.equal(settledOf(f).settled, false, JSON.stringify(settledOf(f)));
      const check = f.cli("story-review", "check");
      assert.doesNotMatch(check.stdout, /S001[^\n]*\(settled\)/, check.stdout);
    } finally { done(f); }
  }
});

test("N1: an approve after an overruled approve, with no disposition, does not settle", () => {
  const f = fixture();
  try {
    const r1 = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [TWO[0]])));
    assert.match(r1.stdout, /overruled/);
    const r2 = approve(f);
    assert.match(r2.stdout, /overruled/, r2.stdout);
    assert.equal(settledOf(f).settled, false);
  } finally { done(f); }
});

test("N1: the same approve settles once every owed defect is held by a done fix step and the head moved", () => {
  const f = fixture();
  try {
    assert.equal(changes1(f).status, 0);
    fixStep(f, "S001-r1-1");
    fixStep(f, "S001-r1-2");
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /overruled/, r.stdout);
    assert.equal(settledOf(f).settled, true, JSON.stringify(settledOf(f)));
  } finally { done(f); }
});

test("N1: a changes round with no counted findings (recorded without returns) owes nothing: a later approve settles, as in 4.1.1", () => {
  const f = fixture();
  try {
    assert.equal(f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS").status, 0);
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /overruled/, r.stdout);
    assert.equal(settledOf(f).settled, true);
  } finally { done(f); }
});

// ---------------------------------------------------------------- N2: the owner's word over every round

test("N2: an empty changes round does not launder earlier defects: needs_attention / bug_story still need --answer", () => {
  for (const via of ["needs_attention", "bug_story"]) {
    for (const withPatch of [false, true]) {
      const f = fixture();
      try {
        assert.equal(changes1(f, [TWO[0]]).status, 0);
        if (withPatch) assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
        assert.equal(f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--returns", f.ret("r2.md", RET(["src/a.ts", "src/b.ts"]))).status, 0);
        const r = f.cli("story-review", "disposition", "S001", "--via", via);
        assert.equal(r.status, 2, `${via}/${withPatch}: ${r.stdout}${r.stderr}`);
        assert.equal(settledOf(f).settled, false);
        const ok = f.cli("story-review", "disposition", "S001", "--via", via, "--answer", "the owner: take it out of this sprint");
        assert.equal(ok.status, 0, ok.stderr);
        assert.equal(settledOf(f).settled, true);
      } finally { done(f); }
    }
  }
});

// ---------------------------------------------------------------- N3: a stamp alone never settles; the sprint's window is read

test("N3a: a stamped approve that did not confirm never settles, even with the disposition out of view", () => {
  const ev = (o) => ({ ts: "2026-12-10T10:00:00+00:00", type: "story_reviewed", story: "S001", sprint: "sprint-001", verdict: "approve", head: "abc1234", ...o });
  assert.equal(storySettled([ev({ confirm_head: "same", confirm_waits: "S001-r1-1" })], "S001", "sprint-001").settled, false);
  assert.equal(storySettled([ev({ confirm_head: "moved", confirm_waits: "S001-r1-1" })], "S001", "sprint-001").settled, false);
  assert.equal(storySettled([ev({ confirm_head: "moved", confirm_waits: "", confirm_unknown: true })], "S001", "sprint-001").settled, false);
  assert.equal(storySettled([ev({ confirm_head: "moved", confirm_waits: "" })], "S001", "sprint-001").settled, true);
  assert.equal(storySettled([ev({})], "S001", "sprint-001").settled, true, "an approve without stamps (4.1.1) settles as before");
});

function busySprint(f, archive) {
  // a busy sprint: more than 5,000 other events after the disposition
  const lines = Array.from({ length: 5200 }, (_, i) => JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", type: "command_run", name: `t${i}`, exit: 0 })).join("\n") + "\n";
  const live = join(f.d, ".shipyard-events.jsonl");
  if (!archive) { appendFileSync(live, lines); return; }
  // rotation: the head of the log (sprint start, disposition) went to the archive
  const head = readFileSync(live, "utf8");
  mkdirSync(join(f.d, "events-archive"), { recursive: true });
  writeFileSync(join(f.d, "events-archive", "events-2026-12-01.jsonl"), head);
  writeFileSync(live, lines);
}

test("N3b: story-review check and the execute terminal gate read the sprint's window, not a 5,000-event tail (live log and archive)", () => {
  for (const archive of [false, true]) {
    const f = fixture();
    try {
      assert.equal(changes1(f, [TWO[0]]).status, 0);
      assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
      busySprint(f, archive);
      const r = approve(f);
      assert.match(r.stdout, /confirms nothing/, r.stdout);
      const check = f.cli("story-review", "check");
      assert.doesNotMatch(check.stdout, /S001[^\n]*\(settled\)/, `${archive ? "archive" : "live"}: ${check.stdout}`);
      const gate = evaluateExecuteTerminal({ dataDir: f.d });
      assert.ok(gate.reasons.some((x) => /Story S001/.test(x)), `${archive ? "archive" : "live"}: ${gate.reasons.join("\n")}`);
    } finally { done(f); }
  }
});

test("N3b: the tail read alone is no longer what storySettled callers use (readEvents default kept for others)", () => {
  const f = fixture();
  try {
    assert.equal(changes1(f, [TWO[0]]).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    busySprint(f, false);
    approve(f);
    // the plain tail still drops the disposition; the stamp alone keeps it unsettled
    assert.equal(storySettled(readEvents(f.d), "S001", "sprint-001").settled, false);
  } finally { done(f); }
});

// ---------------------------------------------------------------- N6: a killed survivor holds its finding

test("N6: a survivor a recheck killed, held by no fix step, does not keep the confirming round waiting; no_change says the truth", () => {
  const f = fixture();
  try {
    const mut = (mutants, extra = {}) => { const dir = join(f.d, "sprints/current/mutation"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "S001.json"), JSON.stringify({ story: "S001", budget: 6, command: "node t.mjs", test_files: ["test/a.test.mjs"], baseline: "green", mutants, runs: 3, seconds: 2, ...extra })); };
    mut([{ id: "M1", file: "src/a.ts", line: 4, op: "compare", before: "a line 4", after: "a line 4 !", result: "survived" }]);
    assert.equal(changes1(f, [TWO[0]]).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    fixStep(f, "S001-r1-1");
    mut([{ id: "M1", file: "src/a.ts", line: 4, op: "compare", before: "a line 4", after: "a line 4 !", result: "killed", rechecked: true, rechecks: 1 }], { recheck: { baseline: "green", n: 1, head: f.head() } });
    const nc = f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-2", "--reason", "the recheck killed the mutant");
    assert.doesNotMatch(nc.stderr, /closes when `shipyard-data mutation recheck/, nc.stderr);
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /S001-r1-2 has no fix step/, r.stdout);
    assert.equal(settledOf(f).settled, true, r.stdout + JSON.stringify(settledOf(f)));
  } finally { done(f); }
});

// ---------------------------------------------------------------- N12-N14: what the person reads

test("N12: the pack's story section lists findings closed with no change, above the decisions", () => {
  const f = fixture();
  try {
    assert.equal(changes1(f, [["[bugs][confidence:90]", "src/a.ts", 4, "off by one"]]).status, 0);
    f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
    approve(f, "r2.md", ["NOT_REPRODUCED: S001-r1-1"]);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "no_change", "--finding", "S001-r1-1", "--reason", "the loop bound was right all along").status, 0);
    const out = f.cli("review-pack").stdout;
    const at = out.search(/Closed with no change[^\n]*\n- S001 S001-r1-1: the loop bound/);
    const dec = out.indexOf("## Decisions made without asking");
    assert.ok(at !== -1, out.slice(0, 3000));
    assert.ok(dec === -1 || at < dec, "above the decisions");
  } finally { done(f); }
});

test("N13: a head that does not descend names the way out (rebased branch)", () => {
  const f = fixture();
  try {
    assert.equal(changes1(f, [TWO[0]]).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    // a head on another line of work
    const g = (...a) => git(f.repo, ...a);
    g("checkout", "-q", "-b", "other", f.b0);
    commit(f.repo, { "src/z.ts": "z\n" }, "other line");
    const other = f.head();
    g("checkout", "-q", "-");
    const r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", other, "--returns", f.ret("r2.md", RET(["src/a.ts"])));
    assert.match(r.stdout, /does not descend/, r.stdout);
    assert.match(r.stdout, /rebased/, r.stdout);
    assert.match(r.stdout, /--via no_change|story-review record S001 --verdict changes/, r.stdout);
  } finally { done(f); }
});

test("N14: a data folder with no repository says it can never confirm by head, and names the ways out", () => {
  const f = fixture();
  try {
    assert.equal(changes1(f, [TWO[0]]).status, 0);
    assert.equal(f.cli("story-review", "disposition", "S001", "--via", "patch_steps").status, 0);
    writeFileSync(join(f.d, ".project-root"), join(f.base, "not-a-repo") + "\n");
    mkdirSync(join(f.base, "not-a-repo"), { recursive: true });
    const rr = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r2.md", RET(["src/a.ts"])));
    const text = rr.stdout + rr.stderr;
    assert.match(text, /no repository/, text);
    assert.match(text, /--via no_change/, text);
    assert.match(text, /--answer/, text);
  } finally { done(f); }
});

// ---------------------------------------------------------------- data written by 4.1.1 stays settled

test("4.1.1 data: old-format events (no stamps) stay settled: changes then approve; changes then needs_attention without an answer", () => {
  const e = (o) => ({ ts: "2026-12-09T10:00:00+00:00", sprint: "sprint-001", story: "S001", ...o });
  const a = [e({ type: "story_reviewed", verdict: "changes", head: "aaa1111" }), e({ type: "story_reviewed", verdict: "approve", head: "aaa1111" })];
  assert.equal(storySettled(a, "S001", "sprint-001").settled, true);
  const b = [e({ type: "story_reviewed", verdict: "changes", head: "aaa1111" }), e({ type: "story_review_dispositioned", via: "needs_attention", ids: "" })];
  assert.equal(storySettled(b, "S001", "sprint-001").settled, true);
  const c = [e({ type: "story_reviewed", verdict: "changes", head: "aaa1111" }), e({ type: "story_review_dispositioned", via: "patch_steps", ids: "P009" })];
  assert.equal(storySettled(c, "S001", "sprint-001").settled, true, "a patch_steps disposition without the confirm marker settles");
});

test("4.1.1 data: a ledger written before rounds held findings owes nothing; a new approve settles", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "sprints/current/.story-reviews.json"), JSON.stringify({ version: 1, stories: { S001: { verdict: "changes", spec: "FINDINGS", gaps: 2, head: f.head(), sprint: "sprint-001", note: "", at: "2026-12-09T10:00:00Z" } } }));
    appendFileSync(join(f.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: "2026-12-09T10:00:00+00:00", type: "story_reviewed", story: "S001", sprint: "sprint-001", verdict: "changes", head: f.head() }) + "\n");
    const r = approve(f);
    assert.doesNotMatch(r.stdout, /overruled/, r.stdout);
    assert.equal(settledOf(f).settled, true);
  } finally { done(f); }
});
