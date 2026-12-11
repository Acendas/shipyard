/**
 * Review rounds (after 4.1.1): the first round is a sweep of the story's own
 * files, rounds are kept and told, a fix is confirmed on its own diff, and
 * review fixes stay inside the step list.
 *
 * Why: in a real five-story sprint 140 review fixes ran. 24 were lines the
 * first round had in its diff and never reported, 19 were written by fix code
 * and found only by the next whole-story round, and all of it ran outside
 * Shipyard's ledger. Run: node --test tests/test_review61_rounds.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { storySettled } from "../bin/story-review.mjs";
import { parseReturn, coverageOf, batchFindings, inHunks } from "../bin/review-rounds.mjs";
import { buildReviewPack, renderReviewDocument, renderReviewPack } from "../bin/review-pack.mjs";
import { evaluateExecuteTerminal } from "../bin/terminal-gate.mjs";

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
const lines = (n, tag) => Array.from({ length: n }, (_, i) => `${tag} line ${i + 1}`).join("\n") + "\n";

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "review61-"));
  const repo = join(base, "repo");
  const d = join(base, "data");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  const b0 = commit(repo, { "README.md": "x\n" }, "init");
  const p1 = commit(repo, { "src/a.ts": lines(20, "a"), "src/b.ts": lines(20, "b") }, "feat(P001): cart");
  const p2 = commit(repo, { "src/c.ts": lines(10, "c") }, "feat(P002): pay");
  for (const s of ["spec/stories", "spec/steps", "sprints/current"]) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: in-progress\nbase_sha: ${b0}\nstories: [S001, S002]\nstarted_at: 2026-12-01T10:00:00Z\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001, P002]\n`);
  const step = (id, story) => writeFileSync(join(d, "spec/steps", `${id}-x.md`), `---\nid: ${id}\ntype: step\nkind: feature\nstory: ${story}\nstatus: done\n---\n`);
  step("P001", "S001"); step("P002", "S002");
  for (const s of ["S001", "S002"]) writeFileSync(join(d, "spec/stories", `${s}-x.md`), `---\nid: ${s}\ntitle: "story ${s}"\ntype: story\nstatus: in-progress\nstory_points: 3\n---\n`);
  const ev = (o) => appendFileSync(join(d, LOG), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", ...o }) + "\n");
  ev({ type: "sprint_started" });
  ev({ type: "task_commit_anchored", task: "P001", sha: p1 });
  ev({ type: "task_commit_anchored", task: "P002", sha: p2 });
  const events = () => readFileSync(join(d, LOG), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { encoding: "utf8", cwd: repo });
  const ret = (name, text) => { const p = join(base, name); writeFileSync(p, text); return p; };
  return { base, repo, d, b0, p1, p2, ev, events, cli, ret, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

const CODE_RETURN = (read, notRead, findings = []) => [
  findings.length ? "STATUS: FINDINGS" : "STATUS: CLEAN",
  `FINDINGS: ${findings.length}`,
  "SCOPE: feature",
  "TARGETS: S001",
  `READ: ${read.join(", ") || "none"}`,
  ...(notRead.length ? notRead.map(([f, why]) => `NOT_READ: ${f} (${why})`) : ["NOT_READ: none"]),
  ...(findings.length ? ["-----"] : []),
  ...findings.flatMap(([file, line, what]) => [`[bugs][confidence:90] ${what}`, `  file: ${file}:${line}`, "  snippet: x", "  reason: a case", "  fix: y"]),
].join("\n") + "\n";

// ---------------------------------------------------------------- pure readers

test("parseReturn reads READ, NOT_READ (one reason each) and each finding's file and line", () => {
  const r = parseReturn(CODE_RETURN(["src/a.ts", "./src/b.ts"], [["src\\c.ts", "not in this story"]], [["src/a.ts", 4, "off by one"]]));
  assert.equal(r.hasRead, true);
  assert.deepEqual(r.read, ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(r.notRead, [{ file: "src/c.ts", reason: "not in this story" }]);
  assert.deepEqual(r.findings.map((f) => [f.file, f.line]), [["src/a.ts", 4]]);
  const none = parseReturn("STATUS: CLEAN\nFINDINGS: 0\n");
  assert.equal(none.hasRead, false, "a return with no READ line says nothing about what was read");
  const spec = parseReturn("STATUS: FINDINGS\nFINDINGS: 1\nREAD: src/a.ts\nNOT_READ: none\n-----\n[P001][PARTIAL] AC 2: weak\n  file: no implementation found\n  test: t.ts:3\n  reason: r\n");
  assert.deepEqual(spec.findings.map((f) => [f.file, f.line]), [[null, null]], "a finding with no file is still a finding");
});

test("coverageOf: full, partial (names the unread files) and unknown; a project path below the repository root still matches", () => {
  const sweep = ["app/src/a.ts", "app/src/b.ts"];
  assert.deepEqual(coverageOf({ sweep, returns: [parseReturn("READ: src/a.ts, src/b.ts\n")], ctx: { prefix: "app" } }), { coverage: "full", unread: [], read: ["app/src/a.ts", "app/src/b.ts"] });
  const p = coverageOf({ sweep, returns: [parseReturn("READ: app/src/a.ts\nNOT_READ: app/src/b.ts (generated)\n"), parseReturn("READ: app/src/a.ts\n")] });
  assert.equal(p.coverage, "partial");
  assert.deepEqual(p.unread, ["app/src/b.ts"]);
  assert.equal(coverageOf({ sweep, returns: [parseReturn("STATUS: CLEAN\n")] }).coverage, "unknown");
  assert.equal(coverageOf({ sweep, returns: [] }).coverage, "unknown");
  assert.equal(coverageOf({ sweep: null, returns: [parseReturn("READ: x.ts\nNOT_READ: y.ts (big)\n")] }).coverage, "partial", "no sweep list: a NOT_READ line still says the sweep was partial");
});

test("batchFindings: findings that share a file go in one fix step, at most N per step; separate files stay apart", () => {
  const f = (file, i) => ({ id: `r1-${i}`, file, line: i, summary: `s${i}` });
  const fs = [f("a.ts", 1), f("b.ts", 2), f("a.ts", 3), f("c.ts", 4), f("a.ts", 5), f("a.ts", 6), f(null, 7)];
  const groups = batchFindings(fs, 3);
  const a = groups.filter((g) => g.files.includes("a.ts"));
  assert.equal(a.reduce((n, g) => n + g.findings.length, 0), 4, "every a.ts finding is placed");
  assert.ok(a.every((g) => g.findings.length <= 3), "never more than N in one step");
  assert.ok(groups.some((g) => g.files.length === 1 && g.files[0] === "b.ts"));
  assert.equal(groups.reduce((n, g) => n + g.findings.length, 0), fs.length, "no finding is dropped");
});

test("inHunks: a line inside a changed range of the fix diff is inside the fix", () => {
  const h = new Map([["src/a.ts", [[3, 5]]]]);
  assert.equal(inHunks(h, "src/a.ts", 4), true);
  assert.equal(inHunks(h, "src/a.ts", 9), false);
  assert.equal(inHunks(h, "src/b.ts", 4), false);
  assert.equal(inHunks(h, "src/a.ts", null), true, "a finding with no line in a changed file counts as inside the fix");
});

// ---------------------------------------------------------------- R1: the sweep list

test("story-review files: the files a story's own steps changed, from the risk reader; JSON says they were attributed", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "files", "S001", "--json");
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.deepEqual(j.files.sort(), ["src/a.ts", "src/b.ts"]);
    assert.equal(j.attributed, true);
    assert.equal(j.round, 1);
    r = f.cli("story-review", "files", "S002");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Files to sweep:/m);
    assert.match(r.stdout, /src\/c\.ts/);
    assert.doesNotMatch(r.stdout, /src\/a\.ts/, "a sibling story's files are not this story's sweep");
  } finally { f.cleanup(); }
});

test("record --returns: coverage is stored per round, unread sweep files are printed, and check shows a partial sweep", () => {
  const f = fixture();
  try {
    const code = f.ret("code.md", CODE_RETURN(["src/a.ts"], [["src/b.ts", "ran out of time"]]));
    const spec = f.ret("spec.md", "STATUS: PASS\nFINDINGS: 0\nREAD: src/a.ts\nNOT_READ: none\n");
    const r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--spec", "PASS", "--gaps", "0", "--code", "CLEAN", "--head", f.p2, "--returns", `${code},${spec}`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout + r.stderr, /partial sweep/);
    assert.match(r.stdout + r.stderr, /src\/b\.ts/);
    const ledger = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8"));
    const s = ledger.stories.S001;
    assert.equal(s.verdict, "approve", "the latest round's fields stay at the top for old readers");
    assert.equal(s.rounds.length, 1);
    assert.equal(s.rounds[0].coverage, "partial");
    assert.deepEqual(s.rounds[0].unread, ["src/b.ts"]);
    assert.ok(existsSync(join(f.d, s.rounds[0].findings_file)), "the round's returns are kept in one findings file");
    const ev = f.events().filter((e) => e.type === "story_reviewed").pop();
    assert.equal(ev.round, 1);
    assert.equal(ev.coverage, "partial");
    const c = f.cli("story-review", "check");
    assert.match(c.stdout, /S001:.*partial sweep/);
  } finally { f.cleanup(); }
});

test("record with no READ line is never refused: coverage unknown, with a warning", () => {
  const f = fixture();
  try {
    const code = f.ret("code.md", "STATUS: CLEAN\nFINDINGS: 0\nSCOPE: feature\nTARGETS: S001\n");
    const r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", code);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /coverage unknown/);
    const r2 = f.cli("story-review", "record", "S002", "--verdict", "approve", "--code", "CLEAN");
    assert.equal(r2.status, 0, "a record with no returns at all still records (old callers)");
    const ledger = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8"));
    assert.equal(ledger.stories.S001.rounds[0].coverage, "unknown");
    assert.equal(ledger.stories.S002.rounds[0].coverage, "unknown");
  } finally { f.cleanup(); }
});

// ---------------------------------------------------------------- R2 + R3 + R4: rounds

test("round 2: appended, the CLI marks findings missed earlier and inside the fix, and warns on commits that name no step", () => {
  const f = fixture();
  try {
    const r1 = f.ret("r1.md", CODE_RETURN(["src/a.ts", "src/b.ts"], [], [["src/a.ts", 2, "first"]]));
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "1", "--head", f.p2, "--returns", r1);
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", "P010");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(f.events().filter((e) => e.type === "story_review_dispositioned").pop().confirm, "round", "a fix-step disposition asks for a confirming round");

    // The next round's brief lines come from the CLI.
    let files = f.cli("story-review", "files", "S001");
    assert.match(files.stdout, /^Prior findings: .*S001-round-1\.md$/m);
    assert.match(files.stdout, new RegExp(`^Fix diff: ${f.p2.slice(0, 7)}[0-9a-f]*\\.\\.HEAD$`, "m"));

    // The fix: lines 2-3 of a.ts change; one commit names a step, one does not.
    f.ev({ type: "patch_step_created", step: "P010", story: "S001", source: "review" });
    const a = readFileSync(join(f.repo, "src/a.ts"), "utf8").split("\n");
    a[1] = "a line 2 fixed"; a[2] = "a line 3 fixed";
    commit(f.repo, { "src/a.ts": a.join("\n") }, "fix(P010): first finding");
    const head = commit(f.repo, { "notes.txt": "tidy\n" }, "tidy up by hand");
    files = f.cli("story-review", "files", "S001", "--json");
    const j = JSON.parse(files.stdout);
    assert.equal(j.round, 2);
    assert.ok(j.files.includes("src/a.ts") && j.files.includes("notes.txt"), "round 2 sweeps the fix diff");
    assert.ok(!j.files.includes("src/b.ts"), "a file round 1 read and the fix did not touch is not re-swept");

    const r2 = f.ret("r2.md", CODE_RETURN(["src/a.ts", "notes.txt"], [], [["src/a.ts", 3, "fix broke it"], ["src/b.ts", 7, "was always there"]]));
    r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "2", "--head", head, "--returns", r2);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /round 2/);
    assert.match(r.stdout, /1 missed earlier/);
    assert.match(r.stdout, /1 inside the fix diff/);
    assert.match(r.stderr, /1 commit since round 1 names? no step/);
    const ledger = JSON.parse(readFileSync(join(f.d, "sprints/current/.story-reviews.json"), "utf8"));
    const rounds = ledger.stories.S001.rounds;
    assert.equal(rounds.length, 2, "rounds are appended, not overwritten");
    assert.equal(rounds[1].findings, 2, "the count of the round's findings");
    const fs2 = rounds[1].findings_list;
    assert.equal(fs2.find((x) => x.file === "src/b.ts").missed_earlier, true);
    assert.equal(fs2.find((x) => x.file === "src/a.ts").in_fix, true);
    assert.equal(fs2.find((x) => x.file === "src/a.ts").missed_earlier, false, "a line the fix wrote was not missed earlier");
    const ev = f.events().filter((e) => e.type === "story_reviewed").pop();
    assert.equal(ev.round, 2); assert.equal(ev.missed_earlier, 1); assert.equal(ev.in_fix, 1);
    const rr = f.cli("story-review", "rounds", "S001", "--json");
    assert.equal(rr.status, 0, rr.stderr);
    assert.equal(JSON.parse(rr.stdout).rounds.length, 2);
  } finally { f.cleanup(); }
});

test("round 2 when round 1's head is gone: missed earlier is unknown with a warning, never a refusal", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", "deadbeefdeadbeef", "--returns", f.ret("r1.md", CODE_RETURN(["src/a.ts"], [])));
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", f.p2, "--returns", f.ret("r2.md", CODE_RETURN(["src/a.ts"], [])));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /missed earlier: unknown/);
  } finally { f.cleanup(); }
});

test("storySettled: a fix-step disposition waits for a confirming round on another head; old dispositions stay settled", () => {
  const ev = (type, extra) => ({ type, sprint: "sprint-001", story: "S001", ...extra });
  const changes = ev("story_reviewed", { verdict: "changes", head: "aaaaaaa", round: 1 });
  const confirm = ev("story_review_dispositioned", { via: "patch_steps", confirm: "round" });
  assert.deepEqual(storySettled([changes, confirm], "S001", "sprint-001"), { verdict: "changes", settled: false, awaiting: true });
  assert.equal(storySettled([changes, confirm, ev("story_reviewed", { verdict: "approve", head: "aaaaaaa", round: 2 })], "S001", "sprint-001").settled, false, "an approve on the same head confirms nothing");
  assert.equal(storySettled([changes, confirm, ev("story_reviewed", { verdict: "approve", head: "bbbbbbb", round: 2 })], "S001", "sprint-001").settled, true);
  const again = [changes, confirm, ev("story_reviewed", { verdict: "changes", head: "bbbbbbb", round: 2 })];
  assert.equal(storySettled(again, "S001", "sprint-001").settled, false, "round 2 found more: it is dispositioned like round 1");
  assert.equal(storySettled([...again, ev("story_review_dispositioned", { via: "accepted" })], "S001", "sprint-001").settled, true);
  // Spared: a disposition written before this change carries no marker.
  assert.equal(storySettled([changes, ev("story_review_dispositioned", { via: "patch_steps" })], "S001", "sprint-001").settled, true);
  for (const via of ["bug_story", "needs_attention", "accepted"]) assert.equal(storySettled([changes, ev("story_review_dispositioned", { via })], "S001", "sprint-001").settled, true, `${via}: nothing was fixed in the sprint, so nothing to confirm`);
});

test("check and the terminal gate say a story waits for its confirming round", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2);
    f.cli("story-review", "record", "S002", "--verdict", "approve", "--code", "CLEAN", "--head", f.p2);
    f.cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", "P010");
    const c = f.cli("story-review", "check");
    assert.equal(c.status, 3);
    assert.match(c.stdout, /S001:.*waits for a confirming round/);
    const v = evaluateExecuteTerminal({ dataDir: f.d });
    assert.ok(v.reasons.some((x) => /S001 .*confirming round/.test(x)), v.reasons.join("; "));
  } finally { f.cleanup(); }
});

test("story-review fixes: the round's findings become one fixes.json for `sprint fix-step add --input`, batched by shared files", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.d, "config.md"), "---\nexecution:\n  review_fix_batch: 2\n---\n");
    const r1 = f.ret("r1.md", CODE_RETURN(["src/a.ts", "src/b.ts"], [], [["src/a.ts", 2, "one"], ["src/a.ts", 4, "two"], ["src/a.ts", 6, "three"], ["src/b.ts", 1, "four"]]));
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", r1);
    const out = join(f.base, "fixes.json");
    const r = f.cli("story-review", "fixes", "S001", "--probe", "npm test -- cart.test.ts", "--out", out);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(j.fixes.reduce((n, x) => n + x.what.split("\n").filter((l) => l.startsWith("- ")).length, 0), 4, "every finding is in a step");
    assert.ok(j.fixes.every((x) => x.from === "review" && x.story === "S001" && x.probe === "npm test -- cart.test.ts"));
    assert.equal(j.fixes.filter((x) => x.touches.includes("src/a.ts")).length, 2, "three a.ts findings at two per step: two steps");
  } finally { f.cleanup(); }
});

// ---------------------------------------------------------------- the review pack

test("review pack: one line per story with rounds, findings per round, missed earlier and caused by a fix; partial sweeps and test checks are shown", () => {
  const ts = (m) => new Date(Date.UTC(2026, 11, 1, 10, m)).toISOString();
  const events = [
    { ts: ts(0), type: "sprint_started", sprint: "sprint-001" },
    { ts: ts(1), type: "test_check_reviewed", sprint: "sprint-001", step: "P003", story: "S001", findings: 2 },
    { ts: ts(2), type: "story_reviewed", sprint: "sprint-001", story: "S001", verdict: "changes", round: 1, findings: 5, coverage: "partial", unread: 2, missed_earlier: 0, in_fix: 0 },
    { ts: ts(3), type: "story_review_dispositioned", sprint: "sprint-001", story: "S001", via: "patch_steps", confirm: "round" },
    { ts: ts(4), type: "story_reviewed", sprint: "sprint-001", story: "S001", verdict: "approve", round: 2, findings: 3, coverage: "full", unread: 0, missed_earlier: 2, in_fix: 1 },
  ];
  const f = fixture();
  try {
    const p = buildReviewPack(f.d, { events });
    const s = p.stories.find((x) => x.id === "S001");
    const { line, ...counts } = s.rounds;
    assert.deepEqual(counts, { count: 2, findings: [5, 3], missed_earlier: 2, in_fix: 1, partial: [1] });
    assert.equal(p.quality.test_checks.steps, 1);
    for (const doc of [renderReviewDocument(p), renderReviewPack(p)]) {
      assert.match(doc, /S001: 2 review rounds, findings 5 → 3; 2 missed earlier; 1 caused by a fix; round 1 a partial sweep/);
      assert.match(doc, /Test checks when tests were written: 1 step, 2 findings/);
    }
  } finally { f.cleanup(); }
});

test("reviewRoundsNote: the one line `cursor advance` out of a review stage prints; empty when every story took one full round", async () => {
  const { reviewRoundsNote } = await import("../bin/story-review.mjs");
  const f = fixture();
  try {
    assert.equal(reviewRoundsNote(f.d), "");
    f.cli("story-review", "record", "S002", "--verdict", "approve", "--code", "CLEAN", "--head", f.p2, "--returns", f.ret("s2.md", CODE_RETURN(["src/c.ts"], [])));
    assert.equal(reviewRoundsNote(f.d), "", "one full round says nothing");
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret("r1.md", CODE_RETURN(["src/a.ts"], [["src/b.ts", "big"]])));
    assert.match(reviewRoundsNote(f.d), /^review rounds: S001 1 review round, findings 0; round 1 a partial sweep$/);
  } finally { f.cleanup(); }
});

test("parseReturn also reads a workflow's schema result: read, not_read and findings as `file:line summary` strings", () => {
  const r = parseReturn(JSON.stringify({ status: "FINDINGS", read: ["src/a.ts"], not_read: ["src/b.ts (generated)", { file: "src/c.ts", reason: "binary" }], findings: ["src/a.ts:12 the Then is not asserted", "no file here"] }));
  assert.equal(r.hasRead, true);
  assert.deepEqual(r.read, ["src/a.ts"]);
  assert.deepEqual(r.notRead, [{ file: "src/b.ts", reason: "generated" }, { file: "src/c.ts", reason: "binary" }]);
  assert.deepEqual(r.findings.map((f) => [f.file, f.line]), [["src/a.ts", 12], [null, null]]);
  assert.equal(parseReturn(JSON.stringify({ status: "PASS", findings: [] })).hasRead, false, "a result with no read list says nothing about coverage");
});
