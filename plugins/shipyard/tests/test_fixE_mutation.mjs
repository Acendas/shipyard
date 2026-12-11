/**
 * fixE: mutation never strands an unattended run, runs on a real project's
 * stories, and ships off by default. From the review of round C (N4, N5, N7,
 * N9, N10, N11) and the first run on a real project (D1-D3, D6, D7, D9).
 * Run: node --test --test-concurrency=1 tests/test_fixE_mutation.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { project, CALC, TEST, sha, ROOT } from "./fixE_fixture.mjs";
import * as record from "../bin/mutation-record.mjs";
import * as engine from "../bin/mutation.mjs";
import { readMutantsPerStory } from "../bin/config-read.mjs";

const ok = (r, what) => { assert.equal(r.code, 0, `${what}: ${r.out}${r.err}`); return r; };
const byId = (rec, id) => rec.mutants.find((m) => m.id === id);
const green = (p) => appendFileSync(join(p.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), sprint: "sprint-001", type: "milestone_green_accepted", reason: "test" }) + "\n");

// ---------------------------------------------------------------- (c) off by default

test("(c) mutation is off by default: no key in config means 0, the template says 0, run says off", () => {
  const p = project({ budget: null });
  try {
    assert.equal(readMutantsPerStory(p.d), 0);
    const r = ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    assert.match(r.out, /mutation: off/);
    assert.equal(p.result(), null);
    const tpl = readFileSync(join(ROOT, "project-files/templates/config.md"), "utf8");
    assert.match(tpl, /^\s*mutants_per_story:\s*0\b/m);
    assert.equal(engine.readBudget(join(p.base, "nowhere")), 0);
  } finally { p.cleanup(); }
});

test("(c)/N11: when it is on, a story with no pass on record shows `mutation: not done` on the round and in the pack", () => {
  const p = project();
  try {
    green(p);
    const r = ok(p.data(["story-review", "record", "S001", "--verdict", "approve"]), "record");
    assert.match(r.out + r.err, /mutation: not done/, r.out + r.err);
    const pack = p.data(["review-pack"]);
    assert.match(pack.out, /S001[^\n]*mutation: not done/, pack.out.slice(0, 2500));
  } finally { p.cleanup(); }
});

test("(c)/N11: pending (not run) mutants show as not done on the round", () => {
  const p = project();
  try {
    green(p);
    p.setResult({ story: "S001", sprint: "sprint-001", budget: 6, base: p.baseSha, command: "node test/calc.test.mjs", test_files: ["test/calc.test.mjs"], baseline: "green", baseline_head: p.head(), mutants: [{ id: "M1", file: "src/calc.mjs", line: 2, op: "compare", before: "  if (n > 10) return 'big';", after: "  if (n <= 10) return 'big';", result: "pending" }], runs: 1, seconds: 1, not_run: { count: 1, why: "the time box of one call (8 min) is used" } });
    const r = ok(p.data(["story-review", "record", "S001", "--verdict", "approve"]), "record");
    assert.match(r.out + r.err, /mutation: not done[^\n]*1 not run/, r.out + r.err);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- N4 / N9: journals

function leftJournal(p, { host = hostname(), pid = 999999, at = "2026-12-01T00:00:00Z", mutated = true } = {}) {
  const mut = Buffer.from(CALC.replace("n > 10", "n <= 10"));
  if (mutated) writeFileSync(join(p.repo, "src/calc.mjs"), mut);
  mkdirSync(p.mdir, { recursive: true });
  writeFileSync(join(p.mdir, "S001.journal.json"), JSON.stringify({ v: 2, pid, host, started_at: at, repo: p.repo, file: "src/calc.mjs", original_b64: Buffer.from(CALC).toString("base64"), mutated_sha256: sha(mut), mutant: "M1" }));
}

test("N4: a journal older than any pass is judged by its hash, from another host or a live pid alike", () => {
  for (const [label, o] of [["other host", { host: "old-hostname.local" }], ["pid in use", { pid: 1 }]]) {
    const p = project();
    try {
      leftJournal(p, o);
      const r = p.data(["mutation", "restore"]);
      assert.equal(r.code, 0, `${label}: ${r.out}${r.err}`);
      assert.equal(p.file().toString(), CALC, label);
    } finally { p.cleanup(); }
  }
});

test("N4: a journal whose file is back to the original is dropped first, whoever wrote it", () => {
  const p = project();
  try {
    leftJournal(p, { host: "old-hostname.local", at: new Date().toISOString(), mutated: false });
    const r = p.data(["mutation", "restore"]);
    assert.equal(r.code, 0, r.out + r.err);
  } finally { p.cleanup(); }
});

test("N9: readers see a mutant left by a dead pass and name `mutation restore` (exit 3, never `run again when it ends`)", () => {
  const p = project();
  try {
    leftJournal(p, { at: new Date().toISOString() });
    assert.ok(record.mutationRunning(p.d), "the leaf reports the left mutant");
    const files = p.data(["story-review", "files", "S001"]);
    assert.equal(files.code, 3, files.out + files.err);
    assert.match(files.err, /mutation restore/);
    const stray = p.data(["stray", "list"]);
    assert.notEqual(stray.code, 0, stray.out + stray.err);
    assert.match(stray.err + stray.out, /mutation restore/);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- N5: a rewritten survivor line

test("N5: a survivor whose line a fix rewrote gets a fresh mutant on the changed line at the next recheck (same id)", () => {
  const p = project();
  try {
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const before = p.result();
    const surv = before.mutants.find((m) => m.result === "survived");
    assert.ok(surv, JSON.stringify(before.mutants));
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("export const LIMIT = 3;", "export const LIMIT = Math.max(3, 0);"));
    p.git("commit", "-qam", "P003 review fix");
    const r = ok(p.data(["mutation", "recheck", "--story", "S001"]), "recheck");
    const m = byId(p.result(), surv.id);
    assert.equal(m.result, "survived", r.out + JSON.stringify(m));
    assert.match(m.before, /Math\.max/);
    assert.ok(m.replaced, "the record says the mutant was replaced");
    assert.doesNotMatch(r.out, /could not be run again/);
  } finally { p.cleanup(); }
});

test("N5: a survivor whose line left the story's diff is gone: resolved and shown", () => {
  const p = project();
  try {
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const surv = p.result().mutants.find((m) => m.result === "survived");
    writeFileSync(join(p.repo, "src/calc.mjs"), CALC.replace("export const LIMIT = 3;\n", ""));
    p.git("commit", "-qam", "P003 remove dead code");
    const r = ok(p.data(["mutation", "recheck", "--story", "S001"]), "recheck");
    const m = byId(p.result(), surv.id);
    assert.equal(m.result, "gone", JSON.stringify(m));
    assert.equal(record.unresolved(p.result()).length, 0);
    assert.match(r.out, /1 gone/);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- N7 / N10: baselines

test("N7: a resumed run on a moved HEAD runs the baseline again; red tests leave the mutants pending, never killed", () => {
  const p = project();
  try {
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const rec = p.result();
    for (const m of rec.mutants) { m.result = "pending"; delete m.capture; }
    rec.not_run = { count: rec.mutants.length, why: "the time box of one call (8 min) is used" };
    p.setResult(rec);
    writeFileSync(join(p.repo, "test/calc.test.mjs"), TEST.replace("size(10) === 'small'", "size(10) === 'BROKEN'"));
    p.git("commit", "-qam", "P003 a fix that breaks a test");
    const r = p.data(["mutation", "run", "--story", "S001"]);
    const after = p.result();
    assert.ok(after.mutants.every((m) => m.result === "pending"), r.out + JSON.stringify(after.mutants.map((m) => m.result)));
    assert.match(r.out, /fail without a mutant/);
    // tests green again: the same command picks up the rest
    writeFileSync(join(p.repo, "test/calc.test.mjs"), TEST);
    p.git("commit", "-qam", "P004 tests green");
    ok(p.data(["mutation", "run", "--story", "S001"]), "run again");
    assert.ok(p.result().mutants.some((m) => m.result === "survived"));
  } finally { p.cleanup(); }
});

test("N10: a baseline cut at the end of the box is not finished (exit 75), never red", () => {
  const p = project();
  try {
    const r = p.data(["mutation", "run", "--story", "S001"], { SHIPYARD_MUTATION_BOX_MS: "1500", FIXE_SLOW_MS: "5000" });
    assert.equal(r.code, 75, r.out + r.err);
    const rec = p.result();
    assert.notEqual(rec?.baseline, "red", JSON.stringify(rec));
    assert.ok(!rec?.skipped_reason, rec?.skipped_reason);
  } finally { p.cleanup(); }
});

test("N10: runGroup marks a cut at the call's end apart from a timeout", async () => {
  const r = await engine.runGroup([process.execPath, "-e", "setTimeout(() => {}, 8000)"], { cwd: ROOT, timeoutMs: 60000, hardAt: Date.now() + 300, started: () => false, pollMs: 100 });
  assert.equal(r.hardCut, true);
});

// ---------------------------------------------------------------- D1: a stale ledger

test("D1: a builder left in the ledger by an earlier sprint does not stop the pass", () => {
  const p = project();
  try {
    const log = join(p.d, ".shipyard-events.jsonl");
    const now = readFileSync(log, "utf8");
    writeFileSync(log, JSON.stringify({ ts: "2026-11-20T10:00:00+00:00", type: "agent_spawned", agent: "builder-fix-S009", via: "hook" }) + "\n" + now);
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
  } finally { p.cleanup(); }
});

test("D1: a sprint planned and not started has no builder of its own: a builder the last sprint left in the ledger does not stop the pass", () => {
  const p = project({ sprintEvents: false });
  try {
    const plan = join(p.d, "sprints/current/SPRINT.md");
    writeFileSync(plan, readFileSync(plan, "utf8").replace("status: active", "status: planned").replace(/^started_at: .*\n/m, ""));
    appendFileSync(join(p.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date(Date.now() - 9 * 3600e3).toISOString(), type: "agent_spawned", agent: "builder-fix-S009", via: "hook" }) + "\n");
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    // the same ledger while the sprint runs (no sprint id on its events): the builder still stops it
    writeFileSync(plan, readFileSync(plan, "utf8").replace("status: planned", "status: active"));
    const r = p.data(["mutation", "run", "--story", "S001", "--fresh"]);
    assert.equal(r.code, 3, r.out + r.err);
  } finally { p.cleanup(); }
});

test("D1: a builder of this sprint still stops it, and the refusal names its age and the exact way through", () => {
  const p = project();
  try {
    appendFileSync(join(p.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: new Date(Date.now() - 7 * 3600e3).toISOString(), type: "agent_spawned", agent: "builder-fix-S001", via: "hook" }) + "\n");
    const r = p.data(["mutation", "run", "--story", "S001"]);
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /builder-fix-S001[^\n]*7 h/);
    assert.match(r.err, /shipyard-data agents stopped builder-fix-S001/);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- D2 / D3 / D6: what is run

test("D2: an assisted (or manual) probe with a command is run by its command", () => {
  for (const kind of ["assisted", "manual"]) {
    const p = project({ probe: [`  kind: ${kind}`, "  command: node test/calc.test.mjs", "  steps: open the screen and look"] });
    try {
      ok(p.data(["mutation", "run", "--story", "S001"]), kind);
      const rec = p.result();
      assert.ok(!rec.skipped_reason, `${kind}: ${rec.skipped_reason}`);
      assert.ok(rec.mutants.some((m) => m.result === "killed"), kind);
    } finally { p.cleanup(); }
  }
});

test("D3: a skip is not sticky: a probe command added later, or a red baseline gone green, is picked up by the next run", () => {
  const p = project({ probe: null });
  try {
    ok(p.data(["mutation", "run", "--story", "S001"]), "no probe");
    assert.match(p.result().skipped_reason, /no probe command/);
    p.story(["  kind: auto", "  command: node test/calc.test.mjs"]);
    ok(p.data(["mutation", "run", "--story", "S001"], { FIXE_RED: "1" }), "red");
    assert.match(p.result().skipped_reason, /fail without a mutant/);
    ok(p.data(["mutation", "run", "--story", "S001"]), "green now");
    assert.ok(!p.result().skipped_reason, p.result().skipped_reason);
    assert.ok(p.result().mutants.some((m) => m.result === "survived"));
  } finally { p.cleanup(); }
});

test("D3: --fresh plans again and keeps every unresolved survivor", () => {
  const p = project();
  try {
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const surv = p.result().mutants.filter((m) => m.result === "survived").map((m) => m.id);
    assert.ok(surv.length);
    ok(p.data(["mutation", "run", "--story", "S001", "--fresh"]), "fresh");
    const rec = p.result();
    for (const id of surv) assert.ok(record.unresolved(rec).some((m) => m.id === id), `${id} kept`);
  } finally { p.cleanup(); }
});

test("D6: narrowing to proven files keeps code files only and never narrows to zero", () => {
  const p = project({ extraFiles: { "docs/plan.json": "{\"a\": 1}\n" }, provedTouches: ["docs/plan.json"] });
  try {
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const rec = p.result();
    assert.ok(rec.mutants.length > 0, JSON.stringify(rec));
    assert.ok(rec.mutants.every((m) => m.file === "src/calc.mjs"));
  } finally { p.cleanup(); }
});

test("D6: nothing to mutate is a recorded reason, printed as such, with no baseline spent", () => {
  const p = project({ codeFile: "docs/calc.md", provedTouches: ["docs/calc.md"] });
  try {
    const r = ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const rec = p.result();
    assert.match(rec.skipped_reason ?? "", /nothing to mutate/);
    assert.equal(rec.runs, 0);
    assert.match(r.out, /nothing to mutate/);
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- D7: a survivor is confirmed by a wider run

const ALL_TEST = ["import { LIMIT } from '../src/calc.mjs';", "if (LIMIT !== 3) { console.log('not ok 1 - limit'); process.exitCode = 1; } else console.log('ok 1 - limit');", ""].join("\n");

test("D7: a survivor the wider tier kills is `covered outside the story's tests`, not a finding; the runs are counted", () => {
  const p = project({ extraConfig: [], extraFiles: {} });
  try {
    writeFileSync(join(p.repo, "test/all.test.mjs"), ALL_TEST);
    p.git("add", "-A"); p.git("commit", "-qm", "P002 more tests");
    const cfg = readFileSync(join(p.d, "config.md"), "utf8").replace("---\nconfig_version: 5", "---\nconfig_version: 5\ntest_commands:\n  unit: \"node test/all.test.mjs\"");
    writeFileSync(join(p.d, "config.md"), cfg);
    const r = ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const rec = p.result();
    const m = rec.mutants.find((x) => /LIMIT/.test(x.before));
    assert.equal(m.result, "covered", JSON.stringify(rec.mutants));
    assert.equal(record.unresolved(rec).length, 0);
    assert.match(r.out, /1 covered outside the story's tests/);
    assert.ok(rec.confirm_runs >= 1, "the cost line counts the extra runs");
    assert.match(r.out, /wider run/);
  } finally { p.cleanup(); }
});

test("D7: a survivor the wider tier does not kill stays a survivor", () => {
  const p = project();
  try {
    const cfg = readFileSync(join(p.d, "config.md"), "utf8").replace("---\nconfig_version: 5", "---\nconfig_version: 5\ntest_commands:\n  unit: \"node test/calc.test.mjs\"");
    writeFileSync(join(p.d, "config.md"), cfg);
    ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    const m = p.result().mutants.find((x) => /LIMIT/.test(x.before));
    assert.equal(m.result, "survived");
    assert.equal(m.confirmed, "unit");
  } finally { p.cleanup(); }
});

// ---------------------------------------------------------------- D9: the build log stays in the capture

test("D9: the test command's output goes to the capture, not to the caller", () => {
  const p = project();
  try {
    const r = ok(p.data(["mutation", "run", "--story", "S001"]), "run");
    assert.doesNotMatch(r.err + r.out, /eleven is big/);
  } finally { p.cleanup(); }
});
