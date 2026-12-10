/**
 * shipyard-data authoring: tickets written in the shape a product owner expects (4.1).
 *
 * A ticket that a product owner has to rewrite before it can be ranked is a ticket nobody reads. LeSS practice
 * gives a plain shape, and this module holds it as code so a record is checked and rendered the same way every
 * time:
 *
 *   title    "Subject: what is true when it is done", at most `title_max` characters
 *   body     the user story line; "What changes" (one or two lines); "Decided" (bullets); a flow as a text block;
 *            a table of cases with real values; acceptance criteria as Given/When/Then (at most `criteria_max`);
 *            "Definition of done" checkboxes. Each part only when the record has it.
 *   a bug    observed, expected, steps, and the test that reproduces it
 *   an epic  the demo (what can be shown end to end when it is done). Never a list of children: children and
 *            dependencies are tracker links, not description text.
 *   last     `Shipyard: <internal id>`, so both ids are always visible
 *
 * The shape is generic. Anything that belongs to one team (its roles, its definition of done, its limits, its
 * ticket type names) lives in the profile `<data>/authoring.json`, never in this code. Every write to the profile
 * carries the owner's words (`--answer`), because how their tickets look is theirs to say. Enforcement is the
 * owner's switch (`enforce`): off, a problem is advice; on, `authoring check` exits 3. A profile file that cannot
 * be read means the defaults, said out loud: the file is CLI-owned, so a broken one must not hold up approvals
 * with no command that repairs it (`authoring set` moves it to `authoring.json.bad` and writes a fresh one).
 *
 *   authoring show [--json]
 *   authoring set <key> <value> --answer "<the owner's words>"     (dotted keys: epic.max_points; lists: a,b,c)
 *   authoring check <id> [--json]
 *
 * Leaf module on purpose: tracker.mjs imports it, so it must not import tracker.mjs or version.mjs. It names no
 * tracker product; a record's own `ticket:` field is the only tracker key it knows.
 */
import { readdirSync, readFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { atomicWrite, logEvent, withLockfile } from "./_hook_lib.mjs";
import { ENTITIES, entityOfId, LEGACY_BUG_ID_RE, HOTFIX_ID_RE } from "./vocab.mjs";
import { parseFrontmatter } from "./terminal-gate.mjs";
import { displayIds, showId } from "./display-id.mjs";

export const AUTHORING_BASENAME = "authoring.json";

/** What a project gets with no `authoring.json`. No team's values: lists are empty, enforcement is off. */
export const DEFAULT_PROFILE = Object.freeze({
  title_max: 80,
  title_form: true,
  criteria_max: 7,
  enforce: false,
  actors: Object.freeze([]),
  dod: Object.freeze([]),
  epic: Object.freeze({ demo: true, max_points: null, refine_child: false }),
  points_label: "proposed",
  flow: "ascii",
  types: Object.freeze({ epic: "Epic", story: "Story", bug: "Bug", task: "Task", idea: "Epic" }),
  labels: Object.freeze({ spike: "spike" }),
});

// ---------------------------------------------------------------------------------------------------------
// The profile: which keys exist, how each is read from the file (typed) and from a command line (text).
// ---------------------------------------------------------------------------------------------------------
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const SCALARS = { title_max: "int", title_form: "bool", criteria_max: "int", enforce: "bool", actors: "list", dod: "list", points_label: "text", flow: "flow" };
const EPIC_KEYS = { demo: "bool", max_points: "int?", refine_child: "bool" };
const KINDS = ["epic", "story", "bug", "task", "idea"];
const LABEL_KEY_RE = /^[a-z][a-z0-9_-]{0,30}$/;
const TRUE_WORDS = ["true", "yes", "on", "1"];
const FALSE_WORDS = ["false", "no", "off", "0"];

/** The kind and path of a dotted key, or null when the profile has no such key. */
function specFor(key) {
  const k = String(key ?? "").trim();
  if (hasOwn(SCALARS, k)) return { kind: SCALARS[k], path: [k] };
  const parts = k.split(".");
  if (parts.length !== 2) return null;
  const [a, b] = parts;
  if (a === "epic" && hasOwn(EPIC_KEYS, b)) return { kind: EPIC_KEYS[b], path: [a, b] };
  if (a === "types" && KINDS.includes(b)) return { kind: "text", path: [a, b] };
  if (a === "labels" && LABEL_KEY_RE.test(b)) return { kind: "label", path: [a, b] };
  return null;
}
const allKeys = () => [
  ...Object.keys(SCALARS),
  ...Object.keys(EPIC_KEYS).map((k) => `epic.${k}`),
  ...KINDS.map((k) => `types.${k}`),
  "labels.<task kind>",
];

const cleanList = (v) => (Array.isArray(v) ? v.map((x) => String(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean) : null);

/** A value read from the JSON file. { ok, value }. A wrong type is not ok: that key falls back to its default. */
function fromJson(kind, v) {
  switch (kind) {
    case "int": return Number.isInteger(v) && v > 0 ? { ok: true, value: v } : { ok: false };
    case "int?": return v === null || (Number.isInteger(v) && v > 0) ? { ok: true, value: v } : { ok: false };
    case "bool": return typeof v === "boolean" ? { ok: true, value: v } : { ok: false };
    case "list": { const l = cleanList(v); return l ? { ok: true, value: l } : { ok: false }; }
    case "text": return typeof v === "string" && v.trim() ? { ok: true, value: v.trim() } : { ok: false };
    case "label": return typeof v === "string" ? { ok: true, value: v.trim() } : { ok: false }; // "" removes a default label
    case "flow": return v === "ascii" || v === "mermaid" ? { ok: true, value: v } : { ok: false };
    default: return { ok: false };
  }
}
/** A value typed on the command line. { ok, value, why }. */
function fromText(kind, raw) {
  const t = String(raw ?? "").trim();
  const low = t.toLowerCase();
  switch (kind) {
    case "int": return /^\d+$/.test(t) && Number(t) > 0 ? { ok: true, value: Number(t) } : { ok: false, why: "a whole number above 0" };
    case "int?":
      if (["", "none", "null", "off"].includes(low)) return { ok: true, value: null };
      return /^\d+$/.test(t) && Number(t) > 0 ? { ok: true, value: Number(t) } : { ok: false, why: 'a whole number above 0, or "none" for no limit' };
    case "bool":
      if (TRUE_WORDS.includes(low)) return { ok: true, value: true };
      if (FALSE_WORDS.includes(low)) return { ok: true, value: false };
      return { ok: false, why: "true or false" };
    case "list": return { ok: true, value: t.split(",").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean) };
    case "text": return t ? { ok: true, value: t } : { ok: false, why: "a word or two, not empty" };
    case "label": return { ok: true, value: ["none", "off"].includes(low) ? "" : t };
    case "flow": return low === "ascii" || low === "mermaid" ? { ok: true, value: low } : { ok: false, why: "ascii or mermaid" };
    default: return { ok: false, why: "unknown" };
  }
}

function freshDefaults() {
  return {
    ...DEFAULT_PROFILE,
    actors: [...DEFAULT_PROFILE.actors],
    dod: [...DEFAULT_PROFILE.dod],
    epic: { ...DEFAULT_PROFILE.epic },
    types: { ...DEFAULT_PROFILE.types },
    labels: { ...DEFAULT_PROFILE.labels },
  };
}

/** Read the stored file. { raw, error }. Missing = no overrides; present but unreadable = an error, never "no overrides". */
function readRaw(dataDir) {
  let text;
  try {
    text = readFileSync(join(dataDir, AUTHORING_BASENAME), "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return { raw: {}, error: "" };
    return { raw: {}, error: `${AUTHORING_BASENAME} cannot be read (${err && err.code ? err.code : "error"})` };
  }
  try {
    const o = JSON.parse(text.replace(/^﻿/, ""));
    if (!o || typeof o !== "object" || Array.isArray(o)) return { raw: {}, error: `${AUTHORING_BASENAME} is not a JSON object` };
    return { raw: o, error: "" };
  } catch {
    return { raw: {}, error: `${AUTHORING_BASENAME} is not valid JSON` };
  }
}

/**
 * The profile: the defaults, with every key the owner set. A stored value of the wrong type falls back to the
 * default for that key only. A file that exists but cannot be read gives the defaults (enforce off) and sets
 * `error`, which `show` and `check` print. Enforcing on a broken file refused every approval of a project that
 * never asked for enforcement.
 */
export function readProfile(dataDir) {
  const p = freshDefaults();
  if (!dataDir) return p;
  const { raw, error } = readRaw(dataDir);
  if (error) return { ...p, error };
  for (const k of Object.keys(SCALARS)) {
    if (!hasOwn(raw, k)) continue;
    const r = fromJson(SCALARS[k], raw[k]);
    if (r.ok) p[k] = r.value;
  }
  if (raw.epic && typeof raw.epic === "object" && !Array.isArray(raw.epic)) {
    for (const k of Object.keys(EPIC_KEYS)) {
      if (!hasOwn(raw.epic, k)) continue;
      const r = fromJson(EPIC_KEYS[k], raw.epic[k]);
      if (r.ok) p.epic[k] = r.value;
    }
  }
  if (raw.types && typeof raw.types === "object" && !Array.isArray(raw.types)) {
    for (const k of KINDS) {
      if (!hasOwn(raw.types, k)) continue;
      const r = fromJson("text", raw.types[k]);
      if (r.ok) p.types[k] = r.value;
    }
  }
  if (raw.labels && typeof raw.labels === "object" && !Array.isArray(raw.labels)) {
    for (const k of Object.keys(raw.labels)) {
      if (!LABEL_KEY_RE.test(k)) continue;
      const r = fromJson("label", raw.labels[k]);
      if (!r.ok) continue;
      if (r.value) p.labels[k] = r.value; else delete p.labels[k];
    }
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------
// Reading a record. Tolerant on purpose: a record missing parts is reported, never a crash.
// ---------------------------------------------------------------------------------------------------------
const norm = (t) => String(t ?? "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");

/** { fm: <frontmatter text>, body } from a whole record. No pattern spans lines. */
function splitDoc(text) {
  const t = norm(text);
  if (!t.startsWith("---\n")) return { fm: "", body: t };
  let from = 3;
  for (;;) {
    const i = t.indexOf("\n---", from);
    if (i === -1) return { fm: "", body: t };
    const after = t[i + 4];
    if (after === undefined || after === "\n") return { fm: t.slice(4, i), body: t.slice(i + 5) };
    from = i + 4;
  }
}

/** Remove <!-- ... --> (the templates carry their instructions there). An unclosed comment drops the rest. */
function stripComments(s) {
  let out = "";
  let i = 0;
  for (;;) {
    const a = s.indexOf("<!--", i);
    if (a === -1) return out + s.slice(i);
    out += s.slice(i, a);
    const b = s.indexOf("-->", a + 4);
    if (b === -1) return out;
    i = b + 3;
  }
}

/** The text of `key: |` (or `>`) in a frontmatter block: the indented lines under it. Comment lines never match. */
function blockOf(fmText, key) {
  const lines = fmText.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith(`${key}:`)) continue;
    const out = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() === "") { out.push(""); continue; }
      if (!/^[ \t]/.test(l)) break;
      out.push(l.trim());
    }
    return out.join("\n").trim();
  }
  return "";
}

/** A frontmatter value: plain, or the block that `|` / `>` introduces. */
function fmValue(doc, key) {
  const v = doc.front[key];
  if (v === undefined) return "";
  if (/^[|>][+-]?$/.test(String(v).trim())) return blockOf(doc.fmText, key);
  return String(v).trim();
}

function sectionsOf(body) {
  const out = [];
  let cur = null;
  let fence = false;
  for (const line of body.split("\n")) {
    const isFence = /^\s*```/.test(line);
    if (isFence) fence = !fence;
    const m = !isFence && !fence ? line.match(/^##\s+(\S.*?)\s*$/) : null;
    if (m) {
      cur = { name: m[1].toLowerCase().replace(/:$/, "").trim(), lines: [] };
      out.push(cur);
      continue;
    }
    if (cur) cur.lines.push(line);
  }
  return out.map((s) => ({ name: s.name, text: s.lines.join("\n") }));
}

/** Does this text say anything, or is it only the template's empty numbering, bullets and [placeholders]? */
function filled(text) {
  return norm(text).split("\n").some((l) => {
    const t = l.trim();
    if (!t) return false;
    if (/^(?:\d+[.)]|[-*])$/.test(t)) return false;
    if (/^(?:[-*]\s*)?\[[^\]]*\]$/.test(t)) return false;
    return true;
  });
}
const realLines = (text) => norm(text).split("\n").map((l) => l.trim()).filter((t) => t && !/^(?:\d+[.)]|[-*])$/.test(t) && !/^(?:[-*]\s*)?\[[^\]]*\]$/.test(t));

/** The first section (by heading, in the order given) that says something. A heading may carry a trailing note: "expected (from spec)". */
function pick(sections, names) {
  for (const n of names) {
    const s = sections.find((x) => x.name === n || x.name.startsWith(`${n} `) || x.name.startsWith(`${n}(`));
    if (s && filled(s.text)) return s.text.trim();
  }
  return "";
}

const placeholder = (s) => /^\[[^\]]*\]$/.test(String(s ?? "").trim());

/** `As a <role>, I want <capability>, so that <benefit>` on one line, with nothing left as a [placeholder]. */
function userStoryOf(body) {
  for (const raw of body.split("\n")) {
    if (raw.length > 600) continue;
    const line = raw.replace(/\*\*|__|`/g, ""); // bold and code marks only: a single _ or * may be part of a word
    const m = line.match(/\bAs an? (.+?),?\s+I want (.+?),?\s+so that (.+)$/i);
    if (!m) continue;
    const [role, want, so] = [m[1].trim(), m[2].trim(), m[3].trim().replace(/\.$/, "").trim()];
    if (!role || !want || !so || placeholder(role) || placeholder(want) || placeholder(so)) continue;
    const text = line.slice(m.index).trim();
    return { line: /[.!?]$/.test(text) ? text : `${text}.`, role, want, so };
  }
  return null;
}

/** [{name, steps: ["Given ...", ...]}]. Line based; a scenario still holding [placeholders] from the template is not one. */
function scenariosOf(body) {
  const lines = body.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/);
    if (!m) continue;
    const steps = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (/^\s*Scenario(?: Outline)?:/.test(l) || /^\s*```/.test(l) || /^#{2,}\s/.test(l)) break;
      const s = l.match(/^\s*(Given|When|Then|And|But)\s+(.*\S)\s*$/);
      if (s) steps.push(`${s[1]} ${s[2]}`);
    }
    if (placeholder(m[1]) || steps.some((s) => /^(?:Given|When|Then|And|But)\s+\[[^\]]*\]\.?$/.test(s))) continue;
    out.push({ name: m[1], steps });
  }
  return out;
}

/** Rows of a markdown table: [[cell, ...]]. The header is the first row; the `---` separator row is left out. */
function tableRows(text) {
  const rows = [];
  for (const l of norm(text).split("\n")) {
    const t = l.trim();
    if (!t.startsWith("|")) continue;
    const cells = t.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) { if (cells.some((c) => c)) continue; }
    rows.push(cells);
  }
  return rows;
}

/** "Decided" bullets: the section of that name, else the Decision Log table (decision: what was chosen). */
function decidedOf(sections) {
  const direct = sections.find((s) => s.name === "decided" || s.name.startsWith("decided "));
  if (direct && filled(direct.text)) {
    const bullets = realLines(direct.text).filter((l) => /^[-*]\s+\S/.test(l)).map((l) => l.replace(/^[-*]\s+/, ""));
    if (bullets.length) return bullets;
  }
  const log = sections.find((s) => s.name === "decision log" || s.name.startsWith("decision log"));
  if (!log) return [];
  const rows = tableRows(log.text);
  if (rows.length < 2) return [];
  const head = rows[0].map((c) => c.toLowerCase());
  const di = head.indexOf("decision");
  const ci = head.indexOf("chosen");
  if (di === -1) return [];
  const out = [];
  for (const r of rows.slice(1)) {
    const d = r[di] ?? "";
    const c = ci === -1 ? "" : r[ci] ?? "";
    // the row an import writes is bookkeeping, not a decision anyone made
    if (!d || placeholder(d) || /^Imported from .+ as an unrefined story$/.test(d)) continue;
    out.push(c && c !== "-" && !placeholder(c) ? `${d}: ${c}` : d);
  }
  return out;
}

/** The first flow as a fenced text block. `flow: ascii` leaves a mermaid block out (a tracker cannot draw it). */
function flowOf(sections, flow) {
  const s = sections.find((x) => x.name === "flows" || x.name === "flow" || x.name.startsWith("flows ") || x.name.startsWith("flow "));
  if (!s) return "";
  const lines = s.text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^\s*```\s*([A-Za-z0-9_-]*)\s*$/);
    if (!open) continue;
    const lang = open[1].toLowerCase();
    const block = [];
    let j = i + 1;
    for (; j < lines.length && !/^\s*```/.test(lines[j]); j++) block.push(lines[j]);
    i = j;
    if (!block.some((l) => l.trim())) continue;
    if (lang === "mermaid" && flow !== "mermaid") continue;
    return `\`\`\`${lang === "mermaid" ? "mermaid" : "text"}\n${block.join("\n").replace(/\s+$/, "")}\n\`\`\``;
  }
  return "";
}

/** A table of cases with real values: the section "Cases" or "Examples", when it holds a header and a row. */
function casesOf(sections) {
  const s = sections.find((x) => x.name === "cases" || x.name === "examples" || x.name.startsWith("cases ") || x.name.startsWith("examples "));
  if (!s) return "";
  const lines = norm(s.text).split("\n").map((l) => l.trim()).filter((l) => l.startsWith("|"));
  return tableRows(s.text).length >= 2 ? lines.join("\n") : "";
}

const FIND_DIRS = (() => {
  const out = [];
  for (const e of Object.values(ENTITIES)) {
    out.push(e.dir);
    for (const l of e.legacy) out.push(l.dir);
  }
  const seen = new Set();
  return out.filter((d) => { const k = d.join("/"); if (seen.has(k)) return false; seen.add(k); return true; });
})();

/** Names in a folder, or []. */
function namesIn(dir) {
  try { return readdirSync(dir).filter((n) => n.endsWith(".md") && !n.startsWith(".")); } catch { return []; }
}

/**
 * The body without the "Upstream ticket" section an import writes. That text is what someone else asked for, not
 * what this record says: read as the record's own, it passed for a user story or criteria, or was sent back to
 * the ticket. A heading inside the section's fence does not end it. Cut before comments are stripped, so a
 * `<!--` in the pulled text cannot swallow the record's own sections.
 */
function cutUpstream(body) {
  const out = [];
  let fence = "";
  let skipping = false;
  for (const line of body.split("\n")) {
    if (!skipping && /^##\s+Upstream ticket\b/i.test(line)) { skipping = true; fence = ""; continue; }
    const f = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = ""; }
    else if (f) fence = f[1];
    else if (/^##\s/.test(line)) skipping = false;
    if (!skipping) out.push(line);
  }
  return out.join("\n");
}

/** Is a code fence left open at the end of this text? */
function fenceLeftOpen(text) {
  let fence = "";
  for (const line of text.split("\n")) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = ""; }
    else if (f) fence = f[1];
  }
  return fence !== "";
}

function parseRecord(path, text) {
  const t = norm(text);
  const { fm, body } = splitDoc(t);
  const own = cutUpstream(body);
  // A re-pull can leave the end of the OLD ticket text, with its closing fence, outside the pulled section. A fence
  // open after the cut is the sign: that text must not go back to the ticket as the record's own.
  const damaged = own !== body && fenceLeftOpen(own);
  return { path, fmText: fm, front: parseFrontmatter(t), body: stripComments(own), damaged };
}

/** The record with this id, or null. The file name starts with the id and then `-` or `.md` (S012 never matches S012a). */
function readRecord(dataDir, id) {
  if (!dataDir || !id || /[\\/]|\.\./.test(id) || entityOfId(id) === null) return null;
  for (const d of FIND_DIRS) {
    const dir = join(dataDir, ...d);
    for (const n of namesIn(dir)) {
      if (n !== `${id}.md` && !n.startsWith(`${id}-`)) continue;
      try {
        const text = readFileSync(join(dir, n), "utf8");
        const rec = parseRecord(join(dir, n), text);
        if (!rec.front.id || rec.front.id === id) return rec;
      } catch { /* an unreadable file: try the next */ }
    }
  }
  // a file named otherwise: the id in its frontmatter is the truth
  for (const d of FIND_DIRS) {
    const dir = join(dataDir, ...d);
    for (const n of namesIn(dir)) {
      try {
        const text = readFileSync(join(dir, n), "utf8");
        const rec = parseRecord(join(dir, n), text);
        if (rec.front.id === id) return rec;
      } catch { /* skip */ }
    }
  }
  return null;
}

/** story | bug | epic | task | idea. A bug is a story with `type: bug`, or a legacy bug id. */
function kindOf(id, rec) {
  const ent = entityOfId(id);
  const type = String(rec.front.type ?? "").trim().toLowerCase();
  if (ent === "epic") return "epic";
  if (ent === "idea") return "idea";
  if (ent === "story") return type === "bug" || LEGACY_BUG_ID_RE.test(id) || HOTFIX_ID_RE.test(id) ? "bug" : "story";
  return type === "bug" ? "bug" : "task";
}

function titleOf(rec) {
  const t = String(rec.front.title ?? "").replace(/\s+/g, " ").trim();
  if (t && !placeholder(t)) return t;
  const h = rec.body.split("\n").map((l) => l.match(/^#\s+(\S.*?)\s*$/)).find((m) => m && !placeholder(m[1]));
  return h ? h[1].trim() : "";
}

function pointsOf(rec) {
  const n = Number(String(rec.front.story_points ?? "").trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** An epic's size: its own `story_points`, else the sum over the stories that name it. */
function epicPoints(dataDir, id, rec) {
  const own = pointsOf(rec);
  if (own) return own;
  let sum = 0;
  for (const d of [["spec", "stories"], ["spec", "features"]]) {
    const dir = join(dataDir, ...d);
    for (const n of namesIn(dir)) {
      try {
        const r = parseRecord(join(dir, n), readFileSync(join(dir, n), "utf8"));
        if (String(r.front.epic ?? "").trim() === id) sum += pointsOf(r);
      } catch { /* skip */ }
    }
  }
  return sum;
}

/** The parts of a bug, from either shape: frontmatter (repro_steps / expected / actual) or the legacy body sections. */
function bugParts(rec, sections) {
  return {
    observed: fmValue(rec, "actual") || pick(sections, ["actual", "observed", "bug"]),
    expected: fmValue(rec, "expected") || pick(sections, ["expected"]),
    steps: fmValue(rec, "repro_steps") || pick(sections, ["steps to reproduce", "steps", "repro steps"]),
  };
}

/** The demo line of an epic: frontmatter `demo`, a "Demo" section, or a line `Demo: ...`. */
function demoOf(rec, sections) {
  const fmDemo = fmValue(rec, "demo");
  if (filled(fmDemo)) return fmDemo;
  const sec = pick(sections, ["demo"]);
  if (sec) return sec;
  for (const l of rec.body.split("\n")) {
    const m = l.replace(/[*_`]/g, "").match(/^\s*(?:[-*]\s*)?Demo:\s*(\S.*)$/i);
    if (m && !placeholder(m[1])) return m[1].trim();
  }
  return "";
}

/** The marker an import leaves on the lines it wrote itself. */
const IMPORT_NOTE_RE = /_\((?:imported|unrefined import)\b/i;
const sameWords = (s) => String(s ?? "").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").toLowerCase();

/**
 * The "What changes" lines (at most two) from the first section that really says something. An import's own line,
 * and a line that only says the title again (a bare capture), say nothing a ticket does not already have.
 */
function whatChangesOf(sections, names, title) {
  for (const n of names) {
    const lines = realLines(pick(sections, [n])).filter((l) => !IMPORT_NOTE_RE.test(l) && sameWords(l) !== sameWords(title));
    if (lines.length) return lines.slice(0, 2);
  }
  return [];
}

// ---------------------------------------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------------------------------------
/** "Subject: outcome": text before the first colon, a space, and text after it. */
function titleFormOk(title) {
  const i = title.indexOf(":");
  return i > 0 && title.slice(0, i).trim() !== "" && /^\s/.test(title.slice(i + 1)) && title.slice(i + 1).trim() !== "";
}

const brokenProfile = (error) => `${error}: the owner's settings are not being applied (the defaults are, with enforcement off). \`authoring set <key> <value> --answer "<their words>"\` keeps this file as ${AUTHORING_BASENAME}.bad and writes a fresh one`;

/** { id, kind, problems }. kind is "" when no record has this id. Never throws: what cannot be read is a problem. */
export function checkRecord(dataDir, id) {
  const problems = [];
  let kind = "";
  try {
    const profile = readProfile(dataDir);
    if (profile.error) problems.push(brokenProfile(profile.error));
    const rec = readRecord(dataDir, id);
    if (!rec) {
      problems.push(`no record with the id ${id} was found`);
      return { id, kind, problems };
    }
    kind = kindOf(id, rec);
    const sections = sectionsOf(rec.body);
    const title = titleOf(rec);
    if (!title) problems.push('no title: add one as "Subject: what is true when it is done"');
    else {
      if (title.length > profile.title_max) problems.push(`title is ${title.length} characters, over the limit of ${profile.title_max}: shorten it`);
      if (profile.title_form && !titleFormOk(title)) problems.push('title is not "Subject: what is true when it is done" (for example "Cart: totals include tax when a coupon applies")');
    }
    const criteria = scenariosOf(rec.body);
    if (kind === "story") {
      const us = userStoryOf(rec.body);
      if (!us) problems.push("no user story line: add `As a <role>, I want <capability>, so that <benefit>.`");
      else if (profile.actors.length && !profile.actors.some((a) => a.toLowerCase() === us.role.toLowerCase())) {
        problems.push(`the role "${us.role}" is not one of this project's roles (${profile.actors.join(", ")}): use one of them`);
      }
      if (!criteria.length) problems.push("no acceptance criteria: add at least one scenario (Given / When / Then)");
    }
    if ((kind === "story" || kind === "bug") && criteria.length > profile.criteria_max) {
      problems.push(`more than ${profile.criteria_max} criteria: split the story (it has ${criteria.length})`);
    }
    if (kind === "bug") {
      const b = bugParts(rec, sections);
      if (!filled(b.observed)) problems.push("bug has no observed behaviour: add what happens (the Actual section, or `actual:`)");
      if (!filled(b.expected)) problems.push("bug has no expected behaviour: add what should happen (the Expected section, or `expected:`)");
      if (!filled(b.steps)) problems.push("bug has no steps: add numbered steps that reproduce it (the Steps to Reproduce section, or `repro_steps:`)");
    }
    if (kind === "epic") {
      if (profile.epic.demo && !demoOf(rec, sections)) problems.push('epic has no demo line: add "Demo: what can be shown end to end when it is done"');
      const max = profile.epic.max_points;
      if (max) {
        const pts = epicPoints(dataDir, id, rec);
        if (pts > max) problems.push(`epic is ${pts} points, over the limit of ${max}: split it`);
      }
    }
  } catch (err) {
    problems.push(`the record could not be read (${err && err.message ? String(err.message).slice(0, 120) : "error"}): check the file`);
  }
  return { id, kind, problems };
}

// ---------------------------------------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------------------------------------
/** Every criterion, also past criteria_max: whoever reads the ticket has no Shipyard to look the rest up in. */
function criteriaBlock(heading, scenarios) {
  const out = [`## ${heading}`];
  for (const s of scenarios) {
    out.push(`- **${s.name}**`);
    for (const st of s.steps) out.push(`  - ${st}`);
  }
  return out.join("\n");
}

/**
 * The ticket text for one record: { id, ticket, type, title, labels, body, points, points_label, has_content, damaged }.
 * Pure: no event is written (the tracker's `render` logs `ticket_rendered`). Throws only when there is no such
 * record; a record with nothing but a title renders as that title and the `Shipyard:` line. The title is the
 * record's own: a too-long one is reported by `check`, never cut here. `damaged` is true when pulled ticket text
 * may be mixed into the record's own. `has_content` is false when the record has
 * no user story, no "What changes", no criteria, bug report or demo of its own: such a text must not be sent,
 * because it would replace what the ticket already says with a stub.
 */
export function renderTicket(dataDir, id) {
  const profile = readProfile(dataDir);
  const rec = readRecord(dataDir, id);
  if (!rec) throw new Error(`authoring: no record with the id ${id}`);
  const kind = kindOf(id, rec);
  const sections = sectionsOf(rec.body);
  const parts = [];
  const title = titleOf(rec);
  let own = false;

  const us = userStoryOf(rec.body);
  if (us) { parts.push(us.line); own = true; }

  if (kind !== "bug") {
    const names = kind === "story" ? ["what changes", "why this matters"] : kind === "epic" ? ["what changes", "description"] : kind === "idea" ? ["what changes", "idea"] : ["what changes", "what"];
    const lines = whatChangesOf(sections, names, title);
    if (lines.length) { parts.push(`## What changes\n${lines.join("\n")}`); own = true; }
  }

  if (kind === "epic") {
    const demo = demoOf(rec, sections);
    if (demo) { parts.push(`## Demo\n${demo.trim()}`); own = true; }
  }

  if (kind === "bug") {
    const b = bugParts(rec, sections);
    if (filled(b.observed)) parts.push(`## Observed\n${b.observed.trim()}`);
    if (filled(b.expected)) parts.push(`## Expected\n${b.expected.trim()}`);
    if (filled(b.steps)) parts.push(`## Steps\n${b.steps.trim()}`);
    if (filled(b.observed) || filled(b.expected) || filled(b.steps)) own = true;
  }

  const decided = decidedOf(sections);
  if (decided.length) parts.push(`## Decided\n${decided.map((d) => `- ${d}`).join("\n")}`);

  const flow = flowOf(sections, profile.flow);
  if (flow) parts.push(`## Flow\n${flow}`);

  const cases = casesOf(sections);
  if (cases) parts.push(`## Cases\n${cases}`);

  if (kind === "story" || kind === "bug") {
    const sc = scenariosOf(rec.body);
    if (sc.length) { parts.push(criteriaBlock(kind === "bug" ? "The test that reproduces it" : "Acceptance criteria", sc)); own = true; }
  }

  if (profile.dod.length && kind !== "epic" && kind !== "idea") {
    parts.push(`## Definition of done\n${profile.dod.map((d) => `- [ ] ${d}`).join("\n")}`);
  }

  parts.push(`Shipyard: ${id}`);

  const labels = [];
  const taskKind = String(rec.front.kind ?? "").trim().toLowerCase();
  if (kind === "task" && taskKind && profile.labels[taskKind]) labels.push(profile.labels[taskKind]);

  const points = kind === "epic" ? epicPoints(dataDir, id, rec) : pointsOf(rec);
  return {
    id,
    ticket: String(rec.front.ticket ?? "").trim(),
    type: profile.types[kind] ?? DEFAULT_PROFILE.types[kind] ?? "Task",
    title,
    labels,
    body: parts.join("\n\n"),
    points: points || null,
    points_label: profile.points_label,
    has_content: own,
    damaged: rec.damaged,
  };
}

// ---------------------------------------------------------------------------------------------------------
// the CLI
// ---------------------------------------------------------------------------------------------------------
const one = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

function parse(args) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") { o.json = true; continue; }
    if (a === "--help" || a === "-h") { o.help = true; continue; }
    if (a === "--answer") { const v = args[++i]; if (v === undefined) usage("--answer needs a value"); o.answer = v; continue; }
    if (a.startsWith("--")) usage(`unknown flag ${a}`);
    o._.push(a);
  }
  return o;
}
function usage(msg) {
  process.stderr.write(
    (msg ? `shipyard-data authoring: ${msg}\n` : "") +
      "  Usage: authoring show [--json]\n" +
      "         authoring set <key> <value> --answer \"<the owner's words>\"\n" +
      "         authoring check <record id> [--json]\n" +
      `  Keys: ${allKeys().join(", ")}. A list is comma separated; epic.max_points takes a number or "none".\n` +
      "  How this project's tickets are shaped. The profile is the owner's; check is advice unless enforce is true.\n",
  );
  process.exit(msg ? 2 : 0);
}
const refuse = (msg) => { process.stderr.write(`shipyard-data authoring: ${msg}\n`); process.exit(3); };

function shown(v) {
  if (Array.isArray(v)) return v.length ? v.join(", ") : "(none)";
  if (v === null || v === undefined || v === "") return "(none)";
  return String(v);
}
function flatten(p) {
  const rows = [];
  for (const k of Object.keys(SCALARS)) rows.push([k, p[k]]);
  for (const k of Object.keys(EPIC_KEYS)) rows.push([`epic.${k}`, p.epic[k]]);
  for (const k of KINDS) rows.push([`types.${k}`, p.types[k]]);
  for (const k of Object.keys(p.labels)) rows.push([`labels.${k}`, p.labels[k]]);
  return rows;
}
function isSet(raw, key) {
  const spec = specFor(key);
  if (!spec) return false;
  let cur = raw;
  for (const part of spec.path) {
    if (!cur || typeof cur !== "object" || !hasOwn(cur, part)) return false;
    cur = cur[part];
  }
  return true;
}

export function main(dataDir, args = []) {
  const o = parse(args);
  const sub = o._[0];
  if (o.help || !sub) usage(o.help ? "" : "needs a verb");
  if (!dataDir) refuse("no Shipyard data folder for this project");

  if (sub === "show") {
    const p = readProfile(dataDir);
    if (o.json) { process.stdout.write(JSON.stringify(p) + "\n"); return; }
    const { raw } = readRaw(dataDir);
    const lines = ["AUTHORING PROFILE (how this project's tickets are shaped)"];
    if (p.error) lines.push(`PROBLEM: ${brokenProfile(p.error)}.`);
    lines.push("| Setting | Value | From |", "|---|---|---|");
    for (const [k, v] of flatten(p)) lines.push(`| ${k} | ${shown(v)} | ${isSet(raw, k) ? "the owner" : "default"} |`);
    lines.push("", p.enforce ? "Enforcement is ON: `authoring check` exits 3 on a problem." : "Enforcement is off: `authoring check` is advice.");
    process.stdout.write(lines.join("\n") + "\n");
    return;
  }

  if (sub === "set") {
    const key = one(o._[1]);
    if (!key || o._[2] === undefined) usage('set needs a key and a value: authoring set <key> <value> --answer "<their words>"');
    const spec = specFor(key);
    if (!spec) usage(`unknown key "${key}" (keys: ${allKeys().join(", ")})`);
    const answer = one(o.answer);
    if (answer.length < 2) refuse(`set records the owner's decision: add --answer "<their words>". How their tickets are shaped is theirs to say`);
    const v = fromText(spec.kind, o._[2]);
    if (!v.ok) usage(`${key} takes ${v.why}`);
    mkdirSync(join(dataDir, ".locks"), { recursive: true });
    let movedTo = "";
    let failed = "";
    withLockfile(join(dataDir, ".locks", "authoring.lock"), () => {
      const { raw, error } = readRaw(dataDir);
      if (error) {
        // the broken file is the only copy of the settings in it: moved aside, never overwritten
        const base = join(dataDir, `${AUTHORING_BASENAME}.bad`);
        let to = base;
        for (let n = 2; existsSync(to); n++) to = `${base}.${n}`;
        try { renameSync(join(dataDir, AUTHORING_BASENAME), to); } catch (err) { failed = `${error}, and it could not be moved aside (${err?.code ?? "error"}): nothing was written`; return; }
        movedTo = to;
      }
      const next = { ...raw };
      let cur = next;
      for (const part of spec.path.slice(0, -1)) {
        cur[part] = cur[part] && typeof cur[part] === "object" && !Array.isArray(cur[part]) ? { ...cur[part] } : {};
        cur = cur[part];
      }
      cur[spec.path.at(-1)] = v.value;
      const answers = raw.answers && typeof raw.answers === "object" && !Array.isArray(raw.answers) ? { ...raw.answers } : {};
      answers[key] = answer.slice(0, 300);
      next.answers = answers;
      next.updated_at = new Date().toISOString();
      atomicWrite(join(dataDir, AUTHORING_BASENAME), JSON.stringify(next, null, 2) + "\n");
    });
    if (failed) refuse(failed);
    logEvent(dataDir, "authoring_set", { key, value: JSON.stringify(v.value).slice(0, 150), answer: answer.slice(0, 300), ...(movedTo ? { moved_aside: basename(movedTo) } : {}) });
    process.stdout.write(`set ${key} = ${shown(v.value)}\n`);
    if (movedTo) process.stdout.write(`the old file could not be read and is kept as ${basename(movedTo)}: set the other settings it held again\n`);
    return;
  }

  if (sub === "check") {
    const id = one(o._[1]);
    if (!id) usage("check needs a record id");
    const r = checkRecord(dataDir, id);
    const p = readProfile(dataDir);
    if (!r.kind) {
      process.stderr.write(r.problems.map((x) => `shipyard-data authoring: ${x}\n`).join(""));
      process.exit(2);
    }
    if (o.json) {
      process.stdout.write(JSON.stringify({ ...r, enforce: p.enforce }) + "\n");
    } else {
      let name = id;
      try { name = showId(displayIds(dataDir), id); } catch { /* the plain id */ }
      const head = `${name}${r.kind ? ` [${r.kind}]` : ""}`;
      if (!r.problems.length) process.stdout.write(`${head}: ok, it is in the shape this project asks for\n`);
      else {
        const out = [`${head}: ${r.problems.length} problem${r.problems.length === 1 ? "" : "s"}`, ...r.problems.map((x) => `  - ${x}`)];
        if (!p.enforce) out.push("  (advice only: authoring.enforce is off)");
        process.stdout.write(out.join("\n") + "\n");
      }
    }
    if (p.enforce && r.problems.length) process.exit(3);
    return;
  }

  usage(`unknown verb "${sub}"`);
}
