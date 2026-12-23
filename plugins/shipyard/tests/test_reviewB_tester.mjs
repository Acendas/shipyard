/**
 * The tester's view of a story's tests (after 4.1.1), and the confirming
 * round reads the fix diff.
 *
 * Why: a replay on one real story measured four reviewer shapes. Three code
 * reviewer shapes (one pass, the same pass again, three passes by area) caught
 * 0 of 10 later findings; one reviewer reading only the test files against
 * the scenarios caught 4. Every regression a fix caused sat in code no test
 * reached, so the confirming round must read what each fix changed beyond its
 * finding. Run: node --test tests/test_reviewB_tester.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, RET } from "./test_reviewB_fixture.mjs";
import { isTestFile } from "../bin/test-files.mjs";

test("isTestFile: one reader for what a test file is", () => {
  for (const p of ["test/cart.test.ts", "src/__tests__/a.js", "app/src/test/kotlin/CartTest.kt", "pkg/cart_test.go", "tests/test_cart.py", "spec/cart.spec.ts"]) assert.equal(isTestFile(p), true, p);
  for (const p of ["src/cart.ts", "src/testing-utils.ts", "docs/latest.md"]) assert.equal(isTestFile(p), false, p);
});

test("files: the sweep's test files are named, and --tests gives the tester's brief: test files only, the tester perspective", () => {
  const f = fixture();
  try {
    let r = f.cli("story-review", "files", "S001", "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).tests, ["test/cart.test.ts"]);
    r = f.cli("story-review", "files", "S001", "--tests");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Perspective: tester$/m);
    assert.match(r.stdout, /test\/cart\.test\.ts/);
    assert.doesNotMatch(r.stdout, /src\/cart\.ts/, "the tester reads the tests only");
  } finally { f.cleanup(); }
});

test("a tester's return: every finding is a defect, even one stated as tidy", () => {
  const f = fixture();
  try {
    const ret = f.ret("t.md", RET([["tests", "test/cart.test.ts", 4, "two tests for one scenario", "tidy"]], ["test/cart.test.ts"], ["PERSPECTIVE: tester"]));
    const r = f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", ret);
    assert.equal(r.status, 0, r.stderr);
    const e = f.events().filter((x) => x.type === "story_reviewed").pop();
    assert.equal(e.defects, 1);
    assert.equal(e.tidy, 0);
  } finally { f.cleanup(); }
});

test("a confirming round's brief: read each fix beyond its finding, and the tests the fix added or changed in the tester's view", () => {
  const f = fixture();
  try {
    f.cli("story-review", "record", "S001", "--verdict", "changes", "--code", "FINDINGS", "--head", f.p2, "--returns", f.ret("r1.md", RET([["bugs", "src/cart.ts", 3, "total ignores the discount"]])));
    f.commit({ "src/cart.ts": "fixed\n", "test/cart.test.ts": "new test\n" }, "fix(P009): discount");
    const r = f.cli("story-review", "files", "S001");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Fix diff check: for each fix, what it changed beyond its finding/m);
    assert.match(r.stdout, /^Tests the fix added or changed \(tester view\): test\/cart\.test\.ts$/m);
    const j = JSON.parse(f.cli("story-review", "files", "S001", "--json").stdout);
    assert.deepEqual(j.fix_tests, ["test/cart.test.ts"]);
  } finally { f.cleanup(); }
});

// ---------------------------------------------------------------- the workflow: one tester beside the spec reviewer
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const WF = join(dirname(dirname(fileURLToPath(import.meta.url))), "workflows", "story-review.js");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const loadWf = () => new AsyncFunction("agent", "parallel", "pipeline", "phase", "log", "args", readFileSync(WF, "utf8").replace(/^export const meta = /, "const meta = "));
const parallel = (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)));
const pipeline = async (items, ...stages) => Promise.all(items.map(async (item, i) => { let v = item; for (const s of stages) { v = await s(v, item, i); if (v == null) return null; } return v; }));

test("story-review workflow: tester: true adds ONE tester per story, test files only; without it, none", async () => {
  const run = async (tester) => {
    const calls = [];
    const agent = async (prompt, opts) => { calls.push({ prompt, opts }); return opts.agentType.endsWith("spec-reviewer") ? { status: "PASS", read: [], not_read: [] } : { gaps: [], read: [], not_read: [] }; };
    const out = await loadWf()(agent, parallel, pipeline, () => {}, () => {}, { stories: ["S001"], base_ref: "a", head_ref: "b", data_dir: "/d", model: "think-model", tester, sweep: { S001: { files: ["src/cart.ts", "test/cart.test.ts"], tests: ["test/cart.test.ts"] } } });
    return { calls, out };
  };
  const on = await run(true);
  const testers = on.calls.filter((c) => c.opts.label.startsWith("tester:"));
  assert.equal(testers.length, 1, "one tester, never a second run of the same reviewer");
  assert.match(testers[0].prompt, /Perspective: tester/);
  assert.match(testers[0].prompt, /Files to sweep: test\/cart\.test\.ts\./);
  assert.doesNotMatch(testers[0].prompt, /src\/cart\.ts/);
  assert.equal(testers[0].opts.model, "think-model", "the think tier the caller resolved");
  assert.equal(on.out[0].tester.perspective, "tester", "saved as JSON, the CLI reads its findings as defects");
  const { parseReturn, findingClass } = await import("../bin/review-rounds.mjs");
  const back = parseReturn(JSON.stringify({ ...on.out[0].tester, findings: ["test/cart.test.ts:3 [kind:tidy] two tests for one scenario"] }));
  assert.equal(findingClass(back.findings[0]), "defect");
  const off = await run(undefined);
  assert.equal(off.calls.filter((c) => c.opts.label.startsWith("tester:")).length, 0);
  for (const c of on.calls) assert.match(c.prompt, /\[kind:defect\|tidy\|criterion\|choice\] \[class:<slug>\]/);
});
