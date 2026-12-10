/**
 * builder-foreground, 4.1.0 rules:
 *   Rule A: a builder in a code-only sprint does not run the build or the tests.
 *   Rule B: no push and no pull request inside a Shipyard command without the person's go.
 *
 * Run via:  node --test tests/test_builder_hook_modes.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILDER_DEFERRED, BUILDER_FOREGROUND, PUSH_HELD, PUSH_HELD_HOW, PUSH_ONLY_CUT_HOW, decide, decideDeferred, deliverMode, outboundKind, pushesOnlyCut, runsHeavy,
} from "../bin/hooks/builder-foreground.mjs";
import { heavySignatures } from "../bin/build-gate.mjs";
import { EVENTS_LOG_NAME } from "../bin/_hook_lib.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RUNNER = join(__dirname, "..", "bin", "hook-runner.mjs");
const PUSH = ["git", "push"].join(" ");
const PR = ["gh", "pr", "create"].join(" ");

function withData(fn, { stage = "wave_2_waiting", config = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "builder-modes-")));
  try {
    mkdirSync(join(dir, "sprints", "current"), { recursive: true });
    if (config) writeFileSync(join(dir, "config.md"), "---\ntest_commands:\n  unit: \"npm test\"\nbuild_commands:\n  main: \"./gradlew assemble\"\n---\n");
    if (stage) writeFileSync(join(dir, "sprints", "current", "EXECUTE-CURSOR.md"), `---\npipeline: ship-execute\nsprint: sprint-001\nstage: ${stage}\nstatus: in_progress\n---\nbody\n`);
    return fn(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const lock = (dir, session = "s1") => writeFileSync(join(dir, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: session }));
const deliver = (dir, body) => writeFileSync(join(dir, "deliver.json"), typeof body === "string" ? body : JSON.stringify(body));
/** What `deliver cut` leaves: the sprint id and the branches it made. */
const cutRecord = (dir, branches = ["story/proj-1", "story/s014"]) => {
  writeFileSync(join(dir, "sprints", "current", "SPRINT.md"), "---\nid: sprint-001\n---\n");
  mkdirSync(join(dir, "deliver"), { recursive: true });
  writeFileSync(join(dir, "deliver", "sprint-001.json"), JSON.stringify({ sprint: "sprint-001", units: [], cut_branches: branches }));
};
const builder = (command, extra = {}) => ({ tool_name: "Bash", agent_type: "shipyard:shipyard-disciplined-builder", agent_id: "a1", session_id: "s1", tool_input: { command, ...extra } });
const main = (command) => ({ tool_name: "Bash", session_id: "s1", tool_input: { command } });
const yes = { fullyDeferred: () => true };
const no = { fullyDeferred: () => false };
const throws = { fullyDeferred: () => { throw new Error("plan unreadable"); } };

// ─── Rule A ────────────────────────────────────────────────────────────────

test("rule A: a builder's test run in a fully deferred sprint at a build stage is refused", () => withData((dir) => {
  const v = decide(builder("npm test"), dir, yes);
  assert.equal(v.event, "builder_build_refused_deferred");
  assert.equal(v.reason, BUILDER_DEFERRED);
}));

test("rule A: the shipyard-logcap wrapped form is refused too", () => withData((dir) => {
  const v = decide(builder("shipyard-logcap run unit --wait 8m -- npm test"), dir, yes);
  assert.equal(v?.event, "builder_build_refused_deferred");
}));

test("rule A: every build stage key counts", () => {
  for (const stage of ["wave_1_dispatch", "wave_3_waiting", "wave_2_recovery", "wave_2_redispatch_iter_1"]) {
    withData((dir) => assert.equal(decide(builder("./gradlew assemble"), dir, yes)?.event, "builder_build_refused_deferred", stage), { stage });
  }
});

test("rule A: a sprint that is not fully deferred falls to the gate rule", () => withData((dir) => {
  const v = decide(builder("npm test"), dir, no);
  assert.equal(v?.event, "builder_ungated_build_refused");
}));

test("rule A: outside a build stage it does not fire", () => withData((dir) => {
  const v = decide(builder("shipyard-logcap run unit -- npm test"), dir, yes);
  assert.equal(v, null);
}, { stage: "wave_2_boundary" }));

test("rule A: a read failure allows (milestone throws, no cursor, garbled cursor)", () => {
  withData((dir) => assert.equal(decideDeferred(builder("npm test"), dir, heavySignatures(["npm test"]), throws), null));
  withData((dir) => assert.equal(decideDeferred(builder("npm test"), dir, heavySignatures(["npm test"]), yes), null), { stage: null });
  withData((dir) => {
    writeFileSync(join(dir, "sprints", "current", "EXECUTE-CURSOR.md"), "not a cursor");
    assert.equal(decideDeferred(builder("npm test"), dir, heavySignatures(["npm test"]), yes), null);
  });
});

test("rule A: a command that is not the build or test tool is allowed", () => withData((dir) => {
  assert.equal(decide(builder("git status && ls src"), dir, yes), null);
  assert.equal(decide(builder("echo \"npm test later\""), dir, yes), null);
}));

test("rule A: only builders, and it comes before the background rule", () => withData((dir) => {
  assert.equal(decide(main("npm test"), dir, yes), null);
  assert.equal(decide(builder("npm test", { run_in_background: true }), dir, yes)?.event, "builder_build_refused_deferred");
  assert.equal(decide(builder("ls", { run_in_background: true }), dir, yes)?.reason, BUILDER_FOREGROUND);
}));

test("rule A: applies even when the build gate is turned off", () => withData((dir) => {
  writeFileSync(join(dir, "config.md"), "---\nexecution:\n  build_gate: false\ntest_commands:\n  unit: \"npm test\"\n---\n");
  assert.equal(decide(builder("npm test"), dir, yes)?.event, "builder_build_refused_deferred");
  assert.equal(decide(builder("npm test"), dir, no), null);
}));

test("runsHeavy: logcap with nothing heavy after -- is not heavy", () => {
  const sigs = heavySignatures(["npm test"]);
  assert.equal(runsHeavy("shipyard-logcap run lint -- eslint src", sigs), false);
  assert.equal(runsHeavy("cd app && npm test", sigs), true);
});

// ─── Rule B ────────────────────────────────────────────────────────────────

test("outboundKind: judged by what runs, not by quoted text", () => {
  const cases = [
    [PUSH, "push"], ["git -C sub push origin HEAD", "push"], ["a && " + PUSH, "push"], [`bash -c "${PUSH}"`, "push"],
    ["env X=1 " + PUSH, "push"], [PR + " --fill", "pr"], ["glab mr create", "pr"], ["az repos pr create --title x", "pr"],
    [`echo "${PUSH}"`, null], [`git commit -m "then ${PUSH}"`, null], ["git stash push", null], ["gh pr list", null],
    [`cat > notes.md <<'EOF'\n${PUSH}\nEOF`, null],
  ];
  for (const [cmd, want] of cases) assert.equal(outboundKind(cmd), want, cmd);
});

test("rule B: a push with a lock and no deliver.json is refused, with steps unseen", () => withData((dir) => {
  lock(dir);
  const v = decide(main(PUSH), dir);
  assert.equal(v.event, "push_refused");
  assert.equal(v.reason, PUSH_HELD);
  assert.ok(v.context.length > 0);
}));

test("rule B: a builder's push is refused too", () => withData((dir) => {
  lock(dir);
  assert.equal(decide(builder(PUSH), dir, no)?.event, "push_refused");
}));

test("rule B: mode off refuses; mode pr allows a pull request and a push of a cut branch, nothing else", () => withData((dir) => {
  lock(dir);
  cutRecord(dir);
  deliver(dir, { mode: "off" });
  assert.equal(decide(main(PR), dir)?.event, "push_refused");
  assert.equal(decide(main(`${PUSH} origin story/proj-1`), dir)?.context, PUSH_HELD_HOW);
  deliver(dir, { mode: "pr", answer: "open them", at: "2026-12-09" });
  assert.equal(decide(main(`${PUSH} origin story/proj-1`), dir), null);
  assert.equal(decide(main(PR), dir), null);
  const main_ = decide(main(`${PUSH} --force origin main`), dir);
  assert.equal(main_?.reason, PUSH_HELD, "the same calm line");
  assert.equal(main_?.context, PUSH_ONLY_CUT_HOW, "and its own steps: not 'ask for pr mode'");
}));

test("rule B: mode branches lets a cut branch out but no pull request", () => withData((dir) => {
  lock(dir);
  cutRecord(dir);
  deliver(dir, { mode: "branches" });
  assert.equal(decide(main(`${PUSH} -u origin story/s014`), dir), null);
  assert.equal(decide(main(`${PUSH} origin feature/x`), dir)?.event, "push_refused");
  assert.equal(decide(main(PR), dir)?.event, "push_refused");
}));

test("rule B: every push in the line is checked; tags, deletions and wide pushes are not story branches", () => withData((dir) => {
  lock(dir);
  cutRecord(dir);
  deliver(dir, { mode: "pr" });
  for (const cmd of [
    `${PUSH} origin story/s014 && ${PUSH} origin main`, `bash -c "${PUSH} origin main"`, `${PUSH} origin --all`, `${PUSH} --mirror origin`,
    `${PUSH} origin --tags`, `${PUSH} origin --delete story/s014`, `${PUSH} origin :story/s014`, `${PUSH} origin main:story/s014`,
    `${PUSH} origin story/s014:main`, `git -C elsewhere push origin story/s014`, `${PUSH} -o ci.skip origin main`, "git subtree push --prefix=x origin story/s014",
    `${PUSH} origin HEAD:story/s014`, `${PUSH} origin story/s014:story/proj-1`, `echo story/s014 | xargs ${PUSH} origin`,
    `${PUSH} --force origin story/s014`, `${PUSH} -f origin story/s014`, `${PUSH} -uf origin story/s014`, `${PUSH} origin +story/s014`,
  ]) assert.equal(decide(main(cmd), dir)?.event, "push_refused", cmd);
  for (const cmd of [`${PUSH} origin story/s014 story/proj-1`, `${PUSH} --force-with-lease origin story/s014 story/proj-1`, `${PUSH} --force-with-lease=story/s014 --force-if-includes origin story/s014`, `${PUSH} -u origin story/s014`, `${PUSH} origin refs/heads/story/s014:refs/heads/story/s014`, `${PUSH} -o ci.skip origin story/s014`]) {
    assert.equal(decide(main(cmd), dir), null, cmd);
  }
}));

test("pushesOnlyCut: a bare push is judged by the checked-out branch; a change of folder first is refused", () => {
  const cut = new Set(["story/s014"]);
  assert.equal(pushesOnlyCut([], cut, { currentBranch: () => "story/s014" }), true);
  assert.equal(pushesOnlyCut(["origin"], cut, { currentBranch: () => "story/s014" }), true);
  assert.equal(pushesOnlyCut([], cut, { currentBranch: () => "main" }), false);
  assert.equal(pushesOnlyCut([], cut, { currentBranch: () => null }), false, "git could not say: refused");
  assert.equal(pushesOnlyCut([], cut, { changesDir: true, currentBranch: () => "story/s014" }), false);
  assert.equal(pushesOnlyCut(["origin", "story/s014"], new Set()), false, "no record of a cut: nothing may go out");
});

test("rule B: a dry run is not a push, even while delivery is off", () => withData((dir) => {
  lock(dir);
  assert.equal(decide(main(`${PUSH} --dry-run origin main`), dir), null);
  assert.equal(decide(main(`${PUSH} -n origin main`), dir), null);
}));

test("outboundKind: gh pr new, glab mr new, launchers with options, fish, eval and nested shells", () => {
  const cases = [
    ["gh pr new --fill", "pr"], ["glab mr new", "pr"], ["sudo -u me " + PUSH, "push"], ["nice -n 5 " + PUSH, "push"],
    ["xargs -n 1 " + PUSH, "push"], ["timeout 60 " + PUSH, "push"], [`fish -c "${PUSH}"`, "push"], [`eval "${PUSH}"`, "push"],
    [`bash -c "bash -c '${PUSH}'"`, "push"], ["git subtree push --prefix=x origin b", "push"], [`${PUSH} --dry-run`, null],
  ];
  for (const [cmd, want] of cases) assert.equal(outboundKind(cmd), want, cmd);
});

test("rule B: a lock file that exists but does not parse counts as held", () => withData((dir) => {
  writeFileSync(join(dir, ".active-execution.json"), "{ not json");
  assert.equal(decide(main(PUSH), dir)?.event, "push_refused");
}));

test("rule B: a broken deliver.json counts as off", () => withData((dir) => {
  lock(dir);
  deliver(dir, "{ mode: pr");
  assert.equal(deliverMode(dir), "off");
  assert.equal(decide(main(PUSH), dir)?.event, "push_refused");
  deliver(dir, { mode: "yes please" });
  assert.equal(decide(main(PUSH), dir)?.event, "push_refused");
}));

test("rule B: no lock, another session's lock, or no data folder allows", () => withData((dir) => {
  assert.equal(decide(main(PUSH), dir), null);
  lock(dir, "someone-else");
  assert.equal(decide(main(PUSH), dir), null);
  assert.equal(decide(main(PUSH), null), null);
}));

test("rule B: a quoted push in an echo is not refused", () => withData((dir) => {
  lock(dir);
  assert.equal(decide(main(`echo "${PUSH}"`), dir), null);
}));

// ─── Through the runner ────────────────────────────────────────────────────

function runHook(input, dataDir) {
  const env = { ...process.env, SHIPYARD_DATA: dataDir };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync("node", [RUNNER, "builder-foreground"], { input: JSON.stringify(input), encoding: "utf8", env, timeout: 10000 });
  return { stdout: r.stdout || "", code: r.status ?? -1 };
}

test("runner: a multi-line push in the main session reaches the hook and is refused", () => withData((dir) => {
  lock(dir);
  const r = runHook(main(`git add -A\n${PUSH} origin feature/cart`), dir);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(out.hookSpecificOutput.permissionDecisionReason, PUSH_HELD);
  assert.ok(out.hookSpecificOutput.additionalContext);
  assert.match(readFileSync(join(dir, EVENTS_LOG_NAME), "utf8"), /push_refused/);
}));

test("runner: an ordinary main-session command exits early with nothing", () => withData((dir) => {
  lock(dir);
  const r = runHook(main("ls src"), dir);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
}));

// ─── The unit writer (4.1) is a builder for every rule here ─────────────────
const unitWriter = (command, extra = {}) => ({ ...builder(command, extra), agent_type: "shipyard:shipyard-unit-writer" });

test("unit writer: rule A, the foreground rule and the push rule hold for it as for the full builder", () => withData((dir) => {
  assert.equal(decide(unitWriter("npm test"), dir, yes)?.event, "builder_build_refused_deferred");
  assert.equal(decide(unitWriter("ls", { run_in_background: true }), dir, no)?.reason, BUILDER_FOREGROUND);
  assert.equal(decide({ ...unitWriter("ls", { run_in_background: true }), agent_type: "shipyard-unit-writer" }, dir, no)?.reason, BUILDER_FOREGROUND, "with or without the plugin prefix");
  assert.equal(decide(unitWriter("ls src"), dir, no), null, "an ordinary command is allowed");
  lock(dir);
  assert.equal(decide(unitWriter(PUSH), dir, no)?.event, "push_refused");
}));

test("runner: a unit writer's background command passes the prefilter and is refused", () => withData((dir) => {
  const r = runHook(unitWriter("ls src", { run_in_background: true }), dir);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(out.hookSpecificOutput.permissionDecisionReason, BUILDER_FOREGROUND);
}));

test("unit writer: never runs the build or tests, whatever the sprint mix; the full builder keeps the fully-deferred rule", () => withData((dir) => {
  // a mixed sprint (one step proves itself), the gate on, test_commands.unit = npm test
  assert.equal(decide(unitWriter("npm test"), dir, no)?.event, "builder_build_refused_deferred");
  assert.equal(decide(unitWriter("shipyard-logcap run t --wait 8m -- npm test"), dir, no)?.event, "builder_build_refused_deferred", "not even through the gate");
  assert.equal(decide(unitWriter("./gradlew assemble"), dir, no)?.reason, BUILDER_DEFERRED);
  assert.equal(decide(builder("shipyard-logcap run t --wait 8m -- npm test"), dir, no), null, "the full builder in a mixed sprint runs its gated command");
  assert.equal(decide(unitWriter("node --check src/cart.js"), dir, no), null, "a one-file syntax check is allowed");
}));

test("unit writer: refused with the build gate turned off too, and outside a build stage", () => withData((dir) => {
  writeFileSync(join(dir, "config.md"), "---\nexecution:\n  build_gate: false\ntest_commands:\n  unit: \"npm test\"\n---\n");
  assert.equal(decide(unitWriter("npm test"), dir, no)?.event, "builder_build_refused_deferred");
  assert.equal(decide(builder("npm test"), dir, no), null, "the full builder with the gate off is unchanged");
}, { stage: "wave_3_boundary" }));
