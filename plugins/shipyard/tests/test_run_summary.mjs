// Run summaries: what each common runner prints, and what `shipyard-logcap summary` says of a capture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { captureSegments, readBounded, summarize, UNRECOGNIZED } from "../bin/run-summary.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "shipyard-logcap.mjs");
const log = (...lines) => lines.join("\n") + "\n";

test("node --test, spec reporter: counts, the failing name, the failing section", () => {
  const r = summarize(log(
    "✔ adds an item (0.4ms)",
    "✖ totals the cart (1.2ms)",
    "✖ cart (1.9ms)",
    "ℹ tests 3", "ℹ suites 0", "ℹ pass 2", "ℹ fail 1", "ℹ cancelled 0", "ℹ skipped 0", "ℹ todo 0",
    "", "✖ failing tests:", "",
    "test at tests/cart.test.mjs:4:1",
    "✖ totals the cart (1.2ms)",
    "  AssertionError [ERR_ASSERTION]: 3 !== 4",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 2, failed: 1, skipped: 0 });
  assert.equal(r.runner, "node --test");
  assert.deepEqual(r.failing, ["totals the cart"]);
  assert.equal(r.first_error[0], "✖ failing tests:");
  assert.ok(r.first_error.some((l) => l.includes("3 !== 4")));
});

test("TAP: counts and not ok lines, a TODO is not a failure", () => {
  const r = summarize(log(
    "TAP version 13",
    "ok 1 - adds",
    "not ok 2 - later # TODO",
    "not ok 3 - totals",
    "  ---",
    "  error: '3 !== 4'",
    "# pass 1", "# fail 1", "# skipped 0", "# todo 1",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 1, failed: 1, skipped: 1 });
  assert.deepEqual(r.failing, ["totals"]);
  assert.equal(r.first_error[0], "not ok 3 - totals");
});

test("pytest: the summary line, FAILED lines, a long failure keeps its E lines", () => {
  const source = Array.from({ length: 30 }, (_, i) => `    step_${i}()`);
  const r = summarize(log(
    "collected 7 items",
    "=================================== FAILURES ===================================",
    "_________________________________ test_total ___________________________________",
    "",
    "    def test_total():",
    ...source,
    ">   assert total() == 4",
    "E   assert 3 == 4",
    "tests/test_cart.py:40: AssertionError",
    "=========================== short test summary info ============================",
    "FAILED tests/test_cart.py::test_total - assert 3 == 4",
    "========== 1 failed, 5 passed, 1 skipped, 2 warnings in 0.12s ==========",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 5, failed: 1, skipped: 1 });
  assert.deepEqual(r.failing, ["tests/test_cart.py::test_total"]);
  assert.match(r.first_error[0], /test_total/);
  assert.ok(r.first_error.includes("E   assert 3 == 4"));
  assert.ok(r.first_error.length <= 15);
});

test("pytest -q has no equals signs", () => {
  const r = summarize("2 failed, 5 passed in 61.02s (0:01:01)\n", { exit: 1 });
  assert.deepEqual(r.counts, { passed: 5, failed: 2, skipped: 0 });
});

test("jest: the Tests line and the bullet", () => {
  const r = summarize(log(
    "FAIL src/cart.test.ts",
    "  ● cart › totals",
    "",
    "    expect(received).toBe(expected)",
    "Test Suites: 1 failed, 2 passed, 3 total",
    "Tests:       1 failed, 1 todo, 5 passed, 7 total",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 5, failed: 1, skipped: 1 });
  assert.equal(r.runner, "jest");
  assert.deepEqual(r.failing, ["cart › totals"]);
  assert.equal(r.first_error[0], "  ● cart › totals");
});

test("vitest: the Tests line and the FAIL line", () => {
  const r = summarize(log(
    "   × totals the cart 4ms",
    " FAIL  src/cart.test.ts > cart > totals the cart",
    "AssertionError: expected 3 to be 4",
    " Test Files  1 failed | 2 passed (3)",
    "      Tests  1 failed | 5 passed (6)",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 5, failed: 1, skipped: 0 });
  assert.equal(r.runner, "vitest");
  assert.deepEqual(r.failing, ["src/cart.test.ts > cart > totals the cart"]);
});

test("go test without -v: only failures are counted, the rest is not invented", () => {
  const r = summarize(log(
    "--- FAIL: TestTotal (0.00s)",
    "    --- FAIL: TestTotal/empty (0.00s)",
    "        cart_test.go:12: want 4 got 3",
    "FAIL",
    "FAIL\texample.com/app/cart\t0.004s",
    "ok  \texample.com/app/user\t0.002s",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: null, failed: 1, skipped: null });
  assert.deepEqual(r.failing, ["TestTotal/empty"]);
  assert.match(r.note, /only with -v/);
});

test("go test: -v counts, a test log line above FAIL is kept, only ok packages gives no counts", () => {
  const v = summarize(log(
    "=== RUN   TestAdd", "--- PASS: TestAdd (0.00s)",
    "=== RUN   TestTotal", "    cart_test.go:12: want 4 got 3", "--- FAIL: TestTotal (0.00s)",
  ), { exit: 1 });
  assert.deepEqual(v.counts, { passed: 1, failed: 1, skipped: 0 });
  assert.equal(v.first_error[0], "    cart_test.go:12: want 4 got 3");

  const ok = summarize("ok  \texample.com/app/cart\t0.004s\n", { exit: 0 });
  assert.equal(ok.counts, null);
  assert.equal(ok.runner, "go test");

  const broken = summarize(log("# example.com/app/cart", "./cart.go:5:2: undefined: total", "FAIL\texample.com/app/cart [build failed]"), { exit: 1 });
  assert.equal(broken.counts, null);
  assert.deepEqual(broken.failing, ["package example.com/app/cart [build failed]"]);
  assert.match(broken.first_error[0], /undefined: total/);
});

test("cargo: test results are summed over binaries", () => {
  const r = summarize(log(
    "test cart::adds ... ok",
    "test cart::totals ... FAILED",
    "---- cart::totals stdout ----",
    "thread 'cart::totals' panicked at src/cart.rs:9:5:",
    "test result: FAILED. 2 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s",
    "test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s",
  ), { exit: 101 });
  assert.deepEqual(r.counts, { passed: 5, failed: 1, skipped: 1 });
  assert.deepEqual(r.failing, ["cart::totals"]);
  assert.equal(r.first_error[0], "---- cart::totals stdout ----");
});

test("Gradle: a compile error comes first and the failed task is named", () => {
  const r = summarize(log(
    "> Task :app:preBuild UP-TO-DATE",
    "e: file:///work/app/src/main/java/com/example/app/Cart.kt:12:5 Unresolved reference: total",
    "> Task :app:compileDebugKotlin FAILED",
    "FAILURE: Build failed with an exception.",
    "BUILD FAILED in 14s",
  ), { exit: 1 });
  assert.equal(r.runner, "Gradle");
  assert.equal(r.counts, null);
  assert.match(r.first_error[0], /^e: .*Unresolved reference/);
  assert.deepEqual(r.failing, ["task :app:compileDebugKotlin"]);
});

test("Gradle: a failed test, with the counts it prints", () => {
  const r = summarize(log(
    "> Task :app:testDebugUnitTest",
    "",
    "CartTest > totalsTheCart() FAILED",
    "    java.lang.AssertionError at CartTest.kt:20",
    "",
    "5 tests completed, 1 failed, 1 skipped",
    "> Task :app:testDebugUnitTest FAILED",
    "BUILD FAILED in 30s",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 3, failed: 1, skipped: 1 });
  assert.deepEqual(r.failing, ["CartTest > totalsTheCart()"]);
  assert.match(r.first_error[0], /totalsTheCart\(\) FAILED/);
  assert.match(r.note, /only for test tasks that had a failure/);
});

test("Maven surefire: the total lines count, the per class lines do not", () => {
  const r = summarize(log(
    "[ERROR] Tests run: 3, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 0.1 s <<< FAILURE! -- in com.example.app.CartTest",
    "[ERROR] com.example.app.CartTest.totals -- Time elapsed: 0.01 s <<< FAILURE!",
    "[INFO] Results:",
    "[ERROR] Tests run: 3, Failures: 1, Errors: 0, Skipped: 0",
    "[INFO] BUILD FAILURE",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 2, failed: 1, skipped: 0 });
  assert.deepEqual(r.failing, ["com.example.app.CartTest.totals"]);
});

test("make and a C compile error", () => {
  const r = summarize(log(
    "cc -Wall -c src/cart.c -o build/cart.o",
    "src/cart.c:12:5: error: use of undeclared identifier 'total'",
    "   12 |     total += 1;",
    "1 error generated.",
    "make: *** [build/cart.o] Error 1",
  ), { exit: 2 });
  assert.equal(r.runner, "make");
  assert.equal(r.counts, null);
  assert.match(r.first_error[0], /^src\/cart\.c:12:5: error:/);
  assert.match(r.note, /no test counts/);
});

test("dotnet test: the result line and a failed test", () => {
  const r = summarize(log(
    "  Failed CartTests.Totals [12 ms]",
    "Failed!  - Failed:     1, Passed:     5, Skipped:     0, Total:     6, Duration: 1 s - App.Tests.dll (net8.0)",
  ), { exit: 1 });
  assert.deepEqual(r.counts, { passed: 5, failed: 1, skipped: 0 });
  assert.deepEqual(r.failing, ["CartTests.Totals"]);
});

test("ANSI colours, CRLF and a redrawn progress line", () => {
  const r = summarize(
    "running 10%\rrunning 100%\r\n\x1b[31m  ● cart › totals\x1b[0m\r\n\x1b[1mTests:\x1b[0m       \x1b[31m1 failed\x1b[0m, 2 passed, 3 total\r\n",
    { exit: 1 },
  );
  assert.deepEqual(r.counts, { passed: 2, failed: 1, skipped: 0 });
  assert.deepEqual(r.failing, ["cart › totals"]);
  assert.equal(r.lines, 3);
});

test("an unrecognized log says so, invents nothing, and shows the first error line", () => {
  const r = summarize(log("starting", "Something failed badly", "detail"), { exit: 1 });
  assert.equal(r.runner, null);
  assert.equal(r.counts, null);
  assert.equal(r.note, UNRECOGNIZED);
  assert.deepEqual(r.failing, []);
  assert.deepEqual(r.first_error, ["Something failed badly", "detail"]);

  const silent = summarize("No module named pytest\n", { exit: 1 });
  assert.deepEqual(silent.first_error, []);
  assert.match(silent.note, /no line names an error/);
});

test("a passing run reports no error even when the output says error", () => {
  const r = summarize(log("error: expected in this test", "ℹ pass 1", "ℹ fail 0"), { exit: 0 });
  assert.deepEqual(r.first_error, []);
  assert.deepEqual(r.failing, []);
});

test("failing names and error lines are bounded", () => {
  const many = Array.from({ length: 45 }, (_, i) => `not ok ${i + 1} - case ${i + 1}`);
  const r = summarize(log(...many, "# pass 0", "# fail 45"), { exit: 1 });
  assert.equal(r.failing.length, 30);
  assert.equal(r.failing_more, 15);
  assert.equal(r.first_error.length, 15);
});

test("a large capture is read as its head and its tail", () => {
  const dir = mkdtempSync(join(tmpdir(), "run-summary-"));
  try {
    const path = join(dir, "big.log");
    writeFileSync(`${path}.1`, "HEAD LINE\nsecond\n" + "x\n".repeat(500));
    writeFileSync(path, "y\n".repeat(500) + "LAST LINE\n");
    const read = readBounded(captureSegments(path), { maxBytes: 100, headLines: 2 });
    assert.equal(read.cut, true);
    assert.ok(read.text.startsWith("HEAD LINE\nsecond\n"));
    assert.ok(read.text.endsWith("LAST LINE\n"));
    assert.ok(read.text.length < 200);
    assert.equal(readBounded(captureSegments(path)).cut, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function sandbox(fn) {
  const root = mkdtempSync(join(tmpdir(), "run-summary-cli-"));
  const project = join(root, "project");
  const env = {
    ...process.env,
    TMPDIR: join(root, "tmp"), TMP: join(root, "tmp"), TEMP: join(root, "tmp"),
    CLAUDE_PROJECT_DIR: project,
    CLAUDE_PLUGIN_DATA: join(root, "plugin-data"),
    SHIPYARD_LOGCAP_SESSION: "unit",
  };
  delete env.CLAUDE_PLUGIN_ROOT;
  delete env.SHIPYARD_DATA;
  delete env.SHIPYARD_LOGCAP_MAX_SIZE;
  delete env.SHIPYARD_LOGCAP_MAX_FILES;
  for (const d of [project, env.TMPDIR, env.CLAUDE_PLUGIN_DATA]) mkdirSync(d, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: project });
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: project, env, encoding: "utf8" });
  // A script that prints the given lines and exits with the given code.
  const run = (name, code, lines, ...options) => {
    const script = join(root, "emit.cjs");
    writeFileSync(script, `process.stdout.write(${JSON.stringify(log(...lines))}); process.exitCode = ${code};\n`);
    return cli("run", name, ...options, "--", process.execPath, script);
  };
  try {
    fn({ cli, run, root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("CLI: a failed run names the command, and summary gives exit, counts, names and the capture", () => sandbox(({ cli, run }) => {
  const failed = run("wave", 1, ["not ok 1 - totals", "# pass 2", "# fail 1"]);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /shipyard-logcap summary wave/);

  const s = cli("summary", "latest");
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /^wave: exit 1/);
  assert.match(s.stdout, /passed 2, failed 1, skipped 0 \(node --test\)/);
  assert.match(s.stdout, /- totals/);
  assert.match(s.stdout, /capture: .*wave\.log/);

  const json = JSON.parse(cli("summary", "wave", "--json").stdout);
  assert.equal(json.exit, 1);
  assert.deepEqual(json.counts, { passed: 2, failed: 1, skipped: 0 });
  assert.deepEqual(json.failing, ["totals"]);
}));

test("CLI: a second run of the same name is summarized alone", () => sandbox(({ cli, run }) => {
  run("wave", 1, ["not ok 1 - totals", "# pass 2", "# fail 1"]);
  const green = run("wave", 0, ["ok 1 - totals", "# pass 3", "# fail 0"]);
  assert.doesNotMatch(green.stderr, /logcap summary/);
  const json = JSON.parse(cli("summary", "wave", "--json").stdout);
  assert.equal(json.exit, 0);
  assert.deepEqual(json.counts, { passed: 3, failed: 0, skipped: 0 });
  assert.deepEqual(json.failing, []);
}));

test("CLI: a run that rotated is still read from its start", () => sandbox(({ cli, run }) => {
  run("wave", 1, ["not ok 1 - old failure", "# fail 1"]);
  const filler = Array.from({ length: 200 }, (_, i) => `line ${i} of ordinary output`);
  run("wave", 1, ["not ok 1 - new failure", ...filler, "# pass 0", "# fail 1"], "--max-size", "1K");
  const json = JSON.parse(cli("summary", "wave", "--json").stdout);
  assert.deepEqual(json.failing, ["new failure"]);
  assert.deepEqual(json.counts, { passed: 0, failed: 1, skipped: 0 });
}));

test("CLI: a capture that cannot be read exits 2", () => sandbox(({ cli }) => {
  assert.equal(cli("summary", "nothing").status, 2);
  assert.equal(cli("summary", "latest").status, 2);
  assert.equal(cli("summary").status, 2);
  assert.equal(cli("summary", "../x").status, 2);
}));

test("CLI: a reused proof in the same capture is summarized as the proven run alone", () => sandbox(({ cli, root }) => {
  const project = join(root, "project");
  // A data folder with a sprint, so a green run is recorded as proof.
  const hash = dirname(dirname(cli("path", "unit").stdout.trim())).split(/[\\/]/).pop();
  const dataDir = join(root, "plugin-data", "projects", hash);
  mkdirSync(join(dataDir, "sprints", "current"), { recursive: true });
  writeFileSync(join(dataDir, ".project-root"), realpathSync(project) + "\n");
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: project });

  // The same command, red then green: only the marker file outside the project differs.
  const flag = join(root, "red");
  const script = join(root, "suite.cjs");
  writeFileSync(script, `const red = require("fs").existsSync(${JSON.stringify(flag)});
console.log(red ? "# pass 0\\n# fail 1" : "# pass 2\\n# fail 0"); process.exitCode = red ? 1 : 0;\n`);
  const run = () => cli("run", "unit", "--reuse", "--", process.execPath, script);
  writeFileSync(flag, "x");
  run();
  rmSync(flag);
  run();
  assert.match(run().stdout, /PROVEN, not run again/);

  const json = JSON.parse(cli("summary", "unit", "--json").stdout);
  assert.equal(json.exit, 0);
  assert.match(json.state, /not run again/);
  assert.deepEqual(json.counts, { passed: 2, failed: 0, skipped: 0 });

  // The last call under this name is not the proven run, and it printed
  // nothing, so the capture (and with it the proof) is unchanged: no counts.
  assert.equal(cli("run", "unit", "--", process.execPath, "-e", "process.exitCode = 1").status, 1);
  assert.match(run().stdout, /PROVEN, not run again/);
  const other = JSON.parse(cli("summary", "unit", "--json").stdout);
  assert.equal(other.exit, 0);
  assert.equal(other.counts, null);
  assert.deepEqual(other.failing, []);
}));

test("CLI: a run cut by --duration says that it proved nothing", () => sandbox(({ cli, root }) => {
  const script = join(root, "slow.cjs");
  writeFileSync(script, `console.log("# pass 3\\n# fail 0"); setTimeout(() => {}, 20000);\n`);
  cli("run", "dur", "--duration", "1s", "--", process.execPath, script);
  const s = cli("summary", "dur").stdout;
  assert.match(s, /cut off by --duration/);
  assert.match(s, /tests, at least .*passed 3/);
}));

test("CLI: a run whose start rotated away reports its counts as a lower bound", () => sandbox(({ cli, run }) => {
  const filler = Array.from({ length: 200 }, (_, i) => `line ${i} of ordinary output`);
  run("big", 0, filler, "--max-size", "1K", "--max-files", "2");
  run("big", 1, ["# pass 4", "# fail 1", ...filler], "--max-size", "1K", "--max-files", "2");
  run("big", 1, [...filler, "# pass 4", "# fail 1"], "--max-size", "1K", "--max-files", "2");
  const whole = JSON.parse(cli("summary", "big", "--json").stdout);
  assert.equal(whole.counts_partial, false);

  // One run that rotates more often than there are files: its start is gone.
  const script = join(dirname(cli("path", "big").stdout.trim()), "chunks.cjs");
  writeFileSync(script, `const line = "x".repeat(1500) + "\\n"; let n = 0;
const step = () => { process.stdout.write(n === 5 ? "# pass 4\\n# fail 1\\n" : line); if (++n < 6) setTimeout(step, 150); };
step(); process.exitCode = 1;\n`);
  cli("run", "lost", "--max-size", "1K", "--max-files", "3", "--", process.execPath, script);
  const json = JSON.parse(cli("summary", "lost", "--json").stdout);
  assert.equal(json.counts_partial, true);
  assert.match(json.note, /start of this run is gone/);
}));

test("TAP: a suite or a parent that only failed through its children is not a failing test", () => {
  const yaml = (type, failureType, pad = "") => [`${pad}  ---`, `${pad}  duration_ms: 1.2`, `${pad}  type: '${type}'`, `${pad}  location: 't.test.cjs:1:1'`, `${pad}  failureType: '${failureType}'`, `${pad}  ...`];
  const r = summarize(log(
    "    not ok 1 - bad thing", ...yaml("test", "testCodeFailure", "    "),
    "not ok 1 - suite", ...yaml("suite", "subtestsFailed"),
    "    not ok 1 - inner bad", ...yaml("test", "testCodeFailure", "    "),
    "not ok 2 - parent", ...yaml("test", "subtestsFailed"),
    "not ok 3 - broken hook", ...yaml("suite", "hookFailed"),
    "# pass 0", "# fail 4",
  ), { exit: 1 });
  assert.deepEqual(r.failing, ["bad thing", "inner bad", "broken hook"]);
});

test("CLI: tail --lines prints the last lines and ends", () => sandbox(({ cli, run }) => {
  run("t", 0, Array.from({ length: 50 }, (_, i) => `row ${i + 1}`));
  const last = cli("tail", "t", "--lines", "3");
  assert.equal(last.status, 0, last.stderr);
  assert.equal(last.stdout, "row 48\nrow 49\nrow 50\n");
  assert.equal(cli("tail", "t", "--lines", "2", "--filter", "row 1").stdout, "row 18\nrow 19\n");
  assert.equal(cli("tail", "t").stdout.split("\n").length, 51, "without --lines the whole capture, as before");
  assert.notEqual(cli("tail", "t", "--lines", "0").status, 0);
  assert.notEqual(cli("tail", "t", "--lines", "3", "--follow").status, 0);
}));
