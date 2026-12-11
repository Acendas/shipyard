/**
 * The return says it (after 4.1.1): a builder names each rubric rule and each
 * ending of its step as held, not applicable or open. The words are recorded in
 * the return artifact and the event; a missing line is recorded as "not stated"
 * and warned, never refused (a return is a capture path, like `not-checked=`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const SHA = "a".repeat(40);

function data(stepFm = "story: S001\ntouches: [src/a.ts]\n") {
  const d = mkdtempSync(join(tmpdir(), "claims-"));
  for (const s of ["sprints/current", "spec/steps", "spec/stories"]) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, "config.md"), "---\n---\n");
  writeFileSync(join(d, "spec", "steps", "P001-x.md"), `---\nid: P001\ntype: step\n${stepFm}---\n\n# P001\n`);
  return d;
}
const ret = (d, extra) => spawnSync(process.execPath, [CLI, "task-return", "P001", "status=COMPLETE", `commit=${SHA}`, "probe-exit=0", ...extra, "--data-dir", d], { encoding: "utf8" });
const artifact = (d) => JSON.parse(readFileSync(join(d, "sprints", "current", ".subagent-returns", "P001.json"), "utf8"));
const events = (d) => readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("rubric= and endings= are recorded item by item, in the artifact and the event", () => {
  const d = data("story: S001\ntouches: [src/a.ts]\nendings: [ok, refused-empty]\n");
  const r = ret(d, ["rubric=rb-code-placement:ok,rb-code-refusal-logged:open:the refusal is shown, not logged yet", "endings=ok:handled,refused-empty:open:no message"]);
  assert.equal(r.status, 0, r.stderr);
  const a = artifact(d);
  assert.deepEqual(a.rubric.map((x) => [x.id, x.state]), [["rb-code-placement", "ok"], ["rb-code-refusal-logged", "open"]]);
  assert.equal(a.rubric[1].reason, "the refusal is shown, not logged yet");
  assert.deepEqual(a.endings.map((x) => [x.id, x.state]), [["ok", "handled"], ["refused-empty", "open"]]);
  const e = events(d).find((x) => x.type === "task_return_recorded");
  assert.equal(e.rubric_stated, true);
  assert.equal(e.rubric_open, "rb-code-refusal-logged");
  assert.equal(e.endings_open, "refused-empty");
});

test("a reason the shell split into several words is still one reason, never exit 2", () => {
  const d = data();
  const r = ret(d, ["rubric=rb-code-placement:na:no", "new", "file", "here,rb-code-no-silent-failure:ok"]);
  assert.equal(r.status, 0, r.stderr);
  const a = artifact(d);
  assert.equal(a.rubric[0].reason, "no new file here");
  assert.equal(a.rubric[1].state, "ok");
});

test("a missing rubric is recorded as not stated and warned, never refused", () => {
  const d = data("story: S001\ntouches: [src/a.ts]\nendings: [ok]\n");
  const r = ret(d, []);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "", "the return itself stays quiet; the gate reads the warning back");
  const a = artifact(d);
  assert.equal(a.rubric, "not stated");
  assert.equal(a.endings, "not stated");
  assert.equal(events(d).find((x) => x.type === "task_return_recorded").rubric_stated, false);
  const o = spawnSync(process.execPath, [CLI, "rubric", "open", "P001", "--data-dir", d], { encoding: "utf8" });
  assert.equal(o.status, 0, "not stated is a warning, never an exit 3");
  assert.match(o.stdout, /P001 rubric: not stated/);
  assert.match(o.stdout, /P001 endings: not stated/);
});

test("a step with no endings field owes no endings line", () => {
  const d = data();
  const r = ret(d, ["rubric=rb-code-placement:ok"]);
  assert.equal(r.status, 0);
  assert.equal(artifact(d).endings, undefined);
});

test("a line that does not parse is kept raw and warned, the return still lands", () => {
  const d = data();
  const r = ret(d, ["rubric=all fine really"]);
  assert.equal(r.status, 0, r.stderr);
  const a = artifact(d);
  assert.deepEqual(a.rubric, []);
  assert.match(a.claims_unparsed, /all fine really/);
});

test("rubric open reads the record: exit 3 with the open items, 0 when none", () => {
  const d = data();
  ret(d, ["rubric=rb-code-placement:ok,rb-tests-given-staged:open:stage built by hand"]);
  const o = spawnSync(process.execPath, [CLI, "rubric", "open", "P001", "--data-dir", d], { encoding: "utf8" });
  assert.equal(o.status, 3);
  assert.match(o.stdout, /open +rb-tests-given-staged: stage built by hand/);
  const d2 = data();
  ret(d2, ["rubric=rb-code-placement:ok"]);
  const o2 = spawnSync(process.execPath, [CLI, "rubric", "open", "P001", "--data-dir", d2], { encoding: "utf8" });
  assert.equal(o2.status, 0);
  assert.match(o2.stdout, /nothing open/);
});

test("a blocked return owes no rubric and gets no warning", () => {
  const d = data();
  const r = spawnSync(process.execPath, [CLI, "task-return", "P001", "status=BLOCKED", "escalation-code=design_ambiguity", "--data-dir", d], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
});
