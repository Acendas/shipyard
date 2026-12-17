/**
 * Tests for the v3.5.0 CLI-absorption spec-state CLI:
 *   bin/spec-lifecycle.mjs   (transition graphs)
 *   bin/spec-state-cli.mjs  (feature/backlog/idea subcommands)
 *
 * Exercised as a subprocess against shipyard-data.mjs (0 ok, 2 usage,
 * 3 validation refusal, 4 not-found), same pattern as test_cursor_cli.mjs.
 *
 * Run: node --test tests/test_spec_state_cli.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import { validateStatusTransition, FEATURE_TRANSITIONS, IDEA_TRANSITIONS } from "../bin/spec-lifecycle.mjs";

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(PLUGIN_ROOT, "bin", "shipyard-data.mjs");
const BACKLOG_TEMPLATE = readFileSync(join(PLUGIN_ROOT, "project-files", "templates", "BACKLOG.md"), "utf8");

// --- transition-graph unit tests -----------------------------------------

test("spec-lifecycle: legal feature transition", () => {
  assert.ok(validateStatusTransition(FEATURE_TRANSITIONS, "proposed", "approved").ok);
  assert.ok(validateStatusTransition(FEATURE_TRANSITIONS, "done", "deployed").ok);
});

test("spec-lifecycle: illegal feature transition lists valid next states", () => {
  const r = validateStatusTransition(FEATURE_TRANSITIONS, "proposed", "done");
  assert.equal(r.ok, false);
  assert.deepEqual(r.validNext, ["approved", "deferred", "rejected"]);
});

test("spec-lifecycle: done → released is legal (the release step), done → deployed → released too", () => {
  assert.equal(validateStatusTransition(FEATURE_TRANSITIONS, "done", "released").ok, true);
  assert.equal(validateStatusTransition(FEATURE_TRANSITIONS, "done", "deployed").ok, true);
  assert.equal(validateStatusTransition(FEATURE_TRANSITIONS, "approved", "released").ok, false);
});

test("spec-lifecycle: idea transitions", () => {
  // v4 (D-9): captured -> promoted; promoted is terminal. Old values are aliases at the CLI, not graph keys.
  assert.ok(validateStatusTransition(IDEA_TRANSITIONS, "captured", "promoted").ok);
  assert.equal(validateStatusTransition(IDEA_TRANSITIONS, "promoted", "rejected").ok, false);
});

// --- CLI integration fixture ----------------------------------------------

function makeProject() {
  const root = mkdtempSync(join(tmpdir(), "spec-state-cli-test-"));
  const repo = join(root, "repo");
  const data = join(root, "data");
  mkdirSync(repo, { recursive: true });
  mkdirSync(data, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: repo });
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data };
  delete env.SHIPYARD_DATA;
  const run = (args) => {
    const result = spawnSync("node", [CLI, ...args], {
      cwd: repo,
      env,
      encoding: "utf8",
    });
    return { code: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
  const initResult = run(["init"]);
  const dataDir = initResult.stdout.trim();
  // Fail HERE if init didn't actually work. Without this guard an empty stdout
  // leaves dataDir === "", and every later join(dataDir, "spec", ...) silently
  // degrades to a RELATIVE path — surfacing much later as a baffling
  // `ENOENT: spec/...` that looks like a product bug rather than a failed
  // fixture. That is the shape of the intermittent failure seen under
  // concurrent `node --test tests/*.mjs` runs.
  if (initResult.code !== 0 || !isAbsolute(dataDir)) {
    throw new Error(
      `fixture setup failed: shipyard-data init exited ${initResult.code}, ` +
        `stdout=${JSON.stringify(initResult.stdout)} stderr=${initResult.stderr}`,
    );
  }
  writeFileSync(join(dataDir, "backlog", "BACKLOG.md"), BACKLOG_TEMPLATE);
  return { root, repo, dataDir, run, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

// a minimal body that passes the behaviour-first approval gate (4.15.3)
const BEHAVIOUR_FIRST_BODY = "\n## Paths\n| Ending | Covered by |\n|---|---|\n| works | @AC-1 |\n\n## Acceptance Criteria\n```gherkin\n@AC-1 @e2e\nScenario: works\n  Given a\n  When b\n  Then c\n```\n";

function writeFeature(p, fid, overrides = {}) {
  const fm = {
    id: fid,
    title: "Test Feature",
    type: "feature",
    epic: '""',
    status: "proposed",
    story_points: 3,
    rice_reach: 10,
    rice_impact: 2,
    rice_confidence: 0.8,
    rice_effort: 2,
    references: "[]",
    external_refs: "[]",
    updated: "2026-01-01",
    ...overrides,
  };
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${v}`);
  const content = `---\n${lines.join("\n")}\n---\n\n# Test Feature\n` + BEHAVIOUR_FIRST_BODY;
  writeFileSync(join(p.dataDir, "spec", "features", `${fid}-test.md`), content);
}

function writeEpic(p, eid) {
  writeFileSync(join(p.dataDir, "spec", "epics", `${eid}-test.md`), `---\nid: ${eid}\ntitle: Test Epic\nstatus: proposed\n---\n\n# Test Epic\n`);
}

function writeIdea(p, id, status = "proposed") {
  writeFileSync(join(p.dataDir, "spec", "ideas", `${id}-test.md`), `---\nid: ${id}\ntitle: Test Idea\nstatus: ${status}\n---\n\n# Test Idea\n`);
}

function writeTask(p, tid, overrides = {}) {
  const fm = {
    id: tid,
    title: "Test Task",
    type: "task",
    feature: "F001",
    status: "planned",
    kind: "feature",
    acceptance_probe: "'node --test'",
    ...overrides,
  };
  const lines = Object.entries(fm).map(([k, v]) => `${k}: ${v}`);
  writeFileSync(join(p.dataDir, "spec", "tasks", `${tid}-test.md`), `---\n${lines.join("\n")}\n---\n\n# Test Task\n`);
}

function readFeature(p, fid) {
  const dir = join(p.dataDir, "spec", "features");
  return readFileSync(join(dir, `${fid}-test.md`), "utf8");
}

function readEvents(p) {
  return readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8");
}

function readBacklogIds(p) {
  const content = readFileSync(join(p.dataDir, "backlog", "BACKLOG.md"), "utf8");
  return [...content.matchAll(/^\|\s*\d+\s*\|\s*(\S+)\s*\|\s*$/gm)].map((m) => m[1]);
}

// --- feature set-status ----------------------------------------------------

test("feature set-status: legal transition writes status + updated, emits event", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    const r = p.run(["feature", "set-status", "F001", "approved"]);
    assert.equal(r.code, 0);
    const content = readFeature(p, "F001");
    assert.match(content, /status: approved/);
    assert.match(content, new RegExp(`updated: ${new Date().toISOString().slice(0, 10)}`));
    assert.match(readEvents(p), /story_status_changed/);
  } finally {
    p.cleanup();
  }
});

test("feature set-status: illegal transition exits 3 and lists valid next states", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    const r = p.run(["feature", "set-status", "F001", "done"]);
    assert.equal(r.code, 3);
    assert.match(r.stderr, /approved, deferred, rejected/);
  } finally {
    p.cleanup();
  }
});

test("feature set-status: unknown FID exits 4", () => {
  const p = makeProject();
  try {
    const r = p.run(["feature", "set-status", "F999", "approved"]);
    assert.equal(r.code, 4);
  } finally {
    p.cleanup();
  }
});

test("feature set-status: --force overrides the graph", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    const r = p.run(["feature", "set-status", "F001", "done", "--force"]);
    assert.equal(r.code, 0);
    assert.match(readFeature(p, "F001"), /status: done/);
  } finally {
    p.cleanup();
  }
});

test("feature set-status: landing on a backlog-removing status removes the ID from BACKLOG.md", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "approved" });
    writeFileSync(
      join(p.dataDir, "backlog", "BACKLOG.md"),
      BACKLOG_TEMPLATE.replace("|------|----|\n", "|------|----|\n| 1 | F001 |\n"),
    );
    p.run(["feature", "set-status", "F001", "deferred"]);
    assert.deepEqual(readBacklogIds(p), []);
  } finally {
    p.cleanup();
  }
});

test("feature set-status: approved does NOT auto-add to backlog", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    p.run(["feature", "set-status", "F001", "approved"]);
    assert.deepEqual(readBacklogIds(p), []);
  } finally {
    p.cleanup();
  }
});

// --- feature set ------------------------------------------------------------

test("feature set: allowlisted numeric keys update, updated auto-bumps", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { updated: "2020-01-01" });
    const r = p.run(["feature", "set", "F001", "rice_reach=20", "story_points=5"]);
    assert.equal(r.code, 0);
    const content = readFeature(p, "F001");
    assert.match(content, /rice_reach: 20/);
    assert.match(content, /story_points: 5/);
    assert.doesNotMatch(content, /updated: 2020-01-01/);
    assert.match(readEvents(p), /story_field_set/);
  } finally {
    p.cleanup();
  }
});

test("feature set: rice component updates refresh cached rice_score", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", {
      rice_reach: 10,
      rice_impact: 2,
      rice_confidence: 0.8,
      rice_effort: 2,
      rice_score: 8,
    });
    const r = p.run(["feature", "set", "F001", "rice_reach=20", "rice_impact=3", "rice_confidence=0.5", "rice_effort=2"]);
    assert.equal(r.code, 0);
    assert.match(readFeature(p, "F001"), /rice_score: 15/);
    // the spec text asks for a percentage: 70 is 70%, not seventy times (after 4.0.2: 840 beside 8.4)
    assert.equal(p.run(["feature", "set", "F001", "rice_reach=6", "rice_impact=1", "rice_confidence=70", "rice_effort=0.5"]).code, 0);
    assert.match(readFeature(p, "F001"), /rice_score: 8\.4\b/);
  } finally {
    p.cleanup();
  }
});

test("feature set: refuses status/id/title/tasks/references/external_refs with a hint", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const r = p.run(["feature", "set", "F001", "status=approved"]);
    assert.equal(r.code, 3);
    assert.match(r.stderr, /set-status/);
    const r2 = p.run(["feature", "set", "F001", "references=foo"]);
    assert.equal(r2.code, 3);
    assert.match(r2.stderr, /add-ref/);
  } finally {
    p.cleanup();
  }
});

test("feature set: rice_effort must be > 0", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const r = p.run(["feature", "set", "F001", "rice_effort=0"]);
    assert.equal(r.code, 3);
  } finally {
    p.cleanup();
  }
});

test("feature set: story_points must be a positive integer", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const r = p.run(["feature", "set", "F001", "story_points=-1"]);
    assert.equal(r.code, 3);
  } finally {
    p.cleanup();
  }
});

test("feature set: epic must exist under spec/epics/ or be empty to unassign", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const missing = p.run(["feature", "set", "F001", "epic=E001"]);
    assert.equal(missing.code, 3);
    writeEpic(p, "E001");
    const ok = p.run(["feature", "set", "F001", "epic=E001"]);
    assert.equal(ok.code, 0);
    assert.match(readFeature(p, "F001"), /epic: E001/);
    const unassign = p.run(["feature", "set", "F001", 'epic=']);
    assert.equal(unassign.code, 0);
  } finally {
    p.cleanup();
  }
});

test("feature set: updated/synced_at must be ISO dates", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const r = p.run(["feature", "set", "F001", "synced_at=not-a-date"]);
    assert.equal(r.code, 3);
  } finally {
    p.cleanup();
  }
});

// --- feature add-ref / add-external-ref ------------------------------------

test("feature add-ref: containment refusal outside spec/references", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const outside = join(p.root, "outside.md");
    writeFileSync(outside, "hi");
    const r = p.run(["feature", "add-ref", "F001", outside]);
    assert.equal(r.code, 3);
  } finally {
    p.cleanup();
  }
});

test("feature add-ref: adds inside spec/references and is idempotent", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const refPath = join(p.dataDir, "spec", "references", "F001-doc.md");
    writeFileSync(refPath, "doc content");
    const r = p.run(["feature", "add-ref", "F001", refPath]);
    assert.equal(r.code, 0);
    assert.match(readFeature(p, "F001"), /references: \[.*F001-doc\.md.*\]/);
    const again = p.run(["feature", "add-ref", "F001", refPath]);
    assert.equal(again.code, 0);
    const content = readFeature(p, "F001");
    assert.equal((content.match(/F001-doc\.md/g) || []).length, 1, "duplicate add-ref is a no-op");
  } finally {
    p.cleanup();
  }
});

// Seen on a real project, 4.0.0: a story was written with the template's portable
// spelling, `add-ref` then added the absolute path of the same file beside it, the
// session tried `remove-ref` (unknown) and `set references=` (refused), and reported
// "one stray placeholder is left in S003's references, and the CLI can't remove it".
test("story add-ref knows both spellings of a file, and remove-ref takes one out", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const refPath = join(p.dataDir, "spec", "references", "F001-flows.md");
    writeFileSync(refPath, "flows");
    const file = join(p.dataDir, "spec", "features", readdirSync(join(p.dataDir, "spec", "features")).find((n) => n.startsWith("F001")));
    writeFileSync(file, readFileSync(file, "utf8").replace(/^references:.*$/m, 'references: ["$(shipyard-data)/spec/references/F001-flows.md"]'));
    let r = p.run(["story", "add-ref", "F001", refPath]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /already in references \(as .*\$\(shipyard-data\)\/spec\/references\/F001-flows\.md.*\) — no-op/);
    assert.equal((readFeature(p, "F001").match(/F001-flows\.md/g) || []).length, 1, "the same file is not listed twice");

    r = p.run(["story", "set", "F001", "references=[x]"]);
    assert.match(r.stderr, /story add-ref <id> <path>.*story remove-ref <id> <path>/);
    r = p.run(["story", "remove-ref", "F001", join(p.dataDir, "spec", "references", "nope.md")]);
    assert.equal(r.code, 3); assert.match(r.stderr, /has no reference .*It lists: /);
    r = p.run(["story", "remove-ref", "F001", refPath]);
    assert.equal(r.code, 0, r.stderr); assert.match(r.stdout, /removed reference .*the file itself is left in place/);
    assert.match(readFeature(p, "F001"), /^references: \[\]$/m);
    assert.ok(existsSync(refPath));
  } finally {
    p.cleanup();
  }
});

test("feature add-external-ref: validates PROJECT-123 / #123 patterns, dedupes", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const bad = p.run(["feature", "add-external-ref", "F001", "not-a-key"]);
    assert.equal(bad.code, 3);
    const ok = p.run(["feature", "add-external-ref", "F001", "JIRA-42"]);
    assert.equal(ok.code, 0);
    const hashOk = p.run(["feature", "add-external-ref", "F001", "#7"]);
    assert.equal(hashOk.code, 0);
    const again = p.run(["feature", "add-external-ref", "F001", "JIRA-42"]);
    assert.equal(again.code, 0);
    const content = readFeature(p, "F001");
    assert.equal((content.match(/JIRA-42/g) || []).length, 1);
  } finally {
    p.cleanup();
  }
});

// --- backlog add/remove/rank/set --------------------------------------------

test("backlog add: refuses a non-approved feature, naming its actual status", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    const r = p.run(["backlog", "add", "F001"]);
    assert.equal(r.code, 3);
    assert.match(r.stderr, /proposed/);
  } finally {
    p.cleanup();
  }
});

test("backlog add: inserts in RICE-descending position and dedupes", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "approved", rice_reach: 1, rice_impact: 1, rice_confidence: 1, rice_effort: 10 }); // low score
    writeFeature(p, "F002", { status: "approved", rice_reach: 100, rice_impact: 2, rice_confidence: 1, rice_effort: 1 }); // high score
    p.run(["backlog", "add", "F001"]);
    p.run(["backlog", "add", "F002"]);
    assert.deepEqual(readBacklogIds(p), ["F002", "F001"]);
    const again = p.run(["backlog", "add", "F001"]);
    assert.equal(again.code, 0);
    assert.deepEqual(readBacklogIds(p), ["F002", "F001"]);
    assert.match(readEvents(p), /backlog_added/);
  } finally {
    p.cleanup();
  }
});

test("backlog remove: idempotent on missing IDs (stderr note, exit 0)", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "approved" });
    p.run(["backlog", "add", "F001"]);
    const r = p.run(["backlog", "remove", "F001", "F999"]);
    assert.equal(r.code, 0);
    assert.match(r.stderr, /F999/);
    assert.deepEqual(readBacklogIds(p), []);
    assert.match(readEvents(p), /backlog_removed/);
  } finally {
    p.cleanup();
  }
});

test("backlog rank: sorts by live RICE desc, sinks missing-RICE items to the bottom", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "approved", rice_reach: 1, rice_impact: 1, rice_confidence: 1, rice_effort: 10 });
    writeFeature(p, "F002", { status: "approved", rice_reach: 100, rice_impact: 2, rice_confidence: 1, rice_effort: 1 });
    writeFeature(p, "F003", { status: "approved", rice_effort: 0 }); // missing/invalid RICE
    p.run(["backlog", "add", "F001", "F002", "F003"]);
    const r = p.run(["backlog", "rank"]);
    assert.equal(r.code, 0);
    const ids = readBacklogIds(p);
    assert.equal(ids[ids.length - 1], "F003", "missing-RICE item sinks to the bottom");
    assert.deepEqual(ids.slice(0, 2), ["F002", "F001"]);
    assert.match(readEvents(p), /backlog_ranked/);
  } finally {
    p.cleanup();
  }
});

test("backlog add/rank: confidence as a share of 1 and as a percentage sort like their rice_score (#37)", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "approved", rice_reach: 10, rice_impact: 1, rice_confidence: 0.5, rice_effort: 1 });
    writeFeature(p, "F002", { status: "approved", rice_reach: 10, rice_impact: 1, rice_confidence: 50, rice_effort: 1 });
    assert.equal(p.run(["feature", "set", "F001", "rice_confidence=0.9"]).code, 0); // rice_score 9
    assert.match(readFeature(p, "F001"), /^rice_score: 9$/m);
    assert.equal(p.run(["feature", "set", "F002", "rice_confidence=50"]).code, 0); // rice_score 5
    assert.match(readFeature(p, "F002"), /^rice_score: 5$/m);
    assert.equal(p.run(["backlog", "add", "F002", "F001"]).code, 0);
    assert.deepEqual(readBacklogIds(p), ["F001", "F002"], "add: score 9 above score 5");
    assert.equal(p.run(["backlog", "rank"]).code, 0);
    assert.deepEqual(readBacklogIds(p), ["F001", "F002"], "rank: score 9 above score 5");
  } finally {
    p.cleanup();
  }
});

test("backlog set last_groomed: allowlist is exactly {last_groomed}, accepts 'today'", () => {
  const p = makeProject();
  try {
    const r = p.run(["backlog", "set", "last_groomed", "today"]);
    assert.equal(r.code, 0);
    const content = readFileSync(join(p.dataDir, "backlog", "BACKLOG.md"), "utf8");
    assert.match(content, new RegExp(`last_groomed: ${new Date().toISOString().slice(0, 10)}`));
    const bad = p.run(["backlog", "set", "other_key", "x"]);
    assert.equal(bad.code, 2);
    assert.match(readEvents(p), /backlog_groomed/);
  } finally {
    p.cleanup();
  }
});

// --- idea set-status --------------------------------------------------------

test("idea set-status: legal transitions to graduated/rejected, illegal refused", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    writeIdea(p, "IDEA-001", "proposed");
    // legacy verb spelling still works and writes the v4 value
    const r = p.run(["idea", "set-status", "IDEA-001", "graduated", "--to", "F001"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(readEvents(p), /idea_status_changed/);
    const written = readFileSync(join(p.dataDir, "spec", "ideas", "IDEA-001-test.md"), "utf8");
    assert.match(written, /status: promoted/);
    assert.match(written, /promoted_to: F001/);
    assert.match(written, /graduated_to: F001/, "pre-v4 readers still find the target");
    writeIdea(p, "IDEA-002", "graduated");
    const bad = p.run(["idea", "set-status", "IDEA-002", "rejected"]);
    assert.equal(bad.code, 3);
    // v4 spellings: capture -> assessing -> parked -> captured; promote to an epic
    writeEpic(p, "E001");
    writeIdea(p, "IDEA-003", "captured");
    for (const to of ["assessing", "parked", "captured"]) assert.equal(p.run(["idea", "set-status", "IDEA-003", to]).code, 0, to);
    const toEpic = p.run(["idea", "set-status", "IDEA-003", "promoted", "--to", "E001"]);
    assert.equal(toEpic.code, 0, toEpic.stderr);
    assert.match(readFileSync(join(p.dataDir, "spec", "ideas", "IDEA-003-test.md"), "utf8"), /promoted_to: E001/);
    assert.equal(p.run(["idea", "set-status", "IDEA-003", "parked", "--to", "E001"]).code, 3, "--to only with promoted");
  } finally {
    p.cleanup();
  }
});

test("idea repair: audit reports invalid records without mutating them", () => {
  const p = makeProject();
  try {
    writeIdea(p, "IDEA-001", "open");
    const before = readFileSync(join(p.dataDir, "spec", "ideas", "IDEA-001-test.md"), "utf8");
    const r = p.run(["idea", "repair", "--json"]);
    assert.equal(r.code, 3);
    const result = JSON.parse(r.stdout.split("\n")[0]);
    assert.equal(result.findings.length, 1);
    assert.ok(result.findings[0].reasons.includes("legacy_status"));
    assert.equal(readFileSync(join(p.dataDir, "spec", "ideas", "IDEA-001-test.md"), "utf8"), before);
  } finally {
    p.cleanup();
  }
});

test("idea repair --fix normalizes legacy and missing statuses", () => {
  const p = makeProject();
  try {
    writeIdea(p, "IDEA-001", "merged");
    writeFileSync(join(p.dataDir, "spec", "ideas", "IDEA-002-test.md"), "---\nid: IDEA-002\ntitle: Missing Status\n---\n");
    const r = p.run(["idea", "repair", "--fix", "--json"]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).fixed, 2);
    assert.match(readFileSync(join(p.dataDir, "spec", "ideas", "IDEA-001-test.md"), "utf8"), /status: captured/);
    assert.match(readFileSync(join(p.dataDir, "spec", "ideas", "IDEA-002-test.md"), "utf8"), /status: captured/);
    assert.match(readEvents(p), /ideas_repaired/);
  } finally {
    p.cleanup();
  }
});

test("idea repair --fix creates frontmatter and IDs slug-named files", () => {
  const p = makeProject();
  try {
    writeFileSync(join(p.dataDir, "spec", "ideas", "bulk-export.md"), "# Bulk Export\n\nKeep this body.\n");
    const r = p.run(["idea", "repair", "--fix"]);
    assert.equal(r.code, 0, r.stderr);
    const name = readdirSync(join(p.dataDir, "spec", "ideas")).find((f) => /^IDEA-\d{3}-bulk-export\.md$/.test(f));
    assert.ok(name);
    const content = readFileSync(join(p.dataDir, "spec", "ideas", name), "utf8");
    assert.match(content, /^---\nid: IDEA-\d{3}\ntitle: "Bulk Export"\ntype: idea\nstatus: captured/m);
    assert.match(content, /Keep this body\./);
  } finally {
    p.cleanup();
  }
});

test("idea repair --fix splits duplicate and malformed IDs and advances allocator floor", () => {
  const p = makeProject();
  try {
    writeFileSync(join(p.dataDir, "spec", "ideas", "IDEA-297-a.md"), "---\nid: IDEA-297\nstatus: proposed\n---\n# A\n");
    writeFileSync(join(p.dataDir, "spec", "ideas", "IDEA-297-b.md"), "---\nid: IDEA-297\nstatus: proposed\n---\n# B\n");
    writeFileSync(join(p.dataDir, "spec", "ideas", "bad-id.md"), "---\nid: idea-seven\nstatus: open\n---\n# Bad ID\n");
    const r = p.run(["idea", "repair", "--fix", "--json"]);
    assert.equal(r.code, 0, r.stderr);
    const ids = readdirSync(join(p.dataDir, "spec", "ideas"))
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.match(/^(IDEA-\d{3})/)?.[1]);
    assert.equal(new Set(ids).size, 3);
    assert.ok(ids.includes("IDEA-297"));
    assert.ok(ids.includes("IDEA-298"));
    assert.ok(ids.includes("IDEA-299"));
    assert.equal(readFileSync(join(p.dataDir, "spec", "ideas", ".id-seq"), "utf8").trim(), "299");
  } finally {
    p.cleanup();
  }
});

// --- events: every mutation appends to the event log ------------------------

test("every mutation command appends its named event", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    writeEpic(p, "E001");
    writeIdea(p, "IDEA-001", "proposed");
    p.run(["feature", "set-status", "F001", "approved"]);
    p.run(["feature", "set", "F001", "epic=E001"]);
    p.run(["backlog", "add", "F001"]);
    p.run(["backlog", "rank"]);
    p.run(["backlog", "set", "last_groomed", "today"]);
    p.run(["backlog", "remove", "F001"]);
    p.run(["idea", "set-status", "IDEA-001", "graduated", "--to", "F001"]);
    const events = readEvents(p);
    for (const type of [
      "story_status_changed",
      "story_field_set",
      "backlog_added",
      "backlog_ranked",
      "backlog_groomed",
      "backlog_removed",
      "idea_status_changed",
    ]) {
      assert.match(events, new RegExp(type), `missing event: ${type}`);
    }
  } finally {
    p.cleanup();
  }
});

// --- feature add-dep / remove-dep (wave 2) ----------------------------------

test("add-dep A B means A waits for B: B records A as a dependent, never as a dependency; a link that closes a loop is refused", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    writeFeature(p, "F002");
    const r = p.run(["feature", "add-dep", "F001", "F002"]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /F001 waits for F002/);
    assert.match(readFeature(p, "F001"), /dependencies: \[F002\]/);
    assert.match(readFeature(p, "F002"), /dependents: \[F001\]/);
    assert.doesNotMatch(readFeature(p, "F002"), /dependencies: \[F001\]/, "the reverse side must not make F002 wait for F001");
    assert.match(readEvents(p), /story_dep_added/);
    const loop = p.run(["feature", "add-dep", "F002", "F001"]);
    assert.equal(loop.code, 3);
    assert.match(loop.stderr, /would make a loop: F001 already waits for F002/);
  } finally {
    p.cleanup();
  }
});

test("story add-dep: a story may depend on a task (debug spike), never on a builder step (F025 AC-4)", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    writeFileSync(join(p.dataDir, "spec", "tasks", "T010-spike.md"), "---\nid: \"T010\"\ntitle: \"Find the root cause\"\ntype: task\nkind: debug\nstatus: open\ndependencies: []\n---\n\n# Spike\n");
    writeTask(p, "T011"); // a builder step (kind feature, feature: F001)
    const r = p.run(["story", "add-dep", "F001", "T010"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(readFeature(p, "F001"), /dependencies: \[T010\]/);
    assert.match(readFileSync(join(p.dataDir, "spec", "tasks", "T010-spike.md"), "utf8"), /dependents: \[F001\]/);
    assert.match(readFileSync(join(p.dataDir, "spec", "tasks", "T010-spike.md"), "utf8"), /dependencies: \[\]/, "the spike waits for nothing");
    assert.match(readEvents(p), /"story_dep_added".*"b_kind":"task"/);
    const bad = p.run(["story", "add-dep", "F001", "T011"]);
    assert.equal(bad.code, 3);
    assert.match(bad.stderr, /builder step, not a task/);
  } finally {
    p.cleanup();
  }
});

test("story set-status: an unrefined story (refined: false) cannot be approved (F027 AC-3)", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed", refined: "false" });
    const r = p.run(["story", "set-status", "F001", "approved"]);
    assert.equal(r.code, 3);
    assert.match(r.stderr, /unrefined/);
    assert.equal(p.run(["story", "set-status", "F001", "deferred"]).code, 0, "other transitions are unaffected");
  } finally {
    p.cleanup();
  }
});

test("feature add-dep: idempotent on a second call", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    writeFeature(p, "F002");
    p.run(["feature", "add-dep", "F001", "F002"]);
    const r = p.run(["feature", "add-dep", "F001", "F002"]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /no-op/);
  } finally {
    p.cleanup();
  }
});

test("feature add-dep: self-dependency refused", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const r = p.run(["feature", "add-dep", "F001", "F001"]);
    assert.equal(r.code, 3);
  } finally {
    p.cleanup();
  }
});

test("feature remove-dep: strips both sides", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    writeFeature(p, "F002");
    p.run(["feature", "add-dep", "F001", "F002"]);
    const r = p.run(["feature", "remove-dep", "F001", "F002"]);
    assert.equal(r.code, 0);
    assert.match(readFeature(p, "F001"), /dependencies: \[\]/);
    assert.match(readFeature(p, "F002"), /dependents: \[\]/);
    assert.match(readEvents(p), /story_dep_removed/);
    // a pair written by the old symmetric form is cleared in both directions
    writeFeature(p, "F003", { dependencies: "[F004]" }); writeFeature(p, "F004", { dependencies: "[F003]" });
    assert.equal(p.run(["feature", "remove-dep", "F003", "F004"]).code, 0);
    assert.match(readFeature(p, "F003"), /dependencies: \[\]/);
    assert.match(readFeature(p, "F004"), /dependencies: \[\]/);
  } finally {
    p.cleanup();
  }
});

test("feature add-dep: missing B exits 4", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const r = p.run(["feature", "add-dep", "F001", "F999"]);
    assert.equal(r.code, 4);
  } finally {
    p.cleanup();
  }
});

// --- feature clear-tasks -----------------------------------------------------

test("feature clear-tasks: empties tasks: and emits count", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { tasks: "[T001, T002]" });
    const r = p.run(["feature", "clear-tasks", "F001"]);
    assert.equal(r.code, 0);
    assert.match(readFeature(p, "F001"), /tasks: \[\]/);
    assert.match(readEvents(p), /"story_steps_cleared".*"story":"F001".*"count":2/);
  } finally {
    p.cleanup();
  }
});

test("feature set-tasks: writes deduped task membership through the CLI-owned path", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { tasks: "[]" });
    writeTask(p, "T001", { feature: "F001" });
    writeTask(p, "T002", { feature: "F001" });
    const r = p.run(["feature", "set-tasks", "F001", "T001,T002"]);
    assert.equal(r.code, 0);
    assert.match(readFeature(p, "F001"), /tasks: \[T001, T002\]/);
    assert.match(readEvents(p), /story_steps_set/);
    const dup = p.run(["feature", "set-tasks", "F001", "T001,T001"]);
    assert.equal(dup.code, 3);
  } finally {
    p.cleanup();
  }
});

test("feature set-tasks: refuses missing task references", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { tasks: "[]" });
    const r = p.run(["feature", "set-tasks", "F001", "T999"]);
    assert.equal(r.code, 4);
    assert.match(r.stderr, /refuses missing step T999/);
    assert.match(readFeature(p, "F001"), /tasks: \[\]/);
  } finally {
    p.cleanup();
  }
});

test("feature set-tasks: refuses tasks owned by another feature", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { tasks: "[]" });
    writeFeature(p, "F002", { tasks: "[]" });
    writeTask(p, "T001", { feature: "F002" });
    const r = p.run(["feature", "set-tasks", "F001", "T001"]);
    assert.equal(r.code, 3);
    assert.match(r.stderr, /step story is "F002", not "F001"/);
    assert.match(readFeature(p, "F001"), /tasks: \[\]/);
  } finally {
    p.cleanup();
  }
});

// --- idea set-status --to ----------------------------------------------------

test("idea set-status: graduated without --to is refused", () => {
  const p = makeProject();
  try {
    writeIdea(p, "IDEA-001", "proposed");
    const r = p.run(["idea", "set-status", "IDEA-001", "graduated"]);
    assert.equal(r.code, 3);
    assert.match(r.stderr, /--to/);
  } finally {
    p.cleanup();
  }
});

test("idea set-status: --to naming a missing feature is refused", () => {
  const p = makeProject();
  try {
    writeIdea(p, "IDEA-001", "proposed");
    const r = p.run(["idea", "set-status", "IDEA-001", "graduated", "--to", "F999"]);
    assert.equal(r.code, 3);
  } finally {
    p.cleanup();
  }
});

// --- config set ---------------------------------------------------------------

test("config set product-spec-path: round-trips and refuses unknown keys", () => {
  const p = makeProject();
  try {
    writeFileSync(join(p.dataDir, "config.md"), "---\nconfig_version: 5\n---\n");
    const r = p.run(["config", "set", "product-spec-path", "docs/spec/"]);
    assert.equal(r.code, 0);
    const content = readFileSync(join(p.dataDir, "config.md"), "utf8");
    assert.match(content, /product_spec_path: docs\/spec\//);
    const bad = p.run(["config", "set", "not-a-real-key", "x"]);
    assert.equal(bad.code, 2);
  } finally {
    p.cleanup();
  }
});

test("config set worktree-warm-enabled: writes into the nested worktree_warm block, preserving paths + comment", () => {
  const p = makeProject();
  try {
    writeFileSync(
      join(p.dataDir, "config.md"),
      "---\nconfig_version: 5\nworktree_warm:\n  enabled: false        # opt-in\n  paths: []\n---\n",
    );
    const r = p.run(["config", "set", "worktree-warm-enabled", "true"]);
    assert.equal(r.code, 0);
    assert.equal(r.stdout.trim(), "config: worktree_warm.enabled = true");
    const content = readFileSync(join(p.dataDir, "config.md"), "utf8");
    assert.match(content, /worktree_warm:\n\s+enabled: true\s+# opt-in\n\s+paths: \[\]/);
  } finally {
    p.cleanup();
  }
});

test("config set worktree-warm-enabled: refuses a non-boolean value", () => {
  const p = makeProject();
  try {
    writeFileSync(join(p.dataDir, "config.md"), "---\nconfig_version: 5\nworktree_warm:\n  enabled: false\n  paths: []\n---\n");
    const r = p.run(["config", "set", "worktree-warm-enabled", "yes"]);
    assert.equal(r.code, 2);
  } finally {
    p.cleanup();
  }
});

test("config set worktree-warm-paths: comma-separated CLI value renders as a flow-style array", () => {
  const p = makeProject();
  try {
    writeFileSync(join(p.dataDir, "config.md"), "---\nconfig_version: 5\nworktree_warm:\n  enabled: false\n  paths: []\n---\n");
    const r = p.run(["config", "set", "worktree-warm-paths", ".gradle,build,target"]);
    assert.equal(r.code, 0);
    const content = readFileSync(join(p.dataDir, "config.md"), "utf8");
    assert.match(content, /paths: \[".gradle", "build", "target"\]/);
  } finally {
    p.cleanup();
  }
});

test("config set test-commands-rerun-failed: writes into the nested test_commands block", () => {
  const p = makeProject();
  try {
    writeFileSync(
      join(p.dataDir, "config.md"),
      "---\nconfig_version: 5\ntest_commands:\n  unit: \"vitest run\"\n  rerun_failed: \"\"\n---\n",
    );
    const r = p.run(["config", "set", "test-commands-rerun-failed", "--onlyFailures"]);
    assert.equal(r.code, 0);
    const content = readFileSync(join(p.dataDir, "config.md"), "utf8");
    assert.match(content, /rerun_failed: --onlyFailures/);
    // sibling key inside the same block must survive untouched
    assert.match(content, /unit: "vitest run"/);
  } finally {
    p.cleanup();
  }
});

test("config set worktree-warm-enabled: creates the worktree_warm block when absent (pre-P4 config.md)", () => {
  const p = makeProject();
  try {
    writeFileSync(join(p.dataDir, "config.md"), "---\nconfig_version: 5\n---\n");
    const r = p.run(["config", "set", "worktree-warm-enabled", "true"]);
    assert.equal(r.code, 0);
    const content = readFileSync(join(p.dataDir, "config.md"), "utf8");
    assert.match(content, /worktree_warm:\n\s+enabled: true/);
  } finally {
    p.cleanup();
  }
});

// --- child / sub-feature ids (F071d) ---------------------------------------
//
// `F001a`/`F001b` sub-features are a documented split convention
// (project-files/rules/shipyard-spec.md, ship-discuss's 200-line limit), but
// FID_RE only accepted `F\d{3}` — so `backlog add F071d` was refused and one
// real project's BACKLOG.md logged seven hand-worked-around instances.

test("backlog add: accepts a child feature id (F071d)", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F071d", { status: "approved" });
    const r = p.run(["backlog", "add", "F071d"]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(readBacklogIds(p), ["F071d"]);
  } finally {
    p.cleanup();
  }
});

test("feature set-status / set: accept a child feature id", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F036a", { status: "proposed" });
    assert.equal(p.run(["feature", "set-status", "F036a", "approved"]).code, 0);
    assert.match(readFeature(p, "F036a"), /status: approved/);
    assert.equal(p.run(["feature", "set", "F036a", "story_points=5"]).code, 0);
    assert.match(readFeature(p, "F036a"), /story_points: 5/);
  } finally {
    p.cleanup();
  }
});

test("feature id validation still rejects genuinely malformed ids", () => {
  const p = makeProject();
  try {
    // F0711 (4 digits) is now a valid id shape: counters pass 999 (\d{3,}).
    for (const bad of ["F71d", "F071dd", "F071D", "F07a1", "NOT-AN-ID"]) {
      const r = p.run(["backlog", "add", bad]);
      assert.equal(r.code, 2, `${bad} should be a usage error, got ${r.code}`);
    }
  } finally {
    p.cleanup();
  }
});

test("backlog add/rank: a malformed PRE-EXISTING row warns instead of blocking the whole index", () => {
  const p = makeProject();
  try {
    // Seed the index with a row no validator accepts. Before the fix,
    // readFeatureRice hard-failed on it while scoring EVERY existing row, so
    // one bad row refused every future add and every re-rank.
    const backlogFile = join(p.dataDir, "backlog", "BACKLOG.md");
    writeFileSync(
      backlogFile,
      readFileSync(backlogFile, "utf8").replace("|------|----|", "|------|----|\n| 1 | NOT-AN-ID |"),
    );
    writeFeature(p, "F002", { status: "approved" });

    const add = p.run(["backlog", "add", "F002"]);
    assert.equal(add.code, 0, add.stderr);
    assert.match(add.stderr, /unrecognized id: NOT-AN-ID/);
    assert.ok(readBacklogIds(p).includes("F002"));
    // Kept, not silently dropped — and sunk below the scoreable rows.
    assert.deepEqual(readBacklogIds(p), ["F002", "NOT-AN-ID"]);

    const rank = p.run(["backlog", "rank"]);
    assert.equal(rank.code, 0, rank.stderr);
    assert.match(rank.stderr, /unrecognized id: NOT-AN-ID/);
  } finally {
    p.cleanup();
  }
});

// --- false-green exit codes -------------------------------------------------

test("feature set-status: an unknown status is refused even with --force", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    // --force overrides the transition GRAPH, never the status vocabulary.
    // This used to write `status: bogus` into the feature file and exit 0.
    const r = p.run(["feature", "set-status", "F001", "bogus", "--force"]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /unknown story status "bogus"/);
    assert.match(readFeature(p, "F001"), /status: proposed/);
  } finally {
    p.cleanup();
  }
});

test("feature set-status: a flag is never read as the status positional", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "proposed" });
    // `set-status F001 --force approved` used to bind toStatus="--force" and,
    // waved past the graph by --force itself, write `status: --force` + exit 0.
    const r = p.run(["feature", "set-status", "F001", "--force", "approved"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(readFeature(p, "F001"), /status: approved/);
    assert.doesNotMatch(readFeature(p, "F001"), /status: --force/);
  } finally {
    p.cleanup();
  }
});

test("backlog remove: exits non-zero when NONE of the named ids were present", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "approved" });
    assert.equal(p.run(["backlog", "add", "F001"]).code, 0);

    // All-missing: previously printed an error AND `removed (none)` at exit 0,
    // indistinguishable from a real removal to an exit-code-checking caller.
    const none = p.run(["backlog", "remove", "F900"]);
    assert.equal(none.code, 4);
    assert.deepEqual(readBacklogIds(p), ["F001"]);

    // Partial hit stays successful (per-id removal is idempotent) but says so.
    const partial = p.run(["backlog", "remove", "F001", "F900"]);
    assert.equal(partial.code, 0, partial.stderr);
    assert.match(partial.stderr, /not present \(no-op\): F900/);
    assert.deepEqual(readBacklogIds(p), []);
  } finally {
    p.cleanup();
  }
});

test("an approved story is retired in one move, with the reason and what replaced it on the record (4.0)", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001", { status: "approved" });
    p.run(["backlog", "add", "F001"]);
    const r = p.run(["story", "set-status", "F001", "--reason", "replaced by the map redesign epic", "rejected", "--replaced-by", "S052, S055"]);
    assert.equal(r.code, 0, r.stderr);
    const text = readFeature(p, "F001");
    assert.match(text, /^status: rejected$/m);
    assert.match(text, /^status_reason: "replaced by the map redesign epic"$/m);
    assert.match(text, /^replaced_by: \[S052, S055\]$/m);
    assert.deepEqual(readBacklogIds(p), [], "a retired story leaves the backlog");
    assert.match(readEvents(p), /"to":"rejected"[^\n]*"reason":"replaced by the map redesign epic"[^\n]*"replaced_by":"S052,S055"/);
  } finally { p.cleanup(); }
});

test("an idea marked landed by mistake can go back to captured (4.0)", () => {
  const p = makeProject();
  try {
    writeIdea(p, "IDEA-001", "captured");
    assert.equal(p.run(["idea", "set-status", "IDEA-001", "landed"]).code, 0);
    assert.equal(p.run(["idea", "set-status", "IDEA-001", "captured"]).code, 0);
  } finally { p.cleanup(); }
});

test("retiring a story says where the project still names it (4.0, seen live)", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F047", { status: "approved" });
    mkdirSync(join(p.repo, "src"), { recursive: true });
    writeFileSync(join(p.repo, "src", "screen_lobby.c"), "/* Placeholder face (F047 replaces it). */\n");
    writeFileSync(join(p.repo, "src", "other.c"), "/* F0471 is another id */\n");
    execFileSync("git", ["add", "-A"], { cwd: p.repo });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "code"], { cwd: p.repo });
    const r = p.run(["story", "set-status", "F047", "rejected", "--reason", "replaced by S041"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /note: the project still names F047 in 1 file\(s\): src\/screen_lobby\.c/);
    assert.match(readEvents(p), /"retired_story_still_named"[^\n]*"count":1/);
    // nothing names it: no note
    writeFeature(p, "F048", { status: "approved" });
    assert.doesNotMatch(p.run(["story", "set-status", "F048", "rejected"]).stderr, /still names/);
  } finally { p.cleanup(); }
});

test("step set-deps: sets what a step waits for; refuses an unknown step, itself and a loop (4.0)", () => {
  const p = makeProject();
  try {
    mkdirSync(join(p.dataDir, "spec", "steps"), { recursive: true });
    const step = (id, deps) => writeFileSync(join(p.dataDir, "spec", "steps", `${id}-x.md`), `---\nid: "${id}"\ntype: step\nkind: feature\nstory: S001\nstatus: approved\ndependencies: [${deps.join(", ")}]\n---\n`);
    step("P001", []); step("P002", ["P001"]); step("P003", ["P002"]);
    let r = p.run(["step", "set-deps", "P003", "none"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /P003: waits for nothing \(was P002\)/);
    assert.match(readFileSync(join(p.dataDir, "spec", "steps", "P003-x.md"), "utf8"), /^dependencies: \[\]$/m);
    assert.equal(p.run(["step", "set-deps", "P003", "P001,P002"]).code, 0);
    assert.match(readFileSync(join(p.dataDir, "spec", "steps", "P003-x.md"), "utf8"), /^dependencies: \[P001, P002\]$/m);
    assert.match(p.run(["step", "set-deps", "P001", "P003"]).stderr, /already waits for P001/);
    assert.match(p.run(["step", "set-deps", "P001", "P001"]).stderr, /cannot wait for itself/);
    assert.match(p.run(["step", "set-deps", "P001", "P999"]).stderr, /P999 is not a step that exists/);
    assert.match(readEvents(p), /"step_dependencies_set"[^\n]*"step":"P003"/);
  } finally { p.cleanup(); }
});

test("an epic follows its stories the moment one changes: started -> in-progress, all finished -> done (4.0.1)", () => {
  const p = makeProject();
  try {
    writeEpic(p, "E001");
    writeFeature(p, "F001", { status: "approved", epic: "E001" });
    writeFeature(p, "F002", { status: "approved", epic: "E001" });
    const epic = () => readFileSync(join(p.dataDir, "spec", "epics", readdirSync(join(p.dataDir, "spec", "epics")).find((n) => n.startsWith("E001"))), "utf8");
    assert.doesNotMatch(epic(), /^status: in-progress$/m);
    let r = p.run(["story", "set-status", "F001", "in-progress", "--force"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /E001: \S+ -> in-progress \(follows its stories\)/);
    assert.match(epic(), /^status: in-progress$/m);
    p.run(["story", "set-status", "F001", "done", "--force"]);
    assert.match(epic(), /^status: in-progress$/m, "one of two finished");
    p.run(["story", "set-status", "F002", "rejected", "--force"]);
    assert.match(epic(), /^status: done$/m, "the other was retired: every story that counts is finished");
    assert.match(readEvents(p), /"epic_status_changed"[^\n]*"rolled_up":true/);
    // a new story lands in the finished epic: it is not finished any more
    writeFeature(p, "F003", { status: "proposed", epic: "E001" });
    p.run(["story", "set-status", "F003", "approved", "--force"]);
    assert.match(epic(), /^status: in-progress$/m, "a done epic with a story still to build reopens");
    // moving that story out finishes the epic again
    writeEpic(p, "E002");
    assert.equal(p.run(["story", "set", "F003", "epic=E002"]).code, 0);
    assert.match(epic(), /^status: done$/m);
  } finally { p.cleanup(); }
});

// Seen on a real project, 4.0.0: a discussion captured five ideas with nine `next-id` calls and a shell
// here-document run from inside the data folder. One call now allocates, writes and logs.
test("idea capture writes a captured idea in one call, with the next id", () => {
  const p = makeProject();
  try {
    let r = p.run(["idea", "capture"]);
    assert.equal(r.code, 2); assert.match(r.stderr, /usage: idea capture --title/);
    r = p.run(["idea", "capture", "--title", "Keep the cart when the phone loses its signal", "--idea", "Hold the cart on the phone and send it when the signal is back.", "--why", "Shops lose sales when the signal drops.", "--thoughts", "Measure first.", "--source", "discuss/offline-mode", "--points", "8"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^IDEA-001 captured: .*spec\/ideas\/IDEA-001-keep-the-cart-when-the-phone-loses-its-s\.md\nFlesh out later with: \/ship-discuss IDEA-001\n$/);
    const file = join(p.dataDir, "spec", "ideas", "IDEA-001-keep-the-cart-when-the-phone-loses-its-s.md");
    const text = readFileSync(file, "utf8");
    assert.match(text, /^---\nid: IDEA-001\ntitle: "Keep the cart when the phone loses its signal"\ntype: idea\nstatus: captured\nsource: "discuss\/offline-mode"\nstory_points: 8\ncreated: \d{4}-\d\d-\d\d\n---\n/);
    assert.match(text, /## Idea\n\nHold the cart on the phone[^\n]*\n\n## Why It Might Matter\n\nShops lose[^\n]*\n\n## Initial Thoughts\n\nMeasure first\.\n$/);
    r = p.run(["idea", "capture", "--title", "A second thought"]);
    assert.match(r.stdout, /^IDEA-002 captured/);
    assert.match(readFileSync(join(p.dataDir, "spec", "ideas", "IDEA-002-a-second-thought.md"), "utf8"), /## Why It Might Matter\n\n-\n$/);
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"type":"idea_captured","idea":"IDEA-001"/);
    assert.equal(p.run(["idea", "set-status", "IDEA-001", "assessing"]).code, 0, "a captured idea is a normal idea");
  } finally {
    p.cleanup();
  }
});

// The owner: "explanations for gherkin bdd ac's make sure its not verbaitm rather a natural language few simple
// words explanation … one liner if possible each ac".
test("story acs lists the acceptance criteria one line each, never the Given/When/Then text", () => {
  const p = makeProject();
  try {
    writeFeature(p, "F001");
    const file = join(p.dataDir, "spec", "features", readdirSync(join(p.dataDir, "spec", "features")).find((n) => n.startsWith("F001")));
    writeFileSync(file, readFileSync(file, "utf8") + "\n## Acceptance Criteria\n```gherkin\n@AC-2 @e2e\nScenario: A failed card sale gives the money back\n  Given a 5 dollar card sale\n  When the ticket fails to print\n  Then 5 dollars is reversed\n\n@AC-3 @component\n# why not e2e: needs the bank link cut mid-call\nScenario Outline: The refund is kept when the bank cannot be reached\n  Given the bank is down\n  When a refund is due\n  Then it is kept and sent later\n```\n");
    const r = p.run(["story", "acs", "F001"]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^F001 — Test Feature · 3 acceptance criteria · full text: .*F001[^\n]*\n\| AC \| What it checks \|\n\|---\|---\|\n\| AC-1 \| works \|\n\| AC-2 \| A failed card sale gives the money back \|\n\| AC-3 \| The refund is kept when the bank cannot be reached \(component\) \|/);
    assert.doesNotMatch(r.stdout, /^\s*(Given|When|Then) /m);
    assert.match(r.stdout, /Do not paste the Given\/When\/Then text; show one criterion in full only when they ask for it/);
  } finally {
    p.cleanup();
  }
});

// LeSS: one backlog, ordered by the product owner by what a delay costs; a score is a first sort only.
test("the owner orders the backlog: a move says why, nothing re-sorts by score behind it, new work waits at the bottom", () => {
  const p = makeProject();
  try {
    for (const [id, reach] of [["F001", 10], ["F002", 50], ["F003", 30]]) { writeFeature(p, id, { status: "approved", rice_reach: reach }); }
    p.run(["backlog", "add", "F001", "F002", "F003"]);
    const order = () => [...readFileSync(join(p.dataDir, "backlog", "BACKLOG.md"), "utf8").matchAll(/^\| \d+ \| (\S+) \|$/gm)].map((m) => m[1]);
    const byScore = order();
    assert.equal(p.run(["backlog", "move", "F001", "--top"]).code, 2, "a placement says what a delay costs");
    let r = p.run(["backlog", "move", "F001", "--top", "--why", "contracted date 7 Dec: the launch cannot start without it"]);
    assert.equal(r.code, 0, r.stderr); assert.match(r.stdout, /F001 is now 1 of 3, at the top and before /);
    assert.equal(order()[0], "F001");
    r = p.run(["backlog", "move", byScore[0], "--below", byScore[1], "--why", "nobody waits on it this quarter"]);
    assert.equal(r.code, 0, r.stderr);
    const mine = order();
    r = p.run(["backlog", "rank"]);
    assert.equal(r.code, 3); assert.match(r.stderr, /the backlog is in the owner's order \(2 placement\(s\) with a reason\)/);
    assert.deepEqual(order(), mine, "a score re-sort did not undo the owner's order");
    writeFeature(p, "F004", { status: "approved", rice_reach: 999 });
    r = p.run(["backlog", "add", "F004"]);
    assert.match(r.stdout, /added F004 at the bottom \(the backlog is in the owner's order\)/);
    assert.deepEqual(order(), [...mine, "F004"], "even the highest score waits at the bottom until the owner places it");
    const board = p.run(["backlog", "board"]).stdout;
    assert.match(board, /BACKLOG · 4 stories · \d+ pts · one list in your order, the top is next/);
    assert.match(board, /F001[^\n]*\n +why here: contracted date 7 Dec: the launch cannot start without it/);
    assert.match(readFileSync(join(p.dataDir, ".shipyard-events.jsonl"), "utf8"), /"type":"backlog_moved","id":"F001","from":\d,"to":1,"why":"contracted date 7 Dec/);
    assert.equal(p.run(["backlog", "rank", "--by-score"]).code, 0, "the owner can still ask for a sort by score, by name");
    assert.equal(order()[0], "F004");
    // several items move together and keep the order given (after 4.0.2, live: five moved one by one with
    // --below ended up reversed, and all were moved again)
    r = p.run(["backlog", "move", "F003", "F001", "F002", "--below", "F004", "--why", "slices of F004: they wait for it, in this order"]);
    assert.equal(r.code, 0, r.stderr); assert.match(r.stdout, /F003, F001, F002 are now 2 to 4 of 4, in that order, after F004\./);
    assert.deepEqual(order(), ["F004", "F003", "F001", "F002"]);
    assert.equal(p.run(["backlog", "move", "F001", "F009", "--top", "--why", "one of these is not on the list"]).code, 3);
    assert.deepEqual(order(), ["F004", "F003", "F001", "F002"], "a refused move changes nothing");
  } finally {
    p.cleanup();
  }
});
