/**
 * One rubric, two readers (after 4.1.1).
 *
 * On a real five-story sprint, 22 review fixes were judged by rules the
 * builder was never told (the standards file reached builders only from
 * effort M up, and every code-only unit is S), and 33 were slips against a
 * visible rule: mostly tests that did not assert their Then or staged the
 * Given by hand. This module gives every builder the short form of the same
 * rules the reviewer judges by.
 *
 * The rules are NOT a second copy: each one is a bullet of
 * `project-files/references/code-quality-standards.md` marked with a line
 * `<!-- rubric: <id> verified|draft -->` right above it. The reviewer cites the
 * same ids. A verified rule is a must; a draft rule is a warning (the split of
 * the UI rule pack in ui.mjs).
 *
 * A project may add rules of its own (`<data>/rubric.md`, lines
 * `- [code|tests|ui] <id>: <rule>`, `(draft)` at the end for a warning; the
 * file is CLI-owned: `rubric add --kind <k> --rule "<text>" --answer "<the
 * owner's words>"`, `rubric done-rule add "<rule line>" --answer`, and
 * `rubric accept <rp-id> --answer` write it; a row with a built-in id, `rubric
 * add --id <rb-id>`, replaces that rule for the project, for the builders and
 * the code reviewer alike) and
 * name its own rule files per kind (`rubric:` block in config.md, keys `code`,
 * `tests`, `ui`, comma lists of paths). Both are bounded: PROJECT_RULE_CAP
 * rows per kind, PROJECT_FILE_CAP files per kind, RUBRIC_CAP rules in all.
 *
 * The builder answers in its return: `rubric=<id>:ok|na:<reason>|open:<reason>,...`
 * and `endings=<name>:handled|open:<reason>,...` (parseClaims). The answer is
 * recorded, never a reason to refuse a return (capture is never gated).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "./terminal-gate.mjs";
import { parseFrontmatterList } from "./frontmatter-list.mjs";
import { readBlockScalar } from "./config-read.mjs";
import { isTestFile } from "./test-files.mjs";
import { markerBrief } from "./ac-markers.mjs";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";

export const STANDARDS_PATH = join(dirname(dirname(fileURLToPath(import.meta.url))), "project-files", "references", "code-quality-standards.md");
/** At most this many rules reach one step, project rows included. */
export const RUBRIC_CAP = 12;
/** Project rows per kind (from `<data>/rubric.md`). */
export const PROJECT_RULE_CAP = 4;
/** Project rule files per kind (from config `rubric.<kind>`). */
export const PROJECT_FILE_CAP = 5;
export const KINDS = Object.freeze(["code", "tests", "ui"]);
const MAX_FILE = 64 * 1024;

const MARK = /^<!--\s*rubric:\s*([a-z0-9][a-z0-9-]*)\s+(verified|draft)\s*-->\s*$/;

/** The marked rows of a standards text: [{id, kind, status, rule, source}]. */
export function readRubric(text = null) {
  let s = text;
  if (s == null) { try { s = readFileSync(STANDARDS_PATH, "utf8"); } catch { return []; } }
  const lines = String(s).split(/\r?\n/);
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const m = MARK.exec(lines[i].trim());
    if (!m) continue;
    const first = /^\s*-\s+(.*)$/.exec(lines[i + 1] ?? "");
    if (!first) continue;
    const parts = [first[1].trim()];
    for (let j = i + 2; j < lines.length; j++) {
      const l = lines[j];
      if (!l.trim() || /^\s*-\s/.test(l) || /^\s*(#|<!--)/.test(l) || !/^\s/.test(l)) break;
      parts.push(l.trim());
    }
    const id = m[1];
    const kind = id.split("-")[1];
    rows.push({ id, kind: KINDS.includes(kind) ? kind : "code", status: m[2], rule: parts.join(" "), source: "code-quality-standards.md" });
  }
  return rows;
}

/** The ids the reviewer must cite. */
export const RUBRIC_IDS = () => readRubric().map((r) => r.id);

/** Project rows of `<data>/rubric.md`, by kind. Bounded read; unreadable = none. */
function projectRows(dataDir) {
  const p = join(dataDir ?? "", "rubric.md");
  let text = "";
  try { if (!dataDir || !existsSync(p)) return []; text = readFileSync(p, "utf8").slice(0, MAX_FILE); } catch { return []; }
  const out = [];
  // A line inside a code fence is an example, not a row: the same reading as `findRow`, which writes.
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^[ \t]*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const m = /^\s*-\s*\[(code|tests|ui)\]\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*:\s*(.+?)\s*$/.exec(line);
    if (!m) continue;
    let rule = m[3];
    let status = "verified";
    const d = /\s*\((draft|verified)\)\s*$/i.exec(rule);
    if (d) { status = d[1].toLowerCase(); rule = rule.slice(0, d.index).trim(); }
    if (rule) out.push({ id: m[2], kind: m[1], status, rule, source: "project" });
  }
  return out;
}

function projectFiles(dataDir, kind) {
  let raw;
  try { raw = readBlockScalar(dataDir, "rubric", kind); } catch { raw = undefined; }
  return String(raw ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, PROJECT_FILE_CAP);
}

function stepText(dataDir, step) {
  try {
    const dir = join(dataDir, "spec", "steps");
    const f = readdirSync(dir).find((n) => n === `${step}.md` || n.startsWith(`${step}-`));
    return f ? readFileSync(join(dir, f), "utf8") : null;
  } catch { return null; }
}

function storyIsUi(dataDir, storyId) {
  if (!storyId) return false;
  try {
    const dir = join(dataDir, "spec", "stories");
    const f = readdirSync(dir).find((n) => n === `${storyId}.md` || n.startsWith(`${storyId}-`));
    if (!f) return false;
    return String(parseFrontmatter(readFileSync(join(dir, f), "utf8")).ui ?? "").trim() === "true";
  } catch { return false; }
}

/** A step's kind: tests when it proves scenarios, ui when its story draws, else code. Any read problem: code. */
export function stepKind(dataDir, step) {
  const t = stepText(dataDir, step);
  if (!t) return { kind: "code", endings: [], wiring: [] };
  const proves = parseFrontmatterList(t, "proves").items;
  const endings = parseFrontmatterList(t, "endings").items;
  const wiring = parseFrontmatterList(t, "wiring").items;
  if (proves.length) return { kind: "tests", endings, wiring };
  const story = String(parseFrontmatter(t).story ?? "").trim();
  return { kind: storyIsUi(dataDir, story) ? "ui" : "code", endings, wiring };
}

/**
 * The rubric for one step or one kind: {kind, step, rules, files, endings, cap, dropped}.
 * A `ui` step gets the code rules and the UI rules. Project rows replace a
 * built-in row of the same id and are capped; the total is capped at RUBRIC_CAP.
 */
export function rubricFor({ kind = null, step = null, dataDir = null, standards = null } = {}) {
  let k = kind;
  let endings = [];
  if (step && dataDir) { const s = stepKind(dataDir, step); endings = s.endings; if (!k) k = s.kind; }
  if (!KINDS.includes(k)) k = "code";
  const kinds = k === "ui" ? ["code", "ui"] : [k];
  let rules = readRubric(standards).filter((r) => kinds.includes(r.kind));
  let dropped = 0;
  const extra = projectRows(dataDir).filter((r) => kinds.includes(r.kind));
  let added = 0;
  for (const r of extra) {
    const i = rules.findIndex((x) => x.id === r.id);
    if (i !== -1) { rules[i] = r; continue; }
    if (added >= PROJECT_RULE_CAP) { dropped++; continue; }
    rules.push(r); added++;
  }
  if (rules.length > RUBRIC_CAP) { dropped += rules.length - RUBRIC_CAP; rules = rules.slice(0, RUBRIC_CAP); }
  const files = [...new Set(kinds.flatMap((x) => projectFiles(dataDir, x)))].slice(0, PROJECT_FILE_CAP);
  // gapD D1e: the marker form a builder writes, from execution.ac_marker_patterns (one source).
  let markers = null;
  if (dataDir) { try { markers = markerBrief(dataDir, stepStory(dataDir, step)); } catch { markers = null; } }
  return { kind: k, step, rules, files, endings, cap: RUBRIC_CAP, dropped, ...(markers ? { markers } : {}) };
}

/** The story a step belongs to (its `story:` line), or null. */
function stepStory(dataDir, step) {
  if (!step) return null;
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.endsWith(".md") && (x === `${step}.md` || x.startsWith(`${step}-`)));
    if (n) { try { return (readFileSync(join(dataDir, "spec", sub, n), "utf8").match(/^(?:story|feature):\s*["']?([A-Za-z][\w-]*)/m) ?? [])[1] ?? null; } catch { return null; } }
  }
  return null;
}

const RETURN_LINE = "In your return: rubric=<id>:ok|na:<reason>|open:<reason>,... (every rule, one item each)";

/** The rubric as text, for the terminal and for the brief's file. */
export function renderRubric(r) {
  const out = [`RUBRIC · ${r.kind}${r.step ? ` · ${r.step}` : ""} · ${r.rules.length} rules (at most ${r.cap} rules; must = verified, warn = draft)`];
  for (const x of r.rules) out.push(`  ${x.status === "verified" ? "must" : "warn"}  ${x.id}  ${x.rule}`);
  if (r.files.length) out.push(`  project rule files: ${r.files.join(", ")} (read each; they bind like the rules above)`);
  if (r.dropped) out.push(`  ${r.dropped} project rule${r.dropped === 1 ? "" : "s"} left out over the cap`);
  out.push(RETURN_LINE);
  if (r.endings.length) {
    out.push(`Endings: ${r.endings.join(" ; ")}`);
    out.push("In your return: endings=<name as written>:handled|open:<reason>,... (every ending, one item each)");
  }
  return out.join("\n") + "\n";
}

/**
 * Parse a return's claims. `rubric`: `<id>:ok|na[:<reason>]|open:<reason>`;
 * `endings`: `<name>:handled|open:<reason>`. Items are cut at a comma that is
 * followed by `<word>:<state>`, so a reason may hold commas and colons. An
 * ending's name is the path map's text (spaces, commas, `: AC-n`), so with the
 * step's own names (`known`) each item starts where a known name does. What
 * does not parse is kept as `unparsed`, never thrown.
 */
export function parseClaims(raw, what = "rubric", known = []) {
  const states = what === "rubric" ? "ok|na|open" : "handled|open";
  const s = String(raw ?? "").trim();
  if (!s) return { items: [], unparsed: "" };
  if (what === "endings" && known.length) {
    const k = knownClaims(s, known, states);
    // none named as the step writes it: every ending is open, the text is kept
    return k ?? { items: known.map((id) => ({ id, state: "open", reason: "not named in the return as the step writes it" })), unparsed: s };
  }
  const item = new RegExp(`([A-Za-z0-9][A-Za-z0-9._-]*)\\s*:\\s*(${states})\\b`, "g");
  const starts = [];
  let m;
  while ((m = item.exec(s))) {
    const before = s.slice(0, m.index).trimEnd();
    if (m.index === 0 || before.endsWith(",")) starts.push({ at: m.index, id: m[1], state: m[2], end: item.lastIndex });
  }
  const items = [];
  const lead = starts.length ? s.slice(0, starts[0].at).replace(/,\s*$/, "").trim() : s;
  for (let i = 0; i < starts.length; i++) {
    const cut = i + 1 < starts.length ? s.slice(0, starts[i + 1].at).trimEnd().replace(/,$/, "").length : s.length;
    const reason = s.slice(starts[i].end, cut).replace(/^\s*:\s*/, "").trim();
    items.push({ id: starts[i].id, state: starts[i].state, ...(reason ? { reason: reason.slice(0, 300) } : {}) });
  }
  if (what === "wiring" && known.length) {
    // wiring is ticked by number (1-based, the brief numbers the list); a number the return leaves out is open
    const byNo = items.filter((x) => /^\d+$/.test(x.id) && Number(x.id) >= 1 && Number(x.id) <= known.length);
    const stray = items.filter((x) => !byNo.includes(x)).map((x) => `${x.id}:${x.state}`);
    const out = [];
    for (let n = 1; n <= known.length; n++) {
      const hit = byNo.find((x) => Number(x.id) === n);
      out.push(hit ? { ...hit, id: String(n) } : { id: String(n), state: "open", reason: "not named in the return by its number" });
    }
    return { items: out, unparsed: [lead, ...stray].filter(Boolean).join(" | ") };
  }
  return { items, unparsed: lead };
}

const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Items that start at a known name followed by `:<state>`; null when no known name is there. */
function knownClaims(s, known, states) {
  const starts = [];
  // longest names first, so "a, b" is found before "b"
  for (const name of [...new Set(known)].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(^|,)\\s*(${escRe(name)})\\s*:\\s*(${states})\\b`, "gi");
    let m;
    while ((m = re.exec(s))) {
      const at = m.index + m[1].length;
      if (starts.some((x) => at < x.end && x.at < m.index + m[0].length)) continue; // inside a longer name's item head
      starts.push({ at, id: name, state: m[3].toLowerCase(), end: m.index + m[0].length });
    }
  }
  if (!starts.length) return null;
  starts.sort((a, b) => a.at - b.at);
  const stray = [s.slice(0, starts[0].at).replace(/,\s*$/, "").trim()].filter(Boolean);
  const items = starts.map((x, i) => {
    const cut = i + 1 < starts.length ? s.slice(0, starts[i + 1].at).replace(/\s*,\s*$/, "").length : s.length;
    let reason = s.slice(x.end, Math.max(x.end, cut)).replace(/^\s*:\s*/, "").trim();
    // An item for a name not written as the step writes it: kept as unparsed, never glued to this reason.
    const other = new RegExp(`,\\s*[^,]*?:\\s*(?:${states})\\b`).exec(reason);
    if (other) { stray.push(reason.slice(other.index + 1).trim()); reason = reason.slice(0, other.index).trim(); }
    return { id: x.id, state: x.state, ...(reason ? { reason: reason.slice(0, 300) } : {}) };
  });
  // Every ending of the step gets an item: one the return did not name as written is open.
  for (const name of known) if (!items.some((x) => x.id === name)) items.push({ id: name, state: "open", reason: "not named in the return as the step writes it" });
  return { items, unparsed: stray.join(" | ") };
}

/**
 * What a return says about the rubric and the endings, for the artifact and
 * the event. Missing = "not stated" plus a warning; never a refusal.
 */
export function returnClaims({ rubric, endings, wiring, status, dataDir, step }) {
  const warnings = [];
  const out = {};
  const unparsed = [];
  if (rubric === undefined || String(rubric).trim() === "") {
    out.rubric = "not stated";
    if (status === "COMPLETE") warnings.push("the return names no rubric (rubric=<id>:ok|na:<reason>|open:<reason>,...): recorded as not stated");
  } else {
    const c = parseClaims(rubric, "rubric");
    out.rubric = c.items;
    if (c.unparsed) unparsed.push(`rubric: ${c.unparsed}`);
    if (!c.items.length) warnings.push("the rubric line did not parse: kept as written");
  }
  let stepEndings = [], stepWiring = [];
  if (dataDir && step) { try { const k = stepKind(dataDir, step); stepEndings = k.endings; stepWiring = k.wiring ?? []; } catch { stepEndings = []; stepWiring = []; } }
  if (endings !== undefined && String(endings).trim() !== "") {
    const c = parseClaims(endings, "endings", stepEndings);
    out.endings = c.items;
    if (c.unparsed) unparsed.push(`endings: ${c.unparsed}`);
  } else if (stepEndings.length) {
    out.endings = "not stated";
    if (status === "COMPLETE") warnings.push(`the step lists endings (${stepEndings.join(", ")}) and the return names none: recorded as not stated`);
  }
  if (wiring !== undefined && String(wiring).trim() !== "") {
    const c = parseClaims(wiring, "wiring", stepWiring);
    out.wiring = c.items;
    if (c.unparsed) unparsed.push(`wiring: ${c.unparsed}`);
  } else if (stepWiring.length) {
    out.wiring = "not stated";
    if (status === "COMPLETE") warnings.push(`the step lists ${stepWiring.length} wiring entr${stepWiring.length === 1 ? "y" : "ies"} and the return ticks none (wiring=<n>:handled|open:<why>,...): recorded as not stated`);
  }
  if (unparsed.length) out.claims_unparsed = unparsed.join(" | ").slice(0, 500);
  const open = (v) => (Array.isArray(v) ? v.filter((x) => x.state === "open").map((x) => x.id) : []);
  return { record: out, warnings, open: { rubric: open(out.rubric), endings: open(out.endings), wiring: open(out.wiring) } };
}

/** What a return ticks: rubric rules, path-map endings, numbered wiring entries. */
export const CLAIM_KINDS = Object.freeze(["rubric", "endings", "wiring"]);

/** The open items of a recorded return: [{what, id, reason}]. */
export function openItems(dataDir, step) {
  let j;
  try { j = JSON.parse(readFileSync(join(dataDir, "sprints", "current", ".subagent-returns", `${step}.json`), "utf8")); } catch { return null; }
  const out = [];
  for (const what of CLAIM_KINDS) {
    if (Array.isArray(j[what])) for (const x of j[what]) if (x.state === "open") out.push({ what, id: x.id, reason: x.reason ?? "" });
  }
  return { items: out, notStated: CLAIM_KINDS.filter((w) => j[w] === "not stated") };
}

/** A step's recorded return (`.subagent-returns/<step>.json` in `sprintDir`, default the current sprint), or null. */
export function readReturn(dataDir, step, sprintDir = null) {
  try { return JSON.parse(readFileSync(join(sprintDir ?? join(dataDir, "sprints", "current"), ".subagent-returns", `${step}.json`), "utf8")); } catch { return null; }
}

const RULE_ID_RE = /\brb-[a-z0-9]+(?:-[a-z0-9]+)*\b/g;

/**
 * What a story's builders claimed, beside what its review found. Pure.
 * { steps, stated, open: [{step, what, id, reason}], false_ticks, false_tick_rules, line }.
 * A false tick is a review finding that names a rule id one of the story's
 * builders ticked `ok`: a count for the review, never a refusal.
 */
export function storyClaims({ returns = [], findings = [] }) {
  const recs = returns.filter(Boolean);
  const stated = recs.filter((r) => Array.isArray(r.rubric)).length;
  const open = [];
  const ticked = new Set();
  for (const r of recs) for (const what of CLAIM_KINDS) {
    if (!Array.isArray(r[what])) continue;
    for (const x of r[what]) {
      if (x.state === "open") open.push({ step: r.task ?? null, what, id: x.id, reason: x.reason ?? "" });
      if (what === "rubric" && x.state === "ok") ticked.add(x.id);
    }
  }
  const cited = [];
  for (const f of findings) {
    const ids = [...new Set(String(f?.summary ?? "").match(RULE_ID_RE) ?? [])].filter((id) => ticked.has(id));
    if (ids.length) cited.push(...ids);
  }
  const falseTicks = findings.filter((f) => (String(f?.summary ?? "").match(RULE_ID_RE) ?? []).some((id) => ticked.has(id))).length;
  const rules = [...new Set(cited)];
  const parts = [];
  // Returns written before the rubric existed carry no rubric field: say nothing rather than "0 of N".
  if (recs.length && recs.some((r) => r.rubric !== undefined)) parts.push(`rules stated by ${stated} of ${recs.length} step${recs.length === 1 ? "" : "s"}`);
  if (open.length) parts.push(`${open.length} open (${open.map((x) => (x.what === "endings" ? `ending "${x.id}"` : x.what === "wiring" ? `wiring ${x.id}` : x.id)).join(", ")})`);
  if (falseTicks) parts.push(`${falseTicks} review finding${falseTicks === 1 ? " cites" : "s cite"} a rule a builder ticked ok (${rules.join(", ")})`);
  return { steps: recs.length, stated, open, false_ticks: falseTicks, false_tick_rules: rules, line: parts.join("; ") };
}

// ---------------------------------------------------------------- rule proposals (a finding class that repeats)

/** A class seen this many times in a sprint's review rounds is proposed as a rule. */
export const PROPOSE_AT = 3;
const MIN_LITERAL = 4;
/** A proposal's rule text is the first finding's summary, whole. Past this length it ends at a word, with an ellipsis (#34: a cut at 140 characters ended inside a rule id). */
const RULE_TEXT_MAX = 300;
function ruleText(summary) {
  const s = String(summary ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= RULE_TEXT_MAX) return s;
  const cut = s.slice(0, RULE_TEXT_MAX);
  const at = cut.lastIndexOf(" ");
  return `${(at > RULE_TEXT_MAX / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:(\[]+$/, "")}…`;
}

/**
 * A snippet's code lines. A reviewer may join several lines into one snippet (`a():  /  assert b`);
 * a done rule is checked one file line at a time, so a literal must lie inside one of these.
 */
const snippetLines = (x) => String(x).split(/\r?\n|\s+\/\s+/).map((l) => l.trim()).filter(Boolean);

/**
 * The longest literal one line of every snippet holds (at least MIN_LITERAL characters, not only
 * spaces), or null. Every snippet must be given: a finding with none says nothing of its code.
 * Every snippet is checked, each cut at 200 characters: a literal only some snippets hold makes no rule.
 */
function sharedLiteral(snips) {
  if (snips.length < 2 || snips.some((x) => !String(x ?? "").trim())) return null;
  const s = snips.map((x) => snippetLines(String(x).slice(0, 200)));
  const [a, ...rest] = [...s].sort((x, y) => Math.max(...x.map((l) => l.length)) - Math.max(...y.map((l) => l.length)));
  for (let len = Math.max(...a.map((l) => l.length)); len >= MIN_LITERAL; len--) {
    for (const line of a) for (let i = 0; i + len <= line.length; i++) {
      const sub = line.slice(i, i + len);
      if (!sub.trim() || sub !== sub.trimStart()) continue;
      if (rest.every((x) => x.some((l) => l.includes(sub)))) return sub.trimEnd().length >= MIN_LITERAL ? sub.trimEnd() : null;
    }
  }
  return null;
}

/**
 * Proposals from a sprint's review ledger: [{id, class, count, stories, kind,
 * rule, row, done_rule, accepted, rejected}]. A class counts once per story
 * and round (#34): two reviewers who report one defect, or one defect cited at
 * three places, are one sighting, and a class is proposed when the review met
 * it in PROPOSE_AT rounds. The kind follows the files the fix steps change
 * (`fixes`: finding id -> { step, touches }). A done rule only when every
 * finding gave a snippet and one code line of each holds the literal. Pure.
 */
export function proposeRules({ ledger, accepted = new Set(), rejected = new Set(), fixes = new Map() }) {
  // class -> (story|round -> its findings of that class)
  const seen = new Map();
  for (const [story, entry] of Object.entries(ledger?.stories ?? {})) {
    const rounds = Array.isArray(entry?.rounds) ? entry.rounds : entry ? [entry] : [];
    rounds.forEach((r, ri) => (r.findings_list ?? []).forEach((f, i) => {
      if (!f?.class) return;
      // The id review-rounds gives a finding: the one a fix step's event names.
      const fix = fixes.get(`${story}-r${r.round}-${i + 1}`) ?? null;
      const key = `${story}|${r.round ?? ri + 1}`;
      if (!seen.has(f.class)) seen.set(f.class, new Map());
      const m = seen.get(f.class);
      if (!m.has(key)) m.set(key, []);
      m.get(key).push({ ...f, story, fix });
    }));
  }
  const out = [];
  for (const [cls, m] of seen) {
    const fs = [...m.values()].flat();
    const count = m.size;
    if (count < PROPOSE_AT) continue;
    // The rule goes to the builders who made most instances: one test-file instance of a class seen
    // mostly in code must not hide the rule from every code step's brief.
    // Where the defect is: the files its fix step changes when one holds it (a spec reviewer cites the
    // source file for a defect that a test change fixes), else the finding's own concern and file.
    const inTest = (f) => {
      const t = (f.fix?.touches ?? []).filter(Boolean);
      return t.length ? t.every((p) => isTestFile(p)) : String(f.concern ?? "").toLowerCase() === "tests" || isTestFile(String(f.file ?? "").replace(/:\d+$/, ""));
    };
    const inTests = fs.filter(inTest).length;
    const kind = inTests * 2 > fs.length ? "tests" : "code";
    const id = `rp-${cls}`.slice(0, 48);
    const rule = `no ${cls.replace(/-/g, " ")}: ${ruleText(fs[0].summary)} (seen in ${count} review rounds; fix every instance)`;
    // A literal with a backtick or a line break cannot be written back inside a done rule's backticks: no done rule then.
    const shared = sharedLiteral(fs.map((f) => f.snippet));
    const lit = shared && !/[`\r\n]/.test(shared) ? shared : null;
    out.push({ id, class: cls, count, stories: [...new Set(fs.map((f) => f.story))], kind, rule, row: `- [${kind}] ${id}: ${rule} (draft)`, done_rule: lit ? `absent:${lit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}` : null, accepted: accepted.has(id), rejected: !accepted.has(id) && rejected.has(id) });
  }
  return out.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

/** Ids the owner accepted (`rubric_rule_accepted` events). */
export function acceptedIds(dataDir) {
  return proposalDecisions(dataDir).accepted;
}

/**
 * What the owner decided about each proposal, the last word winning (#35):
 * { accepted, rejected }. An accepted rule that was removed is no longer accepted.
 */
export function proposalDecisions(dataDir) {
  const last = new Map();
  try {
    for (const l of readFileSync(join(dataDir, ".shipyard-events.jsonl"), "utf8").split("\n")) {
      if (!l.includes("rubric_")) continue;
      try {
        const e = JSON.parse(l);
        if (!e.id) continue;
        if (e.type === "rubric_rule_accepted") last.set(String(e.id), "accepted");
        else if (e.type === "rubric_proposal_rejected") last.set(String(e.id), "rejected");
        else if (e.type === "rubric_rule_removed") { if (last.get(String(e.id)) === "accepted") last.delete(String(e.id)); }
      } catch { /* skip a bad line */ }
    }
  } catch { /* no log: none */ }
  const of = (w) => new Set([...last].filter(([, v]) => v === w).map(([k]) => k));
  return { accepted: of("accepted"), rejected: of("rejected") };
}

/**
 * The fix step that holds each finding, with the files it changes: finding id -> { step, touches }.
 * From `patch_step_created` (the last step to name a finding holds it) and the step files.
 */
export function fixesOfFindings(dataDir) {
  const out = new Map();
  const touches = new Map();
  const touchesOf = (step) => {
    if (touches.has(step)) return touches.get(step);
    let t = [];
    try {
      const dir = join(dataDir, "spec", "steps");
      const name = readdirSync(dir).find((n) => n === `${step}.md` || n.startsWith(`${step}-`));
      if (name) t = parseFrontmatterList(readFileSync(join(dir, name), "utf8").slice(0, MAX_FILE), "touches").items.map((x) => String(x).replace(/^["']|["']$/g, "").replace(/#.*$/, "").trim()).filter(Boolean);
    } catch { t = []; }
    touches.set(step, t);
    return t;
  };
  try {
    for (const l of readFileSync(join(dataDir, ".shipyard-events.jsonl"), "utf8").split("\n")) {
      if (!l.includes("patch_step_created") && !l.includes("patch_task_created")) continue;
      try {
        const e = JSON.parse(l);
        const step = String(e.step ?? e.task_id ?? "").trim();
        const ids = Array.isArray(e.finding) ? e.finding : String(e.finding ?? "").split(",");
        if (!step) continue;
        for (const id of ids.map((x) => String(x).trim()).filter(Boolean)) out.set(id, { step, touches: touchesOf(step) });
      } catch { /* skip a bad line */ }
    }
  } catch { /* no log: none */ }
  return out;
}

/** The proposals of a sprint (the current one, or an archived one by id). */
export async function sprintProposals(dataDir, sprint = null) {
  const { readLedger } = await import("./story-review.mjs");
  let ledger = { stories: {} };
  const archived = sprint ? join(dataDir, "sprints", sprint, ".story-reviews.json") : null;
  if (archived && existsSync(archived)) { try { ledger = JSON.parse(readFileSync(archived, "utf8")); } catch { /* none */ } }
  else ledger = readLedger(dataDir);
  const d = proposalDecisions(dataDir);
  return proposeRules({ ledger, accepted: d.accepted, rejected: d.rejected, fixes: fixesOfFindings(dataDir) });
}

/** One line per proposal, for the terminal and the review pack. */
export function proposalLine(p) {
  return `${p.id} (${p.count} review rounds in ${p.stories.join(", ")}; ${p.kind})${p.accepted ? ": accepted" : p.rejected ? ": rejected" : ""}: ${p.row.replace(/^- /, "")}${p.done_rule ? `; done rule \`${p.done_rule}\`` : ""}`;
}

/**
 * The row of an id in the rubric's text, by line: { lines, at, eol }, at -1 when there is none.
 * Line by line, so a row's neighbours and a file's own line ends are never touched (a pattern with
 * a leading \s* ate the line end above the row). A line inside a code fence is an example, not a row.
 */
function findRow(text, id) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const re = new RegExp(`^[ \\t]*-[ \\t]*\\[(?:code|tests|ui)\\][ \\t]*${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \\t]*:`);
  let fenced = false, at = -1;
  lines.forEach((l, i) => {
    if (/^[ \t]*(```|~~~)/.test(l)) { fenced = !fenced; return; }
    if (!fenced && at === -1 && re.test(l)) at = i;
  });
  return { lines, at, eol };
}

/**
 * A second `accept` or `add` for a row that is there (#35). The same row asked for again is
 * no change and exits 0. One that asks for something else (must against draft, another kind,
 * other words) exits 3 and names the verb that changes a row: it used to print "already in" and exit 0.
 */
function alreadyIn(dataDir, id, path, args, { kind, rule } = {}) {
  const row = projectRows(dataDir).find((r) => r.id === id);
  const wants = [];
  if (row) {
    if (args.includes("--must") && row.status !== "verified") wants.push("must");
    if (kind && kind !== row.kind) wants.push(`kind ${kind}`);
    if (rule && String(rule).replace(/\s+/g, " ").trim().toLowerCase() !== row.rule.toLowerCase()) wants.push("other words");
  }
  if (!wants.length) { process.stdout.write(`${id}: already in ${path}\n`); return; }
  process.stderr.write(`${id}: already in ${path} as a ${row.status === "verified" ? "must" : "draft"} ${row.kind} rule, and nothing was changed (asked: ${wants.join(", ")}). Change it with: shipyard-data rubric set ${id} [--must|--draft] [--kind <${KINDS.join("|")}>] [--rule "<text>"] --answer "<the owner's words>"\n`);
  process.exit(3);
}

/**
 * `rubric set <id> [--must|--draft] [--kind <k>] [--rule "<text>"] --answer "<the owner's words>"`:
 * changes a row of `<data>/rubric.md` that is already there. Only with --answer.
 */
function setRow(dataDir, args) {
  const id = positionals(args.slice(1))[0];
  const answer = String(opt(args, "--answer") ?? "").trim();
  const must = args.includes("--must"), draft = args.includes("--draft");
  const kind = opt(args, "--kind"), ruleArg = opt(args, "--rule");
  const usage = `shipyard-data rubric set <id> [--must|--draft] [--kind <${KINDS.join("|")}>] [--rule "<text>"] --answer "<the owner's words>": a row changes only on the owner's recorded word\n`;
  if (!id || !answer || (must && draft) || (!must && !draft && kind === undefined && ruleArg === undefined) || (kind !== undefined && !KINDS.includes(kind))) { process.stderr.write(usage); process.exit(2); }
  const path = join(dataDir, "rubric.md");
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { text = ""; }
  const row = projectRows(dataDir).find((r) => r.id === id);
  const found = findRow(text, id);
  if (!row || found.at === -1) { process.stderr.write(`shipyard-data rubric set: ${id} is not a row of ${path}\n`); process.exit(3); }
  const next = { kind: kind ?? row.kind, rule: ruleArg !== undefined ? String(ruleArg).replace(/\s+/g, " ").trim().replace(/\s*\((?:draft|verified)\)$/i, "") : row.rule, status: must ? "verified" : draft ? "draft" : row.status };
  if (!next.rule) { process.stderr.write(usage); process.exit(2); }
  const line = `- [${next.kind}] ${id}: ${next.rule}${next.status === "draft" ? " (draft)" : ""}`;
  if (next.kind === row.kind && next.rule === row.rule && next.status === row.status) { process.stdout.write(`${id}: no change: ${line}\n`); return; }
  found.lines[found.at] = line;
  atomicWrite(path, found.lines.join(found.eol));
  try { logEvent(dataDir, "rubric_rule_changed", { id, kind: next.kind, status: next.status === "verified" ? "must" : "draft", was: `${row.kind} ${row.status === "verified" ? "must" : "draft"}`, rule: next.rule.slice(0, 300), answer: answer.slice(0, 500) }); } catch { /* best-effort */ }
  process.stdout.write(`${id}: changed in ${path}: ${line}\n`);
}

/** `rubric remove <id> --answer "<the owner's words>"`: takes a row out of `<data>/rubric.md`. Only with --answer. */
function removeRow(dataDir, args) {
  const id = positionals(args.slice(1))[0];
  const answer = String(opt(args, "--answer") ?? "").trim();
  if (!id || !answer) { process.stderr.write("shipyard-data rubric remove <id> --answer \"<the owner's words>\": a row goes only on the owner's recorded word\n"); process.exit(2); }
  const path = join(dataDir, "rubric.md");
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { text = ""; }
  const row = projectRows(dataDir).find((r) => r.id === id);
  const found = findRow(text, id);
  if (!row || found.at === -1) { process.stderr.write(`shipyard-data rubric remove: ${id} is not a row of ${path}\n`); process.exit(3); }
  found.lines.splice(found.at, 1);
  atomicWrite(path, found.lines.join(found.eol));
  try { logEvent(dataDir, "rubric_rule_removed", { id, kind: row.kind, rule: row.rule.slice(0, 300), answer: answer.slice(0, 500) }); } catch { /* best-effort */ }
  const L = [`${id}: removed from ${path}`];
  if (readRubric().some((b) => b.id === id && b.kind === row.kind)) L.push(`${id} is a built-in rule: the plugin's own text applies again`);
  process.stdout.write(L.join("\n") + "\n");
}

/** `rubric reject <id> --answer "<the owner's words>"`: the owner's no to a proposal; the list marks it. */
async function reject(dataDir, args) {
  const id = positionals(args.slice(1))[0];
  const answer = String(opt(args, "--answer") ?? "").trim();
  if (!id || !answer) { process.stderr.write("shipyard-data rubric reject <id> --answer \"<the owner's words>\": a proposal is rejected only on the owner's recorded word\n"); process.exit(2); }
  const p = (await sprintProposals(dataDir, opt(args, "--sprint") ?? null)).find((x) => x.id === id);
  if (!p) { process.stderr.write(`shipyard-data rubric reject: ${id} is not a proposal of this sprint (\`shipyard-data rubric propose\` lists them)\n`); process.exit(3); }
  if (p.accepted) { process.stderr.write(`shipyard-data rubric reject: ${id} was accepted and is a row of rubric.md; take it out with: shipyard-data rubric remove ${id} --answer "<the owner's words>"\n`); process.exit(3); }
  if (p.rejected) { process.stdout.write(`${id}: already rejected\n`); return; }
  logEvent(dataDir, "rubric_proposal_rejected", { id, class: p.class, answer: answer.slice(0, 500) });
  process.stdout.write(`${id}: rejected; the proposal list marks it\n`);
}

/** `rubric done-rule remove "<rule line>" --answer "<the owner's words>"`: takes a line out of `<data>/done.md`. */
function removeDoneRule(dataDir, args) {
  const line = String(positionals(args.slice(2))[0] ?? "").replace(/\s+/g, " ").trim();
  const answer = String(opt(args, "--answer") ?? "").trim();
  if (!line || !answer) { process.stderr.write("shipyard-data rubric done-rule remove \"<rule line, as done.md has it>\" --answer \"<the owner's words>\"\n"); process.exit(2); }
  const dp = join(dataDir, "done.md");
  let dt = "";
  try { dt = readFileSync(dp, "utf8"); } catch { dt = ""; }
  const lines = dt.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === `- ${line}`);
  if (at < 0) { process.stderr.write(`shipyard-data rubric done-rule remove: no such line in ${dp}\n`); process.exit(3); }
  lines.splice(at, 1);
  atomicWrite(dp, lines.join("\n"));
  try { logEvent(dataDir, "done_rule_removed", { rule: line.slice(0, 300), answer: answer.slice(0, 500) }); } catch { /* best-effort */ }
  process.stdout.write(`done rule removed from ${dp}: - ${line}\n`);
}

async function accept(dataDir, args) {
  const id = args[1];
  const answer = opt(args, "--answer");
  if (!id || !answer || !answer.trim()) { process.stderr.write("shipyard-data rubric accept <id> --answer \"<the owner's words>\" [--rule \"<text>\"] [--kind <code|tests|ui>] [--done-rule] [--must]: nothing is added without the owner's recorded word\n"); process.exit(2); }
  const found = (await sprintProposals(dataDir, opt(args, "--sprint") ?? null)).find((x) => x.id === id);
  const asKind = opt(args, "--kind");
  if (asKind !== undefined && !KINDS.includes(asKind)) { process.stderr.write(`shipyard-data rubric accept: --kind ${asKind} is not known; use ${KINDS.join(", ")}\n`); process.exit(2); }
  // The owner may say whose rule it is (#34): the kind decides which builders' brief carries the row.
  const p = found && asKind ? { ...found, kind: asKind } : found;
  if (!p) { process.stderr.write(`shipyard-data rubric accept: ${id} is not a proposal of this sprint (\`shipyard-data rubric propose\` lists them)\n`); process.exit(3); }
  const path = join(dataDir, "rubric.md");
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { text = "# Project rubric\n\nRows the owner accepted. `- [code|tests|ui] <id>: <rule>`, `(draft)` for a warning.\n\n"; }
  if (new RegExp(`^\\s*-\\s*\\[(?:code|tests|ui)\\]\\s*${p.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "m").test(text)) { alreadyIn(dataDir, p.id, path, args, { kind: asKind, rule: opt(args, "--rule") }); return; }
  const rule = (opt(args, "--rule") ?? p.rule).replace(/\s+/g, " ").trim();
  const row = `- [${p.kind}] ${p.id}: ${rule}${args.includes("--must") ? "" : " (draft)"}`;
  atomicWrite(path, `${text.replace(/\s*$/, "\n")}${row}\n`);
  const L = [`${p.id}: added to ${path}: ${row}`];
  const own = projectRows(dataDir).filter((r) => r.kind === p.kind && !readRubric().some((b) => b.id === r.id));
  if (own.length > PROJECT_RULE_CAP) L.push(`note: ${own.length} project rows of kind ${p.kind}, over the cap of ${PROJECT_RULE_CAP}: the last ones are left out of the brief until a row goes`);
  let doneRule = "";
  if (args.includes("--done-rule")) {
    if (!p.done_rule) L.push("no done rule: the findings of this class share no literal that a done rule can hold (a finding gave no snippet, no one line of every snippet holds one, or it has a backtick or a line break)");
    else {
      const dp = join(dataDir, "done.md");
      let dt = "";
      try { dt = readFileSync(dp, "utf8"); } catch { dt = "# Done rules\n\nEach line names a check the CLI runs on a story's own files.\n\n"; }
      doneRule = p.done_rule;
      atomicWrite(dp, `${dt.replace(/\s*$/, "\n")}- ${rule.slice(0, 120)} \`${p.done_rule}\`\n`);
      L.push(`done rule added to ${dp}: \`${p.done_rule}\``);
    }
  }
  try { logEvent(dataDir, "rubric_rule_accepted", { id: p.id, class: p.class, kind: p.kind, answer: answer.trim().slice(0, 500), done_rule: doneRule }); } catch { /* best-effort */ }
  process.stdout.write(L.join("\n") + "\n");
}

function opt(args, name) {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  // The owner's words are never a flag: `--answer --must` is a missing answer, not the answer "--must".
  if (name === "--answer" && String(args[i + 1] ?? "").startsWith("--")) return undefined;
  return args[i + 1];
}
/** The positional words of args (flags and their values left out; `bare` flags take no value). */
function positionals(args, bare = ["--json", "--must", "--draft", "--done-rule", "--write"]) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (bare.includes(args[i])) continue;
    if (String(args[i]).startsWith("--")) { i++; continue; }
    out.push(args[i]);
  }
  return out;
}
const ownSlug = (t) => `own-${String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "")}`;

/**
 * `rubric add --kind <code|tests|ui> --rule "<text>" --answer "<the owner's words>" [--id <id>] [--must]`:
 * a rule of the owner's own, written to `<data>/rubric.md` (a draft unless --must). Only with --answer.
 * With `--id` set to a built-in id (`rb-…`), the row replaces that plugin rule for this project.
 */
function addOwn(dataDir, args) {
  const kind = opt(args, "--kind"), rule = String(opt(args, "--rule") ?? "").replace(/\s+/g, " ").trim(), answer = String(opt(args, "--answer") ?? "").trim();
  if (!KINDS.includes(kind ?? "") || !rule || !answer) { process.stderr.write(`shipyard-data rubric add --kind <${KINDS.join("|")}> --rule "<the rule>" --answer "<the owner's words>" [--id <id>] [--must]: nothing is added without the owner's recorded word. --id <built-in id> (rb-…) replaces that plugin rule for this project\n`); process.exit(2); }
  const id = opt(args, "--id") ?? ownSlug(rule);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) { process.stderr.write(`shipyard-data rubric add: --id ${id}: letters, digits, dot, dash and underscore only\n`); process.exit(2); }
  const path = join(dataDir, "rubric.md");
  let text = "";
  try { text = readFileSync(path, "utf8"); } catch { text = "# Project rubric\n\nRows the owner accepted. `- [code|tests|ui] <id>: <rule>`, `(draft)` for a warning.\n\n"; }
  const same = projectRows(dataDir).find((r) => r.id === id || (r.kind === kind && r.rule.toLowerCase() === rule.toLowerCase()));
  if (same) { alreadyIn(dataDir, same.id, path, args, { kind, rule }); return; }
  const row = `- [${kind}] ${id}: ${rule}${args.includes("--must") ? "" : " (draft)"}`;
  atomicWrite(path, `${text.replace(/\s*$/, "\n")}${row}\n`);
  try { logEvent(dataDir, "rubric_rule_added", { id, kind, rule: rule.slice(0, 300), answer: answer.slice(0, 500) }); } catch { /* best-effort */ }
  const L = [`${id}: added to ${path}: ${row}`];
  const builtIn = readRubric().find((b) => b.id === id);
  if (builtIn?.kind === kind) L.push(`${id} is a built-in rule: this row replaces it for this project (the builders' rubric and the code reviewer read this text)`);
  else if (builtIn) L.push(`note: ${id} is a built-in ${builtIn.kind} rule; a ${kind} row does not replace it (--kind ${builtIn.kind} does)`);
  const own = projectRows(dataDir).filter((r) => r.kind === kind && !readRubric().some((b) => b.id === r.id));
  if (own.length > PROJECT_RULE_CAP) L.push(`note: ${own.length} project rows of kind ${kind}, over the cap of ${PROJECT_RULE_CAP}: the last ones are left out of the brief until a row goes`);
  process.stdout.write(L.join("\n") + "\n");
}

/**
 * `rubric done-rule add "<rule line>" --answer "<the owner's words>"`: one line
 * of `<data>/done.md` (a check in backticks, or none for a rule read by eye).
 * Refused when the done list would not run its check (a pattern it refuses, a
 * check that cannot be read back exactly).
 */
async function addDoneRule(dataDir, args) {
  const line = String(positionals(args.slice(2))[0] ?? "").replace(/\s+/g, " ").trim();
  const answer = String(opt(args, "--answer") ?? "").trim();
  if (!line || !answer) { process.stderr.write("shipyard-data rubric done-rule add \"<rule line, its check in backticks>\" --answer \"<the owner's words>\": nothing is added without the owner's recorded word\n"); process.exit(2); }
  const { parseDoneRules, unsafePattern } = await import("./done-list.mjs");
  const [r] = parseDoneRules(`- ${line}`, "project");
  if (!r) { process.stderr.write("shipyard-data rubric done-rule add: the line holds no rule\n"); process.exit(2); }
  const bad = r.note ?? (r.check?.pattern !== undefined ? unsafePattern(r.check.pattern) : null);
  if (bad) { process.stderr.write(`shipyard-data rubric done-rule add: the done list would not run this check (${bad}); nothing was written\n`); process.exit(3); }
  const dp = join(dataDir, "done.md");
  let dt = "";
  try { dt = readFileSync(dp, "utf8"); } catch { dt = "# Done rules\n\nEach line names a check the CLI runs on a story's own files.\n\n"; }
  if (dt.split(/\r?\n/).some((l) => l.trim() === `- ${line}`)) { process.stdout.write(`already in ${dp}: - ${line}\n`); return; }
  atomicWrite(dp, `${dt.replace(/\s*$/, "\n")}- ${line}\n`);
  try { logEvent(dataDir, "done_rule_added", { rule: line.slice(0, 300), check: r.check?.text ?? "", answer: answer.slice(0, 500) }); } catch { /* best-effort */ }
  process.stdout.write(`done rule added to ${dp}: - ${line}${r.check ? "" : " (no check: read by eye)"}\n`);
}

export async function main(dataDir, args = []) {
  const say = (s) => process.stdout.write(s.endsWith("\n") ? s : `${s}\n`);
  if (args[0] === "ids") { say(RUBRIC_IDS().join("\n")); return; }
  if (args[0] === "propose") {
    const ps = await sprintProposals(dataDir, opt(args, "--sprint") ?? null);
    if (args.includes("--json")) { say(JSON.stringify({ proposals: ps })); return; }
    if (!ps.length) { say(`RUBRIC · no finding class seen in ${PROPOSE_AT} or more review rounds of this sprint`); return; }
    say(`RUBRIC · ${ps.length} proposal${ps.length === 1 ? "" : "s"} (a finding class seen in ${PROPOSE_AT} or more review rounds). Add one only on the owner's word: shipyard-data rubric accept <id> --answer "<their words>" [--done-rule]; their no: shipyard-data rubric reject <id> --answer "<their words>"`);
    for (const p of ps) say(`  ${proposalLine(p)}`);
    return;
  }
  if (args[0] === "accept") { await accept(dataDir, args); return; }
  if (args[0] === "add") { addOwn(dataDir, args); return; }
  if (args[0] === "set") { setRow(dataDir, args); return; }
  if (args[0] === "remove") { removeRow(dataDir, args); return; }
  if (args[0] === "reject") { await reject(dataDir, args); return; }
  if (args[0] === "done-rule") {
    if (args[1] === "remove") { removeDoneRule(dataDir, args); return; }
    if (args[1] !== "add") { process.stderr.write("shipyard-data rubric done-rule add|remove \"<rule line>\" --answer \"<the owner's words>\"\n"); process.exit(2); }
    await addDoneRule(dataDir, args);
    return;
  }
  if (args[0] === "open") {
    const step = positionals(args.slice(1))[0];
    if (!step) { process.stderr.write("shipyard-data rubric open <step> [--json]: name the step\n"); process.exit(2); }
    const r = openItems(dataDir, step);
    if (args.includes("--json")) { say(JSON.stringify({ step, recorded: Boolean(r), open: r?.items ?? [], not_stated: r?.notStated ?? [] })); if (r?.items?.length) process.exit(3); return; }
    if (!r) { say(`RUBRIC · ${step}: no return recorded`); return; }
    for (const w of r.notStated) say(`  ${step} ${w}: not stated (a warning; the review lists it)`);
    if (!r.items.length) { say(`RUBRIC · ${step}: nothing open`); return; }
    say(`RUBRIC · ${step}: ${r.items.length} open — send them back to the same builder as one warm fix`);
    for (const x of r.items) say(`  open  ${x.what === "endings" ? "ending " : x.what === "wiring" ? "wiring " : ""}${x.id}${x.reason ? `: ${x.reason}` : ""}`);
    process.exit(3);
  }
  // #35: `rubric remove <id>` printed the rubric and exited 0, as if it had worked.
  if (args[0] !== undefined && !String(args[0]).startsWith("-")) {
    process.stderr.write(`shipyard-data rubric: ${args[0]} is not a verb. Verbs: ids, propose, accept, reject, add, set, remove, done-rule add, done-rule remove, open. With no verb: rubric [--for <${KINDS.join("|")}>] [--step <id>] [--json] [--write] prints the rules.\n`);
    process.exit(2);
  }
  const kind = opt(args, "--for");
  if (kind !== undefined && !KINDS.includes(kind)) { process.stderr.write(`shipyard-data rubric: --for ${kind} is not known; use code, tests or ui\n`); process.exit(2); }
  const step = opt(args, "--step") ?? null;
  const r = rubricFor({ kind: kind ?? null, step, dataDir });
  if (args.includes("--json")) { say(JSON.stringify(r)); return; }
  const text = renderRubric(r);
  if (args.includes("--write")) {
    const dir = join(dataDir, "sprints", "current", "rubric");
    mkdirSync(dir, { recursive: true });
    const p = join(dir, `${step ?? r.kind}.md`);
    writeFileSync(p, text);
    say(p);
    return;
  }
  say(text);
}
