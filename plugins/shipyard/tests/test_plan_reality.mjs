/** 4.1.1: the plan is checked against the code it calls, the project gates at its milestones, and what it changes. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planScore, renderScore, lookupInCode, nearNames } from "../bin/plan-score.mjs";
import { readsLanguage } from "../bin/code-map.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function fixture({ projectRoot = "temp" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "planreal-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  mkdirSync(join(base, "proj", "src"), { recursive: true });
  writeFileSync(join(d, ".project-root"), `${projectRoot === "temp" ? join(base, "proj") : projectRoot}\n`);
  writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\nexecution:\n  impact_map: false\n  probe_must_fail_first: false\n---\n");
  const list = (k, v) => (v ? `${k}: [${v.map((x) => JSON.stringify(x)).join(", ")}]\n` : "");
  const step = (id, o = {}) => writeFileSync(join(d, "spec/steps", `${id}-x.md`),
    `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${o.story ?? "S001"}\nstatus: approved\neffort: S\n` +
    `dependencies: [${(o.deps ?? []).join(", ")}]\n${list("touches", o.touches ?? [`src/${id}.ts`])}` +
    `${o.unit ? "unit: true\n" : ""}${o.foundation ? "foundation: true\n" : ""}${o.spec_text ? "spec_text: true\n" : ""}` +
    `${list("gives", o.gives)}${list("uses", o.uses)}${list("proves", o.proves)}${list("proved_by", o.proved_by)}---\n`);
  const sprint = (waves, { started = false } = {}) => writeFileSync(join(d, "sprints/current/SPRINT.md"),
    `---\nid: sprint-007\nstatus: ${started ? "active" : "planned"}\nexecution_mode: task\nstories: [S001]\n${started ? "started_at: 2026-12-10T08:00:00Z\n" : ""}---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}\n${w.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
  const code = (rel, text) => { mkdirSync(dirname(join(base, "proj", rel)), { recursive: true }); writeFileSync(join(base, "proj", rel), text); };
  return { base, d, step, sprint, code };
}
const withFixture = (opts, fn) => { const f = fixture(opts); try { fn(f); } finally { rmSync(f.base, { recursive: true, force: true }); } };
const lines = (list, prefix) => list.filter((p) => p.startsWith(prefix));

// ---- B: uses against today's code (finding 35)

test("uses: a name the map does not see in a file it reads is a note with the closest names, never a problem (review 413 #5)", () => withFixture({}, (f) => {
  f.code("src/cart.ts", "export function addItem(c) { return c; }\nexport function removeItem(c) { return c; }\n");
  f.step("P001", { unit: true, proved_by: ["AC-1"], uses: ["src/cart.ts#addItem(c)", "src/cart.ts#addItems(c)"] });
  f.step("P002", { proves: ["AC-1"] });
  f.sprint([["P001", "P002"]]);
  const s = planScore(f.d);
  assert.deepEqual(lines(s.problems, "uses:"), []);
  const u = lines(s.notes, "uses: P001");
  assert.equal(u.length, 1, s.notes.join("\n"));
  assert.match(u[0], /^uses: P001 uses src\/cart\.ts#addItems, but src\/cart\.ts shows no addItems .*did you mean addItem/);
}));

test("413 #5: real definitions the map cannot see (barrels, constants, grouped types, re-exports, macros) never refuse a plan", () => withFixture({}, (f) => {
  f.code("src/index.ts", "export { Cart } from './cart';\nexport type { Money } from './money';\nexport { a as Total };\n");
  f.code("src/config.py", "MAX_RETRIES = 3\nTotal = namedtuple('Total', 'a')\n");
  f.code("src/cart.go", "package cart\ntype (\n  Cart struct{}\n)\n");
  f.code("src/lib.rs", "pub use crate::cart::Cart;\n");
  f.code("src/game.h", "#define MAX_PLAYERS 4\n");
  f.step("P001", { uses: ["src/index.ts#Cart", "src/index.ts#Money", "src/index.ts#Total", "src/config.py#MAX_RETRIES", "src/config.py#Total", "src/cart.go#Cart", "src/lib.rs#Cart", "src/game.h#MAX_PLAYERS"] });
  f.sprint([["P001"]]);
  assert.deepEqual(lines(planScore(f.d).problems, "uses:"), []);
}));

test("413 #5: a missing file stays a problem; the owner's --accept uses --story clears it for that story only", () => withFixture({}, (f) => {
  f.step("P001", { uses: ["src/money.ts#formatMoney(m)"] });
  f.step("P002", { story: "S002", uses: ["src/tax.ts#rate"] });
  f.sprint([["P001", "P002"]]);
  assert.equal(lines(planScore(f.d).problems, "uses:").length, 2);
  const cli = (...a) => spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "sprint", "plan-score", ...a, "--data-dir", f.d], { encoding: "utf8" });
  assert.equal(cli("--accept", "uses", "--answer", "the module comes from a generator").status, 2, "--accept uses needs --story");
  const r = cli("--accept", "uses", "--story", "S001", "--answer", "the module comes from a generator");
  assert.equal(r.status, 0, r.stderr);
  const s = planScore(f.d);
  const u = lines(s.problems, "uses:");
  assert.equal(u.length, 1);
  assert.match(u[0], /P002/);
  assert.match(u[0], /--accept uses --story S002/, "the refusal names the owner's way through");
  assert.match(s.notes.join("\n"), /P001 uses src\/money\.ts#formatMoney/);
}));

test("uses: a file that does not exist and that no step writes is a problem in any language", () => withFixture({}, (f) => {
  f.step("P001", { uses: ["src/money.ts#formatMoney(m)"] });
  f.sprint([["P001"]]);
  const u = lines(planScore(f.d).problems, "uses:");
  assert.equal(u.length, 1);
  assert.match(u[0], /src\/money\.ts does not exist/);
}));

test("uses: a file a step of the plan writes, a package, a member name and no project folder are notes, never problems", () => withFixture({}, (f) => {
  f.step("P001", { touches: ["src/new.ts"] });
  f.code("src/cart.ts", "export class Cart {}\n");
  f.step("P002", { deps: ["P001"], uses: ["src/new.ts#make()", "react#useState", "src/cart.ts#Cart.items: Item[]"] });
  f.sprint([["P001"], ["P002"]]);
  const s = planScore(f.d);
  assert.deepEqual(lines(s.problems, "uses:"), []);
  assert.equal(lines(s.notes, "uses:").length, 3, s.notes.join("\n"));
  assert.match(s.notes.join("\n"), /writes the file[\s\S]*a package[\s\S]*a member/);
  assert.match(renderScore(s), /not counted/);
}));

test("uses: a language the map cannot read is a note, never a problem", () => withFixture({}, (f) => {
  f.code("src/game.lua", "local function spawn() end\n");
  f.step("P001", { uses: ["src/game.lua#spawnAll()"] });
  f.sprint([["P001"]]);
  const s = planScore(f.d);
  assert.deepEqual(lines(s.problems, "uses:"), []);
  assert.match(lines(s.notes, "uses:")[0], /cannot read \.lua/);
}));

test("uses: a missing file whose folder is not in the project (a sub-folder project not learnt yet) is a note", () => withFixture({}, (f) => {
  f.step("P001", { uses: ["app/src/money.ts#formatMoney(m)"] });
  f.sprint([["P001"]]);
  const s = planScore(f.d);
  assert.deepEqual(lines(s.problems, "uses:"), []);
  assert.match(s.notes.join("\n"), /no folder app\/src in the project/);
}));

test("uses: with no project folder recorded nothing is refused", () => withFixture({ projectRoot: "/nonexistent" }, (f) => {
  f.step("P001", { uses: ["src/money.ts#formatMoney(m)"] });
  f.sprint([["P001"]]);
  const s = planScore(f.d);
  assert.deepEqual(s.problems, []);
  assert.match(s.notes.join("\n"), /no project folder recorded/);
}));

test("uses: a started sprint is never held; the same finding is a note", () => withFixture({}, (f) => {
  f.step("P001", { uses: ["src/money.ts#formatMoney(m)"] });
  f.sprint([["P001"]], { started: true });
  const s = planScore(f.d);
  assert.deepEqual(s.problems, []);
  assert.match(s.notes.join("\n"), /^uses: P001 uses src\/money\.ts#formatMoney/m);
}));

test("readsLanguage: a type the map reads, with or without the dot; others are not read", () => {
  assert.equal(readsLanguage(".ts"), true);
  assert.equal(readsLanguage("kt"), true);
  assert.equal(readsLanguage(".xml"), false);
  assert.equal(readsLanguage(""), false);
});

test("nearNames: case, containment and two edits", () => {
  assert.deepEqual(nearNames("addItems", ["addItem", "removeItem", "total"]), ["addItem"]);
  assert.deepEqual(nearNames("cartTotal", ["CartTotal", "zzz"]), ["CartTotal"]);
  assert.equal(lookupInCode("/x", null, "src/a.ts#b").answer, "unknown");
});

// ---- C: the project gate at each milestone (finding 36)

test("gate: scenario text at the first milestone with its tests later is a problem; the owner's word clears it", () => withFixture({}, (f) => {
  f.step("P001", { foundation: true, spec_text: true, touches: ["features/cart.feature"] });
  f.step("P002", { deps: ["P001"], unit: true, proved_by: ["AC-1"] });
  f.step("P003", { deps: ["P002"], proves: ["AC-1"] });
  f.sprint([["P001"], ["P002"], ["P003"]]);
  const g = lines(planScore(f.d).problems, "gate:");
  assert.equal(g.length, 1, g.join("\n"));
  assert.match(g[0], /scenario text of S001 lands in wave 1 \(P001\), its tests in wave 3 \(P003\).*wave 1 milestone/);
  assert.match(g[0], /--accept gate --story S001 --answer/);
  const cli = (...a) => spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "sprint", "plan-score", ...a, "--data-dir", f.d], { encoding: "utf8" });
  assert.equal(cli("--accept", "gate", "--story", "S001", "--answer", "ok").status, 2, "a one-word answer is not the owner's words");
  const r = cli("--accept", "gate", "--story", "S001", "--answer", "the gate runs only at the end here");
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(f.d, ".shipyard-events.jsonl"), "utf8"), /"plan_exception_recorded"/);
  assert.deepEqual(lines(planScore(f.d).problems, "gate:"), []);
}));

test("gate: a .feature file in touches marks the text; tests at the milestone, no milestone, and a started sprint pass", () => withFixture({}, (f) => {
  f.step("P001", { foundation: true, touches: ["features/cart.feature"] });
  f.step("P002", { proves: ["AC-1"], touches: ["test/cart.test.ts"] });
  f.step("P003", { deps: ["P001"], proves: ["AC-2"] });
  f.sprint([["P001", "P002"], ["P003"]]);
  assert.equal(lines(planScore(f.d).problems, "gate:").length, 1, "P003 comes after the milestone");
  f.sprint([["P001", "P002"], ["P003"]], { started: true });
  const s = planScore(f.d);
  assert.deepEqual(lines(s.problems, "gate:"), []);
  assert.equal(lines(s.notes, "gate:").length, 1);
  f.step("P001", { touches: ["features/cart.feature"] }); // no foundation: the only milestone is the sprint end
  f.sprint([["P001", "P002"], ["P003"]]);
  assert.deepEqual(lines(planScore(f.d).problems, "gate:"), []);
}));

// ---- the plan half of ticket coverage (finding 28)

test("behaviour: a unit no scenario names and a borrowed proved_by are listed for the owner, never counted", () => withFixture({}, (f) => {
  f.step("P001", { unit: true, touches: ["src/pay.ts"], probe: undefined });
  f.step("P002", { unit: true, proved_by: ["AC-1"], story: "S002" });
  f.step("P003", { proves: ["AC-1"], story: "S001" });
  f.sprint([["P001", "P002", "P003"]]);
  const s = planScore(f.d);
  assert.equal(s.behaviour.length, 2, s.behaviour.join("\n"));
  assert.match(s.behaviour[0], /^behaviour: P001 \(S001\) is a unit no scenario names/);
  assert.match(s.behaviour[1], /^behaviour: P002 \(S002\) is proved by AC-1, a scenario of another story/);
  assert.ok(!s.problems.some((p) => p.startsWith("behaviour:")));
  assert.match(renderScore(s), /for the owner: steps that change behaviour/);
}));

test("a plan with none of the new fields and no project code scores exactly as before", () => withFixture({ projectRoot: "/nonexistent" }, (f) => {
  f.step("P001"); f.step("P002"); f.step("P003", { deps: ["P001"] });
  f.sprint([["P001", "P002"], ["P003"]]);
  const s = planScore(f.d);
  assert.deepEqual([s.problems, s.notes, s.behaviour], [[], [], []]);
}));

test("lookupInCode with a language the map reads: a missing name is no (with near names), a member is checked by its type", () => withFixture({}, (f) => {
  f.code("src/cart.kt", "class Cart {\n  fun addItem() {}\n}\nenum class PaymentType { Cash, Card }\n");
  const root = join(f.base, "proj");
  const reads = (ext) => ext === ".kt";
  const ask = (k) => lookupInCode(f.d, root, k, new Set(), reads);
  assert.equal(ask("src/cart.kt#Cart").answer, "yes");
  const no = ask("src/cart.kt#Carts");
  assert.deepEqual([no.answer, no.near], ["no", ["Cart"]]);
  assert.equal(ask("src/cart.kt#Cart.addItem").answer, "yes");
  assert.equal(ask("src/cart.kt#PaymentType.Cash").answer, "unknown", "an enum entry is not a definition the map reads");
  assert.equal(ask("src/cart.kt#PaymentKind.Cash").answer, "no", "the owner type itself is missing");
  assert.equal(ask("src/cart.kt#Cart.name: String").answer, "unknown");
  assert.equal(lookupInCode(f.d, root, "src/cart.kt#Carts", new Set(), () => false).answer, "unknown", "a language the map cannot read never refuses");
}));

test("--accept on a draft is tied to the draft's id and still holds once the draft is the sprint", () => withFixture({}, (f) => {
  f.step("P001", { foundation: true, spec_text: true, touches: ["features/cart.feature"] });
  f.step("P002", { deps: ["P001"], proves: ["AC-1"] });
  f.step("P003", { deps: ["P002"] });
  const draft = join(f.d, "sprints/current/SPRINT-DRAFT.md");
  writeFileSync(draft, "---\nid: sprint-007\nstatus: draft\n---\n\n## Waves\n\n### Wave 1\n- P001\n\n### Wave 2\n- P002\n\n### Wave 3\n- P003\n");
  assert.equal(lines(planScore(f.d, { draft: true }).problems, "gate:").length, 1);
  const r = spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "sprint", "plan-score", "--draft", "--accept", "gate", "--story", "S001", "--answer", "the owner runs that gate at the end only", "--data-dir", f.d], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(lines(planScore(f.d, { draft: true }).problems, "gate:"), []);
  f.sprint([["P001"], ["P002"], ["P003"]]);
  assert.deepEqual(lines(planScore(f.d).problems, "gate:"), []);
}));

test("late: a step added to a started sprint after the dispatched waves is not late; a draft keeps the old rule", () => withFixture({ projectRoot: "/nonexistent" }, (f) => {
  f.step("P001"); f.step("P002", { deps: ["P001"] }); f.step("P003");
  f.sprint([["P001"], ["P002"], ["P003"]], { started: true });
  writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\nstage: wave_2_build\n---\n");
  assert.deepEqual(lines(planScore(f.d).problems, "late:"), [], "waves 1 and 2 are dispatched, so wave 3 is the earliest it can go");
  f.sprint([["P001"], ["P002"], ["P003"]]);
  rmSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"));
  assert.equal(lines(planScore(f.d).problems, "late:").length, 1, "before the sprint starts it belongs in wave 1");
}));

test("#26 a started sprint: dispatched waves are not judged; late: names the wave its dependency is in and a wave after it", () => withFixture({ projectRoot: "/nonexistent" }, (f) => {
  for (const id of ["P001", "P002", "P003", "P004", "P005", "P006"]) f.step(id);
  f.step("P007", { deps: ["P006"] });
  f.sprint([["P001"], ["P002", "P003", "P004", "P005"], ["P006"], ["P007"]], { started: true });
  writeFileSync(join(f.d, "sprints/current/SPRINT.md"), readFileSync(join(f.d, "sprints/current/SPRINT.md"), "utf8").replace("execution_mode: task", "execution_mode: solo"));
  writeFileSync(join(f.d, "sprints/current/EXECUTE-CURSOR.md"), "---\nstage: wave_2_build\n---\n");
  const s = planScore(f.d);
  assert.deepEqual(lines(s.problems, "late:"), [], "P002..P005 were built in wave 2; P007 waits for P006 in wave 3");
  assert.deepEqual(lines(s.problems, "solo:"), [], "the wide wave was dispatched");
  // a step of an open wave placed after where it could go: named with its dependency's real wave
  f.step("P008", { deps: ["P001"] });
  f.sprint([["P001"], ["P002", "P003", "P004", "P005"], ["P006"], ["P007"], ["P008"]], { started: true });
  const late = lines(planScore(f.d).problems, "late:");
  assert.equal(late.length, 1, late.join("\n"));
  assert.match(late[0], /^late: P008 is in wave 5 but the steps it waits for \(P001\) finish by wave 1: move it to wave 3,/);
}));
