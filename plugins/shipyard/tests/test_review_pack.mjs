/** 4.6: code review recorded inside execute (story-review --code), the sprint_code_review stage, and the review facts pack. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReviewPack, renderReviewPack, renderReviewDocument, checkReviewDocument, REVIEW_SECTIONS, criteriaCount } from "../bin/review-pack.mjs";
import { validateTransition } from "../bin/pipeline-stages.mjs";
import { recordVerification } from "../bin/verify-ledger.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

function fixture(extraConfig = "") {
  const base = mkdtempSync(join(tmpdir(), "rpack-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["templates", "spec/stories", "spec/steps", "spec/ideas", "sprints/current", "memory"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\n${extraConfig}---\n`);
  writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-006\nstatus: in-progress\ngoal: \"Ship the HUD\"\ncapacity: 24\nexecution_mode: task\nstories: [S001, S002]\n---\n\n## Waves\n\n### Wave 1\n- P001\n- P002\n");
  const story = (id, status, pts) => writeFileSync(join(d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntitle: "Story ${id}"\ntype: feature\nstatus: ${status}\nstory_points: ${pts}\nsteps: []\n---\n\n@AC-1\n@AC-2\n`);
  story("S001", "done", 5); story("S002", "in-progress", 3);
  const step = (id, s, st, extra = "") => writeFileSync(join(d, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntitle: "Step ${id}"\ntype: step\nkind: feature\nstory: ${s}\nstatus: ${st}\n${extra}---\n`);
  step("P001", "S001", "done"); step("P002", "S002", "needs-attention", 'attention_reason: "persistent_failure"\n'); step("P003", "S001", "done");
  writeFileSync(join(d, "spec/ideas", "IDEA-020-later.md"), "---\nid: IDEA-020\ntitle: \"Found, not done\"\nstatus: captured\ncreated: 2026-11-13\n---\n");
  const ev = (o, t) => JSON.stringify({ ts: `2026-11-13T10:${String(t).padStart(2, "0")}:00Z`, ...o });
  writeFileSync(join(d, ".shipyard-events.jsonl"), [
    ev({ type: "pipeline_tick_started", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_dispatch" }, 0),
    ev({ type: "worker_queue_claimed", pipeline: "ship-execute", stage: "wave_1_dispatch", worker: "builder-P001", task: "P001" }, 1),
    ev({ type: "dispatch_attempt", pipeline: "ship-execute", sprint: "sprint-006", subject: "P001", mode: "warm" }, 5),
    ev({ type: "patch_step_created", sprint: "sprint-006", step: "P003", feature: "S001", source: "story-review" }, 8),
    ev({ type: "execute_decision", stage: "wave_1_boundary", subject: "S001", source: "rule", decision: "2 findings → patch step P003", rationale: "touches AC-2" }, 9),
    ev({ type: "story_reviewed", story: "S001", sprint: "sprint-006", verdict: "changes", spec: "PASS", gaps: 1, code: "FINDINGS", code_findings: 2 }, 10),
    ev({ type: "story_review_dispositioned", story: "S001", sprint: "sprint-006", via: "patch_steps", ids: "P003" }, 11),
    ev({ type: "acceptance_probe_completed", feature: "S002", probe_type: "demo", exit_code: 0, verdict: "PENDING_HUMAN" }, 12),
    ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_gate" }, 20),
  ].join("\n") + "\n");
  return { base, d };
}
const cli = (d, ...args) => spawnSync("node", [CLI, ...args, "--data-dir", d], { encoding: "utf8" });

test("story-review record needs the code-review result while execution.code_review is on; off restores the old record", () => {
  const { base, d } = fixture();
  try {
    let r = cli(d, "story-review", "record", "S001", "--verdict", "approve", "--spec", "PASS", "--gaps", "0");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /no code-review result/);
    r = cli(d, "story-review", "record", "S001", "--verdict", "approve", "--code", "FINDINGS");
    assert.equal(r.status, 2, "findings cannot be approved");
    r = cli(d, "story-review", "record", "S001", "--verdict", "approve", "--spec", "PASS", "--gaps", "0", "--code", "CLEAN");
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
  const off = fixture("execution:\n  code_review: false\n");
  try {
    assert.equal(cli(off.d, "story-review", "record", "S001", "--verdict", "approve").status, 0);
  } finally { rmSync(off.base, { recursive: true, force: true }); }
});

test("sprint_code_review is a legal execute stage between the last wave gate and the refactor/full build, and self-loops for fixes", () => {
  const ok = (a, b) => assert.equal(validateTransition("ship-execute", a, b).ok, true, `${a} → ${b}`);
  ok("wave_3_gate", "sprint_code_review");
  ok("sprint_code_review", "sprint_code_review");
  ok("sprint_code_review", "sprint_refactor");
  ok("sprint_code_review", "sprint_full_build");
  ok("wave_3_gate", "sprint_refactor"); // single-story sprints skip it
  // 4.1 review after green: a green sprint suite (or its fix loop) opens the held reviews, and their fixes go back
  // through the suite. The graph has the edges; cursor-cli refuses them unless milestone mode is in force
  // (pinned in test_cursor_cli.mjs), so a step-mode sprint cannot skip its refactor and full build through them.
  ok("sprint_full_tests", "sprint_code_review");
  ok("sprint_code_review", "sprint_full_tests");
  ok("sprint_tests_fix_iter_1", "sprint_code_review");
  assert.equal(validateTransition("ship-execute", "sprint_code_review", "sprint_demo_probes").ok, false);
});

test("review-pack: outcome, evidence, quality, decisions, effort and not-done come from the log and the spec files", () => {
  const { base, d } = fixture();
  try {
    const p = buildReviewPack(d);
    assert.equal(p.sprint.id, "sprint-006");
    assert.deepEqual([p.outcome.stories_planned, p.outcome.stories_delivered, p.outcome.points_planned, p.outcome.points_delivered], [2, 1, 8, 5]);
    // built and reviewed counts a settled story that is not accepted yet (4.13.2)
    assert.deepEqual([p.outcome.stories_ready, p.outcome.points_ready], [1, 5]);
    {
      // at review time a settled story is still in-progress: built and reviewed 1, accepted 0
      const f = join(d, "spec/stories", readdirSync(join(d, "spec/stories")).find((n) => n.startsWith("S001")));
      const before = readFileSync(f, "utf8");
      writeFileSync(f, before.replace(/^status: done$/m, "status: in-progress"));
      const q = buildReviewPack(d);
      assert.deepEqual([q.outcome.stories_ready, q.outcome.points_ready, q.outcome.stories_delivered], [1, 5, 0]);
      writeFileSync(f, before);
    }
    assert.match(renderReviewPack(p), /\| Measure \| Planned \| Built and reviewed \| Accepted \(done\) \|/);
    assert.deepEqual([p.outcome.steps_planned, p.outcome.steps_added, p.outcome.steps_parked, p.outcome.steps_done, p.outcome.steps_total], [2, 1, 1, 2, 3]);
    const s1 = p.stories.find((s) => s.id === "S001");
    assert.deepEqual(s1.review, { verdict: "changes", spec: "PASS", gaps: 1, code: "FINDINGS", code_findings: 2, design: "", design_findings: 0, disposition: "patch_steps" });
    assert.equal(s1.scenarios, 2);
    assert.equal(p.quality.code_findings, 2);
    assert.equal(p.quality.patch_steps, 1);
    assert.deepEqual(p.quality.dispositions, { patch_steps: 1 });
    assert.equal(p.decisions.length, 1);
    assert.deepEqual(p.decisions_by_source, { rule: 1 });
    assert.equal(p.effort.builder_dispatches, 1);
    assert.equal(p.effort.warm_fixes, 1);
    assert.equal(p.effort.waves[0].minutes, 20);
    assert.deepEqual(p.not_done.stories.map((s) => s.id), ["S002"]);
    assert.equal(p.not_done.parked_steps[0].reason, "persistent_failure");
    assert.deepEqual(p.not_done.ideas_captured.map((i) => i.id), ["IDEA-020"]);
    assert.deepEqual(p.not_done.pending_human_probes, ["S002"]);
    const md = renderReviewPack(p);
    for (const h of ["## Outcome", "## Stories and their evidence", "## Quality work done during the sprint", "## Decisions made without asking", "## Effort", "## Not done, and found but not done"]) assert.ok(md.includes(h), h);
    assert.match(md, /FINDINGS \(2\)/);
    {
      // after 4.1.2: a tag named again outside its scenario is the same criterion, and a second round that
      // found nothing does not turn the sprint's review work into "0 findings"
      const sf = join(d, "spec/stories", readdirSync(join(d, "spec/stories")).find((n) => n.startsWith("S001")));
      const story = readFileSync(sf, "utf8"), log = readFileSync(join(d, ".shipyard-events.jsonl"), "utf8");
      writeFileSync(sf, story + "\n| @AC-1 | shown in a table |\n| @AC-2 | and again |\n");
      writeFileSync(join(d, ".shipyard-events.jsonl"), log + JSON.stringify({ ts: "2026-11-13T10:15:00Z", type: "story_reviewed", story: "S001", sprint: "sprint-006", verdict: "approve", spec: "PASS", gaps: 0, code: "CLEAN", code_findings: 0, round: 2 }) + "\n");
      const q = buildReviewPack(d);
      assert.equal(q.stories.find((s) => s.id === "S001").scenarios, 2);
      assert.deepEqual([q.quality.code_findings, q.quality.gaps_found, q.quality.findings_reported, q.quality.rounds_of_those, q.quality.stories_many_rounds, q.quality.rounds_not_parsed], [0, 0, 3, 2, 1, false]);
      assert.match(renderReviewPack(q), /0 gaps, 0 code-review findings \(each story's last round; over the 2 rounds of the 1 story reviewed more than once, findings were reported 3 times\)/);
      // a round whose findings could not be read is said, never counted as none
      writeFileSync(join(d, ".shipyard-events.jsonl"), log
        + JSON.stringify({ ts: "2026-11-13T10:15:00Z", type: "story_reviewed", story: "S001", sprint: "sprint-006", verdict: "changes", spec: "PASS", gaps: 0, code: "FINDINGS", code_findings: 2, round: 2, findings: 2, findings_unparsed: 4 }) + "\n"
        + JSON.stringify({ ts: "2026-11-13T10:16:00Z", type: "story_reviewed", story: "S001", sprint: "sprint-006", verdict: "approve", spec: "PASS", gaps: 0, code: "CLEAN", code_findings: 0, round: 3, findings: 0 }) + "\n");
      assert.match(renderReviewPack(buildReviewPack(d)), /over the 3 rounds of the 1 story reviewed more than once, findings were reported 3 times, and a round's findings could not be read\)/);
      writeFileSync(sf, story); writeFileSync(join(d, ".shipyard-events.jsonl"), log);
    }
    const r = cli(d, "review-pack", "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).outcome.points_delivered, 5);
    assert.equal(cli(d, "review-pack", "--sprint", "sprint-999").status, 3);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a criterion is a tag on a tag line; a tag named in a note or a table is a mention", () => {
  assert.equal(criteriaCount("## Acceptance Criteria\n\n@AC-1 @e2e\nScenario: a\n\n@AC-2\nScenario: b\n\nNote: replaces @AC-9 of S003.\n\n| path | @AC-1 |\n"), 2);
  assert.equal(criteriaCount("- @AC-1 one\n- @AC-2 two\n- see @AC-2\n"), 2, "no tag line at all: the distinct ids, as before");
  assert.equal(criteriaCount(""), 0);
});

test("the review reads the suite as proven when every configured tier passed on this code (after 4.1.2)", () => {
  const { base, d } = fixture('test_commands:\n  unit: "npm test"\n');
  try {
    const repo = join(base, "repo"); mkdirSync(repo, { recursive: true });
    const g = (...a) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
    g("init", "-q"); writeFileSync(join(repo, "a.txt"), "one\n"); g("add", "-A"); g("-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
    writeFileSync(join(d, ".project-root"), repo + "\n");
    assert.match(renderReviewPack(buildReviewPack(d)), /Full suite proof: stale/);
    const cap = join(base, "cap.log"); writeFileSync(cap, "PASS\n");
    const rec = recordVerification(d, { key: "sprint-full-tests", command: "npm test", exitCode: 0, capturePath: cap });
    assert.equal(rec.ok, true, rec.message);
    assert.match(renderReviewPack(buildReviewPack(d)), /Full suite proof: fresh for this tree: `npm test` \(every configured test tier passed on this code: unit\), recorded .* reuse it, do not re-run/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("the sprint review is one CLI-written document: twelve sections, facts in place, FILL markers for the rest, and it cannot be shown until they are filled", () => {
  const { base, d } = fixture();
  try {
    const doc = renderReviewDocument(buildReviewPack(d));
    for (let n = 1; n <= 12; n++) assert.match(doc, new RegExp(`^## ${n}\\. ${REVIEW_SECTIONS[n - 1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    assert.match(doc, /\| Points per hour \| /);
    assert.match(doc, /\| Steps finished by model \| /);
    assert.match(doc, /\| S001 \| rule \| 2 findings → patch step P003 \| touches AC-2 \|/, "every decision is in the table, not a count");
    assert.match(doc, /IDEA-020 Found, not done — not triaged/);
    assert.match(doc, /Step P002 parked: persistent_failure/);
    const open = checkReviewDocument(doc);
    assert.ok(open.length >= 6, open.join("; "));
    assert.ok(open.some((x) => /section 10 \(What went well, what did not\) still has a FILL marker/.test(x)));
    // the CLI: write, refuse to show, fill, show
    let r = cli(d, "review-pack", "--write");
    assert.equal(r.status, 0, r.stderr);
    const path = join(d, "sprints/current/REVIEW-PACK.md");
    assert.equal(readFileSync(path, "utf8"), doc);
    r = cli(d, "review-pack", "check");
    assert.equal(r.status, 3); assert.match(r.stderr, /not ready to show \(\d+\)/); assert.match(r.stderr, /section 12 \(Next\)/);
    writeFileSync(path, doc.replace(/<!-- FILL: [^>]*? -->/g, "Written by the reviewer."));
    r = cli(d, "review-pack", "check");
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /all 12 sections are written/);
    assert.equal(cli(d, "review-pack", "--write").status, 3, "a finished review is not overwritten by accident");
    assert.equal(cli(d, "review-pack", "--write", "--force").status, 0);
    // a section deleted by hand is caught too
    writeFileSync(path, readFileSync(path, "utf8").replace(/<!-- FILL: [^>]*? -->/g, "x").replace(/^## 11\. .*$/m, ""));
    r = cli(d, "review-pack", "check");
    assert.equal(r.status, 3); assert.match(r.stderr, /section 11 \(What to improve: proposed actions\) is missing/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a human look is recorded only with that person's answer, and can be taken back; the pack follows the later of the two", () => {
  const { base, d } = fixture();
  try {
    writeFileSync(join(d, "spec/stories/S002-x.md"), "---\nid: S002\ntitle: \"Story S002\"\ntype: feature\nstatus: in-progress\nstory_points: 3\nsteps: []\nuser_flow_probe:\n  kind: assisted\n  steps: \"look at the HUD on the device\"\n---\n");
    let r = cli(d, "story", "record-proof", "S002", "verdict=pass", "confirmed-by=owner", "commit=abc1234");
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stderr, /Accepting the sprint, or silence, is not a confirmation/);
    r = cli(d, "story", "record-proof", "S002", "verdict=pass", "confirmed-by=owner", "commit=abc1234", "answer=yes, the HUD reads fine on the .76 panel");
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(join(d, ".shipyard-events.jsonl"), "utf8"), /"user_flow_probe_confirmed"[^\n]*"answer":"yes, the HUD reads fine on the \.76 panel"/);
    // the pack reads the sprint's own window: an event of the sprint after the look closes it
    const tick = () => cli(d, "events", "emit", "pipeline_tick_started", "pipeline=ship-review", "sprint=sprint-006", "stage=demo_user");
    const user = () => { tick(); return buildReviewPack(d).stories.find((s) => s.id === "S002").user_flow; };
    assert.match(user(), /confirmed by a person/);
    r = cli(d, "story", "retract-proof", "S002", "reason=recorded from a sprint acceptance; nobody looked at the device");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(user(), /confirmed by a person/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a sprint built in place counts its builder runs, and a sprint drafted ahead starts its clock when work starts (4.17.2)", () => {
  const { base, d } = fixture();
  try {
    const ev = (o, hh, mm) => JSON.stringify({ ts: `2026-11-13T${hh}:${String(mm).padStart(2, "0")}:00Z`, ...o });
    writeFileSync(join(d, ".shipyard-events.jsonl"), [
      ev({ type: "next_sprint_queued", sprint: "sprint-006", behind: "sprint-005" }, "09", 0),
      ev({ type: "pipeline_tick_completed", pipeline: "ship-review", sprint: "sprint-005", stage: "demo_user" }, "09", 10),
      ev({ type: "patch_step_created", sprint: "sprint-005", step: "P900", source: "story-review" }, "09", 11),
      ev({ type: "next_sprint_promoted", sprint: "sprint-006" }, "09", 20),
      ev({ type: "pipeline_tick_started", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_dispatch" }, "10", 0),
      ev({ type: "agent_spawned", agent: "builder-P001", step: "P001", wave: "1" }, "10", 1),
      ev({ type: "agent_spawned", agent: "builder-P001", purpose: "Build step P001", via: "hook" }, "10", 1),
      ev({ type: "agent_spawned", agent: "spec-review-S001", step: "", wave: "1" }, "10", 6),
      ev({ type: "task_return_recorded", task: "P001", status: "complete" }, "10", 5),
      ev({ type: "agent_spawned", agent: "builder-P002", step: "P002", wave: "1" }, "10", 7),
      ev({ type: "task_return_recorded", task: "P002", status: "complete" }, "10", 12),
      ev({ type: "story_reviewed", story: "S002", sprint: "sprint-006", verdict: "approve", spec: "PASS", gaps: 0, code: "CLEAN" }, "10", 15),
      ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_gate" }, "10", 20),
    ].join("\n") + "\n");
    assert.match(renderReviewDocument(buildReviewPack(d)), /stays `in-progress` until you accept the sprint/, "said as a fact, so the reviewer does not report it as a tooling bug");
    const j = JSON.parse(cli(d, "review-pack", "--json").stdout);
    assert.equal(j.effort.builder_dispatches, 2, "two builders were spawned for a step; the reviewer and the hook's echo are not builder runs");
    assert.equal(j.effort.span_minutes, 20, "the clock runs 10:00 to 10:20, not from 09:00 when the sprint was queued behind sprint-005");
    assert.equal(j.outcome.steps_added ?? j.quality.patch_steps, 0, "the previous sprint's fix step is not counted in this one");
    assert.match(cli(d, "patch-budget").stdout, /0 used/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("the review lists the sprint's planned quality gates and will not be shown until each has a result (4.0)", () => {
  const { base, d } = fixture();
  try {
    writeFileSync(join(d, "sprints/current/QUALITY-GATE.md"), "---\nsprint: sprint-006\n---\n\n## Standing Gates\n\nNone configured.\n\n## Sprint-Specific Gates\n\n| # | Gate | Source | verification_type | Command |\n|---|---|---|---|---|\n| 1 | Full suite green | all | probe | `make test` |\n| 2 | Owner looks at the HUD on the device | S001 | manual | human-only |\n");
    const pack = buildReviewPack(d);
    assert.deepEqual(pack.quality_gates.map((g) => [g.n, g.type, g.section]), [["1", "probe", "Sprint-Specific Gates"], ["2", "manual", "Sprint-Specific Gates"]]);
    const doc = renderReviewDocument(pack);
    assert.match(doc, /Quality gates planned for this sprint:/);
    assert.match(doc, /\| 1 \| Full suite green \| a command \| `make test` \|/);
    assert.match(doc, /\| 2 \| Owner looks at the HUD on the device \| a person \|/);
    const partly = doc.replace(/<!-- FILL: before and after[^>]*? -->/, "Before and after written.");
    assert.ok(checkReviewDocument(partly).some((x) => /section 3 .*for each quality gate above/.test(x)), "the gates' results are a marker the reviewer must fill");
    // a sprint with no gate file says nothing about gates
    rmSync(join(d, "sprints/current/QUALITY-GATE.md"));
    assert.doesNotMatch(renderReviewDocument(buildReviewPack(d)), /Quality gates planned/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("the review shows how long build and test runs took, and says when no affected-tests command is set (4.0)", () => {
  const { base, d } = fixture();
  try {
    const ev = (o, mm) => JSON.stringify({ ts: `2026-11-13T10:${String(mm).padStart(2, "0")}:00Z`, ...o });
    writeFileSync(join(d, ".shipyard-events.jsonl"), [
      ev({ type: "pipeline_tick_started", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_dispatch" }, 0),
      ev({ type: "agent_spawned", agent: "builder-P001", step: "P001", wave: "1" }, 1),
      ev({ type: "task_return_recorded", task: "P001", status: "complete" }, 9),
      ev({ type: "command_run", name: "wave1-build-run-1", exit: 0, seconds: 30, command: "make" }, 10),
      ev({ type: "command_run", name: "wave1-tests-run-1", exit: 2, seconds: 420, command: "make -k test" }, 17),
      ev({ type: "command_run", name: "wave1-tests-run-2", exit: 0, seconds: 510, command: "make -k test" }, 26),
      ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_gate" }, 30),
    ].join("\n") + "\n");
    const j = JSON.parse(cli(d, "review-pack", "--json").stdout);
    assert.deepEqual({ count: j.effort.command_runs.count, minutes: j.effort.command_runs.minutes, failed: j.effort.command_runs.failed }, { count: 3, minutes: 16, failed: 1 });
    assert.equal(j.effort.command_runs.wall_minutes, 16, "the three runs did not overlap, so clock time equals the sum");
    assert.equal(j.effort.command_runs.longest[0].name, "wave1-tests-run-2");
    const doc = renderReviewDocument(buildReviewPack(d));
    assert.match(doc, /Build and test runs \| 3 runs, a run was going for 16 min \(\d+% of active time\), 1 red; longest: wave1-tests-run-2 8\.5 min/);
    assert.match(doc, /No affected-tests command is set \(`test_commands\.scoped`\), so every wave ran the whole suite/);
    // with a scoped command the hint is gone
    writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\ntest_commands:\n  scoped: \"make test-changed\"\n---\n");
    assert.doesNotMatch(renderReviewDocument(buildReviewPack(d)), /No affected-tests command/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("build and test time is clock time: runs that overlap are not counted twice (4.0)", () => {
  const { base, d } = fixture();
  try {
    const ev = (o, mm, ss = 0) => JSON.stringify({ ts: `2026-11-13T10:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}Z`, ...o });
    writeFileSync(join(d, ".shipyard-events.jsonl"), [
      ev({ type: "pipeline_tick_started", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_dispatch" }, 0),
      ev({ type: "agent_spawned", agent: "builder-P001", step: "P001", wave: "1" }, 1),
      ev({ type: "command_run", name: "P001-probe", exit: 0, seconds: 300, command: "make a" }, 10),
      ev({ type: "command_run", name: "P002-probe", exit: 0, seconds: 300, command: "make b" }, 10),
      ev({ type: "task_return_recorded", task: "P001", status: "complete" }, 11),
      ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_gate" }, 20),
    ].join("\n") + "\n");
    const j = JSON.parse(cli(d, "review-pack", "--json").stdout);
    assert.equal(j.effort.command_runs.minutes, 10);
    assert.equal(j.effort.command_runs.wall_minutes, 5);
    assert.match(renderReviewDocument(buildReviewPack(d)), /2 runs, a run was going for 5 min \(\d+% of active time\); 10 run-minutes in all, because builders run side by side/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// 4.1: section 9 lists the shortcuts added since the sprint's start and each
// builder's "not checked" line; section 6 gives every number one basis word.
test("the review lists the sprint's new shortcuts and what builders did not check, and every number carries its basis", () => {
  const { base, d } = fixture();
  const repo = join(base, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  try {
    // no recorded start: said, not guessed
    let doc = renderReviewDocument(buildReviewPack(d));
    assert.match(doc, /- not counted: the sprint has no recorded start/);
    assert.match(doc, /- no builder return is recorded for this sprint/);

    g("init", "-q", "-b", "main");
    writeFileSync(join(repo, "src/cart.ts"), "export const a = 1; // shortcut: an old one, when never\n");
    g("add", "-A"); g("commit", "-q", "-m", "before the sprint");
    const start = g("rev-parse", "HEAD");
    writeFileSync(join(repo, "src/cart.ts"), "export const a = 1; // shortcut: an old one, when never\nexport const b = new Map(); // shortcut: cart kept in memory, when a second process writes carts\n# shortcut: no retry\n");
    g("add", "-A"); g("commit", "-q", "-m", "in the sprint");
    writeFileSync(join(d, ".project-root"), repo + "\n");
    const sprint = join(d, "sprints/current/SPRINT.md");
    writeFileSync(sprint, readFileSync(sprint, "utf8").replace("capacity: 24\n", `capacity: 24\nbase_sha: ${start}\n`));
    const ev = (o, mm) => JSON.stringify({ ts: `2026-11-13T10:${String(mm).padStart(2, "0")}:30Z`, ...o });
    writeFileSync(join(d, ".shipyard-events.jsonl"), readFileSync(join(d, ".shipyard-events.jsonl"), "utf8") + [
      ev({ type: "task_return_recorded", task: "P001", status: "complete", not_checked: "did not run the device test" }, 3),
      ev({ type: "task_return_recorded", task: "P002", status: "complete", not_checked: "none" }, 4),
      ev({ type: "task_return_recorded", task: "P003", status: "complete" }, 9),
    ].join("\n") + "\n");

    const pack = buildReviewPack(d);
    assert.equal(pack.shortcuts.counted, true);
    assert.deepEqual(pack.shortcuts.rows.map((r) => `${r.file}:${r.line}`), ["src/cart.ts:2", "src/cart.ts:3"], "only lines added since the start");
    assert.deepEqual(pack.not_checked, { steps: [{ step: "P001", text: "did not run the device test" }], silent: 2 });
    doc = renderReviewDocument(pack);
    const s9 = doc.slice(doc.indexOf("## 9. "), doc.indexOf("## 10. "));
    assert.match(s9, /not triaged as findings/);
    assert.match(s9, /- `src\/cart\.ts:2` cart kept in memory; revisit: when a second process writes carts/);
    assert.match(s9, /- `src\/cart\.ts:3` no retry; no revisit point written \(no-trigger\)/);
    assert.doesNotMatch(s9, /an old one/);
    assert.match(s9, /- P001: did not run the device test/);
    assert.match(s9, /- 2 other step\(s\) named nothing they left unchecked/);
    assert.doesNotMatch(s9, /P002|P003/, "silent steps are counted, not listed");

    const s6 = doc.slice(doc.indexOf("## 6. "), doc.indexOf("## 7. "));
    assert.match(s6, /^\| Measure \| Value \| Basis \|$/m);
    const rows = s6.split("\n").filter((l) => l.startsWith("| ") && !/^\| (Measure|---)/.test(l));
    assert.ok(rows.length >= 8, rows.join("\n"));
    for (const r of rows) assert.match(r, /\| (measured|estimated|reported) \|$/, r);
    assert.match(s6, /\| Points per hour \| [^\n]* \| estimated \|/);
    assert.match(s6, /\| Active time \| [^\n]* \| measured \|/);
    assert.match(s6, /\| Retries \| 1 \(1 warm fixes\) \| reported \|/);
    assert.match(s6, /^Basis: measured = .*; estimated = .*; reported = .*$/m);

    // the CLI writes it, and a filled review still passes the check
    let r = cli(d, "review-pack", "--write");
    assert.equal(r.status, 0, r.stderr);
    const path = join(d, "sprints/current/REVIEW-PACK.md");
    assert.match(readFileSync(path, "utf8"), /cart kept in memory/);
    writeFileSync(path, readFileSync(path, "utf8").replace(/<!-- FILL: [^>]*? -->/g, "Written by the reviewer."));
    r = cli(d, "review-pack", "check");
    assert.equal(r.status, 0, r.stderr);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---- review round (4.1): M9, M10, M11, and the security note on shortcuts ----
test("review: none-like not-checked words are counted, points per sprint is estimated, HTML in a shortcut is escaped, and security findings are still triaged", () => {
  const { base, d } = fixture();
  const repo = join(base, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  try {
    g("init", "-q", "-b", "main"); writeFileSync(join(repo, "src/a.ts"), "x\n"); g("add", "-A"); g("commit", "-q", "-m", "a");
    const start = g("rev-parse", "HEAD");
    writeFileSync(join(repo, "src/a.ts"), "x\n// shortcut: keeps <!-- in text, when <b>never</b>\n"); g("add", "-A"); g("commit", "-q", "-m", "b");
    writeFileSync(join(d, ".project-root"), repo + "\n");
    const sprint = join(d, "sprints/current/SPRINT.md");
    writeFileSync(sprint, readFileSync(sprint, "utf8").replace("capacity: 24\n", `capacity: 24\nbase_sha: ${start}\n`));
    writeFileSync(join(d, "memory/metrics.json"), JSON.stringify({ velocity: { recent: [{ sprint: "sprint-005", velocity: 8 }] } }));
    const words = ["none", "None.", "nothing", "n/a", "N/A", "-", "", "did not try a slow network"];
    writeFileSync(join(d, ".shipyard-events.jsonl"), readFileSync(join(d, ".shipyard-events.jsonl"), "utf8") + words.map((w, i) => JSON.stringify({ ts: `2026-11-13T10:0${i}:30Z`, type: "task_return_recorded", task: `P10${i}`, status: "complete", ...(w ? { not_checked: w } : {}) })).join("\n") + "\n");
    const pack = buildReviewPack(d);
    assert.deepEqual(pack.not_checked.steps, [{ step: "P107", text: "did not try a slow network" }]);
    assert.equal(pack.not_checked.silent, 7);
    const doc = renderReviewDocument(pack);
    assert.match(doc, /\| Points per sprint, recent \| [^\n]* \| estimated \|/);
    const s9 = doc.slice(doc.indexOf("## 9. "), doc.indexOf("## 10. "));
    assert.doesNotMatch(s9.replace(/<!-- FILL: [^>]*? -->/g, ""), /<!--|<b>/, "no raw HTML from a shortcut reaches the page");
    assert.match(s9, /keeps &lt;!-- in text; revisit: when &lt;b>never&lt;\/b>/);
    assert.match(s9, /a security or bug finding on the same line is still triaged/);
    assert.match(s9, /start of a line or after code and a space/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
