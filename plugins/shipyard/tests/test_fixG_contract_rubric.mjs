/** fixG: contract gaps reopen when their step leaves the plan; the owner's own rules have a verb; small rubric fixes. Run: node --test tests/test_fixG_contract_rubric.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fixture } from "./fixG_fixture.mjs";
import { proposeRules, storyClaims } from "../bin/rubric.mjs";

function unstarted(f) {
  const sp = join(f.d, "sprints/current/SPRINT.md");
  writeFileSync(sp, readFileSync(sp, "utf8").replace(/started_at:.*\n/, "").replace("Tasks: [P001, P002]", "Tasks: [P001, P002, P003]"));
  f.step("P003", "S001", "pending");
  return sp;
}

test("#10 a plan resolution is open again when none of its steps is still in the plan", () => {
  const f = fixture();
  try {
    const sp = unstarted(f);
    f.cli("sprint", "contract-review", "record", "--story", "S001", "--returns", f.ret("c.md", "STORY: S001\nGAP wiring: nothing builds the pay screen\n"));
    let r = f.cli("sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G1", "--plan", "P003: builds the pay screen");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(f.cli("sprint", "contract-review", "check").status, 0);
    writeFileSync(sp, readFileSync(sp, "utf8").replace("Tasks: [P001, P002, P003]", "Tasks: [P001, P002, P004]"));
    f.step("P004", "S001", "pending");
    r = f.cli("sprint", "contract-review", "check");
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stdout + r.stderr, /G1/);
    assert.match(r.stdout + r.stderr, /P003 is no longer in the plan/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#10 the step a resolution names must be one of the story's own", () => {
  const f = fixture();
  try {
    unstarted(f);
    f.cli("sprint", "contract-review", "record", "--story", "S001", "--returns", f.ret("c.md", "STORY: S001\nGAP wiring: nothing builds the pay screen\n"));
    const r = f.cli("sprint", "contract-review", "resolve", "--story", "S001", "--gap", "G1", "--plan", "P002: the other story's step");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /P002 belongs to S002/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#9 a shared literal with a backtick or a newline never becomes a done rule", () => {
  const f = (snippet, i) => ({ class: "template-x", file: `src/${i}.ts`, summary: `s${i}`, snippet });
  // one round per finding: a class counts once per story and round
  const ledger = { stories: { S001: { rounds: [f("x = `${a}", 1), f("x = `${b}", 2), f("x = `${c}", 3)].map((x, i) => ({ round: i + 1, findings_list: [x] })) } } };
  const p = proposeRules({ ledger })[0];
  assert.ok(p, "the class is still proposed as a rule");
  assert.equal(p.done_rule, null);
});

test("(i) the owner's own rule: rubric add and rubric done-rule add, each only with --answer", () => {
  const f = fixture();
  try {
    let r = f.cli("rubric", "add", "--kind", "code", "--rule", "no network call in a view model");
    assert.equal(r.status, 2);
    r = f.cli("rubric", "add", "--kind", "code", "--rule", "no network call in a view model", "--answer", "add that rule, views stay pure");
    assert.equal(r.status, 0, r.stderr);
    const rub = readFileSync(join(f.d, "rubric.md"), "utf8");
    assert.match(rub, /^- \[code\] own-[a-z0-9-]+: no network call in a view model \(draft\)$/m);
    r = f.cli("rubric", "add", "--kind", "code", "--rule", "no network call in a view model", "--answer", "again");
    assert.match(r.stdout, /already/);
    r = f.cli("rubric", "done-rule", "add", "no debug output `absent:console\\.log`");
    assert.equal(r.status, 2);
    r = f.cli("rubric", "done-rule", "add", "no debug output `absent:console\\.log`", "--answer", "no console output in shipped code");
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(join(f.d, "done.md"), "utf8"), /^- no debug output `absent:console\\\.log`$/m);
    r = f.cli("rubric", "done-rule", "add", "bad `absent:a*a*b`", "--answer", "x");
    assert.equal(r.status, 3, "a check the done list would refuse is not written");
    assert.ok(f.events().some((e) => e.type === "rubric_rule_added" && e.answer === "add that rule, views stay pure"));
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("#29 rubric add --id <built-in id> replaces the plugin rule for the project, and the usage and the deny text say so", () => {
  const f = fixture();
  try {
    let r = f.cli("rubric", "add", "--kind", "code", "--id", "rb-code-refusal-logged");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--id <built-in id> \(rb-…\) replaces that plugin rule for this project/);
    const text = "A library refuses with an exception and writes no log record.";
    r = f.cli("rubric", "add", "--kind", "code", "--id", "rb-code-refusal-logged", "--rule", text, "--answer", "invoicekit is a library", "--must");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /rb-code-refusal-logged is a built-in rule: this row replaces it for this project/);
    const rules = JSON.parse(f.cli("rubric", "--for", "code", "--json").stdout).rules.filter((x) => x.id === "rb-code-refusal-logged");
    assert.deepEqual(rules.map((x) => [x.rule, x.source]), [[text, "project"]], "the builders get the project's text, once");
    r = f.cli("rubric", "add", "--kind", "tests", "--id", "rb-code-placement", "--rule", "x", "--answer", "y");
    assert.match(r.stdout, /rb-code-placement is a built-in code rule; a tests row does not replace it/);
    const hook = readFileSync(join(import.meta.dirname, "..", "bin", "hooks", "auto-approve-data.mjs"), "utf8");
    assert.match(hook, /replace a plugin rule for this project: shipyard-data rubric add --kind <code\|tests\|ui> --id <rb-id>/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("(j) rubric open --json reads the flag as a flag", () => {
  const f = fixture();
  try {
    const r = f.cli("rubric", "open", "--json", "P001");
    assert.doesNotMatch(r.stdout, /--json: no return/);
    const j = JSON.parse(r.stdout);
    assert.equal(j.step, "P001");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("(j) no 'rules stated by 0 of N' for returns written before the rubric existed", () => {
  const old = storyClaims({ returns: [{ task: "P001" }, { task: "P002" }] });
  assert.doesNotMatch(old.line, /rules stated/);
  const now = storyClaims({ returns: [{ task: "P001", rubric: "not stated" }, { task: "P002", rubric: [{ id: "rb-x", state: "ok" }] }] });
  assert.match(now.line, /rules stated by 1 of 2/);
});
