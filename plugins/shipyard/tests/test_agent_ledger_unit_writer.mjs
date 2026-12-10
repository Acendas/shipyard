/**
 * 4.1: the spawn hook holds a builder to the agent its step calls for, the
 * way it holds it to the model. A code-only step (milestone says deferred)
 * is the unit writer; any other step and every milestone fix is the full
 * builder. Four spawns: a wave unit, a ladder redispatch of it, a milestone
 * fix, a builder nested under a track coordinator.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { wrongBuilderAgent, wrongBuilderModel, tooManyAgents, record, FULL_BUILDER, UNIT_WRITER } from "../bin/hooks/agent-ledger.mjs";
import { stepVerify } from "../bin/milestone.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

/** A bootstrapped project in a temp folder: milestone mode, P001 a code-only unit, P002 a step that proves itself. */
function project() {
  const root = mkdtempSync(join(tmpdir(), "unitw-"));
  const repo = join(root, "repo"); const data = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(data, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  g("init", "-q", "-b", "main"); writeFileSync(join(repo, "a.txt"), "a\n"); g("add", "-A"); g("commit", "-q", "-m", "init");
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: "S1" };
  delete env.SHIPYARD_DATA; delete env.CLAUDE_PID;
  const run = (args) => { const r = spawnSync("node", [CLI, ...args], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" }; };
  assert.equal(run(["onboarding", "bootstrap"]).code, 0);
  const dataDir = run([]).out.trim();
  const cfg = join(dataDir, "config.md");
  let text = readFileSync(cfg, "utf8").replace(/^execution:\n/m, "execution:\n  verify: milestone\n");
  text = text.replace(/^  light: .*$/m, "  light: haiku").replace(/^  build: .*$/m, "  build: sonnet").replace(/^  think: .*$/m, "  think: opus");
  text = /^test_commands:\n/m.test(text) ? text.replace(/^test_commands:\n/m, "test_commands:\n  unit: \"npm test\"\n") : text.replace(/\n---\n/, "\ntest_commands:\n  unit: \"npm test\"\n---\n");
  writeFileSync(cfg, text);
  for (const sub of ["spec/stories", "spec/steps"]) mkdirSync(join(dataDir, sub), { recursive: true });
  writeFileSync(join(dataDir, "spec/stories/S001-x.md"), "---\nid: S001\ntitle: \"x\"\ntype: feature\nstatus: in-progress\nstory_points: 1\nsteps: []\n---\n");
  const step = (id, extra) => writeFileSync(join(dataDir, "spec/steps", `${id}-x.md`), `---\nid: "${id}"\ntitle: "x"\ntype: step\nkind: feature\nstory: S001\nstatus: approved\neffort: S\ndependencies: []\n${extra}---\n`);
  step("P001", "unit: true\ngives:\n  - \"src/cart.ts#total(items: Item[]): number\"\n");
  step("P002", "acceptance_probe: \"npm test -- cart\"\n");
  assert.equal(run(["init-sprint", "sprint-001"]).code, 0);
  assert.equal(run(["sprint", "set", "stories", "S001"]).code, 0);
  const sp = join(dataDir, "sprints", "current", "SPRINT.md");
  writeFileSync(sp, readFileSync(sp, "utf8").replace(/\n## Waves[\s\S]*$/, "") + "\n## Waves\n\n### Wave 1\n- P001\n- P002\n");
  assert.equal(run(["lock", "acquire", "execution", "--skill", "ship-execute"]).code, 0);
  return { root, repo, dataDir, run, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const spawn = (name, type, extra = {}) => ({ tool_name: "Agent", session_id: "S1", ...extra, tool_input: { name, subagent_type: type, model: "haiku", prompt: "...", ...(extra.tool_input ?? {}) } });

test("the fixture is what the tests say: P001 deferred, P002 proves itself", () => {
  const p = project();
  try {
    assert.equal(stepVerify(p.dataDir, "P001"), "deferred");
    assert.equal(stepVerify(p.dataDir, "P002"), "step");
  } finally { p.cleanup(); }
});

test("a wave unit: the unit writer is allowed, the full builder is refused with the right agent named", () => {
  const p = project();
  try {
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", UNIT_WRITER)), null);
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", "shipyard-unit-writer")), null, "with or without the plugin prefix");
    const w = wrongBuilderAgent(p.dataDir, spawn("builder-P001", FULL_BUILDER));
    assert.ok(w, "a code-only unit spawned as the full builder is refused");
    assert.equal(w.expected, UNIT_WRITER);
    assert.doesNotMatch(w.reason, /\n/, "the line the person sees is one line");
    assert.match(w.context, /subagent_type: "shipyard:shipyard-unit-writer"/);
    // a step that proves itself takes the full builder, and the unit writer is refused for it
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P002", FULL_BUILDER)), null);
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P002", UNIT_WRITER))?.expected, FULL_BUILDER);
  } finally { p.cleanup(); }
});

test("a ladder redispatch of a unit keeps the unit writer, and the model check covers it", () => {
  const p = project();
  try {
    assert.equal(p.run(["events", "emit", "dispatch_attempt", "pipeline=ship-execute", "sprint=sprint-001", "subject=P001"]).code, 0);
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", UNIT_WRITER, { tool_input: { model: "sonnet" } })), null);
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", FULL_BUILDER, { tool_input: { model: "sonnet" } }))?.expected, UNIT_WRITER, "one rung up changes the model, never the agent");
    const m = wrongBuilderModel(p.dataDir, spawn("builder-P001", UNIT_WRITER, { tool_input: { model: "haiku" } }));
    assert.ok(m, "the model check applies to the unit writer too");
    assert.equal(m.expected, "sonnet");
    assert.equal(wrongBuilderModel(p.dataDir, spawn("builder-P001", UNIT_WRITER, { tool_input: { model: "sonnet" } })), null);
  } finally { p.cleanup(); }
});

test("a milestone fix is always the full builder, even on a step the plan calls deferred", () => {
  const p = project();
  try {
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("fix-S001-P001", FULL_BUILDER)), null);
    const w = wrongBuilderAgent(p.dataDir, spawn("fix-S001-P001", UNIT_WRITER));
    assert.equal(w?.expected, FULL_BUILDER);
    assert.match(w.context, /milestone fix/);
  } finally { p.cleanup(); }
});

test("a builder nested under a track coordinator is held to the same rule; other agents' spawns are not", () => {
  const p = project();
  try {
    const nested = (name, type) => spawn(name, type, { session_id: "TRACK-1", agent_id: "a9", agent_type: "shipyard:shipyard-track-coordinator" });
    assert.equal(wrongBuilderAgent(p.dataDir, nested("builder-P001", FULL_BUILDER))?.expected, UNIT_WRITER);
    assert.equal(wrongBuilderAgent(p.dataDir, nested("builder-P001", UNIT_WRITER)), null);
    assert.equal(wrongBuilderAgent(p.dataDir, nested("builder-P002", UNIT_WRITER))?.expected, FULL_BUILDER);
    // another session that is not a track coordinator is not the build's business
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", FULL_BUILDER, { session_id: "OTHER" })), null);
    // with no execution lock, nothing is held
    assert.equal(p.run(["lock", "release", "execution", "--force"]).code, 0);
    assert.equal(wrongBuilderAgent(p.dataDir, nested("builder-P001", FULL_BUILDER)), null);
  } finally { p.cleanup(); }
});

test("never denies on what it cannot read, nor outside its scope", () => {
  const p = project();
  try {
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P999", UNIT_WRITER)), null, "no step file: allowed");
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P999", FULL_BUILDER)), null);
    assert.equal(wrongBuilderAgent(join(p.root, "missing"), spawn("builder-P001", FULL_BUILDER)), null, "no data folder: allowed");
    assert.equal(wrongBuilderAgent(null, spawn("builder-P001", FULL_BUILDER)), null);
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("review-P001", FULL_BUILDER)), null, "not a builder-/fix- name");
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", "shipyard:shipyard-spec-reviewer")), null, "not a builder agent");
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("helper", FULL_BUILDER)), null);
    // a broken step file reads as "proves itself": the full builder is always allowed
    writeFileSync(join(p.dataDir, "spec/steps/P001-x.md"), "no frontmatter at all\n");
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", FULL_BUILDER)), null);
  } finally { p.cleanup(); }
});

test("through the runner: one calm line, the steps unseen, an event, and nothing recorded as spawned", () => {
  const p = project();
  try {
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "agent-ledger"], { cwd: p.repo, input: JSON.stringify(spawn("builder-P001", FULL_BUILDER)), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.dataDir } });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny");
    assert.match(out.permissionDecisionReason, /^Shipyard: builder-P001 must be started as shipyard-unit-writer, not shipyard-disciplined-builder\.$/);
    assert.match(out.additionalContext, /Spawn builder-P001 again with subagent_type: "shipyard:shipyard-unit-writer"/);
    const ev = readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8");
    assert.match(ev, /"builder_agent_refused"[^\n]*"step":"P001"[^\n]*"expected":"shipyard:shipyard-unit-writer"/);
    assert.doesNotMatch(ev, /"agent_spawned"[^\n]*builder-P001/);
    // the right agent passes and is recorded
    const ok = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "agent-ledger"], { cwd: p.repo, input: JSON.stringify(spawn("builder-P001", UNIT_WRITER)), encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.dataDir } });
    assert.equal(ok.stdout, "");
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"agent_spawned"[^\n]*builder-P001/);
  } finally { p.cleanup(); }
});

test("a project that is not in milestone mode never refuses either builder", () => {
  const p = project();
  try {
    const cfg = join(p.dataDir, "config.md");
    writeFileSync(cfg, readFileSync(cfg, "utf8").replace(/^  verify: milestone$/m, "  verify: step"));
    assert.equal(stepVerify(p.dataDir, "P001"), "step");
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", UNIT_WRITER)), null, "the unit writer is not refused there (task-return refuses it later)");
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("builder-P001", FULL_BUILDER)), null);
    assert.equal(wrongBuilderAgent(p.dataDir, spawn("fix-S001-P001", UNIT_WRITER)), null);
  } finally { p.cleanup(); }
});

test("a nested spawn gets the agent and model checks; the count and the ledger stay with the lock holder", () => {
  const p = project();
  try {
    const nested = (name, type, model) => spawn(name, type, { session_id: "TRACK-9", agent_id: "a9", agent_type: "shipyard:shipyard-track-coordinator", tool_input: { model } });
    assert.equal(wrongBuilderAgent(p.dataDir, nested("builder-P001", FULL_BUILDER, "haiku"))?.expected, UNIT_WRITER);
    assert.equal(wrongBuilderModel(p.dataDir, nested("builder-P001", UNIT_WRITER, "opus"))?.expected, "haiku", "the model check reaches a nested builder");
    assert.equal(wrongBuilderModel(p.dataDir, nested("builder-P001", UNIT_WRITER, "haiku")), null);
    assert.equal(record(p.dataDir, nested("builder-P001", UNIT_WRITER, "haiku")), null, "no ledger row that nobody could close");
    assert.equal(p.run(["config", "set-max-agents", "1", "--data-dir", p.dataDir]).code, 0);
    assert.equal(tooManyAgents(p.dataDir, nested("builder-P002", FULL_BUILDER, "haiku")), null);
    // a spawn from any other agent type in another session is outside, for all four
    const other = (name, type) => spawn(name, type, { session_id: "OTHER", agent_id: "b1", agent_type: "shipyard:shipyard-spec-reviewer" });
    assert.equal(wrongBuilderModel(p.dataDir, other("builder-P001", UNIT_WRITER)), null);
    assert.equal(tooManyAgents(p.dataDir, other("builder-P002", FULL_BUILDER)), null);
    assert.equal(record(p.dataDir, other("helper-x", FULL_BUILDER)), null);
  } finally { p.cleanup(); }
});
