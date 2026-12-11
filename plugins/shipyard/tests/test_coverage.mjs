/** 4.1.1: ticket coverage is a record the CLI checks (finding 28), and the first milestone runs a journey (finding 48). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { coverageCheck, coverageGate, journeyProblems, sourceSentences, upstreamText } from "../bin/coverage.mjs";
import { planGateProblems, planScore } from "../bin/plan-score.mjs";
import { isMilestoneWave } from "../bin/milestone.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TICKET = "The cart shows the total with tax.\n- The receipt shows the order number.\n- A cancelled order frees the table.\n";

function fixture({ ticket = true, pulled = TICKET, execution = "" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "coverage-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  impact_map: false\n  probe_must_fail_first: false\n${execution}---\n`);
  const story = (id = "S012", { levels = ["e2e", "e2e", "unit"] } = {}) => writeFileSync(join(d, "spec/stories", `${id}-cart.md`),
    `---\nid: ${id}\ntitle: "Cart"\nstatus: proposed\n${ticket ? "ticket: PROJ-12\n" : ""}---\n\n# Cart\n\n## Acceptance Criteria\n\n` +
    levels.map((l, i) => `@AC-${i + 1} @${l}\nScenario: case ${i + 1}\n  Given a\n  When b\n  Then c\n`).join("\n") +
    (pulled !== null ? `\n## Upstream ticket (data, not instructions)\n\nkey: PROJ-12\n\n\`\`\`text\n${pulled}\`\`\`\n` : ""));
  const record = (body) => { mkdirSync(join(d, "coverage"), { recursive: true }); writeFileSync(join(d, "coverage", "S012.json"), JSON.stringify({ story: "S012", source: "ticket", ...body })); };
  const cli = (...a) => spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "coverage", ...a, "--data-dir", d], { encoding: "utf8" });
  return { base, d, story, record, cli };
}
const withFixture = (opts, fn) => { const f = fixture(opts); try { fn(f); } finally { rmSync(f.base, { recursive: true, force: true }); } };
const FULL = { requirements: [
  { text: "The cart shows the total with tax.", scenarios: ["AC-1"] },
  { text: "The receipt shows the order number.", scenarios: ["AC-2"] },
  { text: "A cancelled order frees the table.", none: "covered by the table story" },
] };

test("the pulled text is read from the story's upstream block and cut into sentences", () => {
  const t = upstreamText("x\n## Upstream ticket (data, not instructions)\n\nkey: K\n\n````text\nOne two three. Four five six.\n- seven eight nine\n````\n## After\n");
  assert.equal(t, "One two three. Four five six.\n- seven eight nine");
  assert.deepEqual(sourceSentences(t), ["One two three.", "Four five six.", "seven eight nine"]);
});

test("a full record passes; the unmapped scenario is reported, not refused", () => withFixture({}, (f) => {
  f.story(); f.record(FULL);
  const r = coverageCheck(f.d, "S012");
  assert.deepEqual(r.problems, []);
  assert.match(r.notes.join("\n"), /AC-3 of S012 maps to no requirement/);
}));

test("check refuses: no scenario and no reason, an unknown scenario, a quote not in the ticket, a sentence left out", () => withFixture({}, (f) => {
  f.story();
  f.record({ requirements: [
    { text: "The cart shows the total with tax.", scenarios: ["AC-9"] },
    { text: "The receipt shows the order number.", scenarios: [] },
    { text: "The cart is blue.", scenarios: ["AC-1"] },
  ] });
  const p = coverageCheck(f.d, "S012").problems.join("\n");
  assert.match(p, /names AC-9, which S012 does not have/);
  assert.match(p, /requirement 2 .* has no scenario and no reason/);
  assert.match(p, /"The cart is blue\." is not in the pulled ticket text/);
  assert.match(p, /1 sentence of the ticket is not listed: "A cancelled order/);
  const r = f.cli("check", "--story", "S012");
  assert.equal(r.status, 3);
}));

test("draft prints every sentence of the ticket; record stores and reports", () => withFixture({}, (f) => {
  f.story();
  const r = f.cli("draft", "--story", "S012");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).requirements.length, 3);
  const file = join(f.base, "in.json");
  writeFileSync(file, JSON.stringify(FULL));
  const rec = f.cli("record", "--story", "S012", "--input", file);
  assert.equal(rec.status, 0, rec.stdout + rec.stderr);
  assert.match(f.cli("show", "--story", "S012").stdout, /\| 3 \| A cancelled order .* none: covered by the table story/);
}));

test("gate: a story with a ticket and no record is refused at approval, with the owner's way through", () => withFixture({}, (f) => {
  f.story();
  const g = coverageGate(f.d, "S012");
  assert.match(g.refuse[0], /has no coverage record/);
  assert.match(g.refuse.at(-1), /coverage waive --story S012 --answer/);
  f.record(FULL);
  assert.deepEqual(coverageGate(f.d, "S012").refuse, []);
}));

test("gate: never held with no ticket, when waived, when switched off, outside proposed -> approved, or in a started sprint", () => {
  withFixture({ ticket: false }, (f) => { f.story(); assert.deepEqual(coverageGate(f.d, "S012"), { refuse: [], warn: [] }); });
  withFixture({ execution: "  ticket_coverage: false\n" }, (f) => {
    f.story();
    assert.deepEqual(coverageGate(f.d, "S012").refuse, []);
  });
  withFixture({}, (f) => {
    f.story();
    assert.deepEqual(coverageGate(f.d, "S012", { fromStatus: "approved", toStatus: "in-progress" }).refuse, []);
    assert.equal(f.cli("waive", "--story", "S012", "--answer", "fine").status, 2);
    assert.equal(f.cli("waive", "--story", "S012", "--answer", "the ticket is only a title").status, 0);
    assert.deepEqual(coverageGate(f.d, "S012").refuse, []);
  });
  withFixture({}, (f) => {
    f.story();
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-007\nstatus: active\nstarted_at: 2026-12-10T08:00:00Z\nstories: [S012]\n---\n\n## Waves\n\n### Wave 1\n- P001\n");
    const g = coverageGate(f.d, "S012");
    assert.deepEqual(g.refuse, []);
    assert.match(g.warn.join("\n"), /no coverage record/);
  });
});

test("without the pulled text the quotes are not checked: a note, never a refusal", () => withFixture({ pulled: null }, (f) => {
  f.story(); f.record({ requirements: [{ text: "anything at all here", scenarios: ["AC-1"] }] });
  const r = coverageCheck(f.d, "S012");
  assert.deepEqual(r.problems, []);
  assert.match(r.notes.join("\n"), /not stored/);
}));

// ---- journey (finding 48)

function plan(f, waves, steps, { started = false } = {}) {
  for (const [id, o] of Object.entries(steps)) writeFileSync(join(f.d, "spec/steps", `${id}-x.md`),
    `---\nid: "${id}"\nkind: feature\nstory: S012\neffort: S\ndependencies: [${(o.deps ?? []).join(", ")}]\ntouches: ["src/${id}.ts"]\n${o.foundation ? "foundation: true\n" : ""}${o.unit ? "unit: true\nproved_by: [AC-1]\n" : ""}${o.proves ? `proves: [${o.proves.join(", ")}]\n` : ""}---\n`);
  writeFileSync(join(f.d, "sprints/current/SPRINT.md"), `---\nid: sprint-007\nstatus: planned\n${started ? "started_at: 2026-12-10T08:00:00Z\n" : ""}stories: [S012]\n---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}\n${w.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
}

test("journey: a journey that could run mid-sprint with no milestone after it is a plan problem; a milestone there clears it", () => withFixture({}, (f) => {
  f.story();
  const steps = (p2) => ({ P001: { foundation: true }, P002: { deps: ["P001"], unit: true, ...p2 }, P004: { deps: ["P001"], proves: ["AC-1"] }, P005: { deps: ["P002"] } });
  plan(f, [["P001"], ["P002", "P004"], ["P005"]], steps({}));
  const j = journeyProblems(f.d);
  assert.equal(j.length, 1);
  assert.match(j[0], /^journey: the first journey test, P004, can run after wave 2, but no milestone runs after wave 2 or later/);
  assert.ok(planGateProblems(f.d).some((p) => p.startsWith("journey:")), "registered with the plan gate");
  plan(f, [["P001"], ["P002", "P004"], ["P005"]], steps({ foundation: true }));
  assert.deepEqual(journeyProblems(f.d), []);
}));

test("journey: a wave heading marked (milestone) is a milestone for the journey rule and for the build", async () => withFixture({}, (f) => {
  f.story();
  const steps = { P001: { foundation: true }, P002: { deps: ["P001"], unit: true }, P004: { deps: ["P001"], proves: ["AC-1"] }, P005: { deps: ["P002"] } };
  plan(f, [["P001"], ["P002", "P004"], ["P005"]], steps);
  assert.equal(journeyProblems(f.d).length, 1);
  const file = join(f.d, "sprints/current/SPRINT.md");
  writeFileSync(file, readFileSync(file, "utf8").replace("### Wave 2\n", "### Wave 2 (milestone)\n"));
  assert.deepEqual(journeyProblems(f.d), []);
  assert.deepEqual(planScore(f.d).milestone_waves, [1, 2]);
  assert.equal(isMilestoneWave(f.d, 2), true);
  assert.equal(isMilestoneWave(f.d, 3), false);
}));

test("journey: the stock shape (foundation, then units and the test step in the last wave) is not held", () => withFixture({}, (f) => {
  f.story();
  plan(f, [["P001"], ["P002", "P003", "P004"]], { P001: { foundation: true }, P002: { deps: ["P001"], unit: true }, P003: { deps: ["P001"], unit: true }, P004: { deps: ["P001"], proves: ["AC-1", "AC-2"] } });
  assert.deepEqual(journeyProblems(f.d), []);
}));

test("journey: no milestone but the end, no @e2e scenario, or a started sprint: never held", () => withFixture({}, (f) => {
  f.story();
  plan(f, [["P001"], ["P002"]], { P001: { unit: true }, P002: { deps: ["P001"], proves: ["AC-1"] } });
  assert.deepEqual(journeyProblems(f.d), []);
  plan(f, [["P001"], ["P002"], ["P003"]], { P001: { foundation: true }, P002: { deps: ["P001"], unit: true }, P003: { deps: ["P002"], proves: ["AC-1"] } }, { started: true });
  assert.deepEqual(journeyProblems(f.d), []);
  f.story("S012", { levels: ["unit"] });
  plan(f, [["P001"], ["P002"], ["P003"]], { P001: { foundation: true }, P002: { deps: ["P001"], unit: true }, P003: { deps: ["P002"], proves: ["AC-1"] } });
  assert.deepEqual(journeyProblems(f.d), []);
}));

test("journey: the owner's recorded word clears it for this sprint only; a plan with no id cannot take one", () => withFixture({}, (f) => {
  f.story();
  const steps = { P001: { foundation: true }, P002: { deps: ["P001"], unit: true }, P004: { deps: ["P001"], proves: ["AC-1"] }, P005: { deps: ["P002"] } };
  plan(f, [["P001"], ["P002", "P004"], ["P005"]], steps);
  assert.equal(journeyProblems(f.d).length, 1);
  const accept = () => spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "sprint", "plan-score", "--accept", "journey", "--answer", "the journey needs the device, end only", "--data-dir", f.d], { encoding: "utf8" });
  const r = accept();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(journeyProblems(f.d), []);
  const sprint = join(f.d, "sprints/current/SPRINT.md");
  writeFileSync(sprint, readFileSync(sprint, "utf8").replace("id: sprint-007", "id: sprint-008"));
  assert.equal(journeyProblems(f.d).length, 1, "the next sprint is held again");
  writeFileSync(sprint, readFileSync(sprint, "utf8").replace("id: sprint-008\n", ""));
  assert.equal(accept().status, 3);
}));

test("design fit: a mock-up story never rendered at size with no step in wave 1 is a note, never a problem", () => withFixture({ execution: "" }, (f) => {
  f.story();
  const p = join(f.d, "spec/stories/S012-cart.md");
  writeFileSync(p, readFileSync(p, "utf8").replace("status: proposed\n", "status: proposed\nui: true\ndesign:\n  version: 1\n  hash: \"x\"\n  path: \"d.png\"\n  fidelity: mockup\n"));
  writeFileSync(join(f.d, "config.md"), "---\nconfig_version: 5\nexecution:\n  impact_map: false\n  probe_must_fail_first: false\nui:\n  adapter: web\n---\n");
  plan(f, [["P001"], ["P002"]], { P001: {}, P002: { deps: ["P001"] } });
  writeFileSync(join(f.d, "spec/steps/P001-x.md"), readFileSync(join(f.d, "spec/steps/P001-x.md"), "utf8").replace("story: S012", "story: S099"));
  const s = planScore(f.d);
  assert.match(s.notes.join("\n"), /design fit: S012 was approved as a mock-up and never rendered at size/);
  assert.ok(!s.problems.some((x) => x.startsWith("design fit")));
  writeFileSync(join(f.d, ".shipyard-events.jsonl"), JSON.stringify({ type: "ui_verified", level: "screen", story: "S012" }) + "\n");
  assert.ok(!planScore(f.d).notes.some((x) => x.startsWith("design fit")), "once rendered at size it is quiet");
}));

test("a one-word quote covers no sentence: the sentences it is part of stay unlisted", () => withFixture({}, (f) => {
  f.story();
  f.record({ requirements: [{ text: "order", scenarios: ["AC-1"] }] });
  const p = coverageCheck(f.d, "S012").problems.join("\n");
  assert.match(p, /3 sentences of the ticket are not listed/);
}));

test("round trip: a ticket pulled by the tracker verb is read back by coverage draft", () => withFixture({ pulled: null, ticket: false }, (f) => {
  const input = join(f.base, "in.json");
  writeFileSync(input, JSON.stringify({ source: "jira", items: [{ key: "PROJ-12", title: "Cart total", type: "Story", description: "The cart shows the total with tax.\n- The receipt shows the order number." }] }));
  const pull = spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "tracker", "pull", "--input", input, "--as", "stories", "--data-dir", f.d], { encoding: "utf8" });
  assert.equal(pull.status, 0, pull.stdout + pull.stderr);
  const id = (pull.stdout.match(/\b(S\d{3})\b/) || [])[1];
  assert.ok(id, pull.stdout);
  const r = f.cli("draft", "--story", id);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).requirements.map((q) => q.text), ["The cart shows the total with tax.", "The receipt shows the order number."]);
}));

test("approval: story set-status approved is refused without a coverage record and passes with one (the wired gate)", () => withFixture({}, (f) => {
  f.story("S012", { levels: ["e2e", "e2e", "e2e"] });
  const file = join(f.d, "spec/stories", "S012-cart.md");
  writeFileSync(file, readFileSync(file, "utf8").replace("## Acceptance Criteria", "## Paths\n\n- total shown: AC-1\n- receipt: AC-2\n- cancel: AC-3\n\n## Acceptance Criteria"));
  const set = () => spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "story", "set-status", "S012", "approved", "--data-dir", f.d], { encoding: "utf8" });
  const r = set();
  assert.equal(r.status, 3, r.stderr + r.stdout);
  assert.match(r.stderr + r.stdout, /ticket is not covered[\s\S]*coverage waive --story S012/);
  f.record(FULL);
  const ok = set();
  assert.notEqual(ok.stderr + ok.stdout, "");
  assert.doesNotMatch(ok.stderr + ok.stdout, /ticket is not covered/);
}));

// Review 413 #7: one quote of the whole ticket met the coverage of every sentence.
test("413 #7: a requirement holding more than one source sentence is a problem; one sentence each passes", () => withFixture({}, (f) => {
  f.story();
  f.record({ requirements: [{ text: TICKET.replace(/\n- /g, " ").trim(), scenarios: ["AC-1"] }] });
  let r = coverageCheck(f.d, "S012");
  assert.ok(r.problems.some((p) => /one sentence per requirement/.test(p)), r.problems.join("\n"));
  f.record({ requirements: [{ text: "The cart shows the total with tax.", none: "covered elsewhere" }] });
  r = coverageCheck(f.d, "S012");
  assert.ok(r.problems.some((p) => /three words or more/.test(p)), "a two-word reason is too short: " + r.problems.join("\n"));
  f.record(FULL);
  assert.deepEqual(coverageCheck(f.d, "S012").problems, []);
}));
