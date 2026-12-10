/** 4.1 (owner): each step is a node of a graph. The plan score checks units, test steps, symbols, rules and foundations. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planScore, renderScore, planGateProblems, registerPlanProblems, symbolKey } from "../bin/plan-score.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function fixture({ projectRoot = "/nonexistent", execution = "" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "plancontract-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), `${projectRoot === "temp" ? join(base, "proj") : projectRoot}\n`);
  writeFileSync(join(d, "config.md"), `---\nconfig_version: 5\nexecution:\n${execution}  overlap_waves: true\n---\n`);
  const list = (k, v) => (v ? `${k}: [${v.map((x) => JSON.stringify(x)).join(", ")}]\n` : "");
  const step = (id, o = {}) => writeFileSync(join(d, "spec/steps", `${id}-x.md`),
    `---\nid: "${id}"\ntype: step\nkind: feature\nstory: ${o.story ?? "S001"}\nstatus: approved\neffort: ${o.effort ?? "S"}\n` +
    `dependencies: [${(o.deps ?? []).join(", ")}]\n${list("touches", o.touches ?? [`src/${id}.ts`])}` +
    `${o.unit ? "unit: true\n" : ""}${o.foundation ? "foundation: true\n" : ""}` +
    `${list("gives", o.gives)}${list("uses", o.uses)}${list("proves", o.proves)}${list("proved_by", o.proved_by)}${list("rules", o.rules)}` +
    `${o.probe !== undefined ? `acceptance_probe: ${o.probe}\n` : ""}---\n`);
  const sprint = (waves) => writeFileSync(join(d, "sprints/current/SPRINT.md"),
    `---\nid: sprint-007\nstatus: planned\nexecution_mode: task\nstories: [S001]\n---\n\n## Waves\n\n${waves.map((w, i) => `### Wave ${i + 1}\n${w.map((s) => `- ${s}`).join("\n")}\n`).join("\n")}`);
  return { base, d, step, sprint };
}
const withFixture = (opts, fn) => { const f = fixture(opts); try { fn(f); } finally { rmSync(f.base, { recursive: true, force: true }); } };
const lines = (s, prefix) => s.problems.filter((p) => p.startsWith(prefix));

test("a plan with none of the new fields scores exactly as before: no new problems, no extra line", () => withFixture({}, (f) => {
  f.step("P001"); f.step("P002"); f.step("P003", { deps: ["P001"] });
  f.sprint([["P001", "P002"], ["P003"]]);
  const s = planScore(f.d);
  assert.deepEqual(s.problems, []);
  assert.deepEqual([s.units, s.test_steps, s.milestone_waves], [0, 0, []]);
  assert.doesNotMatch(renderScore(s), /build and tests:/);
}));

test("unproved: a unit with no proved_by and no probe fires; either one quiets it; an empty probe is no probe", () => withFixture({}, (f) => {
  f.step("P001", { unit: true }); f.step("P002", { unit: true, probe: '"npm test -- cart"' });
  f.step("P003", { unit: true, proved_by: ["AC-1"] }); f.step("P004", { proves: ["AC-1"] }); f.step("P005", { unit: true, probe: '""' });
  f.sprint([["P001", "P002", "P003", "P004", "P005"]]);
  const u = lines(planScore(f.d), "unproved:");
  assert.equal(u.length, 2);
  assert.match(u[0], /^unproved: P001 /); assert.match(u[1], /^unproved: P005 /);
}));

test("no test: a proved_by id no step of the same story proves fires; one proved in the same story does not", () => withFixture({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1", "AC-2"] }); f.step("P002", { proves: ["@ac-1"] });
  f.step("P003", { unit: true, proved_by: ["AC-3"], story: "S001" }); f.step("P004", { proves: ["AC-3"], story: "S002" });
  f.sprint([["P001", "P002", "P003", "P004"]]);
  const n = lines(planScore(f.d), "no test:");
  assert.equal(n.length, 2);
  assert.match(n[0], /^no test: P001 .*AC-2/); assert.doesNotMatch(n[0], /AC-1/);
  assert.match(n[1], /^no test: P003 .*AC-3/);
}));

test("uses: a symbol given by no step is fine; given by an earlier dependency is fine", () => withFixture({}, (f) => {
  f.step("P001", { gives: ["src/cart.ts#addItem(cart, item)"] });
  f.step("P002", { deps: ["P001"], uses: ["src/cart.ts#addItem(cart: Cart, item: Item)", "src/price.ts#total(cart)"] });
  f.sprint([["P001"], ["P002"]]);
  assert.deepEqual(lines(planScore(f.d), "uses:"), []);
}));

test("uses: given in the same wave fires; given by an earlier step not in dependencies fires and says add it", () => withFixture({}, (f) => {
  f.step("P001", { gives: ["src/cart.ts#addItem(cart, item)"] });
  f.step("P002", { uses: ["src/cart.ts#addItem(cart, item)"] });
  f.step("P003", { gives: ["src/price.ts#total(cart)"] });
  f.step("P004", { deps: ["P002"], uses: ["src/price.ts#total(cart)"] });
  f.sprint([["P001", "P002", "P003"], ["P004"]]);
  const u = lines(planScore(f.d), "uses:");
  assert.equal(u.length, 2);
  assert.match(u[0], /^uses: P002 .*src\/cart\.ts#addItem.*P001/);
  assert.match(u[1], /^uses: P004 .*src\/price\.ts#total.*add P003 to its `dependencies:`/);
}));

test("uses: given by a later wave fires", () => withFixture({}, (f) => {
  f.step("P001", { uses: ["src/cart.ts#addItem()"] }); f.step("P002", { gives: ["src/cart.ts#addItem()"] });
  f.sprint([["P001"], ["P002"]]);
  assert.match(lines(planScore(f.d), "uses:").join("\n"), /^uses: P001 .*P002/);
}));

test("the symbol key is the text before the first parenthesis, trimmed", () => {
  assert.equal(symbolKey(" src/cart.ts#addItem (cart, item)"), "src/cart.ts#addItem");
  assert.equal(symbolKey("./src/cart.ts#addItem"), "src/cart.ts#addItem");
});

test("wide unit: a unit on two files or not effort S fires; a one-file S unit (two parts of one file) does not", () => withFixture({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"], touches: ["src/a.ts", "src/b.ts"] });
  f.step("P002", { unit: true, proved_by: ["AC-1"], effort: "M" });
  f.step("P003", { unit: true, proved_by: ["AC-1"], touches: ["src/c.ts#one", "src/c.ts#two"] });
  f.step("P004", { proves: ["AC-1"], touches: ["test/a.test.ts", "test/b.test.ts"], effort: "M" });
  f.sprint([["P001", "P002", "P003", "P004"]]);
  const w = lines(planScore(f.d), "wide unit:");
  assert.equal(w.length, 2);
  assert.match(w[0], /^wide unit: P001 .*2 files/); assert.match(w[1], /^wide unit: P002 .*effort M/);
}));

test("rule: a bundled ux page and a project rule file pass; a missing one and a path-like name fire", () => withFixture({ projectRoot: "temp" }, (f) => {
  const ux = join(ROOT, "bin", "assets", "ux");
  const group = readdirSync(ux).find((g) => { try { return readdirSync(join(ux, g)).some((n) => n.endsWith(".md") && !n.startsWith("_")); } catch { return false; } });
  const page = readdirSync(join(ux, group)).find((n) => n.endsWith(".md") && !n.startsWith("_")).replace(/\.md$/, "");
  mkdirSync(join(f.base, "proj", ".claude", "rules"), { recursive: true });
  writeFileSync(join(f.base, "proj", ".claude", "rules", "project-api.md"), "# api\n");
  f.step("P001", { rules: [`ux:${page}`, "project-api"] });
  f.step("P002", { rules: ["ux:no-such-page-xyz", "no-such-rule", "../secret"] });
  f.sprint([["P001", "P002"]]);
  const r = lines(planScore(f.d), "rule:");
  assert.equal(r.length, 3, r.join("\n"));
  assert.ok(r.every((x) => x.startsWith("rule: P002 ")));
  assert.match(r.join("\n"), /no-such-page-xyz/); assert.match(r.join("\n"), /no-such-rule\.md/); assert.match(r.join("\n"), /\.\.\/secret/);
}));

test("rule: with no project root only the project half is skipped; a missing ux page still fires", () => withFixture({ projectRoot: "/nonexistent" }, (f) => {
  f.step("P001", { rules: ["project-api", "ux:no-such-page-xyz"] });
  f.sprint([["P001"]]);
  const r = lines(planScore(f.d), "rule:");
  assert.equal(r.length, 1);
  assert.match(r[0], /^rule: P001 .*no-such-page-xyz/);
}));

test("foundation: one nobody depends on fires; one a later step depends on does not, and the score names its wave", () => withFixture({}, (f) => {
  f.step("P001", { foundation: true }); f.step("P002", { foundation: true });
  f.step("P003", { deps: ["P001"], unit: true, proved_by: ["AC-1"] }); f.step("P004", { deps: ["P001"], proves: ["AC-1"] });
  f.sprint([["P001", "P002"], ["P003", "P004"]]);
  const s = planScore(f.d);
  const fd = lines(s, "foundation:");
  assert.equal(fd.length, 1); assert.match(fd[0], /^foundation: P002 /);
  assert.deepEqual([s.units, s.test_steps, s.milestone_waves], [1, 1, [1]]);
  assert.match(renderScore(s), /1 unit · 1 test step · build and tests: after wave 1 \(foundation\), and at the end/);
}));

test("units with no foundation: the extra line says build and tests run at the end", () => withFixture({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"] }); f.step("P002", { unit: true, proved_by: ["AC-1"] }); f.step("P003", { deps: ["P001", "P002"], proves: ["AC-1"] });
  f.sprint([["P001", "P002"], ["P003"]]);
  const s = planScore(f.d);
  assert.deepEqual(s.problems, []);
  assert.match(renderScore(s), /2 units · 1 test step · build and tests: at the end/);
}));

test("the gate runs every registered check, and a check that throws does not hide the others", () => withFixture({}, (f) => {
  f.step("P001"); f.sprint([["P001"]]);
  // The registry is shared by the whole test file: each check answers only for this fixture.
  registerPlanProblems((dir) => { if (dir === f.d) throw new Error("unreadable"); return []; });
  registerPlanProblems((dir) => (dir === f.d ? ["first: from one check"] : []));
  registerPlanProblems((dir) => (dir === f.d ? ["second: from another check"] : []));
  registerPlanProblems((dir) => (dir === f.d ? "not a list" : []));
  const out = planGateProblems(f.d);
  assert.ok(out.includes("first: from one check"));
  assert.ok(out.includes("second: from another check"));
  assert.ok(!out.includes("not a list"));
}));

test("the gate refuses a contract problem like any other plan problem", () => withFixture({}, (f) => {
  f.step("P001", { unit: true }); f.sprint([["P001"]]);
  assert.match(planGateProblems(f.d).join("\n"), /^unproved: P001 /m);
}));

test("unproved: `acceptance_probe: none`, null or ~ is no probe, the same answer the milestone rule gives", () => withFixture({}, (f) => {
  f.step("P001", { unit: true, probe: "none" }); f.step("P002", { unit: true, probe: "null" }); f.step("P003", { unit: true, probe: '"~"' });
  f.sprint([["P001", "P002", "P003"]]);
  assert.equal(lines(planScore(f.d), "unproved:").length, 3);
}));

test("wide unit: no file named, a pattern and a folder are not one file", () => withFixture({}, (f) => {
  f.step("P001", { unit: true, proved_by: ["AC-1"], touches: [] });
  f.step("P002", { unit: true, proved_by: ["AC-1"], touches: ["src/**"] });
  f.step("P003", { unit: true, proved_by: ["AC-1"], touches: ["src/cart/"] });
  f.step("P004", { proves: ["AC-1"] });
  f.sprint([["P001"], ["P002"], ["P003"], ["P004"]]);
  const w = lines(planScore(f.d), "wide unit:");
  assert.equal(w.length, 3, w.join("\n"));
  assert.match(w[0], /^wide unit: P001 .*names no file/);
  assert.match(w[1], /^wide unit: P002 .*not one file/);
  assert.match(w[2], /^wide unit: P003 .*not one file/);
}));

test("uses: a dependency of a dependency is waiting for the giver too", () => withFixture({}, (f) => {
  f.step("P001", { gives: ["src/cart.ts#addItem()"] }); f.step("P002", { deps: ["P001"] });
  f.step("P003", { deps: ["P002"], uses: ["src/cart.ts#addItem()"] });
  f.sprint([["P001"], ["P002"], ["P003"]]);
  assert.deepEqual(lines(planScore(f.d), "uses:"), []);
}));

test("uses: a symbol the code already defines may be used although a later step also gives it; a mention is not a definition", () => withFixture({ projectRoot: "temp" }, (f) => {
  mkdirSync(join(f.base, "proj", "src"), { recursive: true });
  writeFileSync(join(f.base, "proj", "src", "cart.ts"), "export function addItem(c) { return c; }\n");
  writeFileSync(join(f.base, "proj", "src", "price.ts"), "// function total is written later\nimport { total } from './x';\ntotal();\n");
  f.step("P001", { uses: ["src/cart.ts#addItem(cart)", "src/price.ts#total()", "src/gone.ts#nothing()"] });
  f.step("P002", { gives: ["src/cart.ts#addItem(cart, item)", "src/price.ts#total()", "src/gone.ts#nothing()"] });
  f.sprint([["P001"], ["P002"]]);
  const u = lines(planScore(f.d), "uses:");
  assert.equal(u.length, 2, u.join("\n"));
  assert.match(u.join("\n"), /price\.ts#total/); assert.match(u.join("\n"), /gone\.ts#nothing/);
  assert.doesNotMatch(u.join("\n"), /addItem/);
  assert.match(u[0], /already in the code.*`gives:`/, "says the way through");
}));

test("rule: a file in a subfolder of .claude/rules can be named; a path out of it cannot", () => withFixture({ projectRoot: "temp" }, (f) => {
  mkdirSync(join(f.base, "proj", ".claude", "rules", "api"), { recursive: true });
  writeFileSync(join(f.base, "proj", ".claude", "rules", "api", "rest.md"), "# rest\n");
  f.step("P001", { rules: ["api/rest"] });
  f.step("P002", { rules: ["api/none", "api/../api/rest", "API/rest", "/etc/passwd"] });
  f.sprint([["P001", "P002"]]);
  const r = lines(planScore(f.d), "rule:");
  assert.equal(r.length, 4, r.join("\n"));
  assert.ok(r.every((x) => x.startsWith("rule: P002 ")));
}));

// Spawned, not imported: the registrants must be loaded by the CLI itself.
test("sprint plan-score prints the registered impact: and probe: problems and exits 3 on them with --check", () => withFixture({}, (f) => {
  const cli = (...a) => spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "sprint", "plan-score", ...a, "--data-dir", f.d], { encoding: "utf8" });
  f.step("P001", { probe: '"npm test -- cart"' }); f.sprint([["P001"]]);
  const r = cli("--check");
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /impact: S001 has no impact map/);
  assert.match(r.stdout, /probe: P001 /);
  const j = JSON.parse(cli("--json").stdout);
  assert.ok(j.problems.some((p) => p.startsWith("impact:")) && j.problems.some((p) => p.startsWith("probe:")));
  writeFileSync(join(f.d, "config.md"), "---\nconfig_version: 5\nexecution:\n  impact_map: false\n  probe_must_fail_first: false\n---\n");
  assert.equal(cli("--check").status, 0);
}));

test("uses: a path written from the project's folder is found when the project sits inside its repository", () => withFixture({ projectRoot: "temp" }, (f) => {
  mkdirSync(join(f.base, "proj", "app", "src"), { recursive: true });
  writeFileSync(join(f.base, "proj", "app", "src", "cart.ts"), "export function addItem(c) { return c; }\n");
  writeFileSync(join(f.d, "sprints", "current", ".verification-ledger.json"), JSON.stringify({ unit: { scope: "app" } }));
  f.step("P001", { uses: ["src/cart.ts#addItem()"] }); f.step("P002", { gives: ["src/cart.ts#addItem()"], touches: ["src/cart.ts"] });
  f.sprint([["P001"], ["P002"]]);
  assert.deepEqual(lines(planScore(f.d), "uses:"), []);
}));

test("uses: Ruby names with :: or a trailing ? or ! are found", () => withFixture({ projectRoot: "temp" }, (f) => {
  mkdirSync(join(f.base, "proj", "lib"), { recursive: true });
  writeFileSync(join(f.base, "proj", "lib", "cart.rb"), "class Shop::Cart\n  def self.valid?\n  end\n  def save!\n  end\nend\n");
  const uses = ["lib/cart.rb#Shop::Cart", "lib/cart.rb#valid?", "lib/cart.rb#save!", "lib/cart.rb#gone?"];
  f.step("P001", { uses }); f.step("P002", { gives: uses });
  f.sprint([["P001"], ["P002"]]);
  const u = lines(planScore(f.d), "uses:");
  assert.equal(u.length, 1, u.join("\n"));
  assert.match(u[0], /gone\?/);
}));
