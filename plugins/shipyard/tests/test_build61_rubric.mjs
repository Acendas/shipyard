/**
 * One rubric, two readers (after 4.1.1). On a real five-story sprint 22 review
 * fixes were judged by rules the builder was never told, and 33 more were tests
 * that did not assert their Then or staged the Given by hand. The builder now
 * gets a short rubric derived from the reviewer's standards file: the same
 * lines, the same ids, never a second copy.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRubric, rubricFor, RUBRIC_CAP, PROJECT_RULE_CAP, STANDARDS_PATH, parseClaims } from "../bin/rubric.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const STANDARDS = readFileSync(join(ROOT, "project-files", "references", "code-quality-standards.md"), "utf8");

function data({ rubricMd = null, config = "---\n---\n", steps = {}, stories = {} } = {}) {
  const d = mkdtempSync(join(tmpdir(), "rubric-"));
  for (const s of ["sprints/current", "spec/steps", "spec/stories"]) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, "config.md"), config);
  if (rubricMd !== null) writeFileSync(join(d, "rubric.md"), rubricMd);
  for (const [id, fm] of Object.entries(steps)) writeFileSync(join(d, "spec", "steps", `${id}-x.md`), `---\nid: ${id}\ntype: step\n${fm}---\n\n# ${id}\n`);
  for (const [id, fm] of Object.entries(stories)) writeFileSync(join(d, "spec", "stories", `${id}-x.md`), `---\nid: ${id}\ntype: story\n${fm}---\n\n# ${id}\n`);
  return d;
}
const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

test("the digest is the marked lines of the standards file, word for word", () => {
  const rows = readRubric(STANDARDS);
  assert.ok(rows.length >= 14, `expected the marked rows, got ${rows.length}`);
  for (const r of rows) {
    assert.match(r.id, /^rb-(code|tests|ui)-[a-z0-9-]+$/);
    assert.equal(r.kind, r.id.split("-")[1]);
    assert.ok(["verified", "draft"].includes(r.status));
    // The rule text is the bullet that follows the marker, not a copy kept elsewhere.
    const words = r.rule.split(/\s+/).slice(0, 6).join(" ");
    assert.ok(STANDARDS.replace(/\s+/g, " ").includes(words), `${r.id}: "${words}" is not in the standards file`);
  }
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, "ids are unique");
  assert.equal(STANDARDS_PATH.endsWith(join("project-files", "references", "code-quality-standards.md")), true);
});

test("each kind gives 5 to 8 rules, and a UI step stays within 8", () => {
  const rows = readRubric(STANDARDS);
  for (const kind of ["code", "tests"]) {
    const n = rows.filter((r) => r.kind === kind).length;
    assert.ok(n >= 5 && n <= 8, `${kind}: ${n} rules`);
  }
  const d = data();
  const ui = rubricFor({ kind: "ui", dataDir: d });
  assert.ok(ui.rules.length >= 5 && ui.rules.length <= RUBRIC_CAP, `ui: ${ui.rules.length}`);
  assert.ok(ui.rules.some((r) => r.kind === "ui") && ui.rules.some((r) => r.kind === "code"), "a UI step gets the code rules and the UI rules");
});

test("the rubric carries the causes the sprint showed", () => {
  const ids = readRubric(STANDARDS).map((r) => r.id);
  for (const want of ["rb-code-no-silent-failure", "rb-code-refusal-logged", "rb-code-closed-set-exhaustive", "rb-code-no-literal-where-token", "rb-code-placement",
    "rb-tests-then-asserted", "rb-tests-given-staged", "rb-tests-one-scenario-once", "rb-tests-no-restating", "rb-tests-real-wiring", "rb-tests-shared-fixtures",
    "rb-ui-states", "rb-ui-accessible-name", "rb-ui-fits-container"]) assert.ok(ids.includes(want), `missing ${want}`);
});

test("the reviewer body cites every rubric id (one rubric, two readers)", () => {
  const reviewer = readFileSync(join(ROOT, "agents", "shipyard-code-reviewer.md"), "utf8");
  const missing = readRubric(STANDARDS).map((r) => r.id).filter((id) => !reviewer.includes(id));
  assert.deepEqual(missing, [], "the code reviewer must name each rubric id it judges");
});

test("--step picks the kind: a test step gets tests rules, a step of a UI story gets UI rules, and its endings ride along", () => {
  const d = data({
    steps: { P001: "story: S001\nproves: [AC-1]\n", P002: "story: S002\ntouches: [src/a.ts]\nendings: [ok, refused-empty, timeout]\n", P003: "story: S001\ntouches: [src/b.ts]\n" },
    stories: { S001: "status: approved\n", S002: "status: approved\nui: true\n" },
  });
  assert.equal(rubricFor({ step: "P001", dataDir: d }).kind, "tests");
  const p2 = rubricFor({ step: "P002", dataDir: d });
  assert.equal(p2.kind, "ui");
  assert.deepEqual(p2.endings, ["ok", "refused-empty", "timeout"]);
  const p3 = rubricFor({ step: "P003", dataDir: d });
  assert.equal(p3.kind, "code");
  assert.deepEqual(p3.endings, []);
  // Unreadable step: the code rules, never an error.
  assert.equal(rubricFor({ step: "P999", dataDir: d }).kind, "code");
});

test("a project adds its own rules, merged by id and bounded", () => {
  const extra = Array.from({ length: 7 }, (_, i) => `- [code] proj-rule-${i}: project rule number ${i}`).join("\n");
  const d = data({
    rubricMd: `# Project rubric\n\n- [tests] proj-fixtures: doubles come from the shared test fixtures folder (draft)\n${extra}\n- [code] rb-code-placement: types live in the domain layer, mapping in the wiring layer\n`,
    config: "---\nrubric:\n  code: .claude/rules/layers.md, .claude/rules/naming.md\n  tests: .claude/rules/test-doubles.md\n---\n",
  });
  const code = rubricFor({ kind: "code", dataDir: d });
  const placement = code.rules.find((r) => r.id === "rb-code-placement");
  assert.equal(placement.rule, "types live in the domain layer, mapping in the wiring layer", "a project row replaces the built-in row of the same id");
  assert.equal(placement.source, "project");
  const added = code.rules.filter((r) => r.id.startsWith("proj-rule-"));
  assert.equal(added.length, PROJECT_RULE_CAP, "project rows past the cap are dropped");
  assert.ok(code.dropped > 0);
  assert.deepEqual(code.files, [".claude/rules/layers.md", ".claude/rules/naming.md"]);
  const tests = rubricFor({ kind: "tests", dataDir: d });
  const own = tests.rules.find((r) => r.id === "proj-fixtures");
  assert.equal(own.status, "draft");
  assert.deepEqual(tests.files, [".claude/rules/test-doubles.md"]);
});

test("the CLI prints must and warn lines, the cap, and the return line; --json and --write agree", () => {
  const d = data({ steps: { P010: "story: S001\ntouches: [src/a.ts]\nendings: [ok, refused]\n" }, stories: { S001: "status: approved\n" } });
  const r = cli(["rubric", "--step", "P010", "--data-dir", d]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /RUBRIC · code · P010/);
  assert.match(r.stdout, /must +rb-code-no-silent-failure/);
  assert.match(r.stdout, /warn +rb-code-/);
  assert.match(r.stdout, /at most \d+ rules/);
  assert.match(r.stdout, /rubric=<id>:ok\|na:<reason>\|open:<reason>/);
  assert.match(r.stdout, /Endings: ok ; refused/);
  const j = JSON.parse(cli(["rubric", "--step", "P010", "--json", "--data-dir", d]).stdout);
  assert.equal(j.kind, "code");
  assert.ok(j.rules.every((x) => x.id && x.rule && x.status));
  const w = cli(["rubric", "--step", "P010", "--write", "--data-dir", d]);
  assert.equal(w.status, 0, w.stderr);
  const path = w.stdout.trim().split("\n").pop();
  assert.ok(existsSync(path), path);
  assert.ok(path.startsWith(join(d, "sprints", "current")));
  const text = readFileSync(path, "utf8");
  for (const x of j.rules) assert.ok(text.includes(x.id));
  const f = cli(["rubric", "--for", "tests", "--data-dir", d]);
  assert.match(f.stdout, /RUBRIC · tests/);
  assert.match(f.stdout, /rb-tests-then-asserted/);
  assert.equal(cli(["rubric", "--for", "nope", "--data-dir", d]).status, 2);
});

test("claims parse ok, na and open with reasons that hold commas and colons; junk is kept, never thrown", () => {
  const c = parseClaims("rb-code-placement:ok,rb-code-refusal-logged:na:no refusal in this unit, not touched,rb-tests-given-staged:open:the stage needs the real cart: see note");
  assert.deepEqual(c.items.map((x) => [x.id, x.state]), [["rb-code-placement", "ok"], ["rb-code-refusal-logged", "na"], ["rb-tests-given-staged", "open"]]);
  assert.equal(c.items[1].reason, "no refusal in this unit, not touched");
  assert.equal(c.items[2].reason, "the stage needs the real cart: see note");
  const e = parseClaims("ok:handled,refused-empty:open:no message yet", "endings");
  assert.deepEqual(e.items.map((x) => [x.id, x.state]), [["ok", "handled"], ["refused-empty", "open"]]);
  const j = parseClaims("garbage without a state");
  assert.equal(j.items.length, 0);
  assert.equal(j.unparsed, "garbage without a state");
});
