// Tests for bin/hooks/builder-tdd-order.mjs: the builder's test-first order coach.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const H = await import(join(ROOT, "bin", "hooks", "builder-tdd-order.mjs"));

test("file classes: tests, sources and everything else", () => {
  for (const p of ["tests/a.py", "pkg/tests/test_x.py", "testing/helpers.py", "src/test/java/FooTest.java", "web/__tests__/a.js", "a/b.test.ts", "x_test.go", "conftest.py", "spec/models/user_spec.rb", "tests/roots/site/conf.py"]) {
    assert.equal(H.fileClass(p), "test", p);
  }
  for (const p of ["pkg/mod.py", "lib/x.js", "src/main.c", "cmd/run.go", "app/models/user.rb"]) assert.equal(H.fileClass(p), "source", p);
  for (const p of ["README.md", "docs/index.rst", "setup.cfg", ".shipyard/x.py", ".claude/worktrees/a/pkg/mod.py", "src/lib.rs"]) assert.equal(H.fileClass(p), null, p);
});

test("summary lines: failing and passing runs of several runners", () => {
  const t = (s) => H.testSummaries(s);
  assert.deepEqual(t("==== 1 failed, 2 passed in 0.12s ===="), { fail: true, pass: false });
  assert.deepEqual(t("1 failed, 115 deselected in 0.14 seconds"), { fail: true, pass: false });
  assert.deepEqual(t("\x1b[32m10 passed\x1b[0m\x1b[32m in 0.01s\x1b[0m"), { fail: false, pass: true });
  assert.deepEqual(t("Ran 1 test in 0.002s\n\nFAILED (failures=1)"), { fail: true, pass: false });
  assert.deepEqual(t("Ran 4 tests in 0.1s\n\nOK"), { fail: false, pass: true });
  assert.deepEqual(t("FAILED (failures=1)\nDestroying test database"), { fail: false, pass: false }, "no Ran line: cut by tail");
  assert.deepEqual(t("====== tests finished: 0 passed, 1 exceptions, in 0.02 seconds ======"), { fail: true, pass: false });
  assert.deepEqual(t("tests finished: 47 passed, 2 expected to fail, in 1.94 seconds"), { fail: false, pass: true });
  assert.deepEqual(t("Tests:       1 failed, 3 passed, 4 total"), { fail: true, pass: false });
  assert.deepEqual(t("ok  \texample.com/pkg\t0.012s"), { fail: false, pass: true });
  assert.deepEqual(t("test result: FAILED. 1 passed; 1 failed"), { fail: true, pass: false });
  assert.deepEqual(t("no tests ran in 0.01s"), { fail: false, pass: false });
  assert.deepEqual(t("    12\t=== 3 passed in 1.2s ==="), { fail: false, pass: true }, "a log read with line numbers");
});

// Drive the record with synthetic working-tree snapshots.
function sim() {
  const st = H.freshState("/r", "h0");
  let snap = {}; let head = "h0"; let v = 0; let first = true;
  const step = ({ tool = "Bash", command = "", file = null, write = [], reset = [], commit = false, out = "" }) => {
    const next = { ...snap };
    for (const p of write) next[p] = `v${++v}`;
    for (const p of reset) delete next[p];
    if (commit) { for (const p of Object.keys(next)) delete next[p]; head = `h${++v}`; }
    snap = next;
    const info = H.recordCall(st, { tool, command, filePath: file ? `/r/${file}` : null, cwd: "/r", output: out, snapNow: { ...snap }, headNow: head, firstCall: first });
    first = false;
    return H.verdict(st, info, { command });
  };
  return { st, step };
}

test("source before test: an order nudge naming the file, and taking the change out clears it", () => {
  const { step } = sim();
  assert.equal(step({ command: "git branch --show-current" }), null);
  const v = step({ tool: "Edit", file: "pkg/mod.py", write: ["pkg/mod.py"] });
  assert.equal(v.kind, "order");
  assert.match(v.message, /Take it back out of pkg\/mod\.py/);
  assert.equal(step({ command: "git checkout -- pkg/mod.py", reset: ["pkg/mod.py"] }), null);
  assert.equal(step({ tool: "Write", file: "pkg/tests/test_mod.py", write: ["pkg/tests/test_mod.py"] }), null);
  assert.equal(step({ command: "shipyard-logcap run r -- pytest", out: "1 failed in 0.1s" }), null);
  assert.equal(step({ tool: "Edit", file: "pkg/mod.py", write: ["pkg/mod.py"] }), null);
  assert.equal(step({ command: "shipyard-logcap run g -- pytest", out: "1 passed in 0.1s" }), null);
  assert.equal(step({ command: "git commit -m x", commit: true }), null);
});

test("test and fix in one call is out of order; a test then a fix with no red run gets a red nudge", () => {
  const a = sim();
  a.step({ command: "git status" });
  assert.equal(a.step({ command: "python - <<'EOF'\nfor p in ('tests/test_a.py', 'pkg/a.py'):\n    open(p, 'a').write('x')\nEOF", write: ["tests/test_a.py", "pkg/a.py"] }).kind, "order");
  const b = sim();
  b.step({ command: "git status" });
  assert.equal(b.step({ tool: "Edit", file: "tests/test_a.py", write: ["tests/test_a.py"] }), null);
  const v = b.step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] });
  assert.equal(v.kind, "red");
});

test("a commit with no passing run since the last source change gets a green nudge; a tidy-up after a green run does not nag", () => {
  const a = sim();
  a.step({ command: "git status" });
  a.step({ tool: "Edit", file: "tests/test_a.py", write: ["tests/test_a.py"] });
  a.step({ command: "pytest", out: "1 failed in 0.1s" });
  a.step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] });
  assert.equal(a.step({ command: "git commit -am x", commit: true }).kind, "green");
  const b = sim();
  b.step({ command: "pytest", out: "5 passed in 0.3s" });
  assert.equal(b.step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] }), null);
});

test("a second message waits until the builder acted on the first; two of a kind at most", () => {
  const { st, step } = sim();
  step({ command: "git status" });
  assert.equal(step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] }).kind, "order");
  // Sent in the same message as the first edit: it finishes before the builder reads the nudge.
  assert.equal(step({ tool: "Edit", file: "pkg/b.py", write: ["pkg/b.py"] }), null);
  assert.equal(st.nudges.order, 1);
  // An undo acts on the nudge, so a source edit after it is told again.
  step({ command: "git checkout -- pkg/a.py pkg/b.py", reset: ["pkg/a.py", "pkg/b.py"] });
  assert.equal(step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] }).kind, "order");
  step({ command: "git checkout -- pkg/a.py", reset: ["pkg/a.py"] });
  assert.equal(step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] }), null, "two of a kind at most");
  assert.equal(st.nudges.order, 2);
});

test("red: two source edits sent together get one message, and a red run clears the wait", () => {
  const { st, step } = sim();
  step({ command: "git status" });
  step({ tool: "Edit", file: "tests/test_a.py", write: ["tests/test_a.py"] });
  assert.equal(step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] }).kind, "red");
  assert.equal(step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] }), null);
  assert.equal(st.nudges.red, 1);
  step({ command: "git checkout -- pkg/a.py", reset: ["pkg/a.py"] });
  assert.equal(step({ command: "shipyard-logcap run r -- pytest tests/test_a.py", out: "1 failed in 0.1s" }), null);
  assert.equal(step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] }), null, "red run seen: in order");
});

test("a stash is neither a change nor an undo", () => {
  const { st, step } = sim();
  step({ command: "git status" });
  step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] });
  step({ command: "git stash push -- pkg/a.py && pytest; git stash pop", out: "1 failed in 0.1s" });
  assert.ok(st.src.every((e) => !e.reset));
});

test("only the builder is watched", () => {
  assert.equal(H.process_({ tool_name: "Edit", agent_id: "a", agent_type: "general-purpose", cwd: "/tmp" }, null), null);
  assert.equal(H.process_({ tool_name: "Edit", cwd: "/tmp" }, null), null);
  assert.equal(H.isBuilder({ agent_type: "shipyard:shipyard-disciplined-builder" }), true);
});

test("the red nudge covers the two cases with no usual red run: a hanging test and a change with no behaviour", () => {
  const { step } = sim();
  step({ command: "git status" });
  assert.equal(step({ tool: "Edit", file: "tests/test_a.py", write: ["tests/test_a.py"] }), null);
  // The current code hangs: a run stopped by a timeout prints no summary line, so it is no red run.
  assert.equal(step({ command: "shipyard-logcap run r -- timeout 60 pytest tests/test_a.py", out: "EXIT=124" }), null);
  const v = step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] });
  assert.equal(v.kind, "red");
  assert.match(v.message, /child process/);
  assert.match(v.message, /tidy-up/);
  // The exception is for edits with no behaviour; a log call, an output or what the probe checks has behaviour.
  assert.match(v.message, /adds or removes a log call/);
  assert.match(v.message, /capture records at every level/);
  assert.match(v.message, /Never leave such an edit out/);
  assert.match(v.message, /return BLOCKED/);
  // An order nudge says that a tidy-up session changes no test file.
  const o = sim();
  o.step({ command: "git status" });
  const w = o.step({ tool: "Edit", file: "pkg/a.py", write: ["pkg/a.py"] });
  assert.equal(w.kind, "order");
  assert.match(w.message, /change no test file/);
  assert.match(w.message, /adds or removes a log call/);
  assert.match(w.message, /takes steps \(1\) to \(4\)/);
});

// ─── After the review: the builder is told only about its own changes, and never to discard one ───

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

// A real checkout that already holds somebody else's uncommitted edit (a build in place).
function dirtyProject(fn) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tdd-order-")));
  try {
    const repo = join(base, "repo");
    const data = join(base, "data");
    for (const d of [join(repo, "src"), join(repo, "tests"), data]) mkdirSync(d, { recursive: true });
    const put = (rel, text) => writeFileSync(join(repo, rel), text);
    put("src/user.py", "a = 1\n"); put("src/other.py", "b = 1\n"); put("src/mine.py", "c = 1\n");
    const git = (...a) => spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: repo, encoding: "utf8" });
    git("init", "-q"); git("add", "-A"); git("commit", "-qm", "init");
    put("src/user.py", "a = 2  # the owner's own edit\n");
    put("src/scratch.py", "# the owner's untracked file\n");
    const call = (tool_name, tool_input, extra = {}) => H.process_({ tool_name, tool_input, agent_id: "b1", agent_type: "shipyard:shipyard-disciplined-builder", cwd: repo, ...extra }, data);
    return fn({ repo, data, put, call });
  } finally { rmSync(base, { recursive: true, force: true }); }
}

test("a builder's first call records the tree as found and blames nothing", () => {
  dirtyProject(({ repo, put, call }) => {
    put("tests/test_x.py", "def test_x():\n    assert False\n");
    assert.equal(call("Edit", { file_path: join(repo, "tests", "test_x.py") }), null);
  });
  dirtyProject(({ call }) => {
    assert.equal(call("Bash", { command: "python3 -m pytest tests -k x" }), null);
    assert.equal(call("Bash", { command: "git commit -m x" }), null, "nothing of the builder's is open, so no run is asked for");
  });
  dirtyProject(({ repo, put, call }) => {
    put("src/mine.py", "c = 2\n");
    assert.equal(call("Edit", { file_path: join(repo, "src", "mine.py") }), null, "even a source edit: there is no tree from before it to compare with");
  });
});

test("a change made by somebody else during the build is not the builder's", () => {
  dirtyProject(({ repo, put, call }) => {
    assert.equal(call("Bash", { command: "git status" }), null);
    put("src/other.py", "b = 2  # the owner, while the build runs in place\n");
    assert.equal(call("Bash", { command: "ls" }), null);
    put("src/other.py", "b = 3\n");
    assert.equal(call("Bash", { command: "python3 -m pytest tests -k x" }), null, "a test run writes no source file");
    put("src/other.py", "b = 4\n");
    put("src/mine.py", "c = 2\n");
    const v = call("Edit", { file_path: join(repo, "src", "mine.py") });
    assert.equal(v.kind, "order");
    assert.equal(v.files, "src/mine.py", "an edit is blamed for its own file only");
    assert.doesNotMatch(v.message, /other\.py|user\.py|scratch\.py/);
  });
  dirtyProject(({ put, call }) => {
    assert.equal(call("Bash", { command: "git status" }), null);
    put("src/other.py", "b = 2\n");
    put("src/mine.py", "c = 2\n");
    const v = call("Bash", { command: "sed -i '' 's/1/2/' src/mine.py" });
    assert.equal(v.kind, "order");
    assert.equal(v.files, "src/mine.py", "a shell command is blamed for the changed files it names");
  });
  dirtyProject(({ put, call }) => {
    assert.equal(call("Bash", { command: "git status" }), null);
    put("src/mine.py", "c = 2\n");
    const v = call("Bash", { command: "git apply /tmp/fix.diff" });
    assert.equal(v.kind, "order", "a command that names none of the changed files may have written any of them");
    assert.equal(v.files, "src/mine.py");
  });
});

test("no message tells the builder to discard a change", () => {
  for (const m of [H.ORDER_NUDGE("src/a.py"), H.RED_NUDGE("src/a.py"), H.GREEN_NUDGE]) {
    assert.doesNotMatch(m, /git (checkout|restore|reset|clean|stash)/);
    assert.doesNotMatch(m, /\b(discard|throw away)\b/i);
  }
  assert.match(H.ORDER_NUDGE("src/a.py"), /after the test/);
  assert.match(H.ORDER_NUDGE("src/a.py"), /only your own edit/);
  assert.match(H.RED_NUDGE("src/a.py"), /only your own edit/);
});

test("taking the edit back out, as the message says, is seen as done", () => {
  // src/a.py already holds somebody else's change ("o1") when the builder starts.
  const st = H.freshState("/r", "h0");
  let snap = { "src/a.py": "o1" };
  let first = true;
  const step = ({ tool = "Bash", command = "", file = null, set = {}, out = "" }) => {
    snap = { ...snap, ...set };
    for (const k of Object.keys(snap)) if (snap[k] === null) delete snap[k];
    const info = H.recordCall(st, { tool, command, filePath: file ? `/r/${file}` : null, cwd: "/r", output: out, snapNow: { ...snap }, headNow: "h0", firstCall: first });
    first = false;
    return H.verdict(st, info, { command });
  };
  assert.equal(step({ command: "git status" }), null);
  assert.equal(step({ tool: "Edit", file: "src/a.py", set: { "src/a.py": "m1" } }).kind, "order");
  assert.equal(step({ tool: "Edit", file: "src/a.py", set: { "src/a.py": "o1" } }), null, "the builder's edit reversed: the other change is still there");
  assert.ok(st.src.every((e) => e.reset));
  assert.equal(step({ tool: "Write", file: "tests/test_a.py", set: { "tests/test_a.py": "t1" } }), null);
  assert.equal(step({ command: "shipyard-logcap run r -- pytest tests/test_a.py", out: "1 failed in 0.1s" }), null);
  assert.equal(step({ tool: "Edit", file: "src/a.py", set: { "src/a.py": "m2" } }), null, "test, red, change: in order now");
  assert.equal(step({ command: "shipyard-logcap run g -- pytest tests/test_a.py", out: "1 passed in 0.1s" }), null);
});

test("the message goes to the builder as added context, never as a blocked call", () => {
  dirtyProject(({ repo, data, put, call }) => {
    assert.equal(call("Bash", { command: "git status" }), null);
    put("src/mine.py", "c = 2\n");
    const written = [];
    const real = process.stdout.write;
    process.stdout.write = (s) => { written.push(String(s)); return true; };
    try {
      H.run({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: join(repo, "src", "mine.py") }, agent_id: "b1", agent_type: "shipyard:shipyard-disciplined-builder", cwd: repo }, { SHIPYARD_DATA: data });
    } finally { process.stdout.write = real; }
    const o = JSON.parse(written.join(""));
    assert.deepEqual(Object.keys(o), ["hookSpecificOutput"]);
    assert.equal(o.hookSpecificOutput.hookEventName, "PostToolUse");
    assert.match(o.hookSpecificOutput.additionalContext, /src\/mine\.py/);
  });
});

test("a very long output line is skipped, and the summary after it is still read", () => {
  const t0 = Date.now();
  const r = H.testSummaries("1 passed, ".repeat(100000) + "\n==== 2 passed in 0.10s ====\n");
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  assert.equal(r.pass, true);
});
