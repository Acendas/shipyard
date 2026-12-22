/**
 * The documents that tell a reader how to read the event log name what the log really holds.
 * Run: node --test tests/test_event_docs.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { EVENTS_LOG_NAME, logEvent } from "../bin/_hook_lib.mjs";
import { canonicalEventType } from "../bin/vocab.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CATALOG = join(ROOT, "skills", "dispatching-operational-task", "references", "event-types.md");
const LIVE_STREAMING = join(ROOT, "skills", "ship-execute", "references", "live-streaming.md");

/** Calls that write an event, and the argument that holds the event type. */
const WRITERS = [
  { name: "logEvent", typeArg: 1 },
  { name: "emit", typeArg: 1, file: "bin/spec-state-cli.mjs" },
  { name: "log", typeArg: 0, file: "bin/discuss-questions.mjs" },
];
/**
 * Writer calls whose type argument holds no literal, keyed by `<file> <argument>`.
 * "callers": a wrapper listed in WRITERS. "cli": `shipyard-data events emit <type>`, which skills drive.
 * "event-property": the type is an `event: "<type>"` property in the same file.
 */
const INDIRECT = {
  "bin/spec-state-cli.mjs canonicalEventType(type)": "callers",
  "bin/discuss-questions.mjs type": "callers",
  "bin/shipyard-data.mjs canonical": "cli",
  "bin/hooks/builder-foreground.mjs v.event": "event-property",
  "bin/hooks/orchestrator-hands-off.mjs v.event": "event-property",
};

function files(dir, ext) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p, ext);
    return p.endsWith(ext) ? [p] : [];
  });
}

/** The top-level arguments of the call whose "(" ends just before index i. */
function callArgs(src, i) {
  const out = [];
  let depth = 0, cur = "", quote = null;
  for (; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      cur += c;
      if (c === "\\") cur += src[++i];
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; cur += c; continue; }
    if ("({[".includes(c)) depth++;
    if (")}]".includes(c)) {
      if (depth === 0) { out.push(cur.trim()); return out; }
      depth--;
    }
    if (c === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  return out;
}

/** Every event type the code writes, with the writer calls whose type it cannot read. */
function writtenTypes() {
  const types = new Set();
  const unread = [];
  const consts = new Map();
  for (const path of files(join(ROOT, "bin"), ".mjs")) {
    for (const m of readFileSync(path, "utf8").matchAll(/\bconst ([A-Z][A-Z0-9_]*) = "([a-z][a-z0-9_]*)";/g)) consts.set(m[1], m[2]);
  }
  for (const path of files(join(ROOT, "bin"), ".mjs")) {
    const file = relative(ROOT, path);
    const src = readFileSync(path, "utf8");
    const lines = src.split("\n");
    for (const w of WRITERS.filter((x) => !x.file || x.file === file)) {
      for (const m of src.matchAll(new RegExp(`(?<![\\w.])${w.name}\\(`, "g"))) {
        const text = lines[src.slice(0, m.index).split("\n").length - 1].trim();
        if (/^(\/\/|\*|(export\s+)?(async\s+)?function\b)/.test(text)) continue;
        const arg = callArgs(src, m.index + m[0].length)[w.typeArg] ?? "";
        // A literal at the start of the argument or after `?` / `:` is a type; one after `===` is a condition.
        const literals = [...arg.matchAll(/(?:^|[?:])\s*"([a-z][a-z0-9_]*)"/g)].map((x) => x[1]);
        if (literals.length) { for (const t of literals) types.add(canonicalEventType(t)); continue; }
        // A constant that holds the type, defined in any file of bin/ (`const RUN_EVENT = "milestone_run"`).
        if (consts.has(arg)) { types.add(canonicalEventType(consts.get(arg))); continue; }
        const kind = INDIRECT[`${file} ${arg}`];
        if (kind === "event-property") for (const x of src.matchAll(/\bevent: "([a-z][a-z0-9_]*)"/g)) types.add(x[1]);
        else if (!kind) unread.push(`${file}: ${w.name}(…${arg}…)`);
      }
    }
  }
  return { types, unread };
}

const rowTypes = (text) => new Set([...text.matchAll(/^\| `([a-z][a-z0-9_]*)`/gm)].map((m) => m[1]));
const catalogTypes = () => rowTypes(readFileSync(CATALOG, "utf8"));
/** The catalog's rows that something emits: the section of reserved types with no emitter is left out. */
const emittedCatalogTypes = () => rowTypes(readFileSync(CATALOG, "utf8").replace(/^### Negative-assertion markers[\s\S]*?(?=^## )/m, ""));

test("the catalog's envelope names the fields every event record carries", () => {
  const dir = mkdtempSync(join(tmpdir(), "event-docs-"));
  try {
    logEvent(dir, "compaction_detected");
    const record = JSON.parse(readFileSync(join(dir, EVENTS_LOG_NAME), "utf8").trim());
    const envelope = readFileSync(CATALOG, "utf8").match(/## Canonical envelope[\s\S]*?```jsonc\n([\s\S]*?)```/);
    assert.ok(envelope, "the catalog has a jsonc envelope block under ## Canonical envelope");
    const documented = [...envelope[1].matchAll(/^\s*"([a-z_]+)":/gm)].map((m) => m[1]);
    assert.deepEqual(documented, Object.keys(record));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("every event type the code writes has a catalog row", () => {
  const { types, unread } = writtenTypes();
  assert.deepEqual(unread, [], "a writer call whose type the test cannot read: add the wrapper to WRITERS or the call to INDIRECT");
  const catalog = catalogTypes();
  assert.deepEqual([...types].filter((t) => !catalog.has(t)).sort(), []);
});

/** Event types that skill and agent text tells the model to write with `shipyard-data events emit <type>`. */
function skillEmittedTypes() {
  const types = new Set();
  for (const p of [...files(join(ROOT, "skills"), ".md"), ...files(join(ROOT, "agents"), ".md")]) {
    for (const m of readFileSync(p, "utf8").matchAll(/events emit ([a-z][a-z0-9_]*)/g)) types.add(canonicalEventType(m[1]));
  }
  return types;
}

test("every event type a skill or agent emits through `shipyard-data events emit` has a catalog row", () => {
  const catalog = catalogTypes();
  assert.deepEqual([...skillEmittedTypes()].filter((t) => !catalog.has(t)).sort(), []);
});

test("the live-progress filter names only event types that something emits", () => {
  const filter = readFileSync(LIVE_STREAMING, "utf8").match(/grep --line-buffered -E '\(([^)]*)\)'/);
  assert.ok(filter, "live-streaming.md has the grep filter");
  const known = new Set([...writtenTypes().types, ...emittedCatalogTypes(), ...skillEmittedTypes()]);
  assert.ok(!emittedCatalogTypes().has("silent_failure") && catalogTypes().has("silent_failure"), "a reserved type with no emitter is not one the filter may name");
  assert.deepEqual(filter[1].split("|").filter((t) => !known.has(t)), []);
});
