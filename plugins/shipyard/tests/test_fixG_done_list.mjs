/** fixG: the done list cannot hang, refuses adjacent quantified atoms, and says "by eye" when a limit cuts its input. Run: node --test tests/test_fixG_done_list.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { unsafePattern, runDoneList, parseDoneRules } from "../bin/done-list.mjs";

const git = (cwd, ...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8" }).trim();
function repoWith(files) {
  const repo = mkdtempSync(join(tmpdir(), "fixg-done-"));
  git(repo, "init", "-q");
  writeFileSync(join(repo, "README.md"), "x\n");
  git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "init");
  const base = git(repo, "rev-parse", "HEAD");
  for (const [p, body] of Object.entries(files)) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), body); }
  git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "work");
  return { repo, base, head: git(repo, "rev-parse", "HEAD") };
}
const rule = (check, text = "rule") => ({ text, source: "project", class: "defect", check: { ...check, text: `${check.kind}:x` } });

test("two adjacent quantified atoms are refused before anything runs (the reviewer's patterns)", () => {
  for (const p of ["a*a*a*a*b", ".{0,1000}.{0,1000}.{0,1000}b", "[a]*[a]*[a]*[a]*c", "\\s*\\s*\\s*x", "a+\\w*b"]) assert.match(String(unsafePattern(p)), /quantified/, p);
  for (const p of ["console\\.log", "\\s*TODO", "a*b", "^\\s+x?y", "foo|bar*", "x{2}y{3}"]) assert.equal(unsafePattern(p), null, p);
});

test("a slow pattern the guard lets through finishes as invalid: too slow (an owner's rule: by eye), in under 3 s", () => {
  const p = "a*.a*.a*.a*.a*b";
  assert.equal(unsafePattern(p), null, "the static guard cannot see this one");
  const { repo, base, head } = repoWith({ "src/a.ts": "a".repeat(1000) + "\n" });
  try {
    const t0 = Date.now();
    const rows = runDoneList({ repo, base, head, files: ["src/a.ts"], rules: [{ ...rule({ kind: "absent", pattern: p }), source: "story" }, rule({ kind: "absent", pattern: p })] });
    const ms = Date.now() - t0;
    // the owner's rule runs first; a story's slow rule is invalid, an owner's is by eye with why (fixE)
    const story = rows.find((r) => r.source === "story"), owner = rows.find((r) => r.source === "project");
    assert.equal(story.state, "invalid", JSON.stringify(story));
    assert.match(story.detail, /too slow/);
    assert.equal(owner.state, "by eye", JSON.stringify(owner));
    assert.match(owner.detail, /could not run \(too slow/);
    assert.ok(ms < 3000, `took ${ms} ms`);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("a limit that cuts the input makes the rule by eye, never pass or fail", () => {
  const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`src/f${String(i).padStart(3, "0")}.ts`, i === 200 ? "console.log(1)\n" : "ok\n"]));
  const { repo, base, head } = repoWith({ ...many, "src/long.ts": "x".repeat(1200) + "console.log(2)\n" });
  try {
    const files = Object.keys(many);
    let rows = runDoneList({ repo, base, head, files, rules: [rule({ kind: "absent", pattern: "console\\.log" })] });
    assert.equal(rows[0].state, "by eye", "file 201 holds the hit: not checked, so not a pass");
    assert.match(rows[0].detail, /too large to check/);
    rows = runDoneList({ repo, base, head, files: ["src/long.ts"], rules: [rule({ kind: "absent", pattern: "console\\.log" })] });
    assert.equal(rows[0].state, "by eye", "the hit is past the line cut");
    assert.match(rows[0].detail, /too large to check/);
    rows = runDoneList({ repo, base, head: "0123456789abcdef0123", files: [], rules: [rule({ kind: "exists", glob: "src/*.ts" })] });
    assert.equal(rows[0].state, "by eye", "a tree git cannot read is not a missing file");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("a pattern with no hit in a readable diff still passes, and a hit still fails", () => {
  const { repo, base, head } = repoWith({ "src/a.ts": "console.log(1)\n", "src/b.ts": "ok\n" });
  try {
    assert.equal(runDoneList({ repo, base, head, files: ["src/b.ts"], rules: [rule({ kind: "absent", pattern: "console\\.log" })] })[0].state, "pass");
    assert.equal(runDoneList({ repo, base, head, files: ["src/a.ts"], rules: [rule({ kind: "absent", pattern: "console\\.log" })] })[0].state, "fail");
    assert.equal(runDoneList({ repo, base, head, files: [], rules: [rule({ kind: "present", pattern: "console", glob: "src/*.ts" })] })[0].state, "pass");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("a rule line whose literal holds a backtick keeps no cut-short check", () => {
  const r = parseDoneRules("- no template `absent:x = `${a}`\n", "project");
  assert.notEqual(r[0]?.check?.pattern, "x =", "never a rule on a cut-short literal");
});
