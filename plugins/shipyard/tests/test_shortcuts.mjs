/**
 * 4.1 shortcut ledger: `shipyard-data shortcuts [--base <sha>] [--json]`
 * (bin/shortcuts.mjs), and the builder hook letting a return with a
 * "not checked" line through.
 *
 * Run: node --test tests/test_shortcuts.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findShortcuts, main, parseShortcut } from "../bin/shortcuts.mjs";
import { decide } from "../bin/hooks/builder-foreground.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
// main(dataDir, args) is run in its own process, the way the CLI runs it. The
// `shortcuts` verb in shipyard-data.mjs only forwards to it.
const MOD = pathToFileURL(join(ROOT, "bin", "shortcuts.mjs")).href;
const runMain = (dataDir, args, cwd) => spawnSync("node", ["--input-type=module", "-e", `import { main } from ${JSON.stringify(MOD)}; main(${JSON.stringify(dataDir)}, ${JSON.stringify(args)});`], { cwd, encoding: "utf8" });

function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "shortcuts-")));
  const r = join(root, "repo"), data = join(root, "data");
  mkdirSync(join(r, "src"), { recursive: true }); mkdirSync(data, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: r, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
  g("init", "-q", "-b", "main");
  const commit = (m) => { g("add", "-A"); g("commit", "-q", "-m", m); return g("rev-parse", "HEAD"); };
  writeFileSync(join(data, ".project-root"), r + "\n");
  const cli = (...args) => runMain(data, args, root);
  return { root, repo: r, data, commit, cli, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("parseShortcut reads every comment style, splits limit and when at the first comma, and ignores plain text", () => {
  assert.deepEqual(parseShortcut("const c = new Map(); // shortcut: cart kept in memory, when a second process writes carts"), { limit: "cart kept in memory", when: "when a second process writes carts", complete: true, at: 21 });
  assert.equal(parseShortcut("# shortcut: retries fixed at 3, when a slow network is reported").complete, true);
  assert.equal(parseShortcut("/* shortcut: no cache, when reads pass 100 per second */").when, "when reads pass 100 per second");
  assert.equal(parseShortcut("-- shortcut: no index, when the table passes a million rows").complete, true);
  assert.equal(parseShortcut("; shortcut: fixed path, when a second install exists").complete, true);
  assert.equal(parseShortcut("<!-- shortcut: one locale, when a second language ships -->").when, "when a second language ships");
  assert.deepEqual(parseShortcut("// shortcut: cart kept in memory"), { limit: "cart kept in memory", when: "", complete: false, at: 0 });
  assert.equal(parseShortcut("the shortcut: is a word here"), null);
  assert.equal(parseShortcut("// a note about shortcuts"), null);
});

test("without --base every marker in the tracked files is listed; with --base only lines added since it; a marker with no 'when' is no-trigger", () => {
  const p = repo();
  try {
    writeFileSync(join(p.repo, "src/cart.ts"), "export const a = 1; // shortcut: fixed tax rate, when a second country is sold to\n");
    const base = p.commit("one shortcut");
    writeFileSync(join(p.repo, "src/cart.ts"), "export const a = 1; // shortcut: fixed tax rate, when a second country is sold to\nexport const b = 2;\nexport const c = 3; # shortcut: no retry\n");
    writeFileSync(join(p.repo, "src/untracked.ts"), "// shortcut: not tracked, when never\n");
    execFileSync("git", ["add", "src/cart.ts"], { cwd: p.repo });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "two"], { cwd: p.repo });

    const all = findShortcuts(p.repo);
    assert.equal(all.error, null);
    assert.deepEqual(all.rows.map((r) => `${r.file}:${r.line}:${r.tag}`), ["src/cart.ts:1:null", "src/cart.ts:3:no-trigger"], "untracked files are not read");

    const since = findShortcuts(p.repo, { base });
    assert.deepEqual(since.rows.map((r) => `${r.file}:${r.line}`), ["src/cart.ts:3"]);
    assert.equal(since.rows[0].limit, "no retry");
    assert.equal(since.rows[0].when, null);

    let r = p.cli("--base", base);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /shortcuts: 1 added since [0-9a-f]{12} \(1 with no revisit point\)/);
    assert.match(r.stdout, /src\/cart\.ts:3  no retry · no-trigger/);
    r = p.cli("--json");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).rows.length, 2);
    r = p.cli("--base", "0000000000000000000000000000000000000000");
    assert.equal(r.status, 0, "a list never fails");
    assert.match(r.stdout, /not counted: .* is not a commit/);
  } finally { p.cleanup(); }
});

test("the ledger reads the data folder's own project, never the working directory; with none recorded it says so and exits 0", () => {
  const p = repo();
  try {
    writeFileSync(join(p.repo, "src/a.ts"), "// shortcut: here, when later\n"); p.commit("x");
    // run from inside ANOTHER repository: still lists the recorded project
    const other = join(p.root, "other"); mkdirSync(other);
    execFileSync("git", ["init", "-q"], { cwd: other });
    writeFileSync(join(other, "b.ts"), "// shortcut: elsewhere, when never\n");
    const r = runMain(p.data, [], other);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /src\/a\.ts:1/);
    assert.doesNotMatch(r.stdout, /b\.ts/);
    rmSync(join(p.data, ".project-root"));
    const none = p.cli();
    assert.equal(none.status, 0);
    assert.match(none.stdout, /not counted: no project repository is recorded/);
    assert.deepEqual(findShortcuts(null), { rows: [], error: "no project repository is recorded for this data folder (.project-root)" });
    assert.equal(typeof main, "function");
  } finally { p.cleanup(); }
});

// The return line of a code-only unit carries words like "gradle test" and
// "pushed" inside quotes. The builder hook judges what a command runs, not
// the text in its quotes, so the return must pass in a fully deferred sprint
// at a build stage, where the build itself is refused.
test("the builder hook lets a task-return with a not-checked line through in a code-only sprint", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "shortcuts-hook-")));
  try {
    mkdirSync(join(dir, "sprints", "current"), { recursive: true });
    writeFileSync(join(dir, "config.md"), "---\ntest_commands:\n  unit: \"./gradlew test\"\nbuild_commands:\n  main: \"./gradlew assemble\"\n---\n");
    writeFileSync(join(dir, "sprints", "current", "EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-001\nstage: wave_2_waiting\nstatus: in_progress\n---\nbody\n");
    const input = (command) => ({ tool_name: "Bash", agent_type: "shipyard:shipyard-disciplined-builder", agent_id: "a1", session_id: "s1", tool_input: { command } });
    const yes = { fullyDeferred: () => true };
    assert.equal(decide(input("./gradlew test"), dir, yes)?.event, "builder_build_refused_deferred", "the control: the build itself is refused here");
    const ret = "shipyard-data task-return P001 status=COMPLETE commit=abc1234 verify=deferred not-checked=\"did not run gradle test, not pushed\" --data-dir /tmp/x";
    assert.equal(decide(input(ret), dir, yes), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- review round (4.1): I1, M5, M6, M7, M11 ----

test("I1: a long line of comment openers is read in linear time, and an over-long line is skipped", () => {
  for (const ch of ["/", "#", ";", "/*", "-"]) {
    const t0 = Date.now();
    assert.equal(parseShortcut(ch.repeat(40000)), null);
    assert.ok(Date.now() - t0 < 200, `${JSON.stringify(ch)} took ${Date.now() - t0} ms`);
  }
  const p = repo();
  try {
    writeFileSync(join(p.repo, "src/a.js"), "x\n"); const base = p.commit("x");
    writeFileSync(join(p.repo, "src/app.js.map"), `{"mappings":"${";".repeat(60000)}"}\n`);
    writeFileSync(join(p.repo, "src/a.js"), `x\n// shortcut: ${"y".repeat(5000)}, when never\n`);
    p.commit("map");
    const t0 = Date.now();
    const r = findShortcuts(p.repo, { base });
    assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
    assert.deepEqual(r.rows, [], "a line over the cap is not read");
  } finally { p.cleanup(); }
});

test("M6: the marker is a comment opener at line start or after code and a space, then a space; the limit ends at the first ', ' before a word", () => {
  assert.equal(parseShortcut("  --shortcut: 4px, 8px;"), null, "a CSS custom property");
  assert.equal(parseShortcut("## Shortcut: Ctrl+K, opens search"), null, "a Markdown heading");
  assert.equal(parseShortcut('s = "# shortcut: in a string, later"'), null, "inside a string");
  assert.equal(parseShortcut("x = a//shortcut: glued, later"), null, "an opener glued to code");
  assert.deepEqual(parseShortcut("// shortcut: limit 1,000 rows, when >1k users"), { limit: "limit 1,000 rows", when: "when >1k users", complete: true, at: 0 });
  assert.equal(parseShortcut("/* shortcut: one, when two */ // more").when, "when two");
  assert.equal(parseShortcut("/// shortcut: doc comment, when later").complete, true);
  assert.equal(parseShortcut("x(); -- shortcut: sql, when later").at, 5);
  assert.equal(parseShortcut("a = 1 # shortcut: no comma here").complete, false);
});

test("M7: a CRLF line is read like an LF line", () => {
  assert.equal(parseShortcut("// shortcut: HACK around cache, when load grows\r").complete, true);
  assert.equal(parseShortcut("// shortcut: HACK around cache, when load grows\r").when, "when load grows");
});

test("M5: --base keeps non-ASCII and spaced paths whole, and a line starting '++ ' does not end the hunk", () => {
  const p = repo();
  try {
    writeFileSync(join(p.repo, "src/a.js"), "x\n"); const base = p.commit("x");
    writeFileSync(join(p.repo, "src/café.js"), "// shortcut: accent, when later\n");
    writeFileSync(join(p.repo, "src/my file.js"), "x\n// shortcut: space, when later\n");
    writeFileSync(join(p.repo, "src/pp.txt.js"), "++ y\n// shortcut: after plus, when later\n");
    p.commit("paths");
    const rows = findShortcuts(p.repo, { base }).rows.map((r) => `${r.file}:${r.line}`).sort();
    assert.deepEqual(rows, ["src/café.js:1", "src/my file.js:2", "src/pp.txt.js:2"]);
  } finally { p.cleanup(); }
});

test("M11: a project in a subfolder lists only its own shortcuts; prose files are not read", () => {
  const p = repo();
  try {
    mkdirSync(join(p.repo, "app"), { recursive: true }); mkdirSync(join(p.repo, "other"), { recursive: true });
    writeFileSync(join(p.repo, "app/a.ts"), "x\n"); const base = p.commit("x");
    writeFileSync(join(p.repo, "app/a.ts"), "x\n// shortcut: mine, when later\n");
    writeFileSync(join(p.repo, "app/README.md"), "# shortcut: a heading, not code\n");
    writeFileSync(join(p.repo, "other/b.ts"), "// shortcut: sibling, when later\n");
    p.commit("two projects");
    writeFileSync(join(p.data, ".project-root"), join(p.repo, "app") + "\n");
    for (const args of [[], ["--base", base]]) {
      const r = runMain(p.data, [...args, "--json"], p.root);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout).rows.map((x) => `${x.file}:${x.line}`), ["a.ts:2"], args.join(" "));
    }
  } finally { p.cleanup(); }
});

test("--help says the marker rule", () => {
  const r = runMain("/nonexistent", ["--help"], tmpdir());
  assert.equal(r.status, 0);
  assert.match(r.stdout, /start of a line or after code and a space/);
  assert.match(r.stdout, /first ", " followed by a word/);
});
