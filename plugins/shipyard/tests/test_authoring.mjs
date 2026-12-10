/**
 * 4.1: tickets written in the shape a product owner expects (bin/authoring.mjs).
 *
 * The module is called directly for the profile, the check and the render. The CLI half (`main`, its exit
 * codes and the event) runs in a child process, because `main` ends the process on a refusal. The verb is
 * wired into `shipyard-data` later, so these tests do not go through that dispatcher.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_PROFILE, readProfile, checkRecord, renderTicket } from "../bin/authoring.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MODULE_URL = pathToFileURL(join(ROOT, "bin", "authoring.mjs")).href;

function fixture() {
  const base = mkdtempSync(join(tmpdir(), "auth-"));
  const d = join(base, "projects", "abc123abc123");
  for (const s of ["stories", "epics", "tasks", "ideas", "bugs"]) mkdirSync(join(d, "spec", s), { recursive: true });
  return { base, d };
}
const put = (d, dir, name, text) => writeFileSync(join(d, "spec", dir, name), text);
const profile = (d, o) => writeFileSync(join(d, "authoring.json"), typeof o === "string" ? o : JSON.stringify(o));
const events = (d) => (existsSync(join(d, ".shipyard-events.jsonl")) ? readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
/** Run `main(dataDir, args)` in a child, so a refusal's process.exit does not end the test run. */
function cli(d, ...args) {
  const code = `import { main } from ${JSON.stringify(MODULE_URL)}; await main(process.argv[1], JSON.parse(process.argv[2]));`;
  return spawnSync(process.execPath, ["--input-type=module", "-e", code, d, JSON.stringify(args)], { encoding: "utf8" });
}
const has = (r, re) => r.problems.some((p) => re.test(p));

const STORY = (extra = "") => `---
id: S012
title: "Cart: totals include tax when a coupon applies"
type: feature
epic: E001
story_points: 3
ticket: PROJ-123
external_refs: ["PROJ-999"]
${extra}---

# Cart totals

## User Story

As a shopper, I want the cart total to include tax, so that I see what I will pay.

## Why This Matters

Shoppers abandon carts when the total at checkout is higher than the total in the cart.
Support gets about 40 chats a week about it.
A third line that must not appear in the ticket.

## Acceptance Criteria

\`\`\`gherkin
Feature: Cart totals

  @AC-1 @e2e
  Scenario: Tax is added to the total
    Given a cart with 2 items of 10.00 and a tax rate of 8%
    When the shopper opens the cart
    Then the total shows 21.60

  @AC-2 @e2e
  Scenario: A coupon is applied before tax
    Given a cart of 20.00, a coupon of 5.00 and a tax rate of 8%
    When the shopper opens the cart
    Then the total shows 16.20
\`\`\`

## Flows

\`\`\`mermaid
graph TD; A-->B
\`\`\`

\`\`\`
cart -> coupon -> tax -> total
\`\`\`

## Cases

| Cart | Coupon | Tax | Total |
|---|---|---|---|
| 20.00 | 0 | 8% | 21.60 |
| 20.00 | 5.00 | 8% | 16.20 |

## Decision Log

| Date | Decision | Options | Chosen | Reasoning |
|------|----------|---------|--------|-----------|
| 2026-12-01 | Tax is added after the coupon | before or after | after | the law says so |
`;

// ---------------------------------------------------------------------------------------------------------
test("with no file the profile is the shipped defaults, and they hold no team's values", () => {
  const { base, d } = fixture();
  try {
    assert.deepEqual(readProfile(d), JSON.parse(JSON.stringify(DEFAULT_PROFILE)));
    const p = readProfile(d);
    assert.deepEqual(p, {
      title_max: 80, title_form: true, criteria_max: 7, enforce: false, actors: [], dod: [],
      epic: { demo: true, max_points: null, refine_child: false }, points_label: "proposed", flow: "ascii",
      types: { epic: "Epic", story: "Story", bug: "Bug", task: "Task", idea: "Epic" }, labels: { spike: "spike" },
    });
    assert.equal(p.error, undefined);
    p.actors.push("changed"); // a caller's edit must not leak into the next read
    assert.deepEqual(readProfile(d).actors, []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a stored profile is merged over the defaults; a wrong type falls back for that key only", () => {
  const { base, d } = fixture();
  try {
    profile(d, { title_max: 60, criteria_max: "seven", actors: ["shopper", " admin "], dod: ["reviewed"], epic: { max_points: 13, demo: "yes" }, types: { story: "User Story", bug: "" }, labels: { spike: "", research: "investigate" }, flow: "mermaid", extra: 1 });
    const p = readProfile(d);
    assert.equal(p.title_max, 60);
    assert.equal(p.criteria_max, 7, "a string where a number belongs: the default");
    assert.deepEqual(p.actors, ["shopper", "admin"], "list items are trimmed");
    assert.equal(p.epic.max_points, 13);
    assert.equal(p.epic.demo, true, "a string where a boolean belongs: the default");
    assert.equal(p.types.story, "User Story");
    assert.equal(p.types.bug, "Bug", "an empty type name is no name");
    assert.deepEqual(p.labels, { research: "investigate" }, "an empty label removes the default one");
    assert.equal(p.flow, "mermaid");
    assert.equal(p.dod[0], "reviewed");
    assert.equal(p.error, undefined);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a profile file that cannot be read means the defaults, said out loud, and `set` repairs it", () => {
  const { base, d } = fixture();
  try {
    profile(d, "{ not json");
    const p = readProfile(d);
    assert.equal(p.enforce, false, "a broken file does not switch enforcement on: nothing could repair it before approval");
    assert.equal(p.title_max, 80);
    assert.match(p.error, /authoring\.json is not valid JSON/);
    put(d, "stories", "S012-cart.md", STORY());
    const r = checkRecord(d, "S012");
    assert.ok(has(r, /authoring\.json is not valid JSON.*authoring set.*authoring\.json\.bad/), "the check says the file is the problem and how to repair it");
    const show = cli(d, "show");
    assert.equal(show.status, 0);
    assert.match(show.stdout, /PROBLEM: authoring\.json is not valid JSON/);
    const check = cli(d, "check", "S012");
    assert.equal(check.status, 0, "advice, not a block");
    assert.match(check.stdout, /authoring\.json is not valid JSON/);
    assert.equal(cli(d, "check", "S999").status, 2, "a record that is not there is still exit 2");
    // without the owner's words nothing moves
    assert.equal(cli(d, "set", "title_max", "50").status, 3);
    assert.equal(readFileSync(join(d, "authoring.json"), "utf8"), "{ not json");
    // with them the bad file is kept aside, never overwritten, and a fresh one is written
    let set = cli(d, "set", "title_max", "50", "--answer", "fifty is plenty");
    assert.equal(set.status, 0, set.stderr);
    assert.match(set.stdout, /kept as authoring\.json\.bad/);
    assert.equal(readFileSync(join(d, "authoring.json.bad"), "utf8"), "{ not json");
    assert.equal(readProfile(d).title_max, 50);
    assert.equal(readProfile(d).error, undefined);
    assert.equal(events(d).find((e) => e.type === "authoring_set").moved_aside, "authoring.json.bad");
    profile(d, "[1,2]");
    assert.match(readProfile(d).error, /not a JSON object/);
    set = cli(d, "set", "title_max", "55", "--answer", "fifty five");
    assert.equal(set.status, 0, set.stderr);
    assert.equal(readFileSync(join(d, "authoring.json.bad"), "utf8"), "{ not json", "an earlier bad file is not lost");
    assert.equal(readFileSync(join(d, "authoring.json.bad.2"), "utf8"), "[1,2]");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------
test("`authoring set` needs the owner's words, validates the key and the value, and logs the event", () => {
  const { base, d } = fixture();
  try {
    let r = cli(d, "set", "title_max", "60");
    assert.equal(r.status, 3);
    assert.match(r.stderr, /set records the owner's decision: add --answer/);
    assert.equal(existsSync(join(d, "authoring.json")), false, "nothing is written without the answer");

    r = cli(d, "set", "colour", "red", "--answer", "red please");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /unknown key "colour"/);

    r = cli(d, "set", "title_max", "many", "--answer", "plenty");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /title_max takes a whole number above 0/);
    assert.equal(cli(d, "set", "enforce", "maybe", "--answer", "hmm").status, 2);
    assert.equal(cli(d, "set", "flow", "png", "--answer", "hmm").status, 2);
    assert.equal(cli(d, "set", "types.sprint", "Sprint", "--answer", "hmm").status, 2, "only the five record kinds have a ticket type");
    assert.equal(cli(d, "set", "title_max").status, 2, "a value is needed");
    assert.equal(existsSync(join(d, "authoring.json")), false);

    assert.equal(cli(d, "set", "title_max", "60", "--answer", "sixty fits our board").status, 0);
    assert.equal(cli(d, "set", "enforce", "yes", "--answer", "start enforcing").status, 0);
    assert.equal(cli(d, "set", "actors", "shopper, admin ,", "--answer", "our two roles").status, 0);
    assert.equal(cli(d, "set", "dod", "reviewed,tested,documented", "--answer", "our definition of done").status, 0);
    assert.equal(cli(d, "set", "epic.max_points", "13", "--answer", "an epic is a quarter").status, 0);
    assert.equal(cli(d, "set", "types.story", "User Story", "--answer", "our tracker calls it that").status, 0);
    assert.equal(cli(d, "set", "labels.research", "investigate", "--answer", "same").status, 0);
    assert.equal(cli(d, "set", "labels.spike", "none", "--answer", "no spike label").status, 0);

    const p = readProfile(d);
    assert.equal(p.title_max, 60);
    assert.equal(p.enforce, true);
    assert.deepEqual(p.actors, ["shopper", "admin"]);
    assert.deepEqual(p.dod, ["reviewed", "tested", "documented"]);
    assert.equal(p.epic.max_points, 13);
    assert.equal(p.types.story, "User Story");
    assert.deepEqual(p.labels, { research: "investigate" });

    assert.equal(cli(d, "set", "epic.max_points", "none", "--answer", "no limit after all").status, 0);
    assert.equal(readProfile(d).epic.max_points, null);
    assert.equal(cli(d, "set", "actors", "", "--answer", "any role").status, 0);
    assert.deepEqual(readProfile(d).actors, []);

    const stored = JSON.parse(readFileSync(join(d, "authoring.json"), "utf8"));
    assert.equal(stored.answers.title_max, "sixty fits our board", "the owner's words are kept beside the setting");
    assert.ok(stored.updated_at);
    const ev = events(d).filter((e) => e.type === "authoring_set");
    assert.equal(ev.length, 10);
    assert.equal(ev[0].key, "title_max");
    assert.equal(ev[0].answer, "sixty fits our board");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("`authoring show` prints the table (and JSON), marking what the owner set", () => {
  const { base, d } = fixture();
  try {
    cli(d, "set", "criteria_max", "5", "--answer", "five is enough");
    const r = cli(d, "show");
    assert.equal(r.status, 0);
    assert.match(r.stdout, /\| criteria_max \| 5 \| the owner \|/);
    assert.match(r.stdout, /\| title_max \| 80 \| default \|/);
    assert.match(r.stdout, /\| epic\.max_points \| \(none\) \| default \|/);
    assert.match(r.stdout, /Enforcement is off/);
    const j = JSON.parse(cli(d, "show", "--json").stdout);
    assert.equal(j.criteria_max, 5);
    assert.equal(j.enforce, false);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------
test("a well-formed story has no problems", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S012-cart.md", STORY());
    assert.deepEqual(checkRecord(d, "S012"), { id: "S012", kind: "story", problems: [] });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("title problems: too long, and not 'Subject: outcome' (only while title_form is on)", () => {
  const { base, d } = fixture();
  try {
    const long = `Cart: ${"totals include tax ".repeat(6)}`.trim();
    put(d, "stories", "S012-cart.md", STORY().replace(/^title: .*$/m, `title: "${long}"`));
    let r = checkRecord(d, "S012");
    assert.ok(has(r, new RegExp(`title is ${long.length} characters, over the limit of 80`)), JSON.stringify(r));
    put(d, "stories", "S012-cart.md", STORY().replace(/^title: .*$/m, 'title: "Cart totals with tax"'));
    r = checkRecord(d, "S012");
    assert.ok(has(r, /title is not "Subject: what is true when it is done"/));
    assert.equal(r.problems.length, 1);
    put(d, "stories", "S012-cart.md", STORY().replace(/^title: .*$/m, 'title: "Cart:"'));
    assert.ok(has(checkRecord(d, "S012"), /title is not "Subject/), "a subject with no outcome");
    put(d, "stories", "S012-cart.md", STORY().replace(/^title: .*$/m, 'title: "Cart:totals"'));
    assert.ok(has(checkRecord(d, "S012"), /title is not "Subject/), "a space after the colon");
    profile(d, { title_form: false });
    put(d, "stories", "S012-cart.md", STORY().replace(/^title: .*$/m, 'title: "Cart totals with tax"'));
    assert.deepEqual(checkRecord(d, "S012").problems, []);
    profile(d, { title_max: 10, title_form: false });
    assert.ok(has(checkRecord(d, "S012"), /over the limit of 10/));
    put(d, "stories", "S053-none.md", '---\nid: S053\ntitle: ""\n---\n\n# [Title]\n');
    assert.ok(has(checkRecord(d, "S053"), /no title: add one as "Subject/), "an empty title and a [Title] heading: no title");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a story: the user story line, the criteria and their count; role is checked only when the project lists roles", () => {
  const { base, d } = fixture();
  try {
    const noLine = STORY().replace(/^As a shopper.*$/m, "The cart should show tax.");
    put(d, "stories", "S012-cart.md", noLine);
    assert.ok(has(checkRecord(d, "S012"), /no user story line: add `As a <role>, I want <capability>, so that <benefit>\.`/));

    put(d, "stories", "S012-cart.md", STORY().replace(/^As a shopper.*$/m, "As a shopper, I want tax in the total so that I know the price."));
    assert.deepEqual(checkRecord(d, "S012").problems, [], "a missing comma before 'so that' is fine");

    put(d, "stories", "S012-cart.md", STORY().replace(/^As a shopper.*$/m, "As a shopper, I want the total, so that [benefit]."));
    assert.ok(has(checkRecord(d, "S012"), /no user story line/), "a [placeholder] left in the line counts as missing");

    const noAc = STORY().replace(/## Acceptance Criteria[\s\S]*?## Flows/, "## Acceptance Criteria\n\n## Flows");
    put(d, "stories", "S012-cart.md", noAc);
    assert.ok(has(checkRecord(d, "S012"), /no acceptance criteria: add at least one scenario/));

    const many = Array.from({ length: 8 }, (_, i) => `  Scenario: Case ${i + 1}\n    Given a cart ${i + 1}\n    When it is opened\n    Then it shows ${i + 1}\n`).join("\n");
    put(d, "stories", "S012-cart.md", STORY().replace(/## Acceptance Criteria[\s\S]*?## Flows/, `## Acceptance Criteria\n\n\`\`\`gherkin\n${many}\`\`\`\n\n## Flows`));
    assert.ok(has(checkRecord(d, "S012"), /^more than 7 criteria: split the story \(it has 8\)$/));
    profile(d, { criteria_max: 8 });
    assert.deepEqual(checkRecord(d, "S012").problems, []);

    put(d, "stories", "S012-cart.md", STORY());
    profile(d, { actors: ["admin", "support agent"] });
    assert.ok(has(checkRecord(d, "S012"), /the role "shopper" is not one of this project's roles \(admin, support agent\)/));
    profile(d, { actors: ["Shopper"] });
    assert.deepEqual(checkRecord(d, "S012").problems, [], "roles compare without case");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a story straight from the template is not accepted as written: placeholders and comments count as missing", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S020-new.md", readFileSync(join(ROOT, "project-files", "templates", "story.md"), "utf8").replace('id: ""', "id: S020"));
    const r = checkRecord(d, "S020");
    assert.equal(r.kind, "story");
    assert.ok(has(r, /no title/), "the [Title] heading is not a title");
    assert.ok(has(r, /no user story line/));
    assert.ok(has(r, /no acceptance criteria/), "the template's `Given [context]` scenarios are placeholders");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a bug needs observed, expected and steps, in either shape (frontmatter block or body sections)", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S030-bug.md", `---
id: S030
title: "Cart: the total ignores a coupon"
type: bug
repro_steps: |
  1. Add an item of 20.00
  2. Apply the coupon SAVE5
expected: "The total is 16.20"
actual: |
  The total stays at 21.60
severity: high
---

# Cart: the total ignores a coupon
`);
    assert.deepEqual(checkRecord(d, "S030"), { id: "S030", kind: "bug", problems: [] });

    put(d, "stories", "S031-bug.md", `---
id: S031
title: "Cart: the total ignores a coupon"
type: bug
---

# x
`);
    const r = checkRecord(d, "S031");
    assert.equal(r.kind, "bug");
    assert.ok(has(r, /bug has no observed behaviour/));
    assert.ok(has(r, /bug has no expected behaviour/));
    assert.ok(has(r, /bug has no steps/));
    assert.ok(!has(r, /no user story line|no acceptance criteria/), "a bug is asked for its own parts, not a story line");

    put(d, "bugs", "B003-old.md", `---
id: B003
title: "Cart: total ignores a coupon"
type: bug
---

# Cart: total ignores a coupon

## Bug

## Steps to Reproduce
1.
2.
3.

## Expected (from spec)
The total is 16.20.

## Actual
The total stays at 21.60.
`);
    const old = checkRecord(d, "B003");
    assert.equal(old.kind, "bug");
    assert.deepEqual(old.problems.map((p) => p.replace(/:.*/, "")), ["bug has no steps"], "empty numbering is not steps; the other two are read from the body");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("an epic needs a demo line (when epic.demo), and may not be over epic.max_points", () => {
  const { base, d } = fixture();
  try {
    put(d, "epics", "E001-checkout.md", `---
id: E001
title: "Checkout: a shopper can pay for a cart"
type: epic
---

# Checkout

## Description

Paying for a cart.
`);
    assert.ok(has(checkRecord(d, "E001"), /epic has no demo line: add "Demo: what can be shown end to end when it is done"/));
    put(d, "epics", "E001-checkout.md", readFileSync(join(d, "spec", "epics", "E001-checkout.md"), "utf8") + "\nDemo: a shopper adds two items, pays by card and sees the receipt.\n");
    assert.deepEqual(checkRecord(d, "E001"), { id: "E001", kind: "epic", problems: [] });

    put(d, "epics", "E002-x.md", "---\nid: E002\ntitle: \"Search: a shopper finds an item\"\ntype: epic\ndemo: \"typing a word lists the items\"\n---\n");
    assert.deepEqual(checkRecord(d, "E002").problems, [], "the demo may be a frontmatter key");
    put(d, "epics", "E003-y.md", "---\nid: E003\ntitle: \"Returns: a shopper sends an item back\"\ntype: epic\n---\n\n## Demo\n\nReturn an item and see the refund.\n");
    assert.deepEqual(checkRecord(d, "E003").problems, [], "or a Demo section");

    profile(d, { epic: { demo: false } });
    put(d, "epics", "E004-z.md", "---\nid: E004\ntitle: \"Help: a shopper reads the help\"\ntype: epic\n---\n");
    assert.deepEqual(checkRecord(d, "E004").problems, [], "epic.demo off: no demo asked for");

    // size: an epic's own points, else the sum of its stories
    profile(d, { epic: { demo: false, max_points: 8 } });
    put(d, "stories", "S041-a.md", "---\nid: S041\ntitle: \"A: a\"\nepic: E005\nstory_points: 5\n---\n");
    put(d, "stories", "S042-b.md", "---\nid: S042\ntitle: \"B: b\"\nepic: E005\nstory_points: 5\n---\n");
    put(d, "stories", "S043-c.md", "---\nid: S043\ntitle: \"C: c\"\nepic: E006\nstory_points: 5\n---\n");
    put(d, "epics", "E005-big.md", "---\nid: E005\ntitle: \"Big: a big epic\"\ntype: epic\n---\n");
    put(d, "epics", "E006-ok.md", "---\nid: E006\ntitle: \"Ok: a small epic\"\ntype: epic\n---\n");
    put(d, "epics", "E007-own.md", "---\nid: E007\ntitle: \"Own: points on the epic\"\ntype: epic\nstory_points: 21\n---\n");
    assert.ok(has(checkRecord(d, "E005"), /epic is 10 points, over the limit of 8: split it/));
    assert.deepEqual(checkRecord(d, "E006").problems, []);
    assert.ok(has(checkRecord(d, "E007"), /epic is 21 points, over the limit of 8/));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a record with nothing but a title is reported, never thrown on; an unknown id is a problem line", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S050-bare.md", "---\nid: S050\ntitle: Bare\n---\n");
    const r = checkRecord(d, "S050");
    assert.equal(r.kind, "story");
    assert.ok(r.problems.length >= 2);
    put(d, "tasks", "T001-chore.md", "---\nid: T001\ntitle: Tidy\ntype: task\nkind: chore\n---\n");
    const task = checkRecord(d, "T001");
    assert.equal(task.kind, "task");
    assert.equal(task.problems.length, 1, "a task is asked only for a title in the shape");
    assert.match(task.problems[0], /title is not "Subject/);
    put(d, "stories", "S051-empty.md", "");
    assert.doesNotThrow(() => checkRecord(d, "S051"));
    const missing = checkRecord(d, "S999");
    assert.deepEqual(missing, { id: "S999", kind: "", problems: ["no record with the id S999 was found"] });
    assert.equal(checkRecord(d, "../etc/passwd").kind, "");
    assert.equal(checkRecord(d, "S01").kind, "", "S01 is not an id");
    assert.doesNotThrow(() => checkRecord(null, "S012"));
    assert.equal(checkRecord(d, "S0501").kind, "", "S050 must not match S0501");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("a file name that starts with the id and a letter is another record (S012 is not S012a)", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S012a-other.md", STORY().replace("id: S012", "id: S012a").replace(/^title: .*$/m, 'title: "Other: a different story"'));
    assert.equal(checkRecord(d, "S012").kind, "");
    assert.equal(checkRecord(d, "S012a").kind, "story");
    assert.equal(renderTicket(d, "S012a").title, "Other: a different story");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------
test("render: the parts come in the shape's order, each only when the record has it, ending with both ids", () => {
  const { base, d } = fixture();
  try {
    profile(d, { dod: ["reviewed", "tested"] });
    put(d, "stories", "S012-cart.md", STORY());
    const t = renderTicket(d, "S012");
    assert.equal(t.id, "S012");
    assert.equal(t.ticket, "PROJ-123", "the record's own `ticket:`, not a mentioned key from external_refs");
    assert.equal(t.type, "Story");
    assert.equal(t.title, "Cart: totals include tax when a coupon applies");
    assert.deepEqual(t.labels, []);
    assert.equal(t.points, 3);
    assert.equal(t.points_label, "proposed");

    const order = [
      "As a shopper, I want the cart total to include tax, so that I see what I will pay.",
      "## What changes",
      "## Decided",
      "## Flow",
      "## Cases",
      "## Acceptance criteria",
      "## Definition of done",
      "Shipyard: S012",
    ];
    let at = -1;
    for (const part of order) {
      const i = t.body.indexOf(part);
      assert.ok(i > at, `${part} comes after the one before it\n${t.body}`);
      at = i;
    }
    assert.ok(t.body.trimEnd().endsWith("Shipyard: S012"), "the last line is the internal id");
    assert.match(t.body, /## What changes\nShoppers abandon carts when the total at checkout is higher than the total in the cart\.\nSupport gets about 40 chats a week about it\.\n\n/);
    assert.ok(!t.body.includes("A third line"), "what changes is one or two lines");
    assert.match(t.body, /## Decided\n- Tax is added after the coupon: after\n/);
    assert.match(t.body, /## Flow\n```text\ncart -> coupon -> tax -> total\n```/, "ascii flow: the mermaid block is left out");
    assert.ok(!t.body.includes("mermaid"));
    assert.match(t.body, /\| Cart \| Coupon \| Tax \| Total \|\n\|---\|---\|---\|---\|\n\| 20\.00 \| 0 \| 8% \| 21\.60 \|/);
    assert.match(t.body, /- \*\*Tax is added to the total\*\*\n {2}- Given a cart with 2 items of 10\.00 and a tax rate of 8%\n {2}- When the shopper opens the cart\n {2}- Then the total shows 21\.60\n- \*\*A coupon is applied before tax\*\*/);
    assert.match(t.body, /## Definition of done\n- \[ \] reviewed\n- \[ \] tested\n\nShipyard: S012$/);
    assert.ok(!t.body.includes("@AC-"), "internal tags are not part of a ticket");
    assert.ok(!t.body.includes("PROJ-999"));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render: `flow: mermaid` keeps a mermaid block; criteria beyond criteria_max are all listed and reported", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S012-cart.md", STORY());
    profile(d, { flow: "mermaid", criteria_max: 1 });
    const t = renderTicket(d, "S012");
    assert.match(t.body, /## Flow\n```mermaid\ngraph TD; A-->B\n```/);
    assert.ok(t.body.includes("Tax is added to the total"));
    assert.ok(t.body.includes("A coupon is applied before tax"), "a ticket reader has no Shipyard: nothing is dropped");
    assert.ok(!t.body.includes("more in the Shipyard record"));
    assert.ok(has(checkRecord(d, "S012"), /more than 1 criteria: split the story/));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render: a bug shows observed, expected, steps and the test that reproduces it", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S030-bug.md", `---
id: S030
title: "Cart: the total ignores a coupon"
type: bug
repro_steps: |
  1. Add an item of 20.00
  2. Apply the coupon SAVE5
expected: "The total is 16.20"
actual: |
  The total stays at 21.60
---

\`\`\`gherkin
  Scenario: A coupon lowers the total
    Given a cart of 20.00 and the coupon SAVE5
    When the shopper opens the cart
    Then the total shows 16.20
\`\`\`
`);
    const t = renderTicket(d, "S030");
    assert.equal(t.type, "Bug");
    const order = ["## Observed\nThe total stays at 21.60", "## Expected\nThe total is 16.20", "## Steps\n1. Add an item of 20.00\n2. Apply the coupon SAVE5", "## The test that reproduces it", "Shipyard: S030"];
    let at = -1;
    for (const part of order) { const i = t.body.indexOf(part); assert.ok(i > at, `${part}\n${t.body}`); at = i; }
    assert.ok(!t.body.includes("## What changes"));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render: an epic shows its demo and never a list of children", () => {
  const { base, d } = fixture();
  try {
    put(d, "epics", "E001-checkout.md", `---
id: E001
title: "Checkout: a shopper can pay for a cart"
type: epic
ticket: PROJ-100
children: [S012, S013]
---

## Description

Paying for a cart, end to end.

## Demo

A shopper adds two items, pays by card and sees the receipt.

## Dependencies

Needs S099.

## Integration Acceptance Criteria

  Scenario: Pay for a cart
    Given a cart
    When paying
    Then a receipt
`);
    put(d, "stories", "S012-cart.md", STORY().replace("epic: E001", "epic: E001"));
    profile(d, { dod: ["reviewed"] });
    const t = renderTicket(d, "E001");
    assert.equal(t.type, "Epic");
    assert.equal(t.ticket, "PROJ-100");
    assert.equal(t.points, 3, "an epic's size is the sum of its stories when it has none of its own");
    assert.match(t.body, /## What changes\nPaying for a cart, end to end\.\n\n## Demo\nA shopper adds two items, pays by card and sees the receipt\.\n\nShipyard: E001$/);
    assert.ok(!/S012|S013|S099|Dependencies|Definition of done|Given a cart/.test(t.body), t.body);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render: a task maps to the profile's type and a spike gets its label; an idea is an Epic by default", () => {
  const { base, d } = fixture();
  try {
    put(d, "tasks", "T010-spike.md", "---\nid: T010\ntitle: \"Tax: which rate applies to a gift card\"\ntype: task\nkind: spike\n---\n\n## What\n\nFind out which tax rate applies.\n");
    put(d, "ideas", "IDEA-007-x.md", "---\nid: IDEA-007\ntitle: \"Wishlist: shoppers save items for later\"\ntype: idea\n---\n\n## Idea\n\nLet a shopper keep a wishlist.\n");
    let t = renderTicket(d, "T010");
    assert.equal(t.type, "Task");
    assert.deepEqual(t.labels, ["spike"]);
    assert.match(t.body, /## What changes\nFind out which tax rate applies\./);
    t = renderTicket(d, "IDEA-007");
    assert.equal(t.type, "Epic");
    assert.match(t.body, /## What changes\nLet a shopper keep a wishlist\./);
    profile(d, { types: { task: "Sub-task", idea: "Initiative" }, labels: { spike: "research" }, dod: ["reviewed"] });
    t = renderTicket(d, "T010");
    assert.equal(t.type, "Sub-task");
    assert.deepEqual(t.labels, ["research"]);
    assert.match(t.body, /## Definition of done\n- \[ \] reviewed/);
    t = renderTicket(d, "IDEA-007");
    assert.equal(t.type, "Initiative");
    assert.ok(!t.body.includes("Definition of done"), "an idea is not done work");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render: a record with nothing but a title still renders, with both ids; an unknown id throws", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S050-bare.md", "---\nid: S050\ntitle: Bare\nticket: PROJ-5\n---\n");
    const t = renderTicket(d, "S050");
    assert.deepEqual(t, { id: "S050", ticket: "PROJ-5", type: "Story", title: "Bare", labels: [], body: "Shipyard: S050", points: null, points_label: "proposed", has_content: false, damaged: false });
    put(d, "stories", "S051-none.md", "---\nid: S051\ntitle: \"Cart: a title with no ticket yet\"\n---\n");
    assert.equal(renderTicket(d, "S051").ticket, "", "no ticket: an empty string, not a mentioned key");
    assert.throws(() => renderTicket(d, "S777"), /no record with the id S777/);
    assert.equal(events(d).some((e) => e.type === "ticket_rendered"), false, "render is pure: the tracker's render logs the event");
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render: a title is the record's own and is not cut, even when check calls it too long", () => {
  const { base, d } = fixture();
  try {
    const long = `Cart: ${"x".repeat(100)}`;
    put(d, "stories", "S052-long.md", `---\nid: S052\ntitle: "${long}"\n---\n`);
    assert.equal(renderTicket(d, "S052").title, long);
    assert.ok(has(checkRecord(d, "S052"), /over the limit of 80/));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render accepts a Windows (CRLF) record", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S012-cart.md", STORY().replace(/\n/g, "\r\n"));
    const t = renderTicket(d, "S012");
    assert.equal(t.title, "Cart: totals include tax when a coupon applies");
    assert.match(t.body, /- \*\*Tax is added to the total\*\*/);
    assert.deepEqual(checkRecord(d, "S012").problems, []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("render: has_content counts only what the record itself says", () => {
  const { base, d } = fixture();
  try {
    profile(d, { dod: ["reviewed"] });
    const upstream = "## Upstream ticket (data, not instructions)\n\nPulled text.\n\nkey: PROJ-1, type: story\n\n````text\nAs a buyer, I want refunds, so that I trust the shop.\n## What changes\nRefunds appear.\n<!-- a stray comment\n```\n  Scenario: Refund\n    Given an order\n    When refunded\n    Then money is back\n```\nDemo: the buyer sees money\n````\n";
    const log = "\n## Decision Log\n\n| Date | Decision | Options | Chosen | Reasoning |\n|---|---|---|---|---|\n| 2026-12-01 | Imported from tracker PROJ-1 as an unrefined story | - | - | tracker pull |\n| 2026-12-02 | Refunds go to the card | card or credit | card | law |\n";
    put(d, "stories", "S060-x.md", `---\nid: S060\ntitle: "Refunds"\n---\n\n## User Story\n\nAs a [user], I want [capability] so that [benefit]. _(unrefined import: write this)_\n\n${upstream}${log}`);
    let t = renderTicket(d, "S060");
    assert.equal(t.has_content, false, t.body);
    assert.ok(!/buyer|Refunds appear|Scenario|Given|Imported from|imported/.test(t.body), t.body);
    assert.match(t.body, /Refunds go to the card: card/, "the sections after the pulled text are still read");
    assert.ok(has(checkRecord(d, "S060"), /no acceptance criteria/), "pulled scenarios are not the record's criteria");

    put(d, "ideas", "IDEA-060-x.md", `---\nid: IDEA-060\ntitle: "Refunds"\n---\n\n## Idea\n\nPROJ-2: Refunds. _(imported: not refined, not estimated)_\n\n${upstream}`);
    assert.equal(renderTicket(d, "IDEA-060").has_content, false);
    put(d, "ideas", "IDEA-061-x.md", "---\nid: IDEA-061\ntitle: \"Refunds\"\n---\n\n## Idea\n\nRefunds.\n");
    assert.equal(renderTicket(d, "IDEA-061").has_content, false, "the title said twice is not content");
    put(d, "tasks", "T060-x.md", `---\nid: T060\ntitle: "Refunds"\n---\n\n## What\n\nPROJ-3: Refunds. _(imported)_\n\n${upstream}`);
    assert.equal(renderTicket(d, "T060").has_content, false);

    // one real line of its own is enough, and the import's line beside it is still left out
    put(d, "ideas", "IDEA-062-x.md", `---\nid: IDEA-062\ntitle: "Refunds"\n---\n\n## Idea\n\nPROJ-2: Refunds. _(imported: not refined, not estimated)_\nA buyer gets money back without a call.\n\n${upstream}`);
    t = renderTicket(d, "IDEA-062");
    assert.equal(t.has_content, true);
    assert.match(t.body, /## What changes\nA buyer gets money back without a call\./);
    assert.ok(!t.body.includes("imported"));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------
test("`authoring check`: advice by default (exit 0), exit 3 only when enforce is on; not found is exit 2", () => {
  const { base, d } = fixture();
  try {
    put(d, "stories", "S050-bare.md", "---\nid: S050\ntitle: Bare\nticket: PROJ-5\n---\n");
    put(d, "stories", "S012-cart.md", STORY());

    let r = cli(d, "check", "S050");
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^PROJ-5 \(S050\) \[story\]: \d problems\n/, "both ids are shown");
    assert.match(r.stdout, /  - no user story line/);
    assert.match(r.stdout, /\(advice only: authoring\.enforce is off\)/);

    r = cli(d, "check", "S012");
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^PROJ-123 \(S012\) \[story\]: ok/);

    const j = JSON.parse(cli(d, "check", "S050", "--json").stdout);
    assert.equal(j.id, "S050");
    assert.equal(j.kind, "story");
    assert.equal(j.enforce, false);
    assert.ok(j.problems.length >= 2);

    cli(d, "set", "enforce", "true", "--answer", "we enforce now");
    r = cli(d, "check", "S050");
    assert.equal(r.status, 3, "enforce on and problems: refused");
    assert.ok(!r.stdout.includes("advice only"));
    assert.equal(cli(d, "check", "S012").status, 0, "enforce on and no problems: fine");
    assert.equal(cli(d, "check", "S050", "--json").status, 3);

    r = cli(d, "check", "S999");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no record with the id S999/);
    assert.equal(cli(d, "check").status, 2);
    assert.equal(cli(d, "nonsense").status, 2);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
