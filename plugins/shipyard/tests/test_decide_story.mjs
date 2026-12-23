/** The quick decision reads the story itself, and a self-paused build's question is held until the ladder ran. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { storiesOf, storyFacts, cutStory, buildDecisionPrompt } from "../bin/decide.mjs";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin", "shipyard-data.mjs");

function data() {
  const d = mkdtempSync(join(tmpdir(), "dec-"));
  mkdirSync(join(d, "spec", "stories"), { recursive: true });
  mkdirSync(join(d, "spec", "steps"), { recursive: true });
  mkdirSync(join(d, "spec", "archive", "tasks"), { recursive: true });
  writeFileSync(join(d, "spec", "stories", "S003-import.md"), "---\nid: S003\ntitle: \"import\"\n---\n\nRows that are not fine are reported; they do not stop the rest.\n\nDECIDED (by owner): a line break inside quotes is part of the text.\n");
  writeFileSync(join(d, "spec", "steps", "P012-fix.md"), "---\nid: P012\nstory: S003\nstatus: approved\n---\n\nbody\n");
  writeFileSync(join(d, "spec", "archive", "tasks", "P020-old.md"), "---\nid: \"P020\"\nstory: \"S003\"\n---\n");
  writeFileSync(join(d, "spec", "steps", "P030-orphan.md"), "---\nid: P030\nstory: S999\n---\n");
  return d;
}

test("a subject that is a story, or a step of one, names the story whose text goes into the facts", () => {
  const d = data();
  try {
    assert.deepEqual(storiesOf(d, "S003"), ["S003"]);
    assert.deepEqual(storiesOf(d, "P012"), ["S003"], "a step names its story in its frontmatter");
    assert.deepEqual(storiesOf(d, "P020"), ["S003"], "an archived step is found too");
    assert.deepEqual(storiesOf(d, "P030"), [], "a step whose story has no file gives nothing");
    assert.deepEqual(storiesOf(d, "wave_3_verify"), []);
    assert.deepEqual(storiesOf(d, ""), []);
    assert.deepEqual(storiesOf(d, "../../etc/passwd"), [], "only an id is looked up");
    writeFileSync(join(d, "spec", "steps", "P040-q.md"), "---\r\nid: P040\r\nstory: 'S003' # the import\r\n---\r\n");
    writeFileSync(join(d, "spec", "steps", "P041-old.md"), "---\nid: P041\nfeature: S003\n---\n");
    assert.deepEqual(storiesOf(d, "P040"), ["S003"], "single quotes, a comment and CRLF are read");
    assert.deepEqual(storiesOf(d, "P041"), ["S003"], "the pre-v4 field name is read");
    writeFileSync(join(d, "spec", "stories", "S003-a-note.txt"), "not the story");
    assert.match(storyFacts(d, "S003"), /they do not stop the rest/, "only the .md record is the story");
    for (const bad of ["S003-import", "../stories/S003", "--json"]) {
      const r = spawnSync("node", [CLI, "decide", "--question", "q", "--option", "A=a", "--option", "B=b", "--story", bad, "--data-dir", d], { encoding: "utf8", env: { ...process.env, SHIPYARD_CLAUDE_BIN: join(d, "no-such-model") } });
      assert.equal(r.status, 2, bad + ": " + r.stderr);
      assert.match(r.stderr, /--story takes a story id/);
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("the story's text is given without its frontmatter, cut with a note when long, and stands first in the prompt's facts", () => {
  const d = data();
  try {
    const t = storyFacts(d, "S003");
    assert.match(t, /^Story S003, as the person approved it:/);
    assert.match(t, /they do not stop the rest/);
    assert.match(t, /DECIDED \(by owner\)/);
    assert.doesNotMatch(t, /^id: S003/m);
    assert.equal(storyFacts(d, "S404"), null);
    writeFileSync(join(d, "spec", "stories", "S004-long.md"), "---\nid: S004\n---\n" + "x".repeat(20000));
    assert.match(storyFacts(d, "S004"), /\[cut: 111\d\d characters from the middle of this story are not shown\]/);
    // the Decision Log is at the end of a story, and a DECIDED line in the cut part is kept too
    writeFileSync(join(d, "spec", "stories", "S005-log.md"), "---\r\nid: S005\r\n---\r\nstart of the story\n" + "x".repeat(8000) + "\nDECIDED (by owner): middle rule.\n" + "y".repeat(6500) + "\n## Decision Log\nDECIDED: bad rows do not stop the rest.\n");
    const long = storyFacts(d, "S005");
    assert.match(long, /start of the story/);
    assert.match(long, /1 of its 1 DECIDED lines follow\]\nDECIDED \(by owner\): middle rule\./);
    assert.match(long, /DECIDED: bad rows do not stop the rest\.$/);
    assert.doesNotMatch(long, /id: S005/, "a CRLF frontmatter is taken off too");
    assert.equal(cutStory("short"), "short");
    const many = "head\n" + "x".repeat(3000) + "\n" + Array.from({ length: 30 }, (_, i) => "DECIDED: rule " + i + " " + "r".repeat(480)).join("\n") + "\n" + "t".repeat(3000);
    const cut = cutStory(many, 4500);
    assert.ok(cut.length <= 4500, "a cut story stays inside the size it is given: " + cut.length);
    assert.match(cut, /\d+ of its 30 DECIDED lines follow\]/, "and says how many decided lines it kept");
    assert.match(cut, /\[line cut\]/);
    const p = buildDecisionPrompt({ question: "q", options: [{ label: "A", text: "a" }, { label: "B", text: "b" }], facts: t });
    assert.match(p, /<facts>\nStory S003/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
