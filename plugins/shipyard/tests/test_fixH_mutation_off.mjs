/**
 * fixH (rev-F G2): with mutation off (`execution.mutants_per_story` 0 or
 * unset), `mutation run` and `mutation recheck` say "mutation: off", run
 * nothing and write nothing, also when an earlier record has pending
 * mutants. `show` still prints the record.
 *
 * Run: node --test tests/test_fixH_mutation_off.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, ROOT } from "./fixG_fixture.mjs";

const REC = (f) => ({ story: "S001", sprint: "sprint-001", budget: 6, base: f.b0, command: "grep -c line src/a.ts", test_files: ["src/a.test.ts"], skipped_files: [], baseline: null,
  mutants: [{ id: "M1", file: "src/a.ts", line: 3, op: "flip", before: "a line 3", after: "MUTANT line 3", result: "pending" }], runs: 0, seconds: 0, skipped_reason: null });

function leftover(f) {
  mkdirSync(join(f.d, "sprints/current/mutation"), { recursive: true });
  const p = join(f.d, "sprints/current/mutation/S001.json");
  writeFileSync(p, JSON.stringify(REC(f)));
  return p;
}
function mutation(f, ...args) {
  const env = { ...process.env, SHIPYARD_DATA: f.d, CLAUDE_PLUGIN_DATA: join(f.base, "plugdata") };
  delete env.CLAUDE_PROJECT_DIR; delete env.CLAUDE_CODE_SESSION_ID;
  const go = () => spawnSync(process.execPath, [join(ROOT, "bin/shipyard-data.mjs"), "mutation", ...args, "--data-dir", f.d], { cwd: f.repo, env, encoding: "utf8", timeout: 120000 });
  let r = go();
  // An older build may first ask for its run folder: give it one so the test sees what the pass does.
  const m = r.stderr.match(/record this run in (\S+), not in/);
  if (m) { mkdirSync(dirname(m[1]), { recursive: true }); symlinkSync(f.d, m[1]); r = go(); }
  return r;
}

for (const sub of ["run", "recheck"]) {
  test(`G2: mutation off, a leftover pending record: \`mutation ${sub}\` says off, runs nothing, writes nothing`, () => {
    const f = fixture();
    try {
      const p = leftover(f);
      const before = readFileSync(p, "utf8");
      const src = readFileSync(join(f.repo, "src/a.ts"), "utf8");
      const r = mutation(f, sub, "--story", "S001");
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(r.stdout.trim(), "mutation: off (execution.mutants_per_story: 0)");
      assert.equal(readFileSync(p, "utf8"), before, "the record is unchanged");
      assert.equal(readFileSync(join(f.repo, "src/a.ts"), "utf8"), src, "the checkout is unchanged");
      assert.ok(!f.events().some((e) => e.type === "command_run" || String(e.type).startsWith("mutation")), "nothing ran");
    } finally { rmSync(f.base, { recursive: true, force: true }); }
  });
}

test("G2 control: `mutation show` still prints a leftover record", () => {
  const f = fixture();
  try {
    leftover(f);
    const r = mutation(f, "show", "--story", "S001");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^S001 /);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
