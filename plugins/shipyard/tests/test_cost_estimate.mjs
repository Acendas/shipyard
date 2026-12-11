// `shipyard-data cost estimate` and the transcript reader (bin/cost.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { estimate, historyRows, renderEstimate, transcriptTokens } from "../bin/cost.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

const ret = (sprint, task, tokens, i) => ({ type: "task_dispatch_returned", ts: `2026-12-0${1 + (i % 8)}T10:00:${String(i % 60).padStart(2, "0")}Z`, sprint, task, status: "complete", model: "sonnet", ...(tokens ? { tokens } : {}) });

function project({ events = [], steps = {}, current = "sprint-003" } = {}) {
  const d = mkdtempSync(join(tmpdir(), "cost-est-"));
  mkdirSync(join(d, "sprints", "current"), { recursive: true });
  mkdirSync(join(d, "spec", "steps"), { recursive: true });
  const ids = Object.keys(steps);
  writeFileSync(join(d, "sprints", "current", "SPRINT.md"), `---\nid: ${current}\nstatus: active\n---\n\n## Waves\n\n### Wave 1\nTasks: [${ids.join(", ")}]\n`);
  for (const [id, kind] of Object.entries(steps)) writeFileSync(join(d, "spec", "steps", `${id}-x.md`), `---\nid: ${id}\nkind: ${kind}\nstory: S001\n---\n`);
  writeFileSync(join(d, ".shipyard-events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + (events.length ? "\n" : ""));
  return d;
}
const cli = (d, ...a) => spawnSync(process.execPath, [CLI, "cost", ...a, "--data-dir", d], { encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: d } });

test("no tokens on record: 'no history yet' and no number", () => {
  const d = project({ events: [ret("sprint-001", "P001", null, 1), ret("sprint-001", "P002", null, 2)], steps: { P010: "feature", P011: "feature" } });
  try {
    const r = cli(d, "estimate");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /COST · no history yet: 0 past step\(s\) carry a token count/);
    assert.doesNotMatch(r.stdout, /\d+k|\d\.\dM/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with history: a range labelled with the number of past steps, per kind, never the current sprint", () => {
  const events = [
    ret("sprint-001", "P001", 100000, 1), ret("sprint-001", "P002", 200000, 2), ret("sprint-001", "P003", 300000, 3),
    ret("sprint-002", "P004", 400000, 4),
    ret("sprint-003", "P009", 9000000, 5), // the running sprint: not history
  ];
  const d = project({ events, steps: { P001: "feature", P002: "feature", P003: "feature", P004: "fix", P010: "feature", P011: "feature", P012: "fix" } });
  try {
    const r = cli(d, "estimate", "--json");
    assert.equal(r.status, 0, r.stderr);
    const e = JSON.parse(r.stdout);
    // P001..P004 are in the plan too only because the step files exist; the wave lists all seven.
    assert.equal(e.history, 4);
    assert.equal(e.enough, true);
    const text = cli(d, "estimate").stdout;
    assert.match(text, /^COST · estimate from 4 past steps: .+ to .+ transcript tokens for 7 steps \(median .+\)\./m);
    assert.match(text, /feature: 5 step\(s\) × 200k \(median of 3 past feature steps\)/);
    assert.match(text, /fix: 2 step\(s\) × 250k \(no history of this kind: median of all past steps\)/);
    assert.match(text, /Not billed usage, and not what a weekly limit counts/);
    assert.match(text, /^COST · .+; more than the biggest past sprint, sprint-001 \(600k\)\)\./m);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("estimate: quartiles summed per step; under three past steps gives no number", () => {
  const h = [100, 200, 300, 400, 500].map((t, i) => ({ sprint: "s1", task: `P${i}`, kind: "feature", tokens: t }));
  const e = estimate(h, [{ id: "A", kind: "feature" }, { id: "B", kind: "feature" }]);
  assert.deepEqual([e.low, e.mid, e.high], [400, 600, 800]);
  assert.equal(estimate(h.slice(0, 2), [{ id: "A", kind: "feature" }]).enough, false);
  assert.match(renderEstimate(estimate(h.slice(0, 2), [{ id: "A", kind: "feature" }]))[0], /no history yet/);
  assert.match(renderEstimate(estimate(h, []))[0], /no plan to estimate yet/);
});

test("agent_tokens fills a step whose return carried no number; the return's own number wins", () => {
  const events = [
    ret("sprint-001", "P001", null, 1),
    { type: "agent_tokens", ts: "2026-12-01T10:01:00Z", sprint: "sprint-001", step: "P001", tokens: 5000 },
    ret("sprint-001", "P002", 7000, 2),
    { type: "agent_tokens", ts: "2026-12-01T10:02:00Z", sprint: "sprint-001", step: "P002", tokens: 99999 },
  ];
  const rows = historyRows(events, { taskKinds: new Map([["P001", "feature"], ["P002", "feature"]]) });
  assert.deepEqual(rows.map((r) => [r.task, r.tokens]).sort(), [["P001", 5000], ["P002", 7000]]);
});

test("transcriptTokens: each message once by id, the four keys summed; nothing readable is null", () => {
  const d = mkdtempSync(join(tmpdir(), "cost-tr-"));
  try {
    const u = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 300, cache_read_input_tokens: 4000, service_tier: "standard" };
    const lines = [
      { type: "assistant", message: { id: "m1", usage: u } },
      { type: "assistant", message: { id: "m1", usage: u } }, // the same message, another content block
      { type: "assistant", message: { id: "m2", usage: { input_tokens: 1, output_tokens: 2 } } },
      { type: "user", message: { content: "hi" } },
    ];
    const p = join(d, "agent-a.jsonl");
    writeFileSync(p, lines.map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n");
    assert.equal(transcriptTokens(p), 4330 + 3);
    assert.equal(transcriptTokens(join(d, "missing.jsonl")), null);
    writeFileSync(join(d, "empty.jsonl"), "");
    assert.equal(transcriptTokens(join(d, "empty.jsonl")), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("cost without a verb says how to use it", () => {
  const d = project();
  try {
    const r = cli(d);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /cost estimate/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("a past sprint where only some steps have a number is never the comparison", () => {
  const events = [ret("sprint-001", "P001", 500000, 1), ...[2, 3, 4, 5].map((i) => ret("sprint-001", `P00${i}`, null, i)), ret("sprint-002", "P006", 100000, 6), ret("sprint-002", "P007", 100000, 7)];
  const d = project({ events, steps: { P010: "feature" } });
  try {
    const text = cli(d, "estimate").stdout;
    assert.match(text, /less than the biggest past sprint, sprint-002 \(200k\)/, "sprint-001 has 1 of 5 counted: left out");
    const e = JSON.parse(cli(d, "estimate", "--json").stdout);
    assert.equal(e.partial_sprints, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
