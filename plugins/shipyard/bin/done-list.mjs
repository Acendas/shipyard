/**
 * The mechanical done list (after 4.1.1): `shipyard-data story-review done-list <story>`.
 *
 * Why: on a real sprint six late review fixes were checklist items no reader
 * caught though the rule was in the brief (a required preview missing,
 * comments citing the wrong id form, a promised spec note never written). A
 * reviewer told "read the rules" does not walk a checklist; a machine does.
 *
 * Rules come from the story's `## Definition of Done` lines, `<data>/done.md`
 * and the file `execution.done_rules` names (relative to the project). A line
 * names its check in backticks:
 *   `exists:<glob>`             a file matching it exists or is changed
 *   `absent:<regex>`            no added line of the story's files matches
 *   `present:<regex> in <glob>` some file matching the glob holds a matching line
 *   `decided:<id>`              a decision with this id (a plan table row or an
 *                               `execute_decision` event of the sprint) has a
 *                               change: a commit message or an added line names it
 * A line with no check is "by eye", listed for the reviewer, never guessed.
 * `(tidy)` in a line makes its failure a tidy finding; else it is a defect.
 *
 * Bounded in time and size, and never a hang (the review of round B ran one
 * 200-character line for 35 s through a pattern the old guard let in):
 *  - refused before anything runs, listed as invalid: a repeated group, a back
 *    reference, two quantified atoms side by side (`a*a*`, `.{0,9}.{0,9}`),
 *    a pattern over 200 characters;
 *  - every pattern (globs included) runs in node:vm with a time budget per
 *    rule (RULE_MS) and for each list (TOTAL_MS): the owner's rules
 *    (`done.md`, `execution.done_rules`) run first with a budget of their own,
 *    so a story's slow lines never spend it (fixE). Past it a story rule is
 *    `invalid: too slow`; an owner rule that cannot run is never dropped: it
 *    is "by eye" with why, for the reviewer and the pack;
 *  - lines are cut at 1,000 characters, at most 20,000 added lines, 200 files
 *    of 256 KB each. When a limit cut the input and nothing was found, the
 *    rule is "by eye: too large to check", never a pass or a fail.
 * A check whose literal holds a backtick cannot be read back exactly, so its
 * line is by eye. Never refuses a record.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import vm from "node:vm";
import { readDoneRules } from "./config-read.mjs";
import { readEvents } from "./terminal-gate.mjs";
import { inSprintWindow } from "./vocab.mjs";

export const KINDS = Object.freeze(["exists", "absent", "present", "decided"]);
const MAX_PATTERN = 200;
const MAX_LINE = 1000;
const MAX_LINES = 20000;
const MAX_FILES = 200;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_RULES = 100;
/** Time budget of one rule's matching, and of the whole list, in milliseconds. */
export const RULE_MS = 1000;
export const TOTAL_MS = 5000;
const TOO_LARGE = "too large to check";

const TOKEN = /`(exists|absent|present|decided):([^`]+)`/;
const DOD_HEAD = /^#{2,4}\s*Definition of Done\b/i;

/** The rules of a text: the Definition of Done section of a story, or every bullet of a rules file. */
export function parseDoneRules(text, source) {
  const lines = String(text ?? "").split(/\r?\n/);
  let body = lines;
  if (source === "story") {
    const at = lines.findIndex((l) => DOD_HEAD.test(l));
    if (at === -1) return [];
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((l) => /^#{1,4}\s/.test(l));
    body = end === -1 ? rest : rest.slice(0, end);
  }
  const out = [];
  for (const l of body) {
    const m = /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.*\S)\s*$/.exec(l);
    if (!m) continue;
    let t = m[1];
    const tok = TOKEN.exec(t);
    let check = null;
    let note = "";
    // A literal with a backtick ends the token early (`absent:x = `${a}` reads as "x ="): never run a cut-short check.
    if (tok && (t.slice(tok.index + tok[0].length).match(/`/g) ?? []).length % 2 === 1) {
      t = t.replace(/`/g, "").replace(/\s+/g, " ").trim();
      note = "its check holds a backtick, so it cannot be read exactly";
    } else if (tok) {
      t = (t.slice(0, tok.index) + t.slice(tok.index + tok[0].length)).trim();
      const arg = tok[2].trim();
      if (tok[1] === "present") {
        const i = arg.lastIndexOf(" in ");
        check = i === -1 ? { kind: "present", pattern: arg, glob: "**" } : { kind: "present", pattern: arg.slice(0, i).trim(), glob: arg.slice(i + 4).trim() };
      } else if (tok[1] === "absent") check = { kind: "absent", pattern: arg };
      else if (tok[1] === "exists") check = { kind: "exists", glob: arg };
      else check = { kind: "decided", id: arg };
      check.text = `${tok[1]}:${arg}`;
    }
    const tidy = /\(tidy\)/i.test(t);
    t = t.replace(/\(tidy\)/gi, "").replace(/\s+/g, " ").trim();
    out.push({ text: t, source, check, class: tidy ? "tidy" : "defect", ...(note ? { note } : {}) });
    if (out.length >= MAX_RULES) break;
  }
  return out;
}

/**
 * Why a pattern cannot be run safely, or null. A repeated group, a back
 * reference, two quantified atoms side by side or a long pattern is refused.
 * The time budget in runDoneList catches what this reading cannot see.
 */
export function unsafePattern(p) {
  const s = String(p ?? "");
  if (!s) return "empty pattern";
  if (s.length > MAX_PATTERN) return `longer than ${MAX_PATTERN} characters`;
  if (/\\[1-9]|\\k</.test(s)) return "a back reference";
  // Walk the atoms: an atom is an escape, a class, a group's end or one character. Two repeated
  // atoms that can match the same character, side by side, are refused. "Side by side" sees through
  // an optional atom (`a*b?a*`), into a group and across its alternatives (`x*(y|x*)z`) (fixE).
  let prev = []; // the repeated atoms the next atom is next to
  const groups = []; // [{ start: prev at the group's start, ends: repeated atoms that ended an alternative }]
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(") {
      groups.push({ start: prev, ends: [] });
      const pre = /^\?(?::|=|!|<=|<!|<[A-Za-z_][A-Za-z0-9_]*>)/.exec(s.slice(i + 1));
      if (pre) i += pre[0].length;
      continue;
    }
    if (c === "|") {
      const g = groups[groups.length - 1];
      if (g) { g.ends.push(...prev); prev = g.start; } else prev = [];
      continue;
    }
    let end = i;
    if (c === "\\") end = i + 1;
    else if (c === "[") { end = i + 1; if (s[end] === "^") end++; if (s[end] === "]") end++; while (end < s.length && s[end] !== "]") { if (s[end] === "\\") end++; end++; } }
    else if (c === "^" || c === "$") { prev = []; continue; }
    const q = quantifierAt(s, end + 1);
    if (c === ")" && /[*+{]/.test(s[end + 1] ?? "")) return "a repeated group (it can take exponential time)";
    if (c === ")") {
      const g = groups.pop();
      const ends = [...(g?.ends ?? []), ...prev];
      prev = q?.optional ? [...ends, ...(g?.start ?? [])] : ends;
    } else if (q?.many) {
      const atom = atomSet(s.slice(i, end + 1));
      if (prev.some((x) => overlaps(x, atom))) return "two quantified atoms side by side (it can take polynomial time)";
      prev = [atom];
    } else if (!q?.optional) prev = [];
    i = q ? q.end : end;
  }
  try { new RegExp(s); } catch (e) { return `not a valid pattern (${e.message})`; }
  return null;
}

/** The characters two atoms are compared on: ASCII, Latin and a few others (a class past them counts as "any"). */
const SAMPLE = Array.from({ length: 0x250 }, (_, i) => String.fromCharCode(i)).concat(["\u2028", "\u3000", "\uff10", "\u0660", "\u4e00"]);

/** What one atom can match: a test over SAMPLE, or "any" when it cannot be read that way. */
function atomSet(t) {
  if (t === "." || /^\\[pPuxck]/.test(t)) return "any";
  let re;
  try { re = new RegExp(`^(?:${t})$`); } catch { return "any"; }
  return { re };
}

/** Can two atoms match the same character? Unsure is yes. */
function overlaps(a, b) {
  if (a === "any" || b === "any") return true;
  return SAMPLE.some((ch) => a.re.test(ch) && b.re.test(ch));
}

/** The quantifier at `i`: { many (more than one repeat allowed), end (its last index) }, or null. */
function quantifierAt(s, i) {
  const c = s[i];
  let end = i, many;
  let optional = false;
  if (c === "*" || c === "+") many = true;
  // An optional atom is see-through: `a*b?a*` puts two repeats side by side when b is absent (fixE).
  else if (c === "?") { many = false; optional = true; }
  else if (c === "{") {
    const m = /^\{(\d*)(,?)(\d*)\}/.exec(s.slice(i, i + 24));
    if (!m) return null;
    end = i + m[0].length - 1;
    // only a range gives the engine a choice to backtrack over: `{3}` is exact
    many = m[2] === "," && (m[3] === "" || Number(m[3]) > Number(m[1] || 0));
  } else return null;
  if (s[end + 1] === "?" || s[end + 1] === "+") end++;
  return { many, optional, end };
}

/**
 * Indexes of `items` (or of `alt`, the same items spelt another way) that
 * `re` matches, at most `cap`, run in node:vm with a time budget:
 * { hits } or { slow: true }. A pattern cannot hang the caller.
 */
export function timedMatch(re, items, ms, { alt = null, cap = 1000 } = {}) {
  const code = "(() => { const out = []; for (let i = 0; i < items.length; i++) { if (re.test(items[i]) || (alt && alt[i] !== items[i] && re.test(alt[i]))) { out.push(i); if (out.length >= cap) break; } } return out; })()";
  try {
    return { hits: Array.from(vm.runInNewContext(code, { re, items, alt, cap }, { timeout: Math.max(1, Math.floor(ms)) })) };
  } catch (e) {
    if (e?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return { slow: true };
    throw e;
  }
}

/** A glob as an anchored pattern: `**` crosses folders, `*` and `?` do not. */
export function globRe(g) {
  let out = "";
  const s = String(g ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "*" && s[i + 1] === "*") { i++; if (s[i + 1] === "/") { i++; out += "(?:.*/)?"; } else out += ".*"; continue; }
    if (c === "*") { out += "[^/]*"; continue; }
    if (c === "?") { out += "[^/]"; continue; }
    out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

function git(repo, args, max = 8 * 1024 * 1024) {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", timeout: 15000, maxBuffer: max });
  return r.status === 0 ? r.stdout : null;
}

/** Added lines of `files` in base..head: { rows: [{file, line, text}], cut } (cut: a limit left part out), or null. */
function addedLines(repo, base, head, files) {
  if (!files.length) return { rows: [], cut: false };
  let cut = files.length > MAX_FILES;
  const out = git(repo, ["diff", "-U0", "--no-color", "--no-ext-diff", `${base}..${head}`, "--", ...files.slice(0, MAX_FILES)]);
  if (out === null) return null;
  const rows = [];
  let file = null, n = 0;
  for (const l of out.split("\n")) {
    let m;
    if ((m = /^\+\+\+ (?:b\/)?(.*)$/.exec(l))) { file = m[1] === "/dev/null" ? null : m[1]; continue; }
    if ((m = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l))) { n = Number(m[1]); continue; }
    if (file && l.startsWith("+")) {
      if (l.length - 1 > MAX_LINE) cut = true;
      rows.push({ file, line: n, text: l.slice(1, MAX_LINE + 1) }); n++;
      if (rows.length >= MAX_LINES) { cut = true; break; }
    }
  }
  return { rows, cut };
}

/** Rules for a story: the owner's first (`<data>/done.md`, then the file `execution.done_rules` names), then the story's own lines. */
export function doneRules(dataDir, storyText, projectRoot = null) {
  const rules = [];
  try { rules.push(...parseDoneRules(readFileSync(join(dataDir, "done.md"), "utf8").slice(0, MAX_FILE_BYTES), "project")); } catch { /* none */ }
  let p = null;
  try { p = readDoneRules(dataDir); } catch { p = null; }
  if (p) {
    const path = isAbsolute(p) ? p : join(projectRoot ?? dataDir, String(p).trim());
    try { rules.push(...parseDoneRules(readFileSync(path, "utf8").slice(0, MAX_FILE_BYTES), "config")); } catch { /* unreadable: no rules */ }
  }
  rules.push(...parseDoneRules(storyText, "story"));
  return rules.slice(0, MAX_RULES);
}

/** The owner's rules: written in the data folder or the file the owner's config names. */
const ownerRule = (r) => r.source === "project" || r.source === "config";

/**
 * Run each rule. `files` are the story's own files (repository paths),
 * `prefix` the project's folder inside the repository (globs are written from
 * there). Returns [{text, source, check, class, state, detail}]: state is
 * pass, fail, by eye or invalid. Never throws for a rule.
 */
export function runDoneList({ dataDir, repo, base, head, files = [], rules, sprintId = null, prefix = "", sprintText = "" }) {
  const strip = (f) => (prefix && f.startsWith(`${prefix}/`) ? f.slice(prefix.length + 1) : f);
  let added, tree, log;
  const getAdded = () => (added === undefined ? (added = repo && base ? addedLines(repo, base, head, files) : null) : added);
  // null: git could not list the tree (a bad head, or more than the buffer): never read as "no file".
  const getTree = () => {
    if (tree !== undefined) return tree;
    if (!repo) return (tree = { names: [], cut: false });
    const raw = git(repo, ["ls-tree", "-r", "--name-only", head]);
    if (raw === null) return (tree = null);
    const names = raw.split("\n").filter(Boolean);
    return (tree = { names: names.slice(0, 50000), cut: names.length > 50000 });
  };
  const getLog = () => (log === undefined ? (log = repo && base ? (git(repo, ["log", "--format=%B", `${base}..${head}`], 1024 * 1024) ?? "") : "") : log);
  // Each list has its own budget: the owner's rules run first, and a story's slow lines never spend theirs.
  const spent = { owner: 0, story: 0 };
  let list = "owner", started = Date.now();
  const budget = () => Math.min(RULE_MS, TOTAL_MS - spent[list] - (Date.now() - started));
  const out = [];
  // An owner rule that cannot run is never dropped and never a silent "invalid": the reviewer checks it by eye.
  const shown = (x) => (x.state === "invalid" && ownerRule(x) ? { ...x, state: "by eye", detail: `could not run (${x.detail}): check it by eye` } : x);
  const ordered = [...rules.filter(ownerRule), ...rules.filter((r) => !ownerRule(r))];
  for (const r of ordered) {
    const want = ownerRule(r) ? "owner" : "story";
    if (want !== list) { spent[list] += Date.now() - started; list = want; started = Date.now(); }
    const row = { text: r.text, source: r.source, check: r.check?.text ?? null, class: r.class };
    const c = r.check;
    try {
      if (!c) { out.push({ ...row, state: "by eye", detail: r.note ?? "" }); continue; }
      const bad = c.pattern !== undefined ? unsafePattern(c.pattern) : null;
      if (bad) { out.push({ ...row, state: "invalid", detail: bad }); continue; }
      if (budget() <= 0) { out.push({ ...row, state: "invalid", detail: "too slow: the done list's time budget was spent by earlier rules" }); continue; }
      const slow = { ...row, state: "invalid", detail: "too slow: the pattern ran past its time budget" };
      if (c.kind === "exists") {
        const re = globRe(c.glob);
        let m = timedMatch(re, files, budget(), { alt: files.map(strip), cap: 1 });
        if (m.slow) { out.push(slow); continue; }
        if (m.hits.length) { out.push({ ...row, state: "pass", detail: files[m.hits[0]] }); continue; }
        const t = getTree();
        if (t === null) { out.push({ ...row, state: "by eye", detail: "the repository's file list cannot be read at the story's head" }); continue; }
        m = timedMatch(re, t.names, budget(), { alt: t.names.map(strip), cap: 1 });
        if (m.slow) { out.push(slow); continue; }
        if (m.hits.length) out.push({ ...row, state: "pass", detail: t.names[m.hits[0]] });
        else out.push(t.cut ? { ...row, state: "by eye", detail: `${TOO_LARGE}: more than 50,000 files` } : { ...row, state: "fail", detail: `no file matches ${c.glob}` });
      } else if (c.kind === "absent") {
        const a = getAdded();
        if (a === null) { out.push({ ...row, state: "by eye", detail: "the story's diff cannot be read" }); continue; }
        const m = timedMatch(new RegExp(c.pattern), a.rows.map((x) => x.text), budget());
        if (m.slow) { out.push(slow); continue; }
        const hits = m.hits.map((i) => a.rows[i]);
        if (!hits.length && a.cut) { out.push({ ...row, state: "by eye", detail: `${TOO_LARGE}: the story's diff is past the limits (${MAX_FILES} files, ${MAX_LINES} lines, ${MAX_LINE} characters a line)` }); continue; }
        out.push({ ...row, state: hits.length ? "fail" : "pass", detail: hits.slice(0, 5).map((x) => `${x.file}:${x.line}`).join(", ") + (hits.length > 5 ? ` and ${hits.length - 5} more` : ""), at: hits[0] ? { file: hits[0].file, line: hits[0].line } : null });
      } else if (c.kind === "present") {
        const t = getTree();
        if (t === null) { out.push({ ...row, state: "by eye", detail: "the repository's file list cannot be read at the story's head" }); continue; }
        const gm = timedMatch(globRe(c.glob), t.names, budget(), { alt: t.names.map(strip), cap: MAX_FILES + 1 });
        if (gm.slow) { out.push(slow); continue; }
        let cut = t.cut || gm.hits.length > MAX_FILES;
        const cand = gm.hits.slice(0, MAX_FILES).map((i) => t.names[i]);
        // Read the lines first, then match once under the budget.
        const lines = [], owner = [];
        for (const f of cand) {
          const text = git(repo, ["show", `${head}:${f}`], MAX_FILE_BYTES);
          if (text === null) { cut = true; continue; }
          for (const l of text.split("\n")) { if (l.length > MAX_LINE) cut = true; lines.push(l.slice(0, MAX_LINE)); owner.push(f); }
        }
        const m = timedMatch(new RegExp(c.pattern), lines, budget(), { cap: 1 });
        if (m.slow) { out.push(slow); continue; }
        if (m.hits.length) out.push({ ...row, state: "pass", detail: owner[m.hits[0]] });
        else if (cut) out.push({ ...row, state: "by eye", detail: `${TOO_LARGE}: a file of ${c.glob} is past the limits (${MAX_FILES} files of ${MAX_FILE_BYTES / 1024} KB, ${MAX_LINE} characters a line)` });
        else out.push({ ...row, state: "fail", detail: cand.length ? `no line matches in ${cand.length} file${cand.length === 1 ? "" : "s"} of ${c.glob}` : `no file matches ${c.glob}` });
      } else {
        const id = c.id;
        const word = new RegExp(`(^|[^A-Za-z0-9_-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9_-]|$)`);
        const inPlan = String(sprintText).split(/\r?\n/).some((l) => l.trim().startsWith("|") && word.test(l));
        let inEvents = false;
        if (!inPlan) {
          let evs = [];
          try { evs = readEvents(dataDir, 20000); } catch { evs = []; }
          inEvents = evs.some((e) => e.type === "execute_decision" && (!sprintId || inSprintWindow(e, sprintId)) && word.test(`${e.subject ?? ""} ${e.decision ?? ""} ${e.rationale ?? ""}`));
        }
        if (!inPlan && !inEvents) { out.push({ ...row, state: "by eye", detail: `no decision ${id} on record (plan table or execute_decision)` }); continue; }
        const lines = getAdded()?.rows ?? [];
        const changed = word.test(getLog()) || lines.some((x) => word.test(x.text));
        out.push({ ...row, state: changed ? "pass" : "fail", detail: changed ? "" : `decision ${id} is on record and no commit or added line of the story names it` });
      }
    } catch (e) { out.push({ ...row, state: "invalid", detail: String(e?.message ?? e).slice(0, 200) }); }
  }
  return out.map(shown);
}

/** Counts of a run: { checked, pass, fail, by_eye, invalid }. */
export function doneCounts(rows) {
  const n = (s) => rows.filter((r) => r.state === s).length;
  return { checked: n("pass") + n("fail"), pass: n("pass"), fail: n("fail"), by_eye: n("by eye"), invalid: n("invalid") };
}

/** One line for the pack: "done list: 3 of 4 checked rules failed (…); 1 by eye". */
export function doneLine(done) {
  if (!done || !done.rules?.length) return "";
  const c = doneCounts(done.rules);
  const failed = done.rules.filter((r) => r.state === "fail").map((r) => r.text);
  const parts = [`done list: ${c.fail} of ${c.checked} checked rule${c.checked === 1 ? "" : "s"} failed${failed.length ? ` (${failed.join("; ").slice(0, 300)})` : ""}`];
  if (c.by_eye) parts.push(`${c.by_eye} by eye`);
  const unrun = done.rules.filter((r) => r.state === "by eye" && /^could not run/.test(r.detail ?? "")).map((r) => r.text);
  if (unrun.length) parts.push(`the owner's rule${unrun.length === 1 ? "" : "s"} that could not run, checked by eye: ${unrun.join("; ").slice(0, 300)}`);
  if (c.invalid) parts.push(`${c.invalid} rule${c.invalid === 1 ? "" : "s"} could not run`);
  return parts.join("; ");
}
