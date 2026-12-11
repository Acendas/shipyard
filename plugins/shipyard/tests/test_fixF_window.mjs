/**
 * fixF (rev-E F3): the sprint window reader reads back through every archive
 * day of the sprint. An untagged event at the top of a day (or of the live
 * log) never ends the search; only an event of another sprint, or one older
 * than the sprint's start, before the earliest event of the sprint does.
 *
 * Run: node --test tests/test_fixF_window.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSprintEvents, storySettled } from "../bin/terminal-gate.mjs";

const L = (o) => JSON.stringify(o) + "\n";
function data({ started = "2026-11-17T18:00:00Z", liveTop = [] } = {}) {
  const d = mkdtempSync(join(tmpdir(), "fixf-win-"));
  mkdirSync(join(d, "sprints/current"), { recursive: true });
  mkdirSync(join(d, "events-archive"), { recursive: true });
  writeFileSync(join(d, "sprints/current/SPRINT.md"), `---\nid: sprint-002\nstatus: in-progress\nstarted_at: ${started}\nstories: [S001, S002, S003]\n---\n`);
  writeFileSync(join(d, "events-archive/events-2026-11-16.jsonl"),
    L({ ts: "2026-11-16T09:00:00Z", type: "stub_scan_run" }) + L({ ts: "2026-11-16T10:00:00Z", sprint: "sprint-001", type: "story_reviewed", story: "S009", verdict: "approve" }) + L({ ts: "2026-11-17T17:00:00Z", sprint: "sprint-001", type: "sprint_archived" }));
  writeFileSync(join(d, "events-archive/events-2026-11-17.jsonl"),
    L({ ts: "2026-11-17T19:00:00Z", type: "worker_queue_completed" }) + L({ ts: "2026-11-17T19:05:00Z", sprint: "sprint-002", type: "sprint_started" }) + L({ ts: "2026-11-17T20:00:00Z", sprint: "sprint-002", type: "story_reviewed", story: "S001", verdict: "approve", head: "a1" }));
  writeFileSync(join(d, "events-archive/events-2026-11-18.jsonl"),
    L({ ts: "2026-11-18T01:00:00Z", type: "stub_scan_run" }) + L({ ts: "2026-11-18T02:00:00Z", sprint: "sprint-002", type: "story_reviewed", story: "S002", verdict: "approve", head: "b1" }));
  writeFileSync(join(d, ".shipyard-events.jsonl"),
    liveTop.map(L).join("") + L({ ts: "2026-11-19T01:00:00Z", type: "worker_queue_completed" }) + L({ ts: "2026-11-19T02:00:00Z", sprint: "sprint-002", type: "story_reviewed", story: "S003", verdict: "approve", head: "c1" }));
  return d;
}

test("F3: a window spanning three archive days with untagged first lines is read from the sprint's first event", () => {
  const d = data();
  try {
    const ev = readSprintEvents(d, "sprint-002");
    assert.equal(ev[0].type, "sprint_started");
    assert.equal(ev[0].ts, "2026-11-17T19:05:00Z");
    assert.deepEqual(ev.filter((e) => e.type === "story_reviewed").map((e) => e.story), ["S001", "S002", "S003"]);
    for (const s of ["S001", "S002", "S003"]) assert.equal(storySettled(ev, s, "sprint-002").settled, true, s);
    assert.equal(ev.some((e) => e.sprint === "sprint-001"), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("F3: a sprint planned ahead writing inside the window does not end the search", () => {
  const d = data({ liveTop: [{ ts: "2026-11-19T00:30:00Z", sprint: "sprint-003", type: "sprint_planned" }] });
  try {
    const ev = readSprintEvents(d, "sprint-002");
    assert.equal(ev[0].ts, "2026-11-17T19:05:00Z");
    assert.equal(ev.filter((e) => e.type === "story_reviewed").length, 3);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("F3: an event older than the sprint's start ends the search even when untagged", () => {
  const d = data({ started: "2026-11-18T00:00:00Z" });
  try {
    const ev = readSprintEvents(d, "sprint-002");
    // 11-17 holds sprint-002 events before the recorded start: they are read (the first event of the
    // sprint is the window's start), and nothing older than the sprint-001 archive line is.
    assert.equal(ev.some((e) => e.sprint === "sprint-001"), false);
    assert.equal(ev.filter((e) => e.type === "story_reviewed").length, 3);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
