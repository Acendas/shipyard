/**
 * The join of three parts built at once (plan, review, builder): the places
 * where one part reads what another writes, and three weak spots the
 * implementers named. Run: node --test tests/test_join61.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { samePath, coverageOf, parseReturn, inHunks } from "../bin/review-rounds.mjs";

// ---------------------------------------------------------------- (b) path matching

test("samePath: two files with the same tail in different folders are not the same file", () => {
  assert.equal(samePath("src/a/util.ts", "src/b/util.ts"), false);
  assert.equal(samePath("util.ts", "src/b/util.ts"), false, "a bare tail is not a repository path");
  assert.equal(samePath("./src/a/util.ts", "src/a/util.ts"), true);
  assert.equal(samePath("src\\a\\util.ts", "src/a/util.ts"), true, "Windows slashes");
});

test("samePath: an absolute path under the repository root, and a project path below it, match their repository path", () => {
  const ctx = { root: "/work/repo", prefix: "app" };
  assert.equal(samePath("/work/repo/app/src/a.ts", "app/src/a.ts", ctx), true);
  assert.equal(samePath("src/a.ts", "app/src/a.ts", ctx), true, "relative to the project folder");
  assert.equal(samePath("/work/other/app/src/a.ts", "app/src/a.ts", ctx), false, "outside the repository");
  assert.equal(samePath("lib/src/a.ts", "app/src/a.ts", ctx), false);
  assert.equal(samePath("C:\\work\\repo\\app\\src\\a.ts", "app/src/a.ts", { root: "C:\\work\\repo", prefix: "app" }), true, "Windows absolute");
});

test("coverageOf and inHunks use the same rule: a READ of another folder's file of the same name covers nothing", () => {
  const sweep = ["src/a/util.ts"];
  assert.equal(coverageOf({ sweep, returns: [parseReturn("READ: src/b/util.ts\n")] }).coverage, "partial");
  assert.equal(coverageOf({ sweep: ["app/src/a.ts"], returns: [parseReturn("READ: src/a.ts\n")], ctx: { prefix: "app" } }).coverage, "full");
  const h = new Map([["src/a/util.ts", [[1, 9]]]]);
  assert.equal(inHunks(h, "src/b/util.ts", 3), false);
});

// ---------------------------------------------------------------- one reader of `## Paths`

test("one reader finds the `## Paths` section: a leaf both coverage and the scenario check import", async () => {
  const { pathsSection } = await import("../bin/path-map.mjs");
  const text = "# S\n\n## Paths\n\n| a | b | @AC-1 |\n\n## Acceptance Criteria\n\n@AC-1\n";
  const s = pathsSection(text);
  assert.match(s.text, /^## Paths/);
  assert.match(s.text, /@AC-1/);
  assert.doesNotMatch(s.text, /Acceptance Criteria/);
  assert.equal(pathsSection("# none\n"), null);
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  for (const f of ["spec-state-cli.mjs", "coverage.mjs"]) {
    const src = readFileSync(fileURLToPath(new URL(`../bin/${f}`, import.meta.url)), "utf8");
    assert.doesNotMatch(src, /\^##\\s\+Paths/, `${f} finds the section itself`);
  }
});

test("the step template names `endings:` beside `proved_by` and `proves`, in the writer's order", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const t = readFileSync(fileURLToPath(new URL("../project-files/templates/step.md", import.meta.url)), "utf8");
  const at = (k) => t.search(new RegExp(`^#? ?${k}: `, "m"));
  assert.ok(at("endings") > at("proves") && at("endings") < at("rules"), "endings sits after proves and before rules");
  assert.match(t, /^# endings: \[\]/m);
});

// ---------------------------------------------------------------- fix-step add: names, probe, a red milestone's fix

import { spawnSync as spawnJ } from "node:child_process";
import { mkdtempSync as mkdJ, mkdirSync as mkJ, writeFileSync as wJ, readFileSync as rJ, rmSync as rmJ, appendFileSync as aJ } from "node:fs";
import { tmpdir as tmpJ } from "node:os";
import { join as joinJ, dirname as dirJ } from "node:path";
import { fileURLToPath as f2pJ } from "node:url";
import { parseWaves as wavesJ } from "../bin/terminal-gate.mjs";

const CLI_J = joinJ(dirJ(dirJ(f2pJ(import.meta.url))), "bin", "shipyard-data.mjs");

function fixWorld({ milestone = false } = {}) {
  const base = mkdJ(joinJ(tmpJ(), "join61-fix-"));
  const d = joinJ(base, "data");
  for (const s of ["sprints/current", "spec/steps", "spec/stories"]) mkJ(joinJ(d, s), { recursive: true });
  wJ(joinJ(d, "config.md"), `---\nconfig_version: 5\nexecution:\n${milestone ? "  verify: milestone\n" : ""}  max_patch_tasks: 20\ntest_commands:\n  unit: "npm test"\n---\n`);
  const waves = milestone ? "### Wave 1 (milestone)\nTasks: [P001, P002]\n" : "### Wave 1\nTasks: [P001, P002]\n";
  wJ(joinJ(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: active\nstories: [S001]\nstarted_at: 2026-12-01T10:00:00Z\n---\n\n## Waves\n\n${waves}`);
  wJ(joinJ(d, "spec/stories/S001-x.md"), `---\nid: S001\ntitle: "cart"\ntype: story\nstatus: in-progress\nstory_points: 3\nsteps: [P001, P002]\nuser_flow_probe:\n  kind: auto\n  command: "npm test -- cart"\n---\n`);
  const step = (id, extra) => wJ(joinJ(d, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntitle: "s"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\ndependencies: []\ntouches: ["src/${id}.ts"]\n${extra}created: 2026-12-01\n---\n`);
  step("P001", milestone ? "unit: true\nproved_by: [AC-1]\n" : 'acceptance_probe: "npm test -- p1"\n');
  step("P002", milestone ? "proves: [AC-1]\n" : 'acceptance_probe: "npm test -- p2"\n');
  const ev = (o) => aJ(joinJ(d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", ...o }) + "\n");
  ev({ type: "sprint_started" });
  for (const n of [1]) ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: `wave_${n}_dispatch` });
  const cli = (...a) => spawnJ(process.execPath, [CLI_J, ...a, "--data-dir", d], { encoding: "utf8", cwd: base });
  return { base, d, ev, cli, cleanup: () => rmJ(base, { recursive: true, force: true }) };
}

test("fix-step add: the closing line names fix-<story>-<id> for a review fix, builder-<id> otherwise", () => {
  const w = fixWorld();
  try {
    let r = w.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "guard", "--from", "review", "--finding", "R1", "--touches", "src/a.ts", "--probe", "npm test -- cart");
    assert.equal(r.status, 0, r.stderr);
    const id = r.stdout.match(/^(P\d+)\s/m)[1];
    assert.match(r.stdout, new RegExp(`fix-S001-${id}`));
    assert.doesNotMatch(r.stdout, /builder-<id>/);
    r = w.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "gap", "--from", "gap", "--touches", "src/b.ts", "--probe", "npm test -- cart");
    const id2 = r.stdout.match(/^(P\d+)\s/m)[1];
    assert.match(r.stdout, new RegExp(`builder-${id2}`));
  } finally { w.cleanup(); }
});

test("fix-step add: a fix with no --probe on a story already green is a warning naming the story's tests, never a refusal", () => {
  const w = fixWorld();
  try {
    const r = w.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "guard", "--from", "review", "--touches", "src/a.ts");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /no --probe/);
    assert.match(r.stdout, /npm test -- cart/, "the warning names the story's own tests");
  } finally { w.cleanup(); }
});

test("fix-step add: a fix for a red milestone lands in a wave marked (milestone), so its tests run; a review fix does not", async () => {
  const w = fixWorld({ milestone: true });
  try {
    w.ev({ type: "task_return_recorded", task: "P001", status: "complete" });
    w.ev({ type: "task_return_recorded", task: "P002", status: "complete" });
    w.ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_build", next_stage: "wave_1_tests" });
    w.ev({ type: "command_run", name: "tests", exit: 1, seconds: 3, command: "npm test" });
    w.ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_tests", next_stage: "wave_1_verify" });
    let r = w.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "red", "--from", "milestone", "--touches", "src/a.ts", "--probe", "npm test -- cart", "--json");
    assert.equal(r.status, 0, r.stderr);
    const plan = rJ(joinJ(w.d, "sprints/current/SPRINT.md"), "utf8");
    const wave = wavesJ(plan).find((x) => x.wave === JSON.parse(r.stdout).steps[0].wave);
    assert.equal(wave.milestone, true, plan);
    // That wave's tests run green: the story is released there, not at the sprint's end.
    const { milestoneGreenFor } = await import("../bin/milestone.mjs");
    const { commandKey } = await import("../bin/verify-ledger.mjs");
    assert.equal(milestoneGreenFor(w.d, "S001"), false, "red at wave 1");
    const n = wave.wave;
    w.ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", stage: `wave_${n}_build`, next_stage: `wave_${n}_tests` });
    w.ev({ type: "command_run", name: "tests", exit: 0, seconds: 3, command: "npm test" });
    w.ev({ type: "verification_recorded", key: commandKey("npm test"), exit: 0, tree: "abc" });
    w.ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", stage: `wave_${n}_tests`, next_stage: `wave_${n}_verify` });
    assert.equal(milestoneGreenFor(w.d, "S001"), true, "green at the fix's milestone wave");
    r = w.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "review", "--from", "review", "--touches", "src/z.ts", "--probe", "npm test -- cart", "--json");
    const w2 = JSON.parse(r.stdout).steps[0].wave;
    const plan2 = rJ(joinJ(w.d, "sprints/current/SPRINT.md"), "utf8");
    assert.equal(wavesJ(plan2).filter((x) => x.milestone).length, 2, "only the red milestone's fix wave was added as a milestone");
    assert.ok(w2 >= 2);
  } finally { w.cleanup(); }
});

// ---------------------------------------------------------------- the endings a return names

import { parseClaims } from "../bin/rubric.mjs";

test("a return's endings= reads the step's own ending names, spaces, commas and `: AC-n` included", () => {
  const known = ["Pick an item, then Cancel", "the visit ends, cart empty: AC-2", "Count at the limit"];
  const c = parseClaims("Pick an item, then Cancel:handled,the visit ends, cart empty: AC-2:open:no test for the empty cart, yet,Count at the limit:handled", "endings", known);
  assert.deepEqual(c.items.map((x) => [x.id, x.state]), [["Pick an item, then Cancel", "handled"], ["the visit ends, cart empty: AC-2", "open"], ["Count at the limit", "handled"]]);
  assert.equal(c.items[1].reason, "no test for the empty cart, yet");
  assert.equal(c.unparsed, "");
  const plain = parseClaims("cancel:handled,timeout:open:no timer", "endings");
  assert.deepEqual(plain.items.map((x) => [x.id, x.state]), [["cancel", "handled"], ["timeout", "open"]], "with no known names the old form still reads");
});

// ---------------------------------------------------------------- the pack reads the builder's claims

import { storyClaims, returnClaims } from "../bin/rubric.mjs";

test("storyClaims: rules stated, open items, and review findings that cite a rule a builder ticked ok (a count, never a refusal)", () => {
  const returns = [
    { task: "P001", rubric: [{ id: "rb-code-no-silent-failure", state: "ok" }, { id: "rb-code-placement", state: "na", reason: "one file" }], endings: [{ id: "Pick an item, then Cancel", state: "handled" }, { id: "Count at the limit", state: "open", reason: "no timer yet" }] },
    { task: "P002", rubric: "not stated" },
  ];
  const findings = [
    { file: "src/a.ts", line: 3, summary: "rb-code-no-silent-failure: empty catch swallows the error" },
    { file: "src/a.ts", line: 9, summary: "rb-code-placement: helper in the wrong folder" },
    { file: "src/b.ts", line: 1, summary: "no rule named" },
  ];
  const c = storyClaims({ returns, findings });
  assert.equal(c.steps, 2);
  assert.equal(c.stated, 1);
  assert.deepEqual(c.open.map((x) => x.id), ["Count at the limit"]);
  assert.equal(c.false_ticks, 1, "only the rule ticked ok counts; na is not a tick");
  assert.deepEqual(c.false_tick_rules, ["rb-code-no-silent-failure"]);
  assert.match(c.line, /rules stated by 1 of 2 steps/);
  assert.match(c.line, /1 open/);
  assert.match(c.line, /1 review finding cites a rule a builder ticked ok \(rb-code-no-silent-failure\)/);
});

// ---------------------------------------------------------------- end to end: plan → brief → return → rounds → fixes → settle → pack

import { execFileSync as exJ } from "node:child_process";

test("end to end: endings planned, briefed, returned, swept, fixed, confirmed, and shown in the pack", async () => {
  const { planGateProblems } = await import("../bin/plan-score.mjs");
  await import("../bin/coverage.mjs"); // registers the endings check with the plan gate
  const { buildReviewPack, renderReviewDocument, renderReviewPack } = await import("../bin/review-pack.mjs");
  const base = mkdJ(joinJ(tmpJ(), "join61-e2e-"));
  const repo = joinJ(base, "repo");
  const d = joinJ(base, "data");
  const g = (...a) => exJ("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" }).trim();
  const commit = (files, msg) => { for (const [p, body] of Object.entries(files)) { mkJ(dirJ(joinJ(repo, p)), { recursive: true }); wJ(joinJ(repo, p), body); } g("add", "-A"); g("commit", "-q", "-m", msg); return g("rev-parse", "HEAD"); };
  const cli = (...a) => spawnJ(process.execPath, [CLI_J, ...a, "--data-dir", d], { encoding: "utf8", cwd: repo });
  const ev = (o) => aJ(joinJ(d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", ...o }) + "\n");
  try {
    mkJ(repo, { recursive: true });
    g("init", "-q");
    const b0 = commit({ "README.md": "x\n" }, "init");
    for (const s of ["sprints/current", "spec/steps", "spec/stories"]) mkJ(joinJ(d, s), { recursive: true });
    wJ(joinJ(d, ".project-root"), repo + "\n");
    wJ(joinJ(d, "config.md"), "---\nconfig_version: 5\nexecution:\n  overlap_waves: true\n  max_patch_tasks: 20\n---\n");
    const MAP = ["## Paths", "", "| Trigger | Ending | Covered by |", "|---|---|---|",
      "| Pick an item, then Next | the pay screen shows the total | @AC-1 |",
      "| Pick an item, then Cancel | the visit ends, cart empty | @AC-2 |",
      "| Count at the limit | plus is greyed, reason spoken | @AC-3 |", "",
      "## Acceptance Criteria", "", "@AC-1 @e2e", "Scenario: pay", "", "@AC-2 @e2e", "Scenario: cancel", "", "@AC-3 @e2e", "Scenario: limit", ""].join("\n");
    wJ(joinJ(d, "spec/stories/S001-cart.md"), `---\nid: S001\ntitle: "cart"\ntype: story\nstatus: in-progress\nstory_points: 3\nsteps: [P001, P002]\nuser_flow_probe:\n  kind: auto\n  command: "npm test -- cart"\n---\n\n${MAP}`);
    const ENDS = ["Pick an item, then Next", "Pick an item, then Cancel", "Count at the limit"];
    const step = (id, extra) => wJ(joinJ(d, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntitle: "s"\ntype: step\nkind: feature\nstory: S001\nstatus: done\neffort: S\ndependencies: []\n${extra}endings: [${ENDS.map((e) => JSON.stringify(e)).join(", ")}]\ncreated: 2026-12-01\n---\n`);
    step("P001", 'touches: ["src/cart.ts"]\nacceptance_probe: "npm test -- cart"\n');
    step("P002", 'touches: ["test/cart.test.ts"]\nproves: [AC-1, AC-2, AC-3]\nacceptance_probe: "npm test -- cart.test"\n');
    const plan = (extra) => wJ(joinJ(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: ${extra ? "in-progress" : "planned"}\nstories: [S001]\n${extra}---\n\n## Waves\n\n### Wave 1\nTasks: [P001, P002]\n`);
    plan("");
    // 1. the plan scores clean on endings
    assert.deepEqual(planGateProblems(d).filter((p) => p.startsWith("endings")), []);
    // 2. the brief: the right kind and the endings
    let r = cli("rubric", "--step", "P001", "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).kind, "code");
    assert.deepEqual(JSON.parse(r.stdout).endings, ENDS);
    assert.equal(JSON.parse(cli("rubric", "--step", "P002", "--json").stdout).kind, "tests");
    // build: the sprint starts, two commits land
    const p1 = commit({ "src/cart.ts": Array.from({ length: 12 }, (_, i) => `cart ${i + 1}`).join("\n") + "\n" }, "feat(P001): cart");
    const p2 = commit({ "test/cart.test.ts": "test\n" }, "test(P002): cart");
    plan(`base_sha: ${b0}\nstarted_at: 2026-12-01T10:00:00Z\n`);
    ev({ type: "sprint_started" });
    ev({ type: "task_commit_anchored", task: "P001", sha: p1 });
    ev({ type: "task_commit_anchored", task: "P002", sha: p2 });
    // 3. the return records rubric and endings, names as the map writes them
    r = cli("task-return", "P001", "status=COMPLETE", `commit=${p1}`, "probe-exit=0", "rubric=rb-code-no-silent-failure:ok,rb-code-placement:na:one file", `endings=${ENDS[0]}:handled,${ENDS[1]}:open:no cancel path yet,${ENDS[2]}:handled`);
    assert.equal(r.status, 0, r.stderr);
    const a = JSON.parse(rJ(joinJ(d, "sprints/current/.subagent-returns/P001.json"), "utf8"));
    assert.deepEqual(a.endings.map((x) => [x.id, x.state]), [[ENDS[0], "handled"], [ENDS[1], "open"], [ENDS[2], "handled"]]);
    r = cli("task-return", "P002", "status=COMPLETE", `commit=${p2}`, "probe-exit=0", "rubric=rb-tests-then-asserted:ok", `endings=${ENDS.map((e) => `${e}:handled`).join(",")}`);
    assert.equal(r.status, 0, r.stderr);
    // 4. the open item stops the per-step gate's read
    r = cli("rubric", "open", "P001");
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stdout, /ending Pick an item, then Cancel: no cancel path yet/);
    // 5. the sweep: the story's own files, and the endings to check
    r = cli("story-review", "files", "S001");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /src\/cart\.ts/);
    assert.match(r.stdout, /^Endings to check:/m);
    assert.match(r.stdout, /P001: Pick an item, then Next ; Pick an item, then Cancel ; Count at the limit/);
    // 6. round 1 with READ / NOT_READ
    const save = (name, text) => { const p = joinJ(base, name); wJ(p, text); return p; };
    const r1 = save("r1.md", ["STATUS: FINDINGS", "FINDINGS: 2", "READ: src/cart.ts", "NOT_READ: test/cart.test.ts (ran out of time)", "-----",
      "[bugs][confidence:90] rb-code-no-silent-failure: empty catch hides the cancel error", "  file: src/cart.ts:3", "  fix: log it",
      "[bugs][confidence:85] the limit message is not spoken", "  file: src/cart.ts:8", "  fix: speak it", ""].join("\n"));
    r = cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "2", "--head", p2, "--returns", r1);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout + r.stderr, /partial sweep/);
    // 7. the fixes batch is accepted by fix-step add as it is
    const out = joinJ(base, "fixes.json");
    r = cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out);
    assert.equal(r.status, 0, r.stderr);
    ev({ type: "pipeline_tick_started", pipeline: "ship-execute", stage: "wave_1_dispatch" });
    r = cli("sprint", "fix-step", "add", "--input", out, "--json");
    assert.equal(r.status, 0, r.stderr);
    const fixId = JSON.parse(r.stdout).steps[0].id;
    // 8. a disposition to fix steps leaves the story waiting
    r = cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", fixId);
    assert.equal(r.status, 0, r.stderr);
    let chk = JSON.parse(cli("story-review", "check", "--json").stdout).stories.find((s) => s.story === "S001");
    assert.equal(chk.settled, false);
    assert.equal(chk.awaiting, true);
    // 9. round 2 on the fixed head: a finding outside the fix diff, in a file round 1 read, was missed earlier
    const lines = rJ(joinJ(repo, "src/cart.ts"), "utf8").split("\n"); lines[2] = "cart 3 fixed";
    const head = commit({ "src/cart.ts": lines.join("\n") }, `fix(${fixId}): log the cancel error`);
    // the fix step is done before its confirming round (reviewB: a round while a fix step is open confirms nothing)
    const fixFile = (await import("node:fs")).readdirSync(joinJ(d, "spec/steps")).find((n) => n.startsWith(fixId));
    wJ(joinJ(d, "spec/steps", fixFile), rJ(joinJ(d, "spec/steps", fixFile), "utf8").replace(/^status: .*$/m, "status: done"));
    const r2 = save("r2.md", ["STATUS: FINDINGS", "FINDINGS: 1", "READ: src/cart.ts, test/cart.test.ts", "NOT_READ: none", "-----",
      "[bugs][confidence:90] off by one at the limit", "  file: src/cart.ts:11", "  fix: <=", ""].join("\n"));
    r = cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--code-findings", "1", "--head", head, "--returns", r2);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 missed earlier/);
    // 10. round 2's defect is routed too (fixE N1: an approve is judged against every round since the
    // last settling point), then the story settles on an approving round
    const out2 = joinJ(base, "fixes2.json");
    r = cli("story-review", "fixes", "S001", "--probe", "npm test -- cart", "--out", out2);
    assert.equal(r.status, 0, r.stderr);
    r = cli("sprint", "fix-step", "add", "--input", out2, "--json");
    assert.equal(r.status, 0, r.stderr);
    const fixId2 = JSON.parse(r.stdout).steps[0].id;
    r = cli("story-review", "disposition", "S001", "--via", "patch_steps", "--ids", fixId2);
    assert.equal(r.status, 0, r.stderr);
    const fixFile2 = (await import("node:fs")).readdirSync(joinJ(d, "spec/steps")).find((n) => n.startsWith(fixId2));
    wJ(joinJ(d, "spec/steps", fixFile2), rJ(joinJ(d, "spec/steps", fixFile2), "utf8").replace(/^status: .*$/m, "status: done"));
    const r3 = save("r3.md", "STATUS: CLEAN\nFINDINGS: 0\nREAD: src/cart.ts\nNOT_READ: none\n");
    const head3 = commit({ "src/cart.ts": lines.join("\n") + "fixed limit\n" }, `fix(${fixId2}): limit`);
    r = cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", head3, "--returns", r3);
    assert.equal(r.status, 0, r.stderr);
    chk = JSON.parse(cli("story-review", "check", "--json").stdout).stories.find((s) => s.story === "S001");
    assert.equal(chk.settled, true);
    // 11. the pack: the rounds line and the claims line
    const pack = buildReviewPack(d, {});
    for (const doc of [renderReviewDocument(pack), renderReviewPack(pack)]) {
      assert.match(doc, /S001: 3 review rounds, findings 2 → 1 → 0; 1 missed earlier/);
      assert.match(doc, /S001: rules stated by 2 of 2 steps; 1 open \(ending "Pick an item, then Cancel"\); 1 review finding cites a rule a builder ticked ok \(rb-code-no-silent-failure\)/);
    }
  } finally { rmJ(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- (a) a script's message string is not a build

import { heavySignatures, ungatedHeavy } from "../bin/build-gate.mjs";

test("a Python or Node script is a build only when a spawning call runs the tool, never for a message that names it", () => {
  const sigs = heavySignatures(["./gradlew test"]);
  const d = mkdJ(joinJ(tmpJ(), "join61-gate-"));
  try {
    const w = (p, t) => wJ(joinJ(d, p), t);
    w("say.py", 'import sys\nprint("./gradlew test failed")\nraise SystemExit("./gradlew test is slow")\n');
    w("say.mjs", 'console.log("./gradlew test failed");\nthrow new Error(\'./gradlew test\');\n');
    w("run.py", 'import subprocess, os\nsubprocess.run(\n  ["./gradlew",\n   "test"],\n  check=True)\n');
    w("sys.py", 'import os\nos.system("./gradlew test --offline")\n');
    w("run.mjs", 'import { spawnSync } from "node:child_process";\nconsole.log("starting");\nspawnSync("./gradlew", ["test"], { stdio: "inherit" });\n');
    w("exec.mjs", 'import cp from "node:child_process";\ncp.execSync("./gradlew test");\n');
    for (const c of ["python3 say.py", "node say.mjs"]) assert.equal(ungatedHeavy(c, sigs, d), null, `a message is not a build: ${c}`);
    for (const c of ["python3 run.py", "python3 sys.py", "node run.mjs", "node exec.mjs"]) assert.ok(ungatedHeavy(c, sigs, d), `a spawning call is a build: ${c}`);
  } finally { rmJ(d, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- (c) the UI states note hears other words

test("the UI states note is quiet when the map says loading, empty or error in other words; still a note otherwise", async () => {
  const { uiStateNamed, UI_STATE_WORDS } = await import("../bin/coverage.mjs");
  for (const w of ["loading", "empty", "error"]) assert.ok(UI_STATE_WORDS.includes(w));
  for (const t of ["the reader fails", "the card is unreadable", "the service is unavailable", "the server is down", "the payment is refused", "a timeout ends the visit",
    "none to show", "no results", "wait for the scan", "the order is pending", "the list is not loaded"]) {
    assert.equal(uiStateNamed([{ trigger: "x", ending: t }]), true, t);
  }
  for (const t of ["the download finishes", "the total is shown", "the waiter is paid"]) assert.equal(uiStateNamed([{ trigger: "x", ending: t }]), false, t);
});

test("the owner's way through a confirming round: a later accepted disposition settles the story and clears the wait", async () => {
  const { storySettled } = await import("../bin/terminal-gate.mjs");
  const e = (type, x) => ({ type, sprint: "sprint-001", story: "S001", ...x });
  const s = storySettled([e("story_reviewed", { verdict: "changes", head: "aaa1111" }), e("story_review_dispositioned", { via: "patch_steps", confirm: "round" }), e("story_review_dispositioned", { via: "accepted" })], "S001", "sprint-001");
  assert.deepEqual(s, { verdict: "changes", settled: true });
});

test("an ending the return does not name as written is open, and a paraphrase is kept as unparsed, never lost", () => {
  const known = ["Pick an item, then Next", "Pick an item, then Cancel", "Count at the limit"];
  const c = parseClaims("Pick an item, then Next:handled,Pick an item then cancel:handled,Count at the limit:handled", "endings", known);
  const cancel = c.items.find((x) => x.id === "Pick an item, then Cancel");
  assert.equal(cancel?.state, "open", JSON.stringify(c));
  assert.match(cancel.reason, /not named in the return/);
  assert.equal(c.items.find((x) => x.id === "Pick an item, then Next").reason, undefined, "the paraphrase does not leak into the item before it");
  assert.match(c.unparsed, /Pick an item then cancel:handled/);
});

test("the call reader also sees an imported spawner, a module alias and a command kept in a variable one step before", () => {
  const sigs = heavySignatures(["./gradlew test"]);
  const d = mkdJ(joinJ(tmpJ(), "join61-gate2-"));
  try {
    const w = (p, t) => wJ(joinJ(d, p), t);
    w("a.py", 'from subprocess import run\nrun(["./gradlew", "test"])\n');
    w("b.py", 'import subprocess as sp\nsp.check_call(["./gradlew", "test"])\n');
    w("c.py", 'import subprocess\ncmd = ["./gradlew", "test"]\nsubprocess.run(cmd, check=True)\n');
    w("d.mjs", 'import { execSync } from "node:child_process";\nconst cmd = "./gradlew test";\nexecSync(cmd);\n');
    w("e.py", 'def run(x):\n    print(x)\nrun("./gradlew test")\n');
    for (const c of ["python3 a.py", "python3 b.py", "python3 c.py", "node d.mjs"]) assert.ok(ungatedHeavy(c, sigs, d), `a build: ${c}`);
    assert.equal(ungatedHeavy("python3 e.py", sigs, d), null, "a run() of the script's own is not a spawner");
  } finally { rmJ(d, { recursive: true, force: true }); }
});

test("an absolute READ path under the repository, as the data folder names it, covers its file (through the CLI)", () => {
  const base = mkdJ(joinJ(tmpJ(), "join61-abs-")); // on macOS this is /var/…, git prints /private/var/…
  const repo = joinJ(base, "repo");
  const d = joinJ(base, "data");
  const g = (...a) => exJ("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" }).trim();
  try {
    mkJ(joinJ(repo, "src"), { recursive: true });
    g("init", "-q");
    wJ(joinJ(repo, "README.md"), "x\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
    const b0 = g("rev-parse", "HEAD");
    wJ(joinJ(repo, "src/a.ts"), "a\n"); g("add", "-A"); g("commit", "-q", "-m", "feat(P001): a");
    const p1 = g("rev-parse", "HEAD");
    for (const s of ["sprints/current", "spec/steps", "spec/stories"]) mkJ(joinJ(d, s), { recursive: true });
    wJ(joinJ(d, ".project-root"), repo + "\n");
    wJ(joinJ(d, "sprints/current/SPRINT.md"), `---\nid: sprint-001\nstatus: in-progress\nbase_sha: ${b0}\nstories: [S001]\nstarted_at: 2026-12-01T10:00:00Z\n---\n\n## Waves\n\n### Wave 1\nTasks: [P001]\n`);
    wJ(joinJ(d, "spec/steps/P001-x.md"), "---\nid: P001\ntype: step\nkind: feature\nstory: S001\nstatus: done\n---\n");
    wJ(joinJ(d, "spec/stories/S001-x.md"), "---\nid: S001\ntype: story\nstatus: in-progress\n---\n");
    aJ(joinJ(d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", type: "task_commit_anchored", task: "P001", sha: p1 }) + "\n");
    const ret = joinJ(base, "r.md");
    wJ(ret, `STATUS: CLEAN\nFINDINGS: 0\nREAD: ${joinJ(repo, "src/a.ts")}\nNOT_READ: none\n`);
    const r = spawnJ(process.execPath, [CLI_J, "story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--head", p1, "--returns", ret, "--data-dir", d], { encoding: "utf8", cwd: repo });
    assert.equal(r.status, 0, r.stderr);
    const ledger = JSON.parse(rJ(joinJ(d, "sprints/current/.story-reviews.json"), "utf8"));
    assert.equal(ledger.stories.S001.rounds[0].coverage, "full", JSON.stringify(ledger.stories.S001.rounds[0]));
  } finally { rmJ(base, { recursive: true, force: true }); }
});

test("endings named none as written: every one is open; no endings= at all: not stated, as build61 wrote", () => {
  const known = ["Pick an item, then Next", "Count at the limit"];
  const c = parseClaims("next:handled,limit:handled", "endings", known);
  assert.deepEqual(c.items.map((x) => [x.id, x.state]), known.map((k) => [k, "open"]));
  assert.match(c.unparsed, /next:handled/);
  const d = mkdJ(joinJ(tmpJ(), "join61-ns-"));
  try {
    for (const s of ["spec/steps", "sprints/current"]) mkJ(joinJ(d, s), { recursive: true });
    wJ(joinJ(d, "spec/steps/P001-x.md"), "---\nid: P001\ntype: step\nkind: feature\nstory: S001\nendings: [Pick an item, then Next]\n---\n");
    const r = returnClaims({ rubric: undefined, endings: undefined, status: "COMPLETE", dataDir: d, step: "P001" });
    assert.equal(r.record.endings, "not stated");
  } finally { rmJ(d, { recursive: true, force: true }); }
});
