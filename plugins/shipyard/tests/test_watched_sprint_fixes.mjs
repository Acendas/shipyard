/**
 * Fixes from three watched runs (after 4.1.2): the whole suite is proven by its
 * tiers, a fix proven by a test file changes that file, a builder never removes
 * a folder through a bare variable, and the build's wake-ups end together and
 * end with the build.
 *
 * Run: node --test tests/test_watched_sprint_fixes.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FULL_SUITE_KEY, checkVerification, disproveByCommand, evaluateFreshness, fullSuiteFreshness, recordVerification } from "../bin/verify-ledger.mjs";
import { BUILDER_RM, BUILDER_RM_HOW, decide, removesByVariable } from "../bin/hooks/builder-foreground.mjs";
import { probeFiles } from "../bin/fix-step.mjs";
import { main as wake, buildRunning } from "../bin/wake.mjs";
import { fixture as fixFixture } from "./fixG_fixture.mjs";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
function ledgerFixture(config = "") {
  const root = mkdtempSync(join(tmpdir(), "suite-tiers-"));
  const repo = join(root, "repo"), dataDir = join(root, "data");
  mkdirSync(repo, { recursive: true }); mkdirSync(join(dataDir, "sprints", "current"), { recursive: true });
  git(["init", "-q"], repo); git(["config", "commit.gpgsign", "false"], repo);
  writeFileSync(join(repo, "a.txt"), "one\n");
  const commit = (msg) => { git(["add", "-A"], repo); git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", msg], repo); };
  commit("init");
  writeFileSync(join(dataDir, ".project-root"), repo + "\n");
  if (config) writeFileSync(join(dataDir, "config.md"), `---\n${config}---\n`);
  const capturePath = join(root, "capture.log"); writeFileSync(capturePath, "PASS\n");
  return { root, repo, dataDir, capturePath, commit, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("the whole suite is proven when every configured tier passed on this code, whatever name the runs were recorded under", () => {
  const f = ledgerFixture('test_commands:\n  unit: "make -k test"\n  e2e: "make e2e"\n');
  try {
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, false, "nothing recorded");
    recordVerification(f.dataDir, { key: "sprint-full-tests", command: "make -k test", exitCode: 0, capturePath: f.capturePath });
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, false, "one tier of two is not the suite");
    assert.equal(checkVerification(f.dataDir, { key: FULL_SUITE_KEY, command: "make -k test && make e2e" }).code, 3);
    recordVerification(f.dataDir, { key: "journeys", command: "make e2e", exitCode: 0, capturePath: f.capturePath });
    const r = fullSuiteFreshness(f.dataDir);
    assert.equal(r.fresh, true); assert.equal(r.via, "tiers"); assert.deepEqual(r.tiers, ["unit", "e2e"]);
    const chk = checkVerification(f.dataDir, { key: FULL_SUITE_KEY, command: "make -k test && make e2e" });
    assert.equal(chk.code, 0, chk.message); assert.match(chk.message, /every configured test tier passed on this code: unit, e2e/);
    writeFileSync(join(f.repo, "a.txt"), "two\n"); f.commit("change");
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, false, "new code, no proof");
  } finally { f.cleanup(); }
});

test("a named proof of another command stays stale in verify check; a later red and a sub-folder proof never stand for the suite", () => {
  const f = ledgerFixture('test_commands:\n  unit: "npm test"\n  e2e: "npm run e2e"\n');
  try {
    // the suite's own name holds a proof of one tier's command: the check still compares the command
    recordVerification(f.dataDir, { key: FULL_SUITE_KEY, command: "npm test", exitCode: 0, capturePath: f.capturePath });
    const chk = checkVerification(f.dataDir, { key: FULL_SUITE_KEY, command: "npm test && npm run e2e" });
    assert.equal(chk.code, 3, chk.message); assert.match(chk.message, /STALE/);
  } finally { f.cleanup(); }
  const g = ledgerFixture('test_commands:\n  unit: "npm test"\n');
  try {
    recordVerification(g.dataDir, { key: "wave_1_tests", command: "npm test", exitCode: 0, capturePath: g.capturePath });
    assert.equal(fullSuiteFreshness(g.dataDir).via, "tiers");
    recordVerification(g.dataDir, { key: FULL_SUITE_KEY, command: "npm test", exitCode: 1, capturePath: g.capturePath });
    assert.equal(fullSuiteFreshness(g.dataDir).fresh, false, "the suite's last recorded result on this code is red");
  } finally { g.cleanup(); }
  const h = ledgerFixture('test_commands:\n  unit: "npm test"\n');
  try {
    recordVerification(h.dataDir, { key: "wave_1_tests", command: "npm test", exitCode: 0, capturePath: h.capturePath });
    recordVerification(h.dataDir, { key: "test_commands.unit", command: "npm test", exitCode: 1, capturePath: h.capturePath });
    assert.equal(fullSuiteFreshness(h.dataDir).fresh, false, "a later red under the tier's own name");
  } finally { h.cleanup(); }
  // read from the same sub-folder (a kept `cd sub`): the ledger's other entries say the project is wider
  const k = ledgerFixture('test_commands:\n  unit: "npm test"\n');
  const was = process.cwd();
  try {
    mkdirSync(join(k.repo, "sub")); writeFileSync(join(k.repo, "sub", "x.txt"), "x\n"); k.commit("sub");
    recordVerification(k.dataDir, { key: "wave_1_build", command: "npm run build", exitCode: 0, capturePath: k.capturePath, projectDir: k.repo });
    process.chdir(join(k.repo, "sub"));
    assert.equal(recordVerification(k.dataDir, { key: "in-sub", command: "npm test", exitCode: 0, capturePath: k.capturePath }).ok, true);
    writeFileSync(join(k.repo, "a.txt"), "changed outside sub\n"); k.commit("outside");
    assert.equal(fullSuiteFreshness(k.dataDir).fresh, false, "taken from inside the project: covers only that part");
  } finally { process.chdir(was); k.cleanup(); }
  // a project that IS a sub-folder (a monorepo): every entry has its scope, and its tiers stand for its suite
  const mono = ledgerFixture('test_commands:\n  unit: "npm test"\n');
  try {
    mkdirSync(join(mono.repo, "app")); writeFileSync(join(mono.repo, "app", "x.txt"), "x\n"); mono.commit("app");
    process.chdir(join(mono.repo, "app"));
    recordVerification(mono.dataDir, { key: "wave_1_build", command: "npm run build", exitCode: 0, capturePath: mono.capturePath });
    recordVerification(mono.dataDir, { key: "wave_1_tests", command: "npm test", exitCode: 0, capturePath: mono.capturePath });
    assert.equal(fullSuiteFreshness(mono.dataDir).via, "tiers");
  } finally { process.chdir(was); mono.cleanup(); }
  const s = ledgerFixture('test_commands:\n  unit: "npm test"\n');
  try {
    mkdirSync(join(s.repo, "sub")); writeFileSync(join(s.repo, "sub", "x.txt"), "x\n"); s.commit("sub");
    const rec = recordVerification(s.dataDir, { key: "in-sub", command: "npm test", exitCode: 0, capturePath: s.capturePath, projectDir: join(s.repo, "sub") });
    assert.equal(rec.ok, true, rec.message);
    writeFileSync(join(s.repo, "a.txt"), "changed outside sub\n"); s.commit("outside");
    assert.equal(fullSuiteFreshness(s.dataDir).fresh, false, "a proof of a sub-folder is not the suite of the project");
  } finally { s.cleanup(); }
});

test("a red run of a command takes back its green proof, under every name it was recorded", () => {
  const f = ledgerFixture('test_commands:\n  unit: "npm test"\n');
  const was = process.cwd();
  try {
    recordVerification(f.dataDir, { key: "elsewhere", command: "npm test", exitCode: 0, capturePath: f.capturePath });
    assert.equal(disproveByCommand(f.dataDir, { command: "npm test", capturePath: f.capturePath, exitCode: 1 }), 0, "a run in another checkout (a builder's worktree) says nothing about this code");
    process.chdir(f.repo);
    assert.equal(disproveByCommand(f.dataDir, { command: "npm run e2e", capturePath: f.capturePath, exitCode: 1 }), 0, "nothing green on record for that command: nothing written");
    recordVerification(f.dataDir, { key: "wave_1_tests", command: "npm test", exitCode: 0, capturePath: f.capturePath });
    recordVerification(f.dataDir, { key: "other", command: "npm run lint", exitCode: 0, capturePath: f.capturePath });
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, true);
    assert.equal(disproveByCommand(f.dataDir, { command: "npm test", capturePath: f.capturePath, exitCode: 0 }), 0, "a green run takes nothing back");
    assert.ok(disproveByCommand(f.dataDir, { command: "npm test", capturePath: f.capturePath, exitCode: 1 }) >= 1);
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, false, "the suite's last result on this code is red");
    assert.equal(checkVerification(f.dataDir, { key: "test_commands.unit", command: "npm test" }).code, 3);
    assert.equal(evaluateFreshness(f.dataDir, { key: "other" }).fresh, true, "another command's proof is untouched");
    recordVerification(f.dataDir, { key: "again", command: "npm test", exitCode: 0, capturePath: f.capturePath });
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, true, "green again");
  } finally { process.chdir(was); f.cleanup(); }
});

test("logcap as it runs: green then red on the same code leaves the suite unproven", () => {
  const BIN = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "logcap-red-")));
  try {
    const repo = join(base, "repo"), pd = join(base, "pd"), tools = join(base, "tools");
    for (const p of [repo, pd, tools, join(base, "tmp")]) mkdirSync(p, { recursive: true });
    const unitFile = join(tools, "unit.mjs");
    writeFileSync(unitFile, `import { existsSync } from 'node:fs'; process.exit(existsSync(${JSON.stringify(join(tools, "RED"))}) ? 1 : 0);\n`);
    const unit = `node ${unitFile}`;
    writeFileSync(join(repo, "a.txt"), "one\n");
    const g = (...a) => execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-q", "-m", "init");
    const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "t" };
    for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES"]) delete env[k];
    const d = spawnSync("node", ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
    mkdirSync(join(d, "sprints", "current"), { recursive: true });
    writeFileSync(join(d, ".project-root"), repo + "\n");
    writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  build_gate: false\ntest_commands:\n  unit: "${unit}"\n---\n`);
    writeFileSync(join(d, "sprints", "current", "SPRINT.md"), "---\nid: sprint-001\nstatus: active\nstories: []\n---\n");
    const logcap = (name) => spawnSync("node", [join(BIN, "shipyard-logcap.mjs"), "run", name, "--", ...unit.split(" ")], { cwd: repo, env, encoding: "utf8" }).status;
    const fresh = () => spawnSync("node", ["-e", `import(${JSON.stringify(join(BIN, "verify-ledger.mjs"))}).then(m=>console.log(JSON.stringify(m.fullSuiteFreshness(${JSON.stringify(d)}).fresh)))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
    assert.equal(logcap("wave1"), 0); assert.equal(fresh(), "true", "the tier passed on this code");
    writeFileSync(join(tools, "RED"), "");
    assert.equal(logcap("full"), 1); assert.equal(fresh(), "false", "its last run on this code is red");
    rmSync(join(tools, "RED"));
    assert.equal(logcap("again"), 0); assert.equal(fresh(), "true");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("with no test tier configured nothing stands in for the suite's own proof, and a red tier never does", () => {
  const f = ledgerFixture();
  try {
    recordVerification(f.dataDir, { key: "anything", command: "true", exitCode: 0, capturePath: f.capturePath });
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, false);
    recordVerification(f.dataDir, { key: FULL_SUITE_KEY, command: "make test", exitCode: 0, capturePath: f.capturePath });
    assert.equal(fullSuiteFreshness(f.dataDir).fresh, true, "the named proof still counts");
  } finally { f.cleanup(); }
  const g = ledgerFixture('test_commands:\n  unit: "make -k test"\n');
  try {
    recordVerification(g.dataDir, { key: "test_commands.unit", command: "make -k test", exitCode: 1, capturePath: g.capturePath });
    assert.equal(fullSuiteFreshness(g.dataDir).fresh, false);
  } finally { g.cleanup(); }
});

test("a builder's recursive rm through a bare variable is refused with the way to write it; a guarded or written-out path passes", () => {
  for (const c of ["for m in x y; do rm -rf $S/$m; mkdir -p $S/$m; done", 'rm -rf "$TMP/work"', 'sh -c "rm -r $D"', "cd x && rm -fr build/$n", "rm --recursive $OUT",
    "rm -rf $(cat f)/x", "for d in a b; do env rm -rf $d; done", "if x; then nice rm -rf $X; fi", "bash <<EOF\nrm -rf $OUT/x\nEOF", "sh -s <<'END'\ncd w\nrm -rf $T\nEND", "rm -rf -- $X", "rm -rf `cat f`/x", "if rm -rf $X; then echo gone; fi", "while rm -rf $X; do :; done", 'eval "rm -rf $X"', "OUT=1 rm -r $OUT"]) assert.equal(removesByVariable(c), true, c);
  for (const c of ['rm -rf "${S:?}"/"${m:?}"', "rm -rf /tmp/abc/work", "rm $F", 'echo "rm -rf $X"', 'git commit -m "rm -rf $X gone"', "rm -f $F.tmp", "",
    'rm -rf dist > "$LOG" 2>&1', "rm -rf build 2>$ERR", "rm -rf build # clear $OUT first",
    "rm -rf -- -dashdir", "cat <<EOF > notes.txt\nrm -rf $X is refused\nEOF", "bash <<EOF\nrm -rf build\nEOF", "find . -name __pycache__ | xargs rm -rf", "git ls-files -o | xargs rm -rf --", "rm -rf node_modules dist", "rm -rf -- build", "find . -name x -exec rm -rf {} +", "git rm -r --cached dir"]) assert.equal(removesByVariable(c), false, c);
  const builder = { tool_name: "Bash", agent_type: "shipyard:shipyard-disciplined-builder", tool_input: { command: "rm -rf $S/x" } };
  const v = decide(builder);
  assert.equal(v.reason, BUILDER_RM); assert.equal(v.context, BUILDER_RM_HOW); assert.equal(v.event, "builder_rm_by_variable_refused");
  assert.doesNotMatch(BUILDER_RM, /\$|rm |Bash/, "the line the person sees names no tool and no step");
  assert.equal(decide({ ...builder, agent_type: undefined }), null, "only a builder: the person's own session is not judged");
  assert.equal(decide({ ...builder, tool_input: { command: "rm -rf /tmp/scratch/x" } }), null);
});

test("two fixes of one wave that are proven by the same test file are named, and only a test file counts", () => {
  const f = fixFixture();
  try {
    mkdirSync(join(f.repo, "tests"), { recursive: true }); writeFileSync(join(f.repo, "tests", "a.test.js"), "// tests\n");
    assert.deepEqual(probeFiles(f.d, "node --test tests/a.test.js"), ["tests/a.test.js"]);
    assert.deepEqual(probeFiles(f.d, "npm test -- --grep 'a b' && node tests/nope.test.js; ls tests ../x.js $F.js"), [], "a tool, a flag, a folder, a missing file, a path outside");
    // only a test file is something the fix changes: a config, a script, a grep target and a redirect target are not
    mkdirSync(join(f.repo, "scripts"), { recursive: true }); mkdirSync(join(f.repo, "src"), { recursive: true });
    for (const [n, c] of [["vitest.config.ts", "x"], ["scripts/test.sh", "x"], ["package.json", "{}"], ["README.md", "x"], ["src/c.ts", "x"]]) writeFileSync(join(f.repo, n), c);
    assert.deepEqual(probeFiles(f.d, "npx vitest run -c vitest.config.ts tests/a.test.js"), ["tests/a.test.js"]);
    assert.deepEqual(probeFiles(f.d, "sh scripts/test.sh"), []);
    assert.deepEqual(probeFiles(f.d, "grep -q 'refused' src/c.ts"), []);
    assert.deepEqual(probeFiles(f.d, "jq -e .scripts.test package.json && npm test"), []);
    assert.deepEqual(probeFiles(f.d, "node --test tests/a.test.js > README.md"), ["tests/a.test.js"]);
    assert.deepEqual(probeFiles(f.d, "node --test tests/a.test.js >tests/a.test.js"), ["tests/a.test.js"]);
    assert.deepEqual(probeFiles(f.d, "cd app && node --test tests/a.test.js"), [], "another folder's files");
    assert.deepEqual(probeFiles(f.d, "pushd app && node --test tests/a.test.js"), []);
    assert.deepEqual(probeFiles(f.d, "npm --prefix app test -- tests/a.test.js"), []);
    mkdirSync(join(f.repo, "tests", "fixtures"), { recursive: true });
    for (const n of ["tests/run.sh", "tests/expected.txt", "tests/fixtures/in.json"]) writeFileSync(join(f.repo, n), "x");
    assert.deepEqual(probeFiles(f.d, "bash tests/run.sh"), []);
    assert.deepEqual(probeFiles(f.d, "diff tests/expected.txt out.txt; cat tests/fixtures/in.json | node tests/a.test.js"), ["tests/a.test.js"]);
    assert.deepEqual(probeFiles(f.d, "grep -q refused tests/a.test.js"), [], "read, not changed");
    const add = (title, touches) => f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", title, "--from", "review", "--touches", touches, "--probe", "node --test tests/a.test.js", "--json");
    let r = add("assert the log", "src/a.ts"); assert.equal(r.status, 0, r.stderr);
    const one = JSON.parse(r.stdout).steps[0];
    r = add("assert the log, tester's wording", "src/b.ts"); assert.equal(r.status, 0, r.stderr);
    const two = JSON.parse(r.stdout).steps[0];
    assert.ok(!one.cross_story && !two.cross_story);
    // one call, two fixes proven by the same test file: placed as before (each fix of a round carries the story's probe), and said
    const input = join(f.base, "two.json");
    writeFileSync(input, JSON.stringify({ fixes: [
      { story: "S001", title: "assert the refusal", from: "review", touches: ["src/c.ts"], probe: "node --test tests/a.test.js", effort: "S" },
      { story: "S001", title: "assert the refusal, said by the tester", from: "review", touches: ["src/d.ts"], probe: "node --test tests/a.test.js", effort: "S" },
    ] }));
    r = f.cli("sprint", "fix-step", "add", "--input", input, "--dry-run", "--json");
    assert.equal(r.status, 0, r.stderr);
    const dry = JSON.parse(r.stdout);
    assert.equal(dry.steps[0].wave, dry.steps[1].wave, "not placed apart");
    assert.ok(dry.notes.some((n) => /2 fixes of wave \d+ are proven by tests\/a\.test\.js\. .* findings that say the same thing belong in one fix/.test(n)), JSON.stringify(dry.notes));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("the build's wake-ups end together, and one started while the build ran ends with it", async () => {
  const base = mkdtempSync(join(tmpdir(), "wake-join-"));
  const d = join(base, "data"); mkdirSync(join(d, "sprints", "current"), { recursive: true });
  const cursor = (status, terminal = false) => writeFileSync(join(d, "sprints", "current", "EXECUTE-CURSOR.md"), `---\npipeline: ship-execute\nstage: wave_2_waiting\nstatus: ${status}\nterminal: ${terminal}\n---\n`);
  try {
    let clock = 0; const slept = []; let text = "";
    const io = { sleep: async (ms) => { slept.push(ms); clock += ms; }, now: () => clock, out: (s) => { text += s; }, old: () => "" };
    // no build: one sleep, and an older timer that ends sooner is joined
    writeFileSync(join(d, ".wake.json"), JSON.stringify({ pid: 999999, end: 120000 }));
    await wake(d, [], { ...io, alive: () => true });
    assert.deepEqual(slept, [120000], "ends when the running one ends");
    assert.match(text, /^WAKE after 2 min/, "the time really waited");
    assert.ok(existsSync(join(d, ".wake.json")), "the other timer's record is left alone");
    assert.equal(buildRunning(d), null, "no cursor: not known, which ends no timer");
    // a shorter timer ends sooner and alone, and leaves the long one on record for the next
    clock = 0; slept.length = 0; text = "";
    await wake(d, ["--minutes", "1"], { ...io, alive: () => true });
    assert.deepEqual(slept, [60000]); assert.equal(JSON.parse(readFileSync(join(d, ".wake.json"), "utf8")).pid, 999999);
    // the recorded timer is gone: our own time, our own record, removed at the end
    clock = 0; slept.length = 0; text = "";
    await wake(d, [], { ...io, alive: () => false });
    assert.deepEqual(slept, [600000]); assert.equal(existsSync(join(d, ".wake.json")), false);
    // started while the build runs: it looks every 15 s and ends once the build is over
    cursor("in_progress"); assert.equal(buildRunning(d), true);
    clock = 0; slept.length = 0; text = "";
    await wake(d, [], { ...io, alive: () => false, sleep: async (ms) => { slept.push(ms); clock += ms; if (slept.length === 3) cursor("complete", true); } });
    assert.deepEqual(slept, [15000, 15000, 15000]);
    assert.match(text, /^NOTHING TO WAIT FOR: the build this wake-up was started for has ended or is paused\. Do nothing for it/);
    assert.doesNotMatch(text, /WAKE after/);
    assert.equal(buildRunning(d), false);
    // a cursor that cannot be read for a moment (a rename on Windows) ends nothing
    cursor("in_progress"); clock = 0; slept.length = 0; text = ""; let reads = 0;
    await wake(d, ["--minutes", "1"], { ...io, alive: () => false, building: () => (reads++ === 0 ? true : null) });
    assert.equal(slept.reduce((a, b) => a + b, 0), 60000); assert.match(text, /^WAKE after 1 min/);
    cursor("complete", true);
    // started after the build ended (a review's wait): the whole time, as before
    clock = 0; slept.length = 0; text = "";
    await wake(d, ["--minutes", "5"], { ...io, alive: () => false });
    assert.deepEqual(slept, [300000]); assert.match(text, /^WAKE after 5 min/);
    // a build that runs to the end of the timer still gets the plain wake-up
    cursor("in_progress"); clock = 0; slept.length = 0; text = "";
    await wake(d, ["--minutes", "1"], { ...io, alive: () => false });
    assert.equal(slept.reduce((a, b) => a + b, 0), 60000); assert.match(text, /^WAKE after 1 min/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
