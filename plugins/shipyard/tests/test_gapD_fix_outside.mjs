/**
 * gapD D2: fix work cannot leave Shipyard unseen.
 *
 * In a real sprint 0 of 140 review fixes went through `fix-step add`: after a
 * consult ruled the fix budget spent, the session wrote the fixes with the
 * project's own scripts and general agents, and no Shipyard check saw them.
 *   - a confirming round counts the commits on the story's files that no step
 *     made ("fix work outside steps: N commits, M files") and does not confirm
 *     while one is not adopted;
 *   - `sprint fix-step adopt` records such commits as a done fix step, a way
 *     forward with no person;
 *   - the agent-ledger hook notes a non-Shipyard agent sent to fix a finding,
 *     and never blocks it.
 *
 * Run: node --test tests/test_gapD_fix_outside.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, RET, commit } from "./fixG_fixture.mjs";
import { storySettled } from "../bin/terminal-gate.mjs";
import { run as ledgerHook } from "../bin/hooks/agent-ledger.mjs";

const settled = (f, story = "S001") => storySettled(f.events(), story, "sprint-001");
const round = (f, verdict, findings, name) =>
  f.cli("story-review", "record", "S001", "--verdict", verdict, "--code", verdict === "approve" ? "CLEAN" : "FINDINGS", "--returns", f.ret(name, RET(["src/a.ts", "src/b.ts"], findings)));
const FINDING = [["[bugs]", "src/a.ts", 3, "the cart total ignores a refund"]];

/** Round 1 with one defect, dispositioned to fix steps. */
function toFixSteps(f) {
  let r = round(f, "changes", FINDING, "r1.md");
  assert.equal(r.status, 0, r.stderr);
  r = f.cli("story-review", "disposition", "S001", "--via", "patch_steps");
  assert.equal(r.status, 0, r.stderr);
}

test("D2a/b: a fix made outside the steps is counted on the round, and the round confirms nothing until it is adopted", () => {
  const f = fixture();
  try {
    toFixSteps(f);
    const out = commit(f.repo, { "src/a.ts": "refund counted\n" }, "fix: cart refund");
    // the next round's brief says so before the round is spent
    const brief = f.cli("story-review", "files", "S001");
    assert.equal(brief.status, 0, brief.stderr);
    assert.match(brief.stdout, /fix work outside steps: 1 commit, 1 file/);
    assert.match(brief.stdout, /fix-step adopt --story S001/);
    let r = round(f, "approve", [], "r2.md");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /fix work outside steps: 1 commit, 1 file/);
    assert.match(r.stdout, /sprint fix-step adopt --story S001 --commits [0-9a-f]{10}/);
    const ev = f.events().filter((e) => e.type === "story_reviewed").pop();
    assert.equal(ev.outside_commits, 1);
    assert.equal(ev.outside_files, 1);
    assert.equal(settled(f).settled, false, "the outside fix is not seen by any step");
    // the review pack shows it too
    const pack = f.cli("review-pack", "--json");
    assert.match(pack.stdout, /fix work outside steps: 1 commit, 1 file/);
    // adopt: a done fix step holds the finding and the commit; no person needed
    r = f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", out.slice(0, 10), "--finding", "S001-r1-1");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const id = r.stdout.match(/^(P\d+)/m)[1];
    const file = readdirSync(join(f.d, "spec/steps")).find((n) => n.startsWith(`${id}-`));
    const text = readFileSync(join(f.d, "spec/steps", file), "utf8");
    assert.match(text, /^status: done$/m);
    assert.match(text, /^adopted: true$/m);
    assert.ok(f.events().some((e) => e.type === "patch_step_created" && e.step === id && e.adopted === true && JSON.stringify(e.finding) === JSON.stringify(["S001-r1-1"])));
    assert.equal(settled(f).settled, true, "adopted: the round that read the fixed head confirms");
    // the review pack's line stays true at review time
    assert.match(f.cli("review-pack", "--json").stdout, /fix work outside steps: 1 commit, 1 file \(round 2, adopted since\)/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D2a: a fix step's own commit and a commit on another story's files are not outside work", () => {
  const f = fixture();
  try {
    toFixSteps(f);
    let r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix refund", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "node t.mjs");
    assert.equal(r.status, 0, r.stderr);
    const id = r.stdout.match(/^(P\d+)/m)[1];
    commit(f.repo, { "src/a.ts": "refund\n" }, `fix(${id}): refund`);
    f.setStatus(id, "done");
    commit(f.repo, { "src/c.ts": "pay\n" }, "fix: pay rounding");
    r = round(f, "approve", [], "r2.md");
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /fix work outside steps/);
    assert.equal(settled(f).settled, true, r.stdout);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D2: a disposition written before this change is never judged by the new count", () => {
  const f = fixture();
  try {
    let r = round(f, "changes", FINDING, "r1.md");
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("sprint", "fix-step", "add", "--story", "S001", "--title", "fix refund", "--from", "review", "--finding", "S001-r1-1", "--touches", "src/a.ts", "--probe", "node t.mjs");
    const id = r.stdout.match(/^(P\d+)/m)[1];
    // a 4.1.1 disposition: no `outside` marker on the event
    f.ev({ type: "story_review_dispositioned", story: "S001", via: "patch_steps", ids: "", round: 1, confirm: "round", defects: "S001-r1-1" });
    commit(f.repo, { "src/a.ts": "refund\n" }, `fix(${id}): refund`);
    f.setStatus(id, "done");
    commit(f.repo, { "src/a.ts": "refund again\n" }, "fix: by hand");
    r = round(f, "approve", [], "r2.md");
    assert.doesNotMatch(r.stdout, /fix work outside steps/);
    assert.equal(settled(f).settled, true);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D2b: adopt is a record verb: an unknown commit or a held finding is a note, never exit 3; sprint check is not changed by an adopted step", () => {
  const f = fixture();
  try {
    toFixSteps(f);
    const before = f.cli("sprint", "check");
    let r = f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", "deadbeefdeadbeef");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /not a commit/);
    assert.match(r.stdout, /nothing adopted/);
    const a = commit(f.repo, { "src/a.ts": "x\n" }, "fix: one");
    const b = commit(f.repo, { "src/b.ts": "y\n" }, "fix: two");
    r = f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", `${f.p2}..${b}`, "--finding", "S001-r1-1");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /2 commits/);
    r = f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", a, "--finding", "S001-r1-1");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /S001-r1-1 stays with P\d+/);
    const after = f.cli("sprint", "check");
    assert.equal(after.status, before.status, after.stdout + after.stderr);
    r = f.cli("sprint", "fix-step", "adopt", "--commits", a);
    assert.equal(r.status, 2, "a usage error is still a usage error");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

test("D2b: adopting cannot settle a round that read nothing: same head, or a commit made after the round", () => {
  // A: the confirming round is on the awaited head; adopting old commits with the finding changes nothing
  let f = fixture();
  try {
    toFixSteps(f);
    let r = round(f, "approve", [], "r2.md");
    assert.equal(r.status, 0, r.stderr);
    r = f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", f.p2, "--finding", "S001-r1-1");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settled(f).settled, false, "nothing was read: the head never moved");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
  // B: round 2 reads a moved head with no fix; the fix is made and adopted after it
  f = fixture();
  try {
    toFixSteps(f);
    commit(f.repo, { "docs/x.md": "note\n" }, "docs: unrelated");
    let r = round(f, "approve", [], "r2.md");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settled(f).settled, false, "the finding has no fix yet");
    const late = commit(f.repo, { "src/a.ts": "refund counted\n" }, "fix: cart refund");
    r = f.cli("sprint", "fix-step", "adopt", "--story", "S001", "--commits", late, "--finding", "S001-r1-1");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settled(f).settled, false, "round 2 never read the adopted commit");
    r = round(f, "approve", [], "r3.md");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(settled(f).settled, true, "the next round reads it, and the adopted step holds the finding");
    // the terminal gate reads the same settled rule with an adopted step in the sprint
    const t = f.cli("story-review", "check", "--json");
    assert.doesNotMatch(t.stdout, /"S001"[^}]*"awaiting":\s*true/);
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- (c) the hook

function hook(f, input) {
  const chunks = [];
  const w = process.stdout.write;
  process.stdout.write = (s) => { chunks.push(String(s)); return true; };
  try { ledgerHook({ session_id: "s1", tool_name: "Agent", ...input }, { SHIPYARD_DATA: f.d }); } finally { process.stdout.write = w; }
  return chunks.join("");
}

test("D2c: a general agent sent to fix a finding of a waiting round is noted, never denied; a Shipyard builder is not", () => {
  const f = fixture();
  try {
    toFixSteps(f);
    writeFileSync(join(f.d, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: "s1" }));
    let out = hook(f, { tool_input: { subagent_type: "general-purpose", name: "fixer", description: "fix", prompt: "Fix S001-r1-1: the cart total ignores a refund" } });
    assert.doesNotMatch(out, /permissionDecision/, "never decides: no deny, no allow");
    const j = JSON.parse(out);
    assert.match(j.hookSpecificOutput.additionalContext, /sprint fix-step add/);
    assert.ok(f.events().some((e) => e.type === "fix_outside_steps_spawn" && e.story === "S001"));
    assert.ok(f.events().some((e) => e.type === "agent_spawned" && e.agent === "fixer"), "still recorded in the ledger");
    out = hook(f, { tool_input: { subagent_type: "shipyard:shipyard-disciplined-builder", name: "fix-S001-P009", prompt: "S001-r1-1" } });
    assert.doesNotMatch(out, /fix-step add/);
    out = hook(f, { tool_input: { subagent_type: "general-purpose", name: "reader", prompt: "summarise the README" } });
    assert.equal(out, "");
  } finally { rmSync(f.base, { recursive: true, force: true }); }
});
