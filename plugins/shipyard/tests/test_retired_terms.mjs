/**
 * F022 AC-7: a shipped skill or agent may not use a term terminology-v4 retired.
 * The list lives in bin/vocab.mjs (RETIRED_TERMS) so the lint and the CLI agree.
 * Run: node --test tests/test_retired_terms.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { RETIRED_TERMS } from "../bin/vocab.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// F024 removed the old ship-quick / ship-bug; nothing is pending any more (ship-quick came back after 4.0.6 as a different command). Keep the hook so a future
// retirement can stage its removal the same way.
export const PENDING_UNTIL_F024 = [];

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".md")) out.push(p);
  }
  return out;
}

export function scanRetiredTerms(root = ROOT, { pending = PENDING_UNTIL_F024 } = {}) {
  const files = [...walk(join(root, "skills")), ...walk(join(root, "agents")), ...walk(join(root, "project-files", "rules"))];
  const hits = [];
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      // A line that explains how a LEGACY record is read may name the old path or
      // id (e.g. "pre-v4 records in spec/features/ are read in place"). That is
      // documentation of an alias, not use of the retired term.
      if (/\b(legacy|pre-v4)\b/i.test(line)) return;
      // The event catalog names the type an event had in earlier logs as
      // "(old logs: `<type>`)". The note documents an alias; the rest of the line is scanned.
      // Only there: the same words in any other file are an instruction, and are scanned whole.
      const scanned = basename(f) === "event-types.md" ? line.replace(/\(old logs: `[a-z0-9_]+`\)/g, "") : line;
      for (const t of RETIRED_TERMS) {
        if (!t.re.test(scanned)) continue;
        if (pending.some((p) => p.source === t.re.source)) continue;
        hits.push(`${relative(root, f)}:${i + 1}: ${t.re} -> use ${t.use}`);
      }
    });
  }
  return hits;
}

test("no shipped skill, agent or rule uses a retired term", () => {
  const hits = scanRetiredTerms();
  assert.deepEqual(hits, [], `retired terms found:\n${hits.join("\n")}`);
});

test("an old-logs note in the event catalog is exempt; a retired term elsewhere on the line is not", () => {
  const root = mkdtempSync(join(tmpdir(), "retired-terms-"));
  for (const d of ["skills", "agents", join("project-files", "rules")]) mkdirSync(join(root, d), { recursive: true });
  const rows =
    "| `patch_step_created` (old logs: `patch_task_created`) | files a patch step |\n" +
    "| `patch_step_created` (old logs: `patch_task_created`) | emits patch_task_created |\n";
  writeFileSync(join(root, "skills", "event-types.md"), rows);
  // The same note in any other file is not exempt: there it would be an instruction.
  writeFileSync(join(root, "skills", "other.md"), rows.split("\n")[0] + "\n");
  try {
    assert.deepEqual(scanRetiredTerms(root).sort(), [
      `skills/event-types.md:2: /\\bpatch_task_created\\b/ -> use patch_step_created`,
      `skills/other.md:1: /\\bpatch_task_created\\b/ -> use patch_step_created`,
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the pending list names only retired terms (empty since F024)", () => {
  assert.deepEqual(PENDING_UNTIL_F024, []);
});
