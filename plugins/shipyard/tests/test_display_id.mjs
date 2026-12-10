/**
 * 4.1: the customer's ticket key is shown beside Shipyard's id wherever a
 * person reads a list ("PROJ-123 (S012)"). Ids stay the keys of every file,
 * event and command. A record with no ticket prints exactly as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { displayIds, showId, shortId, ticketOf } from "../bin/display-id.mjs";
import { buildBoard, renderBoard } from "../bin/backlog-board.mjs";
import { buildReviewPack, renderReviewPack, renderReviewDocument } from "../bin/review-pack.mjs";
import { renderProgress } from "../bin/progress-render.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");

function fixture(subs = ["spec/stories", "spec/epics", "spec/ideas", "spec/steps", "spec/tasks", "backlog", "sprints/current", "memory"]) {
  const base = mkdtempSync(join(tmpdir(), "display-id-"));
  const d = join(base, "projects", "abc123abc123");
  for (const sub of subs) mkdirSync(join(d, sub), { recursive: true });
  writeFileSync(join(d, ".project-root"), "/nonexistent\n");
  writeFileSync(join(d, "config.md"), "---\nconfig_version: 5\nproject_name: \"shop\"\n---\n");
  // `ticket` is the record's own key; `extra` is any other frontmatter text.
  const story = (id, { ticket = "", title = `Story ${id}`, status = "approved", points = 3, extra = "" } = {}) =>
    writeFileSync(join(d, "spec/stories", `${id}-x.md`), `---\nid: ${id}\ntitle: "${title}"\ntype: feature\nstatus: ${status}\nstory_points: ${points}\n${ticket ? `ticket: ${ticket}\n` : ""}${extra}updated: 2026-11-10\n---\n`);
  const backlog = (ids) => writeFileSync(join(d, "backlog/BACKLOG.md"), `---\nlast_groomed: null\n---\n\n| Rank | ID |\n|------|----|\n${ids.map((id, i) => `| ${i + 1} | ${id} |`).join("\n")}\n`);
  const run = (...args) => spawnSync("node", [CLI, ...args, "--data-dir", d], { encoding: "utf8" });
  return { base, d, story, backlog, run, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("displayIds reads only the ticket: field; an id in external_refs alone gives nothing", () => {
  const f = fixture();
  try {
    f.story("S012", { ticket: "PROJ-123" });
    f.story("S013", { extra: "external_refs: [PROJ-9]\n" });
    f.story("S014", { ticket: '"PROJ-124"' });
    writeFileSync(join(f.d, "spec/epics", "E001-x.md"), "---\nid: E001\ntitle: \"Checkout\"\nticket: PROJ-100\n---\n");
    writeFileSync(join(f.d, "spec/ideas", "IDEA-001-x.md"), "---\nid: IDEA-001\ntitle: \"Later\"\nticket: PROJ-200 # the intent\n---\n");
    const map = displayIds(f.d);
    assert.equal(map.get("S012"), "PROJ-123");
    assert.equal(map.has("S013"), false, "a ticket the record only mentions is not its name");
    assert.equal(map.get("S014"), "PROJ-124", "quotes are stripped");
    assert.equal(map.get("E001"), "PROJ-100");
    assert.equal(map.get("IDEA-001"), "PROJ-200", "a trailing comment is not part of the key");
    assert.equal(displayIds(join(f.base, "nowhere")).size, 0, "an unreadable folder is an empty map, not an error");
    assert.equal(displayIds("").size, 0);
  } finally { f.cleanup(); }
});

test("a ticket of ~, null or none is no ticket", () => {
  const f = fixture();
  try {
    f.story("S012", { ticket: "~" }); f.story("S013", { ticket: "null" }); f.story("S014", { ticket: "None" }); f.story("S015", { ticket: '"null"' });
    assert.equal(displayIds(f.d).size, 0);
  } finally { f.cleanup(); }
});

test("showId prints the ticket with the id, or the id alone when there is none; shortId and ticketOf", () => {
  const map = new Map([["S012", "PROJ-123"]]);
  assert.equal(showId(map, "S012"), "PROJ-123 (S012)");
  assert.equal(showId(map, "S013"), "S013");
  assert.equal(showId(new Map(), "S012"), "S012");
  assert.equal(showId(null, "S012"), "S012", "no map is the same as an empty one");
  assert.equal(shortId(map, "S012"), "PROJ-123");
  assert.equal(shortId(map, "S013"), "S013");
  assert.equal(ticketOf(map, "S013"), "");
});

test("backlog board: a ticketed story shows PROJ-123 (S012), rows stay aligned, a story with none prints as before, JSON gets a sibling ticket", () => {
  const f = fixture();
  try {
    f.story("S012", { ticket: "PROJ-123", title: "Card payments" });
    f.story("S013", { title: "Refunds" });
    f.backlog(["S012", "S013"]);
    const b = buildBoard(f.d);
    b.epics = new Map();
    const out = renderBoard(b);
    assert.match(out, /\[ 1\] PROJ-123 \(S012\) Card payments/);
    assert.match(out, /\[ 2\] S013 {12}Refunds/, "the id column is as wide as the widest shown id");
    const col = (s) => out.split("\n").find((l) => l.includes(s)).indexOf(s);
    assert.equal(col("Card payments"), col("Refunds"), "titles start in the same column");
    assert.match(out, /not scored yet \(no RICE\): PROJ-123 \(S012\), S013/);
    assert.equal(b.backlog[0].ticket, "PROJ-123");
    assert.equal(b.backlog[0].id, "S012", "the id key is unchanged");
    assert.equal("ticket" in b.backlog[1], false, "no ticket, no key");

    const json = JSON.parse(f.run("backlog", "board", "--json").stdout);
    assert.equal(json.backlog[0].ticket, "PROJ-123");
    assert.equal("tickets" in json, false, "the lookup map is not part of the JSON");
  } finally { f.cleanup(); }

  const plain = fixture();
  try {
    plain.story("S012", { title: "Card payments" });
    plain.backlog(["S012"]);
    const out = renderBoard(buildBoard(plain.d));
    assert.match(out, /\[ 1\] S012  Card payments/, "no ticket anywhere: the old fixed width");
  } finally { plain.cleanup(); }
});

test("review pack: stories, not-done items, found ideas and pending checks show the ticket; JSON items get a sibling ticket", () => {
  const f = fixture(["spec/stories", "spec/steps", "spec/ideas", "sprints/current", "memory"]);
  try {
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-006\nstatus: in-progress\ngoal: \"Ship the HUD\"\ncapacity: 24\nexecution_mode: task\nstories: [S012, S013]\n---\n\n## Waves\n\n### Wave 1\n- P001\n");
    f.story("S012", { ticket: "PROJ-123", status: "in-progress", title: "Pay by card" });
    f.story("S013", { status: "in-progress", title: "Refunds" });
    writeFileSync(join(f.d, "spec/ideas", "IDEA-020-later.md"), "---\nid: IDEA-020\ntitle: \"Found, not done\"\nstatus: captured\nticket: PROJ-200\ncreated: 2026-11-13\n---\n");
    const ev = (o, m) => ({ ts: `2026-11-13T10:${String(m).padStart(2, "0")}:00Z`, ...o });
    const events = [
      ev({ type: "pipeline_tick_started", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_dispatch" }, 0),
      ev({ type: "acceptance_probe_completed", feature: "S012", probe_type: "demo", exit_code: 0, verdict: "PENDING_HUMAN" }, 5),
      ev({ type: "pipeline_tick_completed", pipeline: "ship-execute", sprint: "sprint-006", stage: "wave_1_gate" }, 20),
    ];
    const p = buildReviewPack(f.d, { events });
    assert.equal(p.error, undefined);
    assert.equal(p.stories[0].ticket, "PROJ-123");
    assert.equal(p.stories[0].id, "S012");
    assert.equal("ticket" in p.stories[1], false);
    assert.equal(p.not_done.stories[0].ticket, "PROJ-123");
    assert.equal(p.not_done.ideas_captured[0].ticket, "PROJ-200");

    const facts = renderReviewPack(p);
    assert.match(facts, /\| PROJ-123 \(S012\) Pay by card \|/);
    assert.match(facts, /\| S013 Refunds \|/, "a story with no ticket prints as before");
    assert.match(facts, /- Story PROJ-123 \(S012\) is in-progress: Pay by card/);
    assert.match(facts, /- Found, captured as PROJ-200 \(IDEA-020\): Found, not done/);
    assert.match(facts, /- PROJ-123 \(S012\): waiting for a person to confirm the user flow/);

    const doc = renderReviewDocument(p);
    assert.match(doc, /\| PROJ-123 \(S012\) Pay by card \|/);
    assert.match(doc, /\| S013 Refunds \|/);
    assert.match(doc, /- Story PROJ-123 \(S012\) is in-progress: Pay by card/);
    assert.match(doc, /- PROJ-200 \(IDEA-020\) Found, not done/);
    assert.match(doc, /- PROJ-123 \(S012\): waiting for a person to confirm the user flow/);
  } finally { f.cleanup(); }
});

test("version show and release: a ticketed item shows PROJ-123 (S012), columns stay aligned, one with none prints as before, JSON rows get a ticket", () => {
  const f = fixture(["spec/stories", "spec/epics", "spec/tasks", "spec/ideas"]);
  try {
    f.story("S012", { ticket: "PROJ-123", title: "Pay by card", extra: "epic: \"\"\n" });
    f.story("S013", { title: "Refunds", extra: "epic: \"\"\n" });
    assert.equal(f.run("version", "add", "v1.0.0").status, 0);
    assert.equal(f.run("version", "set", "v1.0.0", "S012", "S013").status, 0);
    const shown = f.run("version", "show", "v1.0.0").stdout;
    assert.match(shown, /\n {2}PROJ-123 \(S012\) approved/);
    assert.match(shown, /\n {2}S013 +approved/);
    const at = (id) => shown.split("\n").find((l) => l.includes(id)).indexOf("approved");
    assert.equal(at("(S012)"), at("S013"), "the status column lines up");
    assert.match(shown, /ready \(2, 6 pts\): PROJ-123 \(S012\), S013/);

    const json = JSON.parse(f.run("version", "show", "v1.0.0", "--json").stdout);
    assert.equal(json.rows.find((r) => r.id === "S012").ticket, "PROJ-123");
    assert.equal("ticket" in json.rows.find((r) => r.id === "S013"), false);
    assert.equal(json.for_sprint.ready.find((r) => r.id === "S012").ticket, "PROJ-123");
    assert.equal("ticket" in json.for_sprint.ready.find((r) => r.id === "S013"), false);

    const refused = f.run("version", "release", "v1.0.0");
    assert.equal(refused.status, 3);
    assert.match(refused.stderr, /PROJ-123 \(S012\) approved, S013 approved/);
  } finally { f.cleanup(); }

  const plain = fixture(["spec/stories", "spec/epics", "spec/tasks", "spec/ideas"]);
  try {
    plain.story("S012", { title: "Pay by card", extra: "epic: \"\"\n" });
    plain.run("version", "add", "v1.0.0"); plain.run("version", "set", "v1.0.0", "S012");
    assert.match(plain.run("version", "show", "v1.0.0").stdout, /\n {2}S012 {6}approved /, "no ticket: the old nine-wide id column");
  } finally { plain.cleanup(); }
});

test("progress file: a story or task with a ticket shows it in the tables and the log; step ids and untracked records are unchanged", () => {
  const f = fixture(["spec/stories", "spec/tasks", "sprints/current"]);
  try {
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nstories: [S012]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P003]\n");
    f.story("S012", { ticket: "PROJ-123" });
    writeFileSync(join(f.d, "spec/tasks/T044-x.md"), "---\nid: T044\ntitle: \"Fix the receipt\"\nstatus: open\nticket: PROJ-77\n---\n");
    const events = [
      { type: "patch_step_created", step: "P003", story: "S012", source: "story-review" },
      { type: "task_dispatch_returned", task: "T044", status: "blocked", escalation_code: "needs_owner" },
      { type: "task_dispatch_returned", task: "P004", status: "complete", commit_sha: "abcdef1234567890" },
      { type: "task_dispatch_returned", task: "P005", status: "blocked", escalation_code: "flaky" },
    ];
    writeFileSync(join(f.d, ".shipyard-events.jsonl"), events.map((e, i) => JSON.stringify({ ts: `2026-11-13T10:0${i}:00+00:00`, ...e })).join("\n") + "\n");
    const out = renderProgress(f.d);
    assert.match(out, /\| P003 \| PROJ-123 \(S012\) \| story-review \|/, "the story a patch step belongs to shows its ticket; the step id does not change");
    assert.match(out, /\| PROJ-77 \(T044\) \| needs_owner \|/);
    assert.match(out, /\| P005 \| flaky \|/, "a step is unchanged");
    assert.match(out, /task PROJ-77 \(T044\) returned BLOCKED/);
    assert.match(out, /task P004 returned complete \(abcdef123456\)/);
  } finally { f.cleanup(); }

  const plain = fixture(["spec/stories", "sprints/current"]);
  try {
    writeFileSync(join(plain.d, "sprints/current/SPRINT.md"), "---\nid: sprint-001\nstatus: in-progress\nstories: [S012]\n---\n\n## Waves\n\n### Wave 1\nTasks: [P003]\n");
    plain.story("S012");
    writeFileSync(join(plain.d, ".shipyard-events.jsonl"), JSON.stringify({ ts: "2026-11-13T10:00:00+00:00", type: "patch_step_created", step: "P003", story: "S012", source: "story-review" }) + "\n");
    assert.match(renderProgress(plain.d), /\| P003 \| S012 \| story-review \|/);
  } finally { plain.cleanup(); }
});

test("sprint needs-you: a story check lists the ticket; the JSON check gets a sibling ticket; one with none is as before", () => {
  const f = fixture(["spec/stories", "spec/steps", "sprints/current"]);
  try {
    writeFileSync(join(f.d, "sprints/current/SPRINT.md"), "---\nid: sprint-007\nstatus: in-progress\nexecution_mode: task\nstories: [S012, S013]\n---\n\n## Waves\n\n### Wave 1\n- P001\n");
    const probe = 'user_flow_probe:\n  kind: assisted\n  command: "make look"\n';
    f.story("S012", { ticket: "PROJ-123", status: "in-progress", extra: probe });
    f.story("S013", { status: "in-progress", extra: probe });
    const out = f.run("sprint", "needs-you").stdout;
    assert.match(out, /^you: not needed until the review \(2 checks\)\n {2}at the review, story checks: PROJ-123 \(S012\), S013\n/);
    const json = JSON.parse(f.run("sprint", "needs-you", "--json").stdout);
    assert.deepEqual(json.story_checks, [{ story: "S012", kind: "assisted", ticket: "PROJ-123" }, { story: "S013", kind: "assisted" }]);
  } finally { f.cleanup(); }
});

test("story acs: the heading shows the ticket beside the id; a story with none prints as before", () => {
  const f = fixture();
  try {
    const body = "\n## Acceptance Criteria\n```gherkin\n@AC-1 @e2e\nScenario: A failed card sale gives the money back\n  Given a 5 dollar card sale\n  When the ticket fails to print\n  Then 5 dollars is reversed\n```\n";
    f.story("S012", { ticket: "PROJ-123", title: "Pay by card" });
    f.story("S013", { title: "Refunds" });
    for (const id of ["S012", "S013"]) {
      const p = join(f.d, "spec/stories", `${id}-x.md`);
      writeFileSync(p, readFileSync(p, "utf8") + body);
    }
    const r = f.run("story", "acs", "S012", "S013");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^PROJ-123 \(S012\) — Pay by card · 1 acceptance criteria/);
    assert.match(r.stdout, /\nS013 — Refunds · 1 acceptance criteria/);
    assert.match(r.stdout, /\| AC-1 \| A failed card sale gives the money back \|/);
  } finally { f.cleanup(); }
});
