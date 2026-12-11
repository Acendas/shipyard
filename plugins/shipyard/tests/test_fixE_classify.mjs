/**
 * fixE D4/D5: a mutant's run is classified from what the runner really said.
 * A failed-test count comes first; "not a program" needs a real compiler or
 * build failure line, never a task name a progress bar prints; ANSI codes and
 * carriage-return progress lines are stripped first. Fixtures are written by
 * hand, with neutral names. Run: node --test tests/test_fixE_classify.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyRunDetail } from "../bin/mutation.mjs";

const ESC = "\u001b";
/** A rich console: progress lines redrawn with carriage returns and colour codes, task names inside. */
const progress = (tasks) => tasks.map((t) => `\r${ESC}[1A${ESC}[2K<${ESC}[32m===${ESC}[0m---> 61% EXECUTING [191ms]${ESC}[m\r\n> ${t}${ESC}[m`).join("");

const RED_TESTS = [
  progress([":lib:compileReleaseAidl", ":app:compileKotlin", ":app:compileStagingKotlin"]),
  "",
  "CartTotalTest > adds tax FAILED",
  "    java.lang.AssertionError at CartTotalTest.kt:21",
  "CartTotalTest > rounds down FAILED",
  "",
  "12 tests completed, 2 failed",
  "",
  "FAILURE: Build failed with an exception.",
  "* What went wrong:",
  "Execution failed for task ':app:testStagingUnitTest'.",
  "> There were failing tests. See the report at: file:///work/app/build/reports/tests/index.html",
  "",
  "BUILD FAILED in 31s",
].join("\n");

const COMPILE_ERROR = [
  progress([":app:compileStagingKotlin"]),
  "> Task :app:compileStagingKotlin FAILED",
  "e: file:///work/app/src/main/kotlin/Cart.kt:14:20 Assignment type mismatch: actual type is 'Nothing?', but 'String' was expected.",
  "",
  "FAILURE: Build failed with an exception.",
  "* What went wrong:",
  "Execution failed for task ':app:compileStagingKotlin'.",
  "> A failure occurred while executing org.jetbrains.kotlin.compilerRunner.GradleCompilerRunnerWithWorkers$GradleKotlinCompilerWorkAction",
  "   > Compilation error. See log for more details",
  "",
  "BUILD FAILED in 2s",
].join("\n");

test("D4: a red test run whose progress bar printed a compile task name is killed, not `not a mutant`", () => {
  const r = classifyRunDetail(1, RED_TESTS);
  assert.equal(r.result, "killed", JSON.stringify(r));
  assert.equal(r.classified, true);
});

test("D4: the same with only carriage-return progress and no newline between task names", () => {
  const text = `\r> :app:compileKotlin\r> :app:compileDebugKotlin\r> :app:compileJava\n3 tests completed, 1 failed\nBUILD FAILED in 9s\n`;
  assert.equal(classifyRunDetail(1, text).result, "killed");
});

test("D5: a variant compile task that FAILED, `Compilation error`, is not a mutant", () => {
  const r = classifyRunDetail(1, COMPILE_ERROR);
  assert.equal(r.result, "not_a_mutant", JSON.stringify(r));
});

test("D5: other real compile failures stay not a mutant; a bare task name alone does not", () => {
  for (const t of [
    "> Task :core:compileDebugJavaWithJavac FAILED\nerror: cannot find symbol\nBUILD FAILED in 3s\n",
    "src/cart.ts(3,9): error TS2322: Type 'null' is not assignable to type 'string'.\n",
    "error[E0308]: mismatched types\n",
    "Compilation failed; see the compiler error output for details.\n",
    "ERROR collecting tests/test_cart.py\n",
  ]) assert.equal(classifyRunDetail(1, t).result, "not_a_mutant", t);
  // a task name in a progress line, a red run with nothing else: not explained, so killed (not classified)
  const bare = classifyRunDetail(1, "> :app:compileKotlin\nBUILD FAILED in 4s\n");
  assert.equal(bare.result, "killed");
});
