/**
 * A proof names exactly what ran (review 412 #1 and #2).
 *
 * #1: `shipyard-logcap run --as <text>` was free text, so `--as "<the test
 * tier>" -- true` recorded a green proof of a tier that never ran, and every
 * later `--reuse` skipped it. And with no `--as`, a plain argv was keyed by
 * its joined text and split on `&&`: the argv `true "&&" npm test` ran `true`
 * and recorded `npm test` as proven.
 *
 * #2: on Windows a test tier with shell syntax runs through cmd.exe, which
 * reads quotes differently, so its filter could match nothing and pass. It is
 * refused there as before 4.1.1. Tested by passing the platform to `plan`; no
 * Windows machine was used.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin");

function project() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "proof-honesty-")));
  const repo = join(base, "repo"), pd = join(base, "pd"), tools = join(base, "tools");
  for (const p of [repo, pd, tools, join(repo, "src")]) mkdirSync(p, { recursive: true });
  // A test tool outside the repository that counts its runs.
  const unitFile = join(tools, "unit.mjs");
  writeFileSync(unitFile, `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(join(tools, "unit.count"))}, 'x'); console.log('ok 1');\n`);
  const unit = `node ${unitFile}`;
  writeFileSync(join(repo, "src", "cart.ts"), "export const total = 2;\n");
  const git = (...a) => spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" });
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "init");
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, TMPDIR: join(base, "tmp"), SHIPYARD_LOGCAP_SESSION: "ph" };
  for (const k of ["SHIPYARD_DATA", "CLAUDE_PLUGIN_ROOT", "SHIPYARD_LOGCAP_MAX_SIZE", "SHIPYARD_LOGCAP_MAX_FILES"]) delete env[k];
  mkdirSync(env.TMPDIR, { recursive: true });
  const d = spawnSync("node", ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  mkdirSync(join(d, "sprints/current"), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n  build_gate: false\ntest_commands:\n  unit: "${unit}"\n---\n`);
  writeFileSync(join(d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: active\nstories: []\n---\n");
  const logcap = (...a) => { const r = spawnSync("node", [join(BIN, "shipyard-logcap.mjs"), "run", ...a], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") }; };
  const events = (type) => (existsSync(join(d, ".shipyard-events.jsonl")) ? readFileSync(join(d, ".shipyard-events.jsonl"), "utf8") : "")
    .split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !type || e.type === type);
  const count = () => { try { return readFileSync(join(tools, "unit.count"), "utf8").length; } catch { return 0; } };
  return { repo, d, unit, logcap, events, count, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("a forged --as is refused with exit 2 and records nothing; the failing command is then really run", async () => {
  const { commandKey } = await import("../bin/verify-ledger.mjs");
  const p = project();
  try {
    let r = p.logcap("forged", "--as", "node -e process.exit(1)", "--", "true");
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /--as/);
    assert.match(r.out, /leave --as out|same command/i, "the refusal says the way through");
    assert.equal(p.events("verification_recorded").length, 0, "no proof");
    assert.equal(p.events("command_run").length, 0, "no run recorded");
    r = p.logcap("real", "--reuse", "--", "node", "-e", "process.exit(1)");
    assert.equal(r.code, 1, "not PROVEN: it ran and failed");
    assert.doesNotMatch(r.out, /PROVEN/);
    assert.ok(!p.events("verification_recorded").some((e) => e.key === commandKey("node -e process.exit(1)")));
  } finally { p.cleanup(); }
});

test("--as naming the command that runs is accepted, as `milestone run` passes it", async () => {
  const { commandKey } = await import("../bin/verify-ledger.mjs");
  const p = project();
  const tier = `cd src && ${p.unit}`;
  try {
    const r = p.logcap("tier", "--as", tier, "--", "sh", "-c", tier);
    assert.equal(r.code, 0, r.out);
    assert.ok(p.events("verification_recorded").some((e) => e.key === commandKey(tier)), "proven under the tier's text");
  } finally { p.cleanup(); }
});

test("a plain argv holding the word && is never split into parts, and is not keyed as the chain's text", async () => {
  const { commandKey } = await import("../bin/verify-ledger.mjs");
  const p = project();
  try {
    // The reviewer's probe: runs `true` with arguments; nothing proves `npm test`.
    let r = p.logcap("a", "--", "true", "&&", "npm test");
    assert.equal(r.code, 0, r.out);
    const keys = () => p.events("verification_recorded").map((e) => e.key);
    assert.ok(!keys().includes(commandKey("npm test")), "npm test never ran");
    assert.ok(!keys().includes(commandKey("true && npm test")), "the argv is not the shell chain of that text");
    // The same with a real tier: `true` with two odd arguments must not prove the unit tier or a chain ending in it.
    const chain = `true && ${p.unit}`;
    r = p.logcap("b", "--", ...chain.split(" "));
    assert.equal(r.code, 0, r.out);
    assert.equal(p.count(), 0, "the unit tool did not run");
    assert.ok(!keys().includes(commandKey(p.unit)), "the unit tier is not proven");
    assert.ok(!keys().includes(commandKey(chain)), "the chain's text is not proven");
    const run = p.events("command_run").find((e) => e.name === "b");
    assert.equal(run.command, `true '&&' ${p.unit}`, "the run is named by what ran, quoted as sh reads it");
  } finally { p.cleanup(); }
});

test("a real shell chain still proves each part (4.0 behaviour kept)", async () => {
  const { commandKey } = await import("../bin/verify-ledger.mjs");
  const p = project();
  try {
    // `true` is a stop word since review 413 #1; a real build part is used.
    const r = p.logcap("c", "--", "sh", "-c", `node -e 0 && ${p.unit}`);
    assert.equal(r.code, 0, r.out);
    assert.equal(p.count(), 1);
    assert.ok(p.events("verification_recorded").some((e) => e.key === commandKey(p.unit)), "the unit part is proven: it ran inside the chain");
  } finally { p.cleanup(); }
});

test("windows: a test tier with shell syntax is refused (exit 3, the way through named); other platforms run it", async () => {
  const { plan } = await import("../bin/milestone-run.mjs");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "proof-win-")));
  try {
    writeFileSync(join(base, "config.md"), `---\nconfig_version: 5\nbuild_commands:\n  full: "make && make check"\ntest_commands:\n  unit: "cd src && npm test -- --grep 'Cart'"\n---\n`);
    const o = { sprintEnd: true, only: null, failedOnly: false };
    assert.throws(() => plan(base, o, "win32"), (e) => {
      assert.equal(e.code ?? e.exitCode, 3);
      assert.match(e.message, /test_commands\.unit/);
      assert.match(e.message, /cmd\.exe/);
      assert.match(e.message, /script the project owns/);
      assert.match(e.message, /shipyard-data config set test-commands-unit/);
      return true;
    });
    const steps = plan(base, o, "darwin").steps;
    assert.ok(steps.some((s) => s.kind === "tests" && s.command.startsWith("cd src")), "elsewhere the tier runs through sh");
    // A build chain still runs on Windows (only test tiers are refused there).
    writeFileSync(join(base, "config.md"), `---\nconfig_version: 5\nbuild_commands:\n  full: "make && make check"\ntest_commands:\n  unit: "npm test"\n---\n`);
    assert.ok(plan(base, o, "win32").steps.length >= 2);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// Review 413 #1: a later part of a shell chain runs only if no earlier part
// ended or rewired the shell. `exit 0 && <tier>` exits 0 and never runs the tier.
test("413 #1: `sh -c \"exit 0 && <tier>\"` proves nothing for the tier, and --reuse then runs it", async () => {
  const { commandKey } = await import("../bin/verify-ledger.mjs");
  const p = project();
  try {
    let r = p.logcap("x", "--", "sh", "-c", `exit 0 && ${p.unit}`);
    assert.equal(r.code, 0, r.out);
    assert.equal(p.count(), 0, "the unit tool did not run");
    assert.ok(!p.events("verification_recorded").some((e) => e.key === commandKey(p.unit)), "the tier is not proven");
    r = p.logcap("y", "--reuse", "--", ...p.unit.split(" "));
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /PROVEN/);
    assert.equal(p.count(), 1, "the unit tool really ran");
  } finally { p.cleanup(); }
});

test("413 #1: a chain with a builtin, an assignment or shell syntax credits no part", async () => {
  const { chainParts } = await import("../bin/verify-ledger.mjs");
  for (const s of [
    "exit 0 && npm test", "exec true && npm test", "return 0 && npm test", "kill $$ && npm test",
    "trap x EXIT && npm test", "alias npm=true && npm test", "set -e && npm test", "source x && npm test",
    ". ./x && npm test", "eval x && npm test", "export PATH=/x && npm test", "unset PATH && npm test",
    "cd src && npm test", ": && npm test", "true && npm test", "false && npm test", "command npm test && make",
    "builtin cd x && npm test", "hash -r && npm test", "ulimit -n 1 && npm test", "umask 0 && npm test",
    "wait && npm test", "test -f x && npm test", "[ -f x ] && npm test", "pushd x && npm test",
    "PATH=/x npm test && make", "make && PATH=/x npm test", "make & npm test && make check",
    "(make) && npm test", "{ make; } && npm test", "make && npm test `x`", "make && npm test $(x)",
    "make # && npm test", "make \\\n && npm test", "make\nexit 0 && npm test", "function f && npm test",
    "make > log && npm test", "make || true && npm test",
    'e"x"it 0 && npm test', "e'x'it 0 && npm test", "$X 0 && npm test", "${X} 0 && npm test", "make && $T",
  ]) assert.deepEqual(chainParts(s), [], s);
  assert.deepEqual(chainParts("make && npm test -- --grep 'Cart'"), ["make", "npm test -- --grep 'Cart'"], "quotes inside a part are plain");
});

test("413 #1: `exec true && <tier>` and `PATH=/x <tier>` prove nothing; a real `build && test` proves both", async () => {
  const { commandKey } = await import("../bin/verify-ledger.mjs");
  const p = project();
  try {
    const keys = () => p.events("verification_recorded").map((e) => e.key);
    let r = p.logcap("e", "--", "sh", "-c", `exec true && ${p.unit}`);
    assert.equal(r.code, 0, r.out);
    assert.ok(!keys().includes(commandKey(p.unit)));
    r = p.logcap("p", "--", "sh", "-c", `PATH=/nowhere:$PATH true && true`);
    assert.ok(!keys().includes(commandKey("true")));
    r = p.logcap("b", "--", "sh", "-c", `node -e 0 && ${p.unit}`);
    assert.equal(r.code, 0, r.out);
    assert.equal(p.count(), 1);
    assert.ok(keys().includes(commandKey(p.unit)), "the test part is proven");
    assert.ok(keys().includes(commandKey("node -e 0")), "the build part is proven");
  } finally { p.cleanup(); }
});
