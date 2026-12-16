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

test("source before test: an order nudge naming the file, and checkout clears it", () => {
  const { step } = sim();
  assert.equal(step({ command: "git branch --show-current" }), null);
  const v = step({ tool: "Edit", file: "pkg/mod.py", write: ["pkg/mod.py"] });
  assert.equal(v.kind, "order");
  assert.match(v.message, /git checkout -- pkg\/mod\.py/);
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
  assert.equal(a.step({ command: "python - <<EOF", write: ["tests/test_a.py", "pkg/a.py"] }).kind, "order");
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
