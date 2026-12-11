/**
 * fixF (rev-E F5): with mutation off (`execution.mutants_per_story: 0`, the
 * default) a mutation record left by an earlier run is display only: it adds
 * no finding, overrules no approve and holds no story. With mutation on, a
 * survivor still overrules an approve.
 *
 * Run: node --test tests/test_fixF_mutation_off.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fixture, RET } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";

const cfg = (n) => `---\nexecution:\n  mutants_per_story: ${n}\n---\n`;
const SURVIVOR = JSON.stringify({ story: "S001", sprint: "sprint-001", budget: 6, test_files: ["src/a.test.ts"], mutants: [{ id: "M1", file: "src/a.ts", line: 3, op: "x", before: "a", after: "b", result: "survived" }], baseline: "green" });
function leftover(f, kind) {
  mkdirSync(f.d + "/sprints/current/mutation", { recursive: true });
  writeFileSync(f.d + "/sprints/current/mutation/S001.json", kind === "unreadable" ? "{not json" : SURVIVOR);
}
const approve = (f) => f.cli("story-review", "record", "S001", "--verdict", "approve", "--code", "CLEAN", "--returns", f.ret("r1.md", RET(["src/a.ts", "src/b.ts"], [])));

for (const kind of ["survivor", "unreadable"]) {
  test(`F5: mutation off, a leftover ${kind} record neither adds a finding nor overrules the approve`, () => {
    const f = fixture({ config: cfg(0) });
    try {
      leftover(f, kind);
      const r = approve(f);
      assert.equal(r.status, 0, r.stderr + r.stdout);
      const s = storySettled(f.events(), "S001", "sprint-001");
      assert.equal(s.settled, true, JSON.stringify(s));
      assert.notEqual(s.overruled, true);
      const ev = f.events().filter((e) => e.type === "story_reviewed").pop();
      assert.notEqual(ev.approve_overruled, true, ev.overruled_by);
    } finally { rmSync(f.base, { recursive: true, force: true }); }
  });
}

test("F5: mutation on, a survivor still overrules the approve", () => {
  const f = fixture({ config: cfg(6) });
  try {
    leftover(f, "survivor");
    approve(f);
    const s = storySettled(f.events(), "S001", "sprint-001");
    assert.equal(s.settled, false, JSON.stringify(s));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
