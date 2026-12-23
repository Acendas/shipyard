/**
 * Review rounds (after 4.1.1): what a reviewer read, and how one round
 * relates to the one before it. Pure helpers plus the git reads they need;
 * `story-review` is the only writer.
 *
 * Why: in a real five-story sprint 24 review fixes were lines the first round
 * had in its diff and did not report, and 19 were written by fix code and
 * found only when the next round re-read the whole story. Nothing said what a
 * reviewer had opened, rounds overwrote each other, and a later round was told
 * nothing about the earlier one. Now:
 *  - each reviewer returns `READ:` and `NOT_READ:` lines (capture: a return
 *    without them is recorded as `coverage: unknown`, never refused);
 *  - a round's sweep list is the story's own files (round 1) or the fix diff
 *    plus what earlier rounds did not read (later rounds);
 *  - a later round's finding is `missed_earlier` when an earlier round READ
 *    its file and the fix diff did not touch its line, and `in_fix` when the
 *    fix diff changed that line. The CLI decides both from git, never the
 *    reviewer.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readBlockScalar } from "./config-read.mjs";
import { parseFrontmatter } from "./terminal-gate.mjs";

/** One spelling for a path a reviewer or git wrote: forward slashes, no leading `./`. */
export function normPath(p) {
  return String(p ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^["'`]|["'`]$/g, "");
}

const isAbs = (p) => p.startsWith("/") || /^[A-Za-z]:\//.test(p);

/**
 * A path as the repository spells it. `ctx.root` is the repository's folder:
 * an absolute path under it loses that part, an absolute path outside it is
 * kept as it is (it matches nothing git prints).
 */
export function repoPath(p, ctx = {}) {
  const x = normPath(p);
  if (!isAbs(x)) return x;
  // One repository can have two spellings (macOS: /var/… and /private/var/…): try each.
  for (const r of [ctx.root, ...(ctx.roots ?? [])]) {
    const root = normPath(r ?? "").replace(/\/+$/, "");
    if (!root) continue;
    const head = `${root}/`;
    const starts = /^[A-Za-z]:\//.test(root) ? x.toLowerCase().startsWith(head.toLowerCase()) : x.startsWith(head);
    if (starts) return x.slice(head.length);
  }
  return x;
}

/**
 * Same file? Git prints paths from the repository root; a reviewer may write
 * a path from the project folder below it (`ctx.prefix`, e.g. "app") or an
 * absolute one under `ctx.root`. Never by a shared tail: `src/a/util.ts` and
 * `src/b/util.ts` are two files.
 */
export function samePath(a, b, ctx = {}) {
  const x = repoPath(a, ctx), y = repoPath(b, ctx);
  if (!x || !y) return false;
  if (x === y) return true;
  const pre = normPath(ctx.prefix ?? "").replace(/\/+$/, "");
  if (!pre) return false;
  return (!isAbs(x) && `${pre}/${x}` === y) || (!isAbs(y) && `${pre}/${y}` === x);
}

/**
 * The repository folder and the project's place in it, for samePath. Read
 * from the data folder's `.project-root` (a project may sit below the
 * repository's root); {} when it cannot be read (then
 * only equal repository paths match).
 */
export function pathContext(dataDir) {
  let projectRoot = null;
  try { projectRoot = readFileSync(join(dataDir, ".project-root"), "utf8").trim(); } catch { return {}; }
  if (!projectRoot) return {};
  const top = git(projectRoot, ["rev-parse", "--show-toplevel"]);
  if (top === null) return {};
  const root = normPath(top.trim()).replace(/\/+$/, "");
  const here = git(projectRoot, ["rev-parse", "--show-prefix"]);
  const prefix = here === null ? "" : normPath(here.trim()).replace(/\/+$/, "");
  // The repository as the data folder spells it (the breadcrumb, minus the project's own folder).
  const crumb = normPath(projectRoot).replace(/\/+$/, "");
  const alias = prefix && crumb.endsWith(`/${prefix}`) ? crumb.slice(0, -prefix.length - 1) : prefix ? null : crumb;
  return { root, prefix, roots: alias && alias !== root ? [alias] : [] };
}

const NONE = /^(?:none|-|n\/a)$/i;

/**
 * A reviewer return: { hasRead, read, notRead: [{file, reason}], findings: [{file, line, summary}],
 * perspective, claimed, says_findings, notReproduced }.
 * `READ:` lines hold comma-separated paths (repeatable); each `NOT_READ:` line is `<path> (<reason>)`.
 * A finding is a block that starts with `[...]` and carries `file: <path>:<line>`; a `[MET]` block
 * is a criterion that holds, never a finding. `PERSPECTIVE:` is read anywhere, in any case.
 * `claimed` is the return's own `FINDINGS: <n>` (null when it gives none); `says_findings` is true
 * when it says it has some (`STATUS: FINDINGS|GAPS` or a count above 0), so the caller can tell a
 * return whose findings did not parse from a clean one. `NOT_REPRODUCED: <id>[, <id>]` names
 * findings of an earlier round the reviewer could not reproduce.
 */
export function parseReturn(text) {
  const t = String(text ?? "").trim();
  if (t.startsWith("{")) { try { return withPerspective(fromJson(JSON.parse(t))); } catch { /* not JSON: read it as text */ } }
  const out = { hasRead: false, read: [], notRead: [], findings: [], perspective: null, claimed: null, says_findings: false, notReproduced: [] };
  let cur = null;
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^\s*PERSPECTIVE:\s*([A-Za-z-]+)/i))) { out.perspective = m[1].toLowerCase(); continue; }
    if ((m = line.match(/^\s*STATUS:\s*([A-Za-z_]+)/))) { if (/^(?:FINDINGS|GAPS)$/i.test(m[1])) out.says_findings = true; continue; }
    if (!cur && (m = line.match(/^\s*(FINDINGS|GAP_COUNT):\s*(\d+)\s*$/))) { out.claimed = Number(m[2]); if (m[1] === "GAP_COUNT") out.gap = true; if (out.claimed > 0) out.says_findings = true; continue; }
    if ((m = line.match(/^\s*NOT_REPRODUCED:\s*(.*)$/i))) {
      for (const id of m[1].split(",").map((x) => x.trim()).filter((x) => x && !NONE.test(x))) if (!out.notReproduced.includes(id)) out.notReproduced.push(id);
      continue;
    }
    if ((m = line.match(/^\s*READ:\s*(.*)$/))) {
      out.hasRead = true;
      for (const p of m[1].split(",").map(normPath).filter(Boolean)) if (!NONE.test(p) && !out.read.includes(p)) out.read.push(p);
      continue;
    }
    if ((m = line.match(/^\s*NOT_READ:\s*(.*)$/))) {
      out.hasRead = true;
      const v = m[1].trim();
      if (!v || NONE.test(v)) continue;
      const r = v.match(/^(.*?)\s*\((.*)\)\s*$/);
      out.notRead.push({ file: normPath(r ? r[1] : v), reason: r ? r[2].trim() || "none given" : "none given" });
      continue;
    }
    if ((m = line.match(/^\s*((?:\[[^\]]*\])+)\s*(.*)$/)) && /^\s*\[[^\]]+\]/.test(line)) {
      const tags = m[1].slice(1, -1).split("][");
      cur = { file: null, line: null, summary: m[2].trim(), concern: concernOf(tags), kind: null, class: null };
      // A criterion that holds is reported for the record, not as something to fix: its lines are read and dropped.
      if (cur.concern !== "MET") out.findings.push(cur);
      continue;
    }
    // What the reviewer wrote under the finding, kept short: the criterion class reads it for words that say a test proves nothing.
    if (cur && (m = line.match(/^\s+(?:reason|fix|evidence|recommended_action):\s*(.+)$/i))) { cur.detail = `${cur.detail ?? ""} ${m[1]}`.trim().slice(0, 600); continue; }
    if (cur && (m = line.match(/^\s+(kind|class|snippet|item):\s*(.+)$/i))) {
      const k = m[1].toLowerCase();
      if (k === "kind") cur.kind = kindWord(m[2]); else if (k === "class") cur.class = classSlug(m[2]); else if (k === "item") cur.item = (m[2].match(/\d+/) ?? [null])[0]; else cur.snippet = m[2].trim().slice(0, 200);
      continue;
    }
    if (cur && (m = line.match(/^\s+file:\s*(.+)$/))) {
      const v = m[1].trim();
      const fl = v.match(/^(.+?):(\d+)(?:[-:]\d+)?(?:\s.*)?$/);
      if (fl) { cur.file = normPath(fl[1]); cur.line = Number(fl[2]); }
      else if (!/^(?:no |none|n\/a)/i.test(v)) cur.file = normPath(v.split(/\s/)[0]);
    }
  }
  return withPerspective(out);
}

/** Each finding carries its return's perspective (the tester's findings are defects). */
function withPerspective(out) {
  for (const f of out.findings) f.perspective = out.perspective ?? null;
  return out;
}

const SPEC_TAGS = ["MET", "PARTIAL", "MISSING", "OVER-BUILT"];
/** The concern of a finding header's tags: `[bugs][confidence:90]` → bugs; `[P001][MISSING]` → MISSING. */
function concernOf(tags) {
  const t = tags.map((x) => x.trim()).filter(Boolean);
  return t.find((x) => SPEC_TAGS.includes(x.toUpperCase()))?.toUpperCase()
    ?? t.find((x) => !/^confidence:/i.test(x) && !/^[A-Z]+-?\d+[a-z]?$/.test(x)) ?? null;
}
/** A stated kind: "defect", "tidy", "criterion" (also written "test-gap") or "choice"; anything else is null (read as defect). */
function kindWord(v) {
  const w = String(v ?? "").trim().toLowerCase().replace(/[^a-z]/g, "");
  if (w === "criterion" || w === "testgap" || w === "missingcriterion") return "criterion";
  if (w === "choice" || w === "ownerchoice" || w === "opendecision") return "choice";
  return w === "tidy" || w === "defect" ? w : null;
}
/** A finding class slug: lower case, words joined by "-", 2 to 40 characters; else null. */
export function classSlug(v) {
  const s = String(v ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return s.length >= 2 ? s : null;
}

/**
 * The allow-list for tidy (after the review of round B): structure, placement,
 * names, comments and wording. Everything else is a defect: every spec tag,
 * every gap class, tests, ui, accessibility, a misspelt or unknown concern, a
 * finding with no concern. Singular and plural spellings both.
 */
const TIDY_CONCERNS = new Set(["pattern", "patterns", "structure", "naming", "names", "name", "comment", "comments", "doc", "docs", "wording"]);
/** The tester's checklist items that are about shape, not proof: 4 (one scenario, one test) and 5 (outline rows are data). */
const TIDY_TESTER_ITEMS = new Set(["4", "5"]);
/** Rule ids of a test that proves nothing, and of behaviour a person meets: never tidy. */
const DEFECT_RULES = /\brb-(?:tests-then-asserted|tests-given-staged|tests-real-wiring|tests-no-restating|ui-states|ui-accessible-name)\b/;

/**
 * A test that cannot fail proves nothing: a defect whatever kind was stated.
 * Read from the finding's words and its class slug (a reviewer that tagged it
 * `kind: tidy` and wrote "this test can never fail" still gets a defect).
 * Plain alternatives, no nested repetition.
 */
const TEST_CANNOT_FAIL = /\b(?:can ?not|can't|could not|would not|will not|never|does not|doesn't) (?:ever )?fail\b|\balways (?:passes|pass|green|true)\b|\basserts? nothing\b|\bno assertions?\b|\bchecks? nothing\b|\bvacuous\b|\bmutation survivor\b|\bmutant survived\b|\btautolog/i;
const TEST_CANNOT_FAIL_CLASS = /(?:^|-)(?:vacuous|tautolog\w*|always-pass\w*|cannot-fail|never-fails?|no-assert\w*|asserts-nothing|survivor|mutation)(?:-|$)/;

/** The only concerns a criterion can have: a test finding, a PARTIAL criterion, a gap sent to a step. An allow-list, like tidy's. */
const CRITERION_CONCERNS = new Set(["tests", "test", "partial", "patch-task"]);
/** Words that say a test proves nothing or the product lacks something: never a criterion, whatever kind was written. */
const NOT_PROVEN = /\b(?:not|never) asserted\b|\bno assertion\b|\basserts? (?:only )?on (?:a |the |its |its own )?(?:stub|mock|fake|fixture)\b|\bnot implemented\b|\bno implementation\b|\bnot proven\b|\bstaged falsely\b/i;

/**
 * A criterion the story does not have (after 4.1.2, the owner's rule: a review that asks for more
 * tests on code that is right is asking the discussion's question too late). The delivered code does
 * what the story says, its criteria have their tests, and the finding wants one more case proven.
 * That is a criterion to write in a discussion, where tests are the acceptance criteria. It gets no
 * fix step and no further round.
 *
 * Only on the reviewer's explicit `kind: criterion`, never read from its prose (an independent review
 * turned "the parser code is correct but the caller drops the error" into a criterion that way), and
 * only on the allow-list: concern `tests`, `PARTIAL` or `patch-task`. Never the tester's finding
 * (every tester item is about proof or shape), never a rule id of a test that proves nothing, never
 * words that say a test cannot fail, is not asserted, or the behaviour is not implemented, never a
 * failed done rule or a mutation survivor. Unstated, unknown or unclear is `defect`, the safe side.
 */
export function isCriterionFinding(f, { perspective = null } = {}) {
  if (!f || f.kind !== "criterion") return false;
  if (f.source === "done-rule" || f.mutant) return false;
  if ((perspective ?? f.perspective) === "tester" || (f.item !== undefined && f.item !== null)) return false;
  if (!CRITERION_CONCERNS.has(String(f.concern ?? "").trim().toLowerCase())) return false;
  const words = `${f.summary ?? ""} ${f.detail ?? ""}`;
  if (DEFECT_RULES.test(words) || TEST_CANNOT_FAIL.test(words) || NOT_PROVEN.test(words)) return false;
  if (TEST_CANNOT_FAIL_CLASS.test(String(f.class ?? ""))) return false;
  return true;
}

/**
 * A choice the story does not make (the owner's sprint of 2026-12-23: five review rounds on one
 * story, every one about broken quotes in a file, each fix picking a side the next round reversed).
 * The story's words support two behaviours for an input, or say nothing about it, so a "fix" would
 * be a pick. It gets no fix step until it is decided once (`story-review decide`), and the decision
 * is written into the story, where every later reviewer and builder reads it.
 *
 * Only on the reviewer's explicit `kind: choice`. Never the tester's finding, a failed done rule or
 * a mutation survivor (those are about proof), and never a finding whose rule id or class says a
 * test proves nothing. Unstated or unknown is `defect`, the safe side.
 */
export function isChoiceFinding(f, { perspective = null } = {}) {
  if (!f || f.kind !== "choice") return false;
  if (f.source === "done-rule" || f.mutant) return false;
  if ((perspective ?? f.perspective) === "tester" || (f.item !== undefined && f.item !== null)) return false;
  // Never about proof or protection: a test that proves nothing, something not built, a security hole.
  if (CHOICE_NEVER_CONCERNS.has(String(f.concern ?? "").trim().toLowerCase())) return false;
  const words = `${f.summary ?? ""} ${f.detail ?? ""}`;
  // "Does not fail" is ordinary wording for behaviour ("a bad row does not fail the import"): it is about proof only beside a word for a test.
  if (DEFECT_RULES.test(words) || NOT_PROVEN.test(words) || (TEST_CANNOT_FAIL.test(words) && ABOUT_A_TEST.test(words))) return false;
  if (TEST_CANNOT_FAIL_CLASS.test(String(f.class ?? ""))) return false;
  return true;
}
const ABOUT_A_TEST = /\b(?:tests?|assert\w*|checks?|specs?|mocks?|stubs?|mutants?|mutation|vacuous|tautolog\w*)\b/i;
const CHOICE_NEVER_CONCERNS = new Set(["tests", "test", "missing", "security", "mutation", "done", "accessibility"]);

/** True for a finding that needs a fix: not tidy, not a criterion to discuss, not a choice still to decide. One rule for every counter. */
export function isDefectClass(f) {
  return !["tidy", "criterion", "choice"].includes(f?.finding_class);
}

/**
 * A finding's class, decided here and nowhere else. `tidy` only when the
 * reviewer wrote `kind: tidy` AND the finding is on the tidy allow-list: a
 * concern in TIDY_CONCERNS, a failed done rule marked `(tidy)`
 * (`source: "done-rule"`), or the tester's item 4 or 5. Nothing a reviewer
 * writes can lower a behaviour finding to tidy: unstated, unknown or unclear
 * is `defect`, the safe side.
 */
export function findingClass(f, { perspective = null } = {}) {
  if (isCriterionFinding(f, { perspective })) return "criterion";
  if (isChoiceFinding(f, { perspective })) return "choice";
  if (f?.kind !== "tidy") return "defect";
  if (DEFECT_RULES.test(String(f?.summary ?? ""))) return "defect";
  if (TEST_CANNOT_FAIL.test(String(f?.summary ?? "")) || TEST_CANNOT_FAIL_CLASS.test(String(f?.class ?? ""))) return "defect";
  const concern = String(f?.concern ?? "").trim().toLowerCase();
  if ((perspective ?? f?.perspective) === "tester") return TIDY_TESTER_ITEMS.has(String(f?.item ?? "")) ? "tidy" : "defect";
  if (concern === "done") return f?.source === "done-rule" ? "tidy" : "defect";
  return TIDY_CONCERNS.has(concern) ? "tidy" : "defect";
}

/** A round's findings with their ids (`<story>-r<round>-<n>`, one numbering for every kind) and class. */
export function roundFindings(story, r) {
  return (r?.findings_list ?? []).map((f, i) => ({ ...f, id: `${story}-r${r.round}-${i + 1}`, finding_class: f.finding_class ?? findingClass(f) }));
}

/** The `finding` header of a step file (spec/steps, legacy spec/tasks), or null when the file or the header is missing. */
function stepFileFinding(dataDir, step) {
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x === `${step}.md` || x.startsWith(`${step}-`));
    if (!n) continue;
    try { return String(parseFrontmatter(readFileSync(join(dataDir, "spec", sub, n), "utf8")).finding ?? "").trim() || null; } catch { return null; }
  }
  return null;
}

/**
 * finding id -> the fix step that holds it, from `patch_step_created` events of the story.
 * A list an older CLI wrote as one string, cut by logEvent at 200 characters, is read from
 * the step file's `finding:` header when `dataDir` is given; otherwise pure over the events.
 */
export function findingsHeld(events, story, dataDir = null) {
  const out = new Map();
  for (const e of events ?? []) {
    if (e?.type !== "patch_step_created" || (e.story || e.feature) !== story || !e.finding) continue;
    const step = String(e.step ?? e.task_id ?? "");
    const cut = typeof e.finding === "string" && e.finding.endsWith("…");
    const ids = cut && dataDir ? stepFileFinding(dataDir, step) ?? e.finding : e.finding;
    for (const id of (Array.isArray(ids) ? ids : String(ids).split(",")).map((x) => String(x).trim()).filter(Boolean)) out.set(id, step);
  }
  return out;
}

/** A workflow agent's schema result: { read: [], not_read: ["path (reason)" | {file, reason}], findings: ["path:line summary" | {file, line, summary}] }. */
function fromJson(j) {
  const out = { hasRead: Array.isArray(j?.read) || Array.isArray(j?.not_read), read: [], notRead: [], findings: [], perspective: null, claimed: null, says_findings: false, notReproduced: [] };
  if (Number.isInteger(j?.findings_count)) { out.claimed = j.findings_count; out.says_findings = j.findings_count > 0; }
  if (Array.isArray(j?.gaps)) out.gap = true;
  for (const id of Array.isArray(j?.not_reproduced) ? j.not_reproduced : []) if (String(id ?? "").trim()) out.notReproduced.push(String(id).trim());
  for (const p of j?.read ?? []) { const n = normPath(p); if (n && !NONE.test(n) && !out.read.includes(n)) out.read.push(n); }
  for (const x of j?.not_read ?? []) {
    if (x && typeof x === "object") { out.notRead.push({ file: normPath(x.file), reason: String(x.reason ?? "none given") }); continue; }
    const r = String(x ?? "").match(/^(.*?)\s*\((.*)\)\s*$/);
    const file = normPath(r ? r[1] : x);
    if (file && !NONE.test(file)) out.notRead.push({ file, reason: r ? r[2].trim() || "none given" : "none given" });
  }
  if (typeof j?.perspective === "string") out.perspective = j.perspective.toLowerCase();
  for (const f of [...(j?.findings ?? []), ...(j?.gaps ?? [])]) {
    if (f && typeof f === "object") { if (String(f.concern ?? "").toUpperCase() === "MET") continue;
      out.findings.push({ file: f.file ? normPath(f.file) : null, line: Number(f.line) || null, summary: String(f.summary ?? ""), concern: f.concern ? String(f.concern) : null, kind: kindWord(f.kind), class: classSlug(f.class), ...(f.reason || f.evidence ? { detail: `${f.reason ?? ""} ${f.evidence ?? ""}`.trim().slice(0, 600) } : {}), ...(f.item !== undefined ? { item: String(f.item) } : {}) }); continue; }
    // A plain string may carry `[kind:tidy]` and `[class:<slug>]` tokens.
    let s = String(f ?? "");
    let kind = null, cls = null, concern = null;
    s = s.replace(/\[(kind|class|concern):([^\]]*)\]/gi, (_, k, v) => { k = k.toLowerCase(); if (k === "kind") kind = kindWord(v); else if (k === "class") cls = classSlug(v); else concern = v.trim() || null; return ""; }).replace(/\s+/g, " ");
    const m = s.match(/^\s*(\S+?):(\d+)\b\s*(.*)$/);
    out.findings.push({ ...(m ? { file: normPath(m[1]), line: Number(m[2]), summary: m[3].trim() } : { file: null, line: null, summary: s.trim() }), concern, kind, class: cls });
  }
  return out;
}

/**
 * What a round's reviewers covered of its sweep list.
 * full: every sweep file was READ by some reviewer; partial: some were not
 * (or, with no sweep list, a reviewer named a NOT_READ file); unknown: no
 * reviewer returned a READ line.
 */
export function coverageOf({ sweep, returns, ctx = {} }) {
  const said = returns.filter((r) => r.hasRead);
  if (!said.length) return { coverage: "unknown", unread: [], read: [] };
  const readAll = said.flatMap((r) => r.read);
  if (!sweep) {
    const unread = [...new Set(said.flatMap((r) => r.notRead.map((n) => n.file)))].filter((f) => !readAll.some((x) => samePath(x, f, ctx)));
    return { coverage: unread.length ? "partial" : "full", unread, read: [...new Set(readAll)] };
  }
  const read = sweep.filter((f) => readAll.some((x) => samePath(x, f, ctx)));
  const unread = sweep.filter((f) => !read.includes(f));
  return { coverage: unread.length ? "partial" : "full", unread, read };
}

/** Is `line` of `file` inside a changed range? A changed file with no line given counts as inside. */
export function inHunks(hunks, file, line, ctx = {}) {
  for (const [f, ranges] of hunks) {
    if (!samePath(f, file, ctx)) continue;
    if (line === null || line === undefined) return true;
    if (ranges.some(([a, b]) => line >= a && line <= b)) return true;
  }
  return false;
}

function git(repo, args) {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

export function isCommit(repo, sha) {
  return !!sha && git(repo, ["cat-file", "-e", `${sha}^{commit}`]) !== null;
}

/** Files and head-side changed line ranges of `range` (`a..b`), or null when git cannot read it. */
export function diffHunks(repo, range) {
  const out = git(repo, ["diff", "-U0", "--no-color", "--no-ext-diff", range]);
  if (out === null) return null;
  const hunks = new Map();
  let file = null;
  for (const line of out.split("\n")) {
    let m;
    if ((m = line.match(/^\+\+\+ (?:b\/)?(.*)$/))) { file = m[1] === "/dev/null" ? null : normPath(m[1]); if (file && !hunks.has(file)) hunks.set(file, []); continue; }
    if ((m = line.match(/^diff --git a\/(.*) b\/(.*)$/))) { file = normPath(m[2]); if (!hunks.has(file)) hunks.set(file, []); continue; }
    if (file && (m = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/))) {
      const start = Number(m[1]);
      const n = m[2] === undefined ? 1 : Number(m[2]);
      // A pure deletion (n = 0) changed the place between two lines: mark both.
      hunks.get(file).push(n === 0 ? [Math.max(1, start), start + 1] : [start, start + n - 1]);
    }
  }
  return hunks;
}

/** Files changed in `range`, or null. */
export function diffNames(repo, range) {
  const out = git(repo, ["diff", "--name-only", range]);
  return out === null ? null : out.split("\n").map(normPath).filter(Boolean);
}

/**
 * Mark each finding of a later round: in_fix when the fix diff changed its
 * line, missed_earlier when an earlier round READ its file and the fix diff
 * did not touch that line. `hunks` null (the earlier head is gone): both are
 * null, the caller warns.
 */
export function classifyFindings(findings, { earlierRead, hunks, ctx = {} }) {
  return findings.map((f) => {
    if (!hunks) return { ...f, in_fix: null, missed_earlier: null };
    if (!f.file) return { ...f, in_fix: false, missed_earlier: false };
    const inFix = inHunks(hunks, f.file, f.line, ctx);
    const read = earlierRead.some((x) => samePath(x, f.file, ctx));
    return { ...f, in_fix: inFix, missed_earlier: !inFix && read };
  });
}

export const DEFAULT_FIX_BATCH = 6;

/**
 * `execution.review_fix_batch` (default 6): at most this many findings in one
 * fix step. Six is what the real sprint's own fix jobs held, and its review
 * findings clustered: 140 items over five stories, about 28 per story, mostly
 * a handful per file.
 */
export function readFixBatch(dataDir) {
  let raw;
  try { raw = readBlockScalar(dataDir, "execution", "review_fix_batch"); } catch { raw = null; }
  const s = String(raw ?? "").trim().replace(/^["']|["']$/g, "");
  return /^[1-9]\d*$/.test(s) ? Number(s) : DEFAULT_FIX_BATCH;
}

/** `execution.batch_tidy` (default true): read in config-read.mjs; kept here for the readers that import it from this file. */
export { readBatchTidy } from "./config-read.mjs";

/**
 * Group findings into fix steps: findings that share a file (directly or
 * through another finding) are one group, cut into steps of at most `n`.
 * A finding with no file is its own step. Nothing is dropped.
 */
export function batchFindings(findings, n = DEFAULT_FIX_BATCH) {
  const parent = findings.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byFile = new Map();
  findings.forEach((f, i) => {
    if (!f.file) return;
    const k = normPath(f.file);
    if (byFile.has(k)) parent[find(i)] = find(byFile.get(k)); else byFile.set(k, i);
  });
  const groups = new Map();
  findings.forEach((f, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(f); });
  const out = [];
  for (const g of groups.values()) {
    g.sort((a, b) => String(a.file).localeCompare(String(b.file)) || (a.line ?? 0) - (b.line ?? 0));
    for (let i = 0; i < g.length; i += n) {
      const part = g.slice(i, i + n);
      out.push({ files: [...new Set(part.map((f) => f.file).filter(Boolean))], findings: part });
    }
  }
  return out;
}

/** One line per round set, for check, the pack and the cursor: "2 review rounds, findings 5 → 3; ..." */
export function roundsLine(rounds) {
  if (!rounds?.length) return "";
  const n = rounds.length;
  const counts = rounds.map((r) => (r.findings === null || r.findings === undefined ? (Number(r.findings_unparsed) > 0 ? "not parsed" : "?") : r.findings));
  const missed = rounds.reduce((s, r) => s + (Number(r.missed_earlier) || 0), 0);
  const inFix = rounds.reduce((s, r) => s + (Number(r.in_fix) || 0), 0);
  const partial = rounds.filter((r) => r.coverage === "partial").map((r) => r.round);
  const unknown = rounds.filter((r) => r.coverage === "unknown").map((r) => r.round);
  const parts = [`${n} review round${n === 1 ? "" : "s"}, findings ${counts.join(" → ")}`];
  if (missed) parts.push(`${missed} missed earlier`);
  if (inFix) parts.push(`${inFix} caused by a fix`);
  if (partial.length) parts.push(`round ${partial.join(", ")} a partial sweep`);
  if (unknown.length) parts.push(`round ${unknown.join(", ")} did not say what it read`);
  const classed = rounds.filter((r) => r.defects !== undefined && r.defects !== null && r.defects !== "");
  if (classed.length) { const crit = classed.reduce((s, r) => s + (Number(r.criteria) || 0), 0); parts.push(`${classed.reduce((s, r) => s + (Number(r.defects) || 0), 0)} defect, ${classed.reduce((s, r) => s + (Number(r.tidy) || 0), 0)} tidy${crit ? `, ${crit} criteri${crit === 1 ? "on" : "a"} the story does not have` : ""}`); }
  return parts.join("; ");
}
