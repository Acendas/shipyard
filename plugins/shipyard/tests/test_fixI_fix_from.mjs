/**
 * fixI (rev-F2 N-B): `fix_from:` marks a fix step, and a wave of fix steps
 * skips its build and tests. It is written only by `sprint fix-step add` and
 * `adopt`: the write hook refuses an Edit or a Write that adds or changes it
 * in a step file, and `sprint write-steps` / `revise-steps` refuse an input
 * that sets it. A fix step that already has it keeps it (carried over,
 * revised in another field, written again with the line unchanged).
 *
 * Run: node --test tests/test_fixI_fix_from.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run as runHook } from "../bin/hooks/auto-approve-data.mjs";
import { parseFrontmatter } from "../bin/terminal-gate.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

async function hook(input, sd) {
  const write = process.stdout.write.bind(process.stdout);
  const out = [];
  process.stdout.write = (c) => { out.push(String(c)); return true; };
  const keep = { SHIPYARD_DATA: process.env.SHIPYARD_DATA };
  process.env.SHIPYARD_DATA = sd;
  try { await runHook(input, process.env); } finally {
    process.stdout.write = write;
    if (keep.SHIPYARD_DATA === undefined) delete process.env.SHIPYARD_DATA; else process.env.SHIPYARD_DATA = keep.SHIPYARD_DATA;
  }
  const s = out.join("");
  return s ? JSON.parse(s).hookSpecificOutput ?? {} : {};
}

const STEP = (extra = "") => `---\nid: P001\ntitle: "Cart"\ntype: step\nkind: feature\nstory: S001\nstatus: approved\neffort: S\n${extra}---\n\n# Cart\n`;

function hookDir() {
  const sd = realpathSync(mkdtempSync(join(tmpdir(), "fixI-ff-")));
  mkdirSync(join(sd, "spec/steps"), { recursive: true });
  return sd;
}

test("N-B: an Edit that adds fix_from: to a step file is refused, naming fix-step add", async () => {
  const sd = hookDir();
  try {
    const file = join(sd, "spec/steps/P001-cart.md");
    writeFileSync(file, STEP());
    const r = await hook({ tool_name: "Edit", tool_input: { file_path: file, old_string: "effort: S\n", new_string: "effort: S\nfix_from: review\n" } }, sd);
    assert.equal(r.permissionDecision, "deny");
    assert.match(r.permissionDecisionReason, /sprint fix-step add/);
  } finally { rmSync(sd, { recursive: true, force: true }); }
});

test("N-B: a Write that adds fix_from: to a step file (new or existing) is refused", async () => {
  const sd = hookDir();
  try {
    const file = join(sd, "spec/steps/P001-cart.md");
    writeFileSync(file, STEP());
    const r = await hook({ tool_name: "Write", tool_input: { file_path: file, content: STEP("fix_from: review\n") } }, sd);
    assert.equal(r.permissionDecision, "deny");
    const n = await hook({ tool_name: "Write", tool_input: { file_path: join(sd, "spec/steps/P009-new.md"), content: STEP("fix_from: review\n") } }, sd);
    assert.equal(n.permissionDecision, "deny");
  } finally { rmSync(sd, { recursive: true, force: true }); }
});

test("N-B control: a Write that keeps a fix step's fix_from: line, or an Edit of another field, is allowed", async () => {
  const sd = hookDir();
  try {
    const file = join(sd, "spec/steps/P001-cart.md");
    writeFileSync(file, STEP('fix_from: "review"\n'));
    const w = await hook({ tool_name: "Write", tool_input: { file_path: file, content: STEP('fix_from: "review"\n') + "\nMore notes.\n" } }, sd);
    assert.notEqual(w.permissionDecision, "deny");
    const e = await hook({ tool_name: "Edit", tool_input: { file_path: file, old_string: 'title: "Cart"', new_string: 'title: "Cart fix"' } }, sd);
    assert.notEqual(e.permissionDecision, "deny");
  } finally { rmSync(sd, { recursive: true, force: true }); }
});

function cliFixture() {
  const base = mkdtempSync(join(tmpdir(), "fixI-ffcli-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of ["spec/steps", "spec/stories", "sprints/current"]) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\n---\n");
  const story = (id, steps = []) => writeFileSync(join(d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntitle: "Story ${id}"\ntype: feature\nstatus: approved\nstory_points: 3\nsteps: [${steps.join(", ")}]\n---\n\n# Story ${id}\n`);
  const env = { ...process.env };
  delete env.SHIPYARD_DATA; delete env.CLAUDE_PLUGIN_DATA;
  const run = (args, input) => {
    if (input !== undefined) writeFileSync(join(base, "in.json"), JSON.stringify(input));
    const r = spawnSync(process.execPath, [CLI, ...args, "--data-dir", d], { cwd: base, env, encoding: "utf8" });
    return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
  const steps = () => readdirSync(join(d, "spec/steps")).filter((n) => n.endsWith(".md")).sort();
  const stepText = (id) => readFileSync(join(d, "spec/steps", steps().find((n) => n.startsWith(`${id}-`))), "utf8");
  return { base, d, story, run, steps, stepText, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("N-B: write-steps refuses an input that sets fix_from, and writes nothing", () => {
  const f = cliFixture();
  try {
    f.story("S001");
    const r = f.run(["sprint", "write-steps", "--input", join(f.base, "in.json")], { steps: [{ key: "cart", story: "S001", title: "Cart", kind: "feature", effort: "S", touches: ["src/cart.ts"], fix_from: "review" }] });
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /fix_from/);
    assert.match(r.err, /fix-step add/);
    assert.deepEqual(f.steps(), []);
  } finally { f.cleanup(); }
});

test("N-B: revise-steps refuses a change that sets fix_from", () => {
  const f = cliFixture();
  try {
    f.story("S001");
    assert.equal(f.run(["sprint", "write-steps", "--input", join(f.base, "in.json")], { steps: [{ key: "cart", story: "S001", title: "Cart", kind: "feature", effort: "S", touches: ["src/cart.ts"] }] }).code, 0);
    const r = f.run(["sprint", "revise-steps", "--input", join(f.base, "in.json")], { steps: [{ id: "P001", fix_from: "review" }] });
    assert.equal(r.code, 3, r.out + r.err);
    assert.match(r.err, /fix_from/);
    assert.equal(parseFrontmatter(f.stepText("P001")).fix_from, undefined);
  } finally { f.cleanup(); }
});

test("N-B control: a carried-over fix step keeps fix_from through write-steps and a revise of another field", () => {
  const f = cliFixture();
  try {
    writeFileSync(join(f.d, "spec/steps/P041-x.md"), `---\nid: P041\ntitle: "Fix cart"\ntype: step\nkind: feature\nstory: S007\nstatus: approved\neffort: S\nfix_from: "review"\ntouches: ["src/cart.ts"]\n---\n\n# Fix cart\n`);
    f.story("S007", ["P041"]);
    mkdirSync(join(f.d, "sprints/sprint-003"), { recursive: true });
    writeFileSync(join(f.d, "sprints/sprint-003/SPRINT.md"), "---\nid: sprint-003\nstatus: completed\nstories: [S007]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P041]\n");
    writeFileSync(join(f.d, "spec/steps/.id-seq"), "41\n");
    const w = f.run(["sprint", "write-steps", "--input", join(f.base, "in.json")], { carry: ["S007"], steps: [] });
    assert.equal(w.code, 0, w.err);
    assert.equal(String(parseFrontmatter(f.stepText("P041")).fix_from).replace(/"/g, ""), "review");
    const r = f.run(["sprint", "revise-steps", "--input", join(f.base, "in.json")], { steps: [{ id: "P041", title: "Fix cart total" }] });
    assert.equal(r.code, 0, r.err);
    const fm = parseFrontmatter(f.stepText("P041"));
    assert.equal(String(fm.fix_from).replace(/"/g, ""), "review");
    assert.equal(fm.title, "Fix cart total");
  } finally { f.cleanup(); }
});
