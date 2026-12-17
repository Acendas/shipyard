/** 4.1: the code map the planner reads, and the one definition reader behind it and the plan score. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { codeMap, definitionsIn, renderMap } from "../bin/code-map.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MODULE = pathToFileURL(join(ROOT, "bin", "code-map.mjs")).href;
delete process.env.CLAUDE_PROJECT_DIR;

function withRepo(files, fn) {
  const base = mkdtempSync(join(tmpdir(), "codemap-"));
  const repo = join(base, "proj"), data = join(base, "data");
  mkdirSync(repo); mkdirSync(data);
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, rel)), { recursive: true });
      writeFileSync(join(repo, rel), text);
    }
    for (const a of [["init", "-q"], ["add", "-A"]]) assert.equal(spawnSync("git", a, { cwd: repo }).status, 0);
    writeFileSync(join(data, ".project-root"), `${repo}\n`);
    return fn({ base, repo, data });
  } finally { rmSync(base, { recursive: true, force: true }); }
}
const cli = (data, ...args) => spawnSync(process.execPath, ["--input-type=module", "-e",
  `import { main } from ${JSON.stringify(MODULE)}; main(process.argv[1], process.argv.slice(2));`, "--", data, ...args], { encoding: "utf8" });
const listed = (text, ext) => definitionsIn(text, ext).filter((d) => d.listed).map((d) => d.name).sort();
const known = (text, ext) => new Set(definitionsIn(text, ext).map((d) => d.name));

test("javascript and typescript: exports only; comments, strings, indented code and re-exports are not definitions", () => {
  const text = [
    "export function addItem(c) {}", "export default class Cart extends Base {}", "export const TAX = 1;",
    "export type Money = { cents: number };", "export const enum Region { A }", "exports.legacy = (x) => x;",
    "function inner() {}", "const hidden = 1;", "  export function indented() {}",
    "// export function commented() {}", "/*", "export function inBlock() {}", "*/",
    "const sample = `", "export function inTemplate() {}", "`;",
    "export default class extends Base {}", "export { other, third as renamed } from './x';",
    "export {", "  imported,", "} from './y';",
    "function parse() {}", "const slug = 1;", "export { parse, slug as slugOf, notHere };",
  ].join("\n");
  assert.deepEqual(listed(text, ".ts"), ["Cart", "Money", "Region", "TAX", "addItem", "legacy", "parse", "slugOf"]);
});

test("a quote, a backtick or /* inside a regular expression or a string does not hide the lines after it", () => {
  const text = "const a = /`/g;\nconst b = 'src/**/*.ts';\nconst c = x.replace(/\\/*$/, '');\nexport function after() {}\n";
  assert.deepEqual(listed(text, "mjs"), ["after"]);
});

test("each other language lists its top-level definitions only", () => {
  const cases = [
    ["py", 'def total(x):\n  pass\n    def inner():\nclass Cart:\ndef _private():\nDOC = """\ndef ghost():\n"""\nasync def load():\n', ["Cart", "load", "total"]],
    ["go", "func Total() {}\nfunc (c *Cart) Add(x int) {}\ntype Cart struct {}\nfunc main() {}\n", ["Cart", "Total"]],
    ["rs", "pub fn total() {}\npub(crate) struct Cart;\npub const fn zero() {}\npub static mut N: u8 = 0;\nfn private() {}\n    pub fn method(&self) {}\n", ["Cart", "N", "total", "zero"]],
    ["java", "public final class Cart {\n  public void add() {}\n  static class Inner {}\n}\nrecord Line(int q) {}\n", ["Cart", "Line"]],
    ["kt", "data class Line(val q: Int)\nfun total(l: Line) = 1\nfun String.slug() = this\n@Composable fun CartScreen() {}\nprivate fun secret() = 1\n    fun member() {}\n", ["CartScreen", "Line", "slug", "total"]],
    ["swift", "public struct Money {}\nfinal class Cart {\n  class func make() {}\n}\n", ["Cart", "Money"]],
    ["cs", "namespace Shop\n{\n    public class Cart\n    {\n        public int Total() { }\n        class Hidden {}\n    }\n}\n", ["Cart"]],
    ["rb", "module Shop\nend\ndef self.build\nend\ndef total\nend\n  def inner\n  end\n=begin\ndef ghost\n=end\n", ["Shop", "total"]],
    ["php", "<?php\nfinal class Cart {}\nfunction total() {}\n    public function add() {}\n", ["Cart", "total"]],
    ["c", "static int helper(void) {\nint total(const Cart *c) {\n  if (check(c)) {\nint declared(void);\nvoid Cart::add(int n) {\nreturn run(x);\n", ["total"]],
    ["h", "typedef struct {\n  int x;\n} Point;\nstruct Cart {\nstruct Opaque;\ntypedef void (*on_done)(int);\ntypedef unsigned long ulong_t;\nstatic inline int clamp(int v) {\n", ["Cart", "Point", "clamp", "on_done", "ulong_t"]],
  ];
  for (const [ext, text, want] of cases) assert.deepEqual(listed(text, ext), want, ext);
});

test("the plan score's side of the reader still sees indented, private and any-language definitions", () => {
  const text = "class A:\n    def method(self):\n  pub(crate) fn build() {}\nexport default function go() {}\n  const local = 1;\nexport const $store = 1;\n// function commented()\n";
  const names = known(text, ".unknown");
  for (const n of ["A", "method", "build", "go", "$store"]) assert.ok(names.has(n), n);
  assert.ok(!names.has("local") && !names.has("commented"));
  assert.ok(known("func (c *Cart) Add() {}", "go").has("Add"));
  assert.ok(!known("export { addItem } from './cart';", "ts").has("addItem"));
});

const PROJECT = {
  "src/cart/total.ts": "export function cartTotal() {}\n",
  "src/utils/money.ts": "export function formatMoney() {}\nexport type Money = number;\n",
  "src/utils/money.test.ts": "export function testOnly() {}\n",
  "tests/helpers.ts": "export function fromTests() {}\n",
  "dist/bundle.js": "export function built() {}\n",
  "src/gen.ts": "// @generated by a tool\nexport function made() {}\n",
  "src/min.js": `export function wide() {}${" ".repeat(600)}\n`,
  "src/Panel.vue": "<script></script>\n",
  "README.md": "# x\n",
  "data.json": "{}\n",
};

test("the map: one line per folder, shared code first, noise skipped, other source types named in the last line", () => withRepo(PROJECT, ({ repo }) => {
  const out = renderMap(codeMap(repo)).trimEnd().split("\n");
  assert.deepEqual(out.slice(0, -1), ["src/utils/: money.ts formatMoney, Money", "src/cart/: total.ts cartTotal"]);
  const last = out.at(-1);
  assert.match(last, /^map: read 3 files; 4 skipped as tests, generated, vendored or build files \(search them with Grep\); not covered, so search these with Grep: \.vue \(1\)$/);
  assert.doesNotMatch(out.join("\n"), /testOnly|fromTests|built|made|wide|\.md|\.json/);
}));

test("the whole text stays inside the budget and says how much was left out", () => {
  const files = {};
  for (let i = 0; i < 40; i++) files[`src/part${i}/thing.ts`] = `export function thingNumber${i}() {}\n`;
  withRepo(files, ({ repo }) => {
    const map = codeMap(repo, { budget: 600 });
    const text = renderMap(map);
    assert.ok(text.length <= 600, String(text.length));
    assert.ok(map.left_out > 0);
    assert.equal(map.folders.length + map.left_out, 40);
    assert.match(text, new RegExp(`${map.left_out} left out by the 600 character budget \\(see them with --path <folder>\\)`));
    assert.match(renderMap(codeMap(repo, { budget: 1 })), /^map: read 40 files; 40 left out/);
  });
});

test("a long list of names is cut, not dropped", () => withRepo({
  "src/big.ts": Array.from({ length: 30 }, (_, i) => `export const n${i} = 1;`).join("\n"),
}, ({ repo }) => {
  assert.match(renderMap(codeMap(repo)), /big\.ts n0, .*n19 \+10 more/);
}));

test("--path narrows, a folder with nothing is said to be missing, --json gives the same facts", () => withRepo(PROJECT, ({ data }) => {
  const r = cli(data, "--path", "src/cart/", "--path", "src\\gone");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^src\/cart\/: total\.ts cartTotal\nmap: read 1 file; no tracked files under src\/gone\n$/);
  const j = JSON.parse(cli(data, "--json", "--path", "src/utils").stdout);
  assert.deepEqual(j.folders, [{ folder: "src/utils", shared: true, files: [{ file: "money.ts", names: ["formatMoney", "Money"] }] }]);
  assert.deepEqual([j.read, j.left_out, j.budget], [1, 0, 4000]);
}));

test("bad arguments and a data folder with no repository are refused with a way through; the working directory is no substitute", () => withRepo(PROJECT, ({ base, repo, data }) => {
  for (const bad of [["--path", "/etc"], ["--path", "../x"], ["--path", "C:\\x"], ["--budget", "many"], ["--budget"], ["--nope"]]) {
    const r = cli(data, ...bad);
    assert.equal(r.status, 2, bad.join(" "));
    assert.match(r.stderr, /Usage: map/);
    assert.equal(r.stdout, "");
  }
  const empty = join(base, "other"); mkdirSync(empty);
  const r = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { main } from ${JSON.stringify(MODULE)}; main(process.argv[1], []);`, "--", empty], { cwd: repo, encoding: "utf8" });
  assert.equal(r.status, 3);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /search the code with Grep/);
}));

test("a source folder with a skipped name is counted, never silently empty; a file too large is said", () => withRepo({
  "src/coverage/report.ts": "export function report() {}\n",
  "src/big.ts": `export function big() {}\n${"//\n".repeat(100_000)}`,
  "src/crlf.ts": "export function one() {}\r\nexport function two() {}\r\n",
}, ({ repo }) => {
  assert.equal(renderMap(codeMap(repo, { paths: ["src/coverage"] })), "map: read 0 files; 1 skipped as tests, generated, vendored or build files (search them with Grep)\n");
  const text = renderMap(codeMap(repo));
  assert.match(text, /^src\/: crlf\.ts one, two\n/);
  assert.match(text, /1 not read \(too large/);
}));

const MONO = { "app/src/util/money.ts": "export function formatMoney() {}\n", "app/src/cart.ts": "export function total() {}\n", "web/src/page.ts": "export function page() {}\n" };
const from = (cwd, data, env = {}) => spawnSync(process.execPath, ["--input-type=module", "-e",
  `import { main } from ${JSON.stringify(MODULE)}; main(process.argv[1], []);`, "--", data], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
const ledger = (data, folder, scopes) => {
  mkdirSync(join(data, "sprints", folder), { recursive: true });
  writeFileSync(join(data, "sprints", folder, ".verification-ledger.json"),
    JSON.stringify(Object.fromEntries(scopes.map((scope, i) => [`k${i}`, { scope }]))));
};

test("the working directory never narrows the map", () => withRepo(MONO, ({ repo, data }) => {
  const out = from(join(repo, "app", "src", "util"), data).stdout;
  assert.match(out, /^app\/src\/util\/: money\.ts formatMoney\n/);
  assert.match(out, /web\/src\/: page\.ts page/);
  assert.match(out, /map: read 3 files\n$/);
}));

test("the project's folder comes from what the data folder recorded, and the last line names it", () => withRepo(MONO, ({ repo, data }) => {
  ledger(data, "sprint-001", ["app"]);
  const out = from(repo, data).stdout;
  assert.match(out, /^src\/util\/: money\.ts formatMoney\nsrc\/: cart\.ts total\n/);
  assert.match(out, /map: paths are from app\/ \(the rest of the repository is not shown\); read 2 files\n$/);
  ledger(data, "current", ["app/src", "app"]);
  assert.match(from(repo, data).stdout, /paths are from app\//, "two recorded folders: the wider one");
  ledger(data, "current", ["app", "web"]);
  assert.match(from(repo, data).stdout, /map: read 3 files\n$/, "two projects: the whole repository");
}));

test("the session's project folder wins over the record, and the repository root means all of it", () => withRepo(MONO, ({ repo, data }) => {
  ledger(data, "current", ["web"]);
  assert.match(from(repo, data, { CLAUDE_PROJECT_DIR: join(repo, "app") }).stdout, /paths are from app\/.*read 2 files/);
  assert.match(from(repo, data, { CLAUDE_PROJECT_DIR: repo }).stdout, /map: read 3 files\n$/);
}));

test("a name in a string, a trailing comment, a block comment or an import is not a definition", () => {
  const js = [
    'log("class Cart missing");', "foo(); // later: class Order", 'import { type Money } from "./m";', "import {", "  type Region,", '} from "./m";',
    "export type {", "  type Line,", '} from "./m";', "/*", "class Ghost {}", "*/", "const x = 1; /* function gone() {} */",
  ].join("\n");
  for (const n of ["Cart", "Order", "Money", "Region", "Line", "Ghost", "gone"]) assert.ok(!known(js, "js").has(n), n);
  for (const [ext, text] of [["py", 'x = "def formatMoney is gone"  # class Old\n'], ["rb", 'puts "class Cart" # def total\n'], ["swift", "import struct Foundation.Date\n"]]) {
    for (const n of ["formatMoney", "Old", "Cart", "total", "Foundation"]) assert.ok(!known(text, ext).has(n), `${ext} ${n}`);
  }
  assert.ok(known("fn longest<'a>(x: &'a str) {} struct After;\n", "rs").has("After"), "a lifetime is not a string");
  assert.ok(known("var s = @\"C:\\\"; class After {}\n", "cs").has("After"), "a verbatim string has no escapes");
  assert.ok(known("const a = `never closed\nclass Cart {}\n", "js").has("Cart"), "a misread falls back to the plain lines");
});

test("a Go raw string ending in a backslash does not flip the tracker", () => {
  assert.deepEqual(listed("var a = `C:\\`\nfunc Real() {}\nvar b = `\nfunc Fake() {\n`\n", "go"), ["Real"]);
});

test("kts is Kotlin; a source type with no patterns, known or not, is never silent", () => withRepo({
  "build.gradle.kts": "fun helper() = 1\n", "player.gd": "func jump():\n", "tool.raku": "sub x {}\n", "notes.md": "x\n", "a.png": "x\n", "Makefile": "all:\n",
}, ({ repo }) => {
  const out = renderMap(codeMap(repo));
  assert.match(out, /^\.\/: build\.gradle\.kts helper\n/);
  assert.match(out, /not covered, so search these with Grep: \.gd \(1\); 1 file of other types not read \(\.raku\)\n$/);
}));

test("a repository with no commit and nothing added: the map reads the untracked files, never the ignored ones (#28)", () => {
  const base = mkdtempSync(join(tmpdir(), "codemap-"));
  try {
    const repo = join(base, "proj");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "cart.ts"), "export function cartTotal() {}\n");
    writeFileSync(join(repo, "src", "local.ts"), "export function scratch() {}\n");
    writeFileSync(join(repo, ".gitignore"), "src/local.ts\n");
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: repo }).status, 0);
    const out = renderMap(codeMap(repo));
    assert.match(out, /^src\/: cart\.ts cartTotal\nmap: read 1 file\n$/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
