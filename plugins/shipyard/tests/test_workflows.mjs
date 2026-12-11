/** The plugin-shipped workflows (4.5): scripts compile, start with a literal meta, and behave over stubbed agents. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(dirname(fileURLToPath(import.meta.url))), "workflows");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function load(name) {
  const src = readFileSync(join(DIR, name), "utf8");
  assert.match(src, /^export const meta = \{/, `${name} must begin with a literal meta`);
  const body = src.replace(/^export const meta = /, "const meta = ");
  return new AsyncFunction("agent", "parallel", "pipeline", "phase", "log", "args", body);
}
const parallel = (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)));
const pipeline = async (items, ...stages) => Promise.all(items.map(async (item, i) => { let v = item; for (const s of stages) { v = await s(v, item, i); if (v == null) return null; } return v; }));

test("every shipped workflow compiles and declares a name matching its file", () => {
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".js"))) {
    load(f);
    const m = readFileSync(join(DIR, f), "utf8").match(/name: '([a-z-]+)'/);
    assert.equal(m && m[1], f.replace(/\.js$/, ""), f);
    assert.doesNotMatch(readFileSync(join(DIR, f), "utf8"), /Date\.now\(|Math\.random\(|new Date\(\)/, `${f}: forbidden in workflow scripts`);
  }
});

test("review-scan: one read-only reviewer per dimension, findings merged, a dead scanner is named in dropped", async () => {
  const calls = [];
  const agent = async (prompt, opts) => { calls.push(opts); return opts.label === "scan:bugs" ? null : { findings: [{ title: opts.label, severity: "low", files: [], confidence: 90, source: opts.label }] }; };
  const out = await load("review-scan.js")(agent, parallel, pipeline, () => {}, () => {}, { dimensions: ["security", "bugs"], target_ids: ["S001"], base_ref: "a", head_ref: "b", data_dir: "/d", model: "opus" });
  assert.deepEqual(out.dropped, ["bugs"]);
  assert.equal(out.findings.length, 1);
  assert.ok(calls.every((c) => c.agentType === "shipyard:shipyard-code-reviewer" && c.model === "opus" && c.schema));
});

test("review-scan: scale rides with the bugs scanner and gets none of its own", async () => {
  const run = async (dimensions) => {
    const calls = [];
    const agent = async (prompt, opts) => { calls.push({ prompt, label: opts.label }); return { findings: [], ...(opts.label === "scan:bugs" ? { assumed_load: "many users" } : {}) }; };
    const out = await load("review-scan.js")(agent, parallel, pipeline, () => {}, () => {}, { dimensions, target_ids: ["S001"], base_ref: "a", head_ref: "b", data_dir: "/d" });
    return { calls, out };
  };
  const both = await run(["security", "bugs", "scale"]);
  assert.deepEqual(both.calls.map((c) => c.label), ["scan:security", "scan:bugs"]);
  assert.match(both.calls[1].prompt, /Concerns: bugs, scale\./);
  assert.doesNotMatch(both.calls[0].prompt, /scale/);
  assert.equal(both.out.assumed_load, "many users");
  // Asked for alone, it still runs: a narrowed scan must not lose it silently.
  const alone = await run(["scale"]);
  assert.deepEqual(alone.calls.map((c) => c.label), ["scan:scale"]);
  assert.match(alone.calls[0].prompt, /Concerns: scale\./);
  assert.match(alone.calls[0].prompt, /assumed_load/);
});

test("review-scan: every finding carries its case", async () => {
  const seen = [];
  const agent = async (prompt, opts) => { seen.push({ prompt, schema: opts.schema }); return { findings: [] }; };
  await load("review-scan.js")(agent, parallel, pipeline, () => {}, () => {}, { dimensions: ["security"], target_ids: ["S001"], base_ref: "a", head_ref: "b", data_dir: "/d" });
  const item = seen[0].schema.properties.findings.items;
  assert.equal(item.properties.case.type, "string");
  assert.ok(item.required.includes("case"));
  assert.match(seen[0].prompt, /finding's case in `case`/);
});

test("review-scan: the project rules and quality standards paths reach every scanner", async () => {
  const run = async (extra) => {
    const prompts = [];
    const agent = async (prompt) => { prompts.push(prompt); return { findings: [] }; };
    await load("review-scan.js")(agent, parallel, pipeline, () => {}, () => {}, { dimensions: ["security", "bugs"], target_ids: ["S001"], base_ref: "a", head_ref: "b", data_dir: "/d", ...extra });
    return prompts;
  };
  const given = await run({ project_rules_path: [".claude/rules/a.md", ".claude/rules/b.md"], quality_standards_path: "/p/code-quality-standards.md" });
  assert.equal(given.length, 2);
  for (const p of given) {
    assert.match(p, /Project rules: \.claude\/rules\/a\.md, \.claude\/rules\/b\.md\./);
    assert.match(p, /Quality standards: \/p\/code-quality-standards\.md\./);
  }
  // The reviewer returns BLOCKED on a missing project rules parameter, so "none" is said, not left out.
  for (const p of await run({})) {
    assert.match(p, /Project rules: none\./);
    assert.doesNotMatch(p, /Quality standards:|undefined/);
  }
});

test("story-review: spec review feeds gap analysis per story; a story whose reviewer died is left out", async () => {
  const agent = async (prompt, opts) => {
    if (opts.label === "spec:S002") return null;
    return opts.agentType.endsWith("spec-reviewer") ? { status: "PASS", met: 3, partial: 0, missing: 0, over_built: 0 } : { gaps: [] };
  };
  const out = await load("story-review.js")(agent, parallel, pipeline, () => {}, () => {}, { stories: ["S001", "S002"], base_ref: "a", head_ref: "b", data_dir: "/d" });
  assert.deepEqual(out.map((r) => r.story), ["S001"]);
  assert.equal(out[0].spec.status, "PASS");
});

test("join61 story-review: the prompt carries the sweep's endings to check, from `story-review files --json`", async () => {
  const prompts = [];
  const agent = async (prompt, opts) => { prompts.push(prompt); return opts.agentType.endsWith("spec-reviewer") ? { status: "PASS" } : { gaps: [] }; };
  const sweep = { S001: { files: ["src/a.ts"], endings: [{ step: "P001", endings: ["Pick an item, then Cancel", "Count at the limit"] }] } };
  await load("story-review.js")(agent, parallel, pipeline, () => {}, () => {}, { stories: ["S001"], base_ref: "a", head_ref: "b", data_dir: "/d", sweep });
  assert.ok(prompts.length >= 2);
  for (const p of prompts) assert.match(p, /Endings to check: P001: Pick an item, then Cancel ; Count at the limit/);
});
