/**
 * Tests for bin/ux.mjs, the lookup over the bundled UX knowledge base.
 *
 *   node --test tests/test_ux.mjs
 *
 * Parser and CLI rules run on a small fixture folder; the last group reads the
 * real pages (every page parses, every cited stem exists, no dead page link).
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import { pages, brief, main, parsePage, UX_DIR } from "../bin/ux.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, "..", "bin");

const TARGET = `---
type: UX Law
title: "Target Size: Big Enough"
description: Make targets big enough to hit, keep them apart.
tags: [touch, motor, "size, hit"]
status: draft
generated: { by: claude-code/x, at: 2026-10-01T16:35:45Z }
basis: standard
check: { method: computed-style, deterministic: true, how: "every target is 44px, or has 8px around it: no overlap" }
platforms: [web, android]
sources:
  - id: a
    resource: https://example.com/a
    title: "A source: with a colon"
numbers:
  - { name: "minimum target", value: "44", unit: "px", source: a }
  - { name: "gap, between targets", value: "8px (unverified)", source: a }
---

> **Rule:** big targets, close to the hand.

| | |
|---|---|
| **Key numbers** | 44 px |

# What it says

Longer text that brief must not show. Needle-in-body.
`;

const COLOUR = `---
type: Colour Rule
title: Contrast Pairs
description: Measure every colour pair.
tags: [colour]
status: draft
platforms: [all]
---

> **Rule:** measure, do not guess.

# Details

More.
`;

function fixture(files = { "laws/target-size.md": TARGET, "colour/contrast-pairs.md": COLOUR }) {
  const root = mkdtempSync(join(tmpdir(), "ux-test-"));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

function run(root, args) {
  let out = "", err = "";
  const code = main(args, { root, out: (s) => (out += s), err: (s) => (err += s) });
  return { code, out, err };
}

// --- reader ---------------------------------------------------------------

test("reader: quoted scalar with a colon, flow list with a quoted comma, flow map, numbers block", () => {
  const { fm, body } = parsePage(TARGET);
  assert.equal(fm.title, "Target Size: Big Enough");
  assert.deepEqual(fm.tags, ["touch", "motor", "size, hit"]);
  assert.equal(fm.status, "draft");
  assert.equal(fm.generated.at, "2026-10-01T16:35:45Z");
  assert.equal(fm.check.how, "every target is 44px, or has 8px around it: no overlap");
  assert.deepEqual(fm.platforms, ["web", "android"]);
  assert.equal(fm.numbers.length, 2);
  assert.equal(fm.numbers[1].name, "gap, between targets");
  assert.ok(body.includes("Needle-in-body"));
});

test("reader: plain scalar keeps a later colon (split on the first colon only)", () => {
  const { fm } = parsePage("---\ndescription: Make it big: then close\nstatus: draft\n---\nbody\n");
  assert.equal(fm.description, "Make it big: then close");
});

test("reader: CRLF files and a BOM read the same as LF", () => {
  const crlf = "﻿" + TARGET.replace(/\n/g, "\r\n");
  const a = parsePage(TARGET), b = parsePage(crlf);
  assert.deepEqual(b.fm, a.fm);
  assert.ok(b.body.includes("Needle-in-body"));
});

test("reader: a file with no frontmatter gives an empty fm and the whole text as body", () => {
  const { fm, body } = parsePage("# Just a heading\n\ntext\n");
  assert.deepEqual(fm, {});
  assert.ok(body.startsWith("# Just a heading"));
});

test("reader: an unterminated frontmatter block is treated as no frontmatter, never a crash", () => {
  const { fm } = parsePage("---\ntitle: x\nno end here\n");
  assert.deepEqual(fm, {});
});

test("reader: a long line with many commas and quotes is linear (no backtracking)", () => {
  const long = "[" + Array.from({ length: 20000 }, (_, i) => `"item, ${i}"`).join(", ") + "]";
  const t0 = Date.now();
  const { fm } = parsePage(`---\ntags: ${long}\n---\n`);
  assert.equal(fm.tags.length, 20000);
  assert.ok(Date.now() - t0 < 2000);
});

// --- pages / brief --------------------------------------------------------

test("pages: lists stem, rel, title, description, tags, status, check, platforms, numbers", () => {
  const root = fixture();
  try {
    const ps = pages(root);
    assert.deepEqual(ps.map((p) => p.stem), ["contrast-pairs", "target-size"]);
    const t = ps.find((p) => p.stem === "target-size");
    assert.equal(t.rel, "laws/target-size.md");
    assert.equal(t.check.deterministic, true);
    assert.equal(t.check.method, "computed-style");
    assert.equal(t.numbers[0].unit, "px");
    assert.equal(ps.find((p) => p.stem === "contrast-pairs").check, null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("brief: header, check line, then the body up to (not including) the first '# ' heading", () => {
  const root = fixture();
  try {
    const text = brief("target-size", root);
    const lines = text.split("\n");
    assert.equal(lines[0], "== target-size · Target Size: Big Enough · status: draft");
    assert.equal(lines[1], "check: computed-style (deterministic): every target is 44px, or has 8px around it: no overlap | platforms: web, android");
    assert.ok(text.includes("**Rule:** big targets"));
    assert.ok(text.includes("**Key numbers** | 44 px"));
    assert.ok(!text.includes("What it says"));
    assert.ok(!text.includes("Needle-in-body"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("brief: a page with no check shows only the platforms; judged checks say so", () => {
  const root = fixture({
    "a/one.md": COLOUR,
    "a/two.md": TARGET.replace("deterministic: true", "deterministic: false"),
  });
  try {
    assert.equal(brief("one", root).split("\n")[1], "platforms: all");
    assert.ok(brief("two", root).includes("(judged)"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("brief: an unknown stem is null", () => {
  const root = fixture();
  try { assert.equal(brief("nope", root), null); } finally { rmSync(root, { recursive: true, force: true }); }
});

// --- CLI ------------------------------------------------------------------

test("find: every word must match (AND), case-insensitive, over path, title, description and tags", () => {
  const root = fixture();
  try {
    const both = run(root, ["find", "TOUCH", "target"]);
    assert.equal(both.code, 0);
    assert.equal(both.out, "target-size  Make targets big enough to hit, keep them apart.\n");
    // One word matches the tag, the other matches nothing: no hit.
    const miss = run(root, ["find", "touch", "colour"]);
    assert.equal(miss.code, 1);
    assert.match(miss.err, /nothing matches/);
    // The folder name is part of the path text.
    assert.equal(run(root, ["find", "colour/"]).out.split("  ")[0], "contrast-pairs");
    // A word inside a quoted tag that has a comma.
    assert.equal(run(root, ["find", "size,", "hit"]).code, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("find: no words is a usage error (exit 2)", () => {
  const root = fixture();
  try { assert.equal(run(root, ["find"]).code, 2); } finally { rmSync(root, { recursive: true, force: true }); }
});

test("brief: several stems print in order; an unknown stem exits 2, suggests the closest and prints no page", () => {
  const root = fixture();
  try {
    const ok = run(root, ["brief", "contrast-pairs", "target-size"]);
    assert.equal(ok.code, 0);
    assert.ok(ok.out.indexOf("== contrast-pairs") < ok.out.indexOf("== target-size"));
    const bad = run(root, ["brief", "target-size", "target"]);
    assert.equal(bad.code, 2);
    assert.match(bad.err, /no page named "target"/);
    assert.match(bad.err, /Closest: target-size/);
    assert.equal(bad.out, "");
    assert.equal(run(root, ["brief"]).code, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("page: prints the absolute path of each page; unknown stem exits 2", () => {
  const root = fixture();
  try {
    const r = run(root, ["page", "target-size"]);
    assert.equal(r.code, 0);
    assert.equal(r.out.trim(), join(root, "laws", "target-size.md"));
    assert.ok(existsSync(r.out.trim()));
    assert.equal(run(root, ["page", "nope"]).code, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("grep: stems whose text contains the term (case-insensitive), body included; none exits 1", () => {
  const root = fixture();
  try {
    const r = run(root, ["grep", "NEEDLE-IN-BODY"]);
    assert.equal(r.code, 0);
    assert.equal(r.out, "target-size\n");
    assert.equal(run(root, ["grep", "zzzz-not-there"]).code, 1);
    assert.equal(run(root, ["grep"]).code, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("numbers: a table of value, unit and status; a source is shown as cited; stems narrow it", () => {
  const root = fixture();
  try {
    const all = run(root, ["numbers"]);
    assert.equal(all.code, 0);
    assert.match(all.out, /minimum target\s+44\s+px\s+cited: a/);
    assert.match(all.out, /gap, between targets\s+8px \(unverified\)\s+-\s+\(unverified\)/);
    // A page with no numbers is not listed when no stem is given, and says so when asked for.
    assert.ok(!all.out.includes("contrast-pairs"));
    assert.match(run(root, ["numbers", "contrast-pairs"]).out, /no numbers/);
    assert.equal(run(root, ["numbers", "nope"]).code, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("numbers: an explicit verified: false marks the row unverified", () => {
  const root = fixture({ "a/p.md": "---\ntitle: P\ndescription: d\nstatus: draft\nnumbers:\n  - { name: \"radius\", value: \"12\", unit: \"px\", verified: false }\n---\nbody\n" });
  try { assert.match(run(root, ["numbers"]).out, /radius\s+12\s+px\s+\(unverified\)/); } finally { rmSync(root, { recursive: true, force: true }); }
});

// The pages mark a number nobody checked with `source: unverified`, and no page is reviewed by a person,
// so the table may only say where a number came from, never that it is verified.
test("numbers: source unverified or no source is (unverified), and no row ever says verified", () => {
  const root = fixture({ "a/p.md": [
    "---", "title: P", "description: d", "status: draft", "numbers:",
    '  - { name: "nudge", value: "2 px", source: unverified }',
    '  - { name: "gap", value: "4 px", source: Unverified }',
    '  - { name: "inset", value: "6 px" }',
    '  - { name: "radius", value: "12 px", source: m3, verified: true }',
    "---", "body", "",
  ].join("\n") });
  try {
    const out = run(root, ["numbers"]).out;
    assert.match(out, /nudge\s+2 px\s+-\s+\(unverified\)/);
    assert.match(out, /gap\s+4 px\s+-\s+\(unverified\)/);
    assert.match(out, /inset\s+6 px\s+-\s+\(unverified\)/);
    assert.match(out, /radius\s+12 px\s+-\s+cited: m3/);
    assert.ok(!/\bverified\b/.test(out), out);
    assert.ok(!/\bverified\b/.test(run(UX_DIR, ["numbers"]).out), "a real page row says verified");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Other verbs take --data-dir, so a skill may add it here; it must not become a search word or a page name.
test("--data-dir and its value are ignored wherever they stand", () => {
  const root = fixture();
  try {
    const plain = run(root, ["find", "touch", "target"]).out;
    for (const args of [
      ["find", "touch", "target", "--data-dir", "/tmp/x y"],
      ["--data-dir", "/tmp/x", "find", "touch", "target"],
      ["find", "touch", "--data-dir=/tmp/x", "target"],
      ["find", "touch", "target", "--data-dir"],
    ]) {
      const r = run(root, args);
      assert.equal(r.code, 0, args.join(" ") + r.err);
      assert.equal(r.out, plain);
    }
    assert.equal(run(root, ["numbers", "--data-dir", "/tmp/x"]).code, 0);
    assert.equal(run(root, ["brief", "target-size", "--data-dir", "/tmp/x"]).code, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Skills only call the wrapper, so the verb's exit code has to come out of it.
test("shipyard-data ux: the exit code and --data-dir work through the wrapper", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ux-cwd-"));
  const ux = (...args) => spawnSync(process.execPath, [join(BIN, "shipyard-data.mjs"), "ux", ...args], { cwd, encoding: "utf8" });
  try {
    const nope = ux("brief", "nope");
    assert.equal(nope.status, 2, nope.stderr);
    assert.match(nope.stderr, /no page named "nope"/);
    assert.equal(ux("find", "zzzzzzzz").status, 1);
    assert.equal(ux("wat").status, 2);
    const ok = ux("find", "touch", "target", "--data-dir", join(cwd, "data"));
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(readdirSync(cwd), [], "the lookup must not create anything");
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("coverage: counts per folder and pages with a deterministic check", () => {
  const root = fixture();
  try {
    const r = run(root, ["coverage"]);
    assert.equal(r.code, 0);
    assert.match(r.out, /colour\s+1\s+0/);
    assert.match(r.out, /laws\s+1\s+1/);
    assert.match(r.out, /total\s+2\s+1/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an unknown verb is a usage error (exit 2)", () => {
  const root = fixture();
  try { assert.equal(run(root, ["wat"]).code, 2); assert.equal(run(root, []).code, 2); } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a missing pages folder gives an empty list, not a crash", () => {
  assert.deepEqual(pages(join(tmpdir(), "ux-no-such-folder-" + process.pid)), []);
});

// --- the real pages -------------------------------------------------------

test("real pages: there are some, stems are unique, and every page parses with title, description and status", () => {
  const ps = pages();
  assert.ok(ps.length >= 100, `expected the bundled pages, found ${ps.length}`);
  const stems = new Set(ps.map((p) => p.stem));
  assert.equal(stems.size, ps.length, "two pages share a stem");
  for (const p of ps) {
    assert.ok(p.title, `${p.rel}: no title`);
    assert.ok(p.description, `${p.rel}: no description`);
    assert.ok(p.status, `${p.rel}: no status`);
  }
});

test("real pages: every stem design-system.mjs cites as `UX knowledge base: <stem>` exists", () => {
  const src = readFileSync(join(BIN, "design-system.mjs"), "utf8");
  const stems = new Set(pages().map((p) => p.stem));
  const cited = new Set();
  // kb("a, b (note)") calls: the text before a "(" is the stem list.
  for (const m of src.matchAll(/kb\("([^"]*)"\)/g)) {
    for (const s of m[1].split("(")[0].split(",")) if (s.trim()) cited.add(s.trim());
  }
  // A literal "UX knowledge base: <stem>" in the file.
  for (const m of src.matchAll(/UX knowledge base: ([a-z0-9-]+)/g)) cited.add(m[1]);
  assert.ok(cited.size > 5, "the scan found no citations; the pattern is out of date");
  for (const s of cited) assert.ok(stems.has(s), `design-system.mjs cites "${s}", which is not a page`);
});

test("real pages: brief works on a real page and stops before its first '# ' heading", () => {
  const text = brief("touch-target-size");
  assert.ok(text && text.startsWith("== touch-target-size"));
  assert.ok(!/^# /m.test(text));
});

function allMarkdown(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...allMarkdown(p));
    else if (e.name.endsWith(".md")) out.push(p);
  }
  return out;
}

// A link to a page that is not bundled sends the reader to a file that is not there.
test("real pages: every link to a page points at a bundled page", () => {
  const dead = [];
  for (const file of allMarkdown(UX_DIR)) {
    for (const m of readFileSync(file, "utf8").matchAll(/\]\(([^)\s#]+\.md)(?:#[^)\s]*)?\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(m[1])) continue; // a web address
      const to = m[1].startsWith("/") ? join(UX_DIR, m[1]) : join(dirname(file), m[1]);
      if (!existsSync(to)) dead.push(`${file.slice(UX_DIR.length + 1)} -> ${m[1]}`);
    }
  }
  assert.deepEqual(dead, []);
});
