/**
 * fixE (e): the owner's done rules run first with a budget of their own; an
 * owner rule that cannot run reaches the reviewer "by eye", never silently; the
 * adjacency guard reads `?` after an atom as repeatable. Ported from the review
 * of round C (N8). Run: node --test tests/test_fixE_done_list.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doneCounts, doneRules, runDoneList, unsafePattern } from "../bin/done-list.mjs";

const git = (cwd, ...a) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8" }).trim();

test("N8: the guard refuses an optional atom between repeats, and a repeat inside a group after a repeat", () => {
  for (const p of ["a*b?a*b?a*c", ".*.?.*", "x*(y|x*)z"]) assert.ok(unsafePattern(p), p);
  for (const p of ["console\\.log", "TODO\\(", "^import .* from", "colou?r", "\\bfoo\\b"]) assert.equal(unsafePattern(p), null, p);
});

test("N8: slow story rules cannot turn the owner's rule invalid: owner rules run first with a budget of their own", () => {
  const base = mkdtempSync(join(tmpdir(), "fixE-done-"));
  try {
    const repo = join(base, "repo"), data = join(base, "data");
    execFileSync("mkdir", ["-p", repo, data]);
    git(repo, "init", "-q"); writeFileSync(join(repo, "README.md"), "x\n"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "i");
    const b = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "a.ts"), "a".repeat(999) + "\nconsole.log(secret)\n"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "w");
    const head = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(data, "done.md"), "- no debug output `absent:console\\.log`\n");
    // story lines the guard lets through that are slow on a long line (polynomial backtracking)
    const story = "## Definition of Done\n" + Array.from({ length: 7 }, (_, i) => `- odd ${i} \`absent:a.*a.*a.*a.*q${i}\``).join("\n") + "\n";
    const rules = doneRules(data, story, repo);
    assert.equal(rules[0].source, "project", "the owner's rules come first");
    const rows = runDoneList({ dataDir: data, repo, base: b, head, files: ["a.ts"], rules });
    const owner = rows.find((r) => r.source === "project");
    assert.equal(owner.state, "fail", JSON.stringify(owner));
    assert.ok(doneCounts(rows).fail >= 1);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("N8: an owner rule that cannot run is reported by eye, with why", () => {
  const base = mkdtempSync(join(tmpdir(), "fixE-done-"));
  try {
    const data = join(base, "data");
    execFileSync("mkdir", ["-p", data]);
    writeFileSync(join(data, "done.md"), "- no nested repeat `absent:(a+)+b`\n");
    const rules = doneRules(data, "", null);
    const rows = runDoneList({ dataDir: data, repo: null, base: null, head: "HEAD", files: [], rules });
    assert.equal(rows[0].state, "by eye", JSON.stringify(rows[0]));
    assert.match(rows[0].detail, /could not run/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
