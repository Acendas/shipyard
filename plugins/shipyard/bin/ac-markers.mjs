/**
 * Scenario markers in code and tests (after 4.1.1): one reader for every
 * place that asks "which scenario does this test prove".
 *
 * Why: a real sprint failed sprint-complete invariant 4 at its very end with
 * 0 of 52 criteria marked. The main cause was found later (rev-E F2): the
 * 2.4 MB sprint diff was read with a 1 MB buffer, so the gate saw an empty
 * diff; read whole, it covers 52 of 52. Beside that, the gate knew only
 * `AC-<n>` while projects tag tests in their own scheme, read the whole
 * sprint diff as one text (so story A's `AC-1` also covered story B's
 * `AC-1`), and ran for the first time at the end.
 *
 * Markers:
 *  - the default form `AC-<n>`, optionally qualified by its story:
 *    `S012-AC-1` or `S012:AC-1` (always understood);
 *  - the project's own forms, `execution.ac_marker_patterns`: a list of
 *    regexes. Groups named `story` and `n` give the story (its id or its
 *    ticket) and the scenario number (`@Tag("F012-S3")` with
 *    `(?<story>[A-Z]\d+)-S(?<n>\d+)` means AC-3 of F012); else a group named
 *    `ref` (or a first group) yields a scenario reference. Set with `shipyard-data config set
 *    ac-marker-patterns '<regex>'` (a JSON array for several); an example of
 *    what a builder writes goes in `execution.ac_marker_example`.
 *
 * What a captured reference means (the smallest honest mapping):
 *  - digits only (`3`): the scenario `@AC-3`, of the story the file belongs to;
 *  - `AC-3`, `S012-AC-3`: the same reading as the default form;
 *  - anything else (`F012-S3`): the scenario that carries that tag as written
 *    in its story file (`@F012-S3` or `F012-S3` on its tag lines).
 *
 * A qualifier of the default form (`X-AC-3`) that names no sprint story (by id
 * or `ticket:`) is read as if it were not there, so a marker is never lost to
 * an unknown prefix. A story named by a configured pattern's `story` group is
 * strict (rev-E F4): one that names no sprint story maps to nothing and is
 * listed as an unknown story, because a project's tags may name its spec's
 * own ids (`F065-S9`), and scenario 9 of another feature is not this story's AC-9.
 * Which story an unqualified `AC-<n>` belongs to: the only story with that id
 * when one has it; else the stories whose own steps changed that file
 * (`storyOwnFiles`); else, when that cannot be read, every story with the id
 * (the reading before this change: never tighter than it was).
 *
 * Bounded: each configured pattern is checked by `unsafePattern` (the done
 * list's rule) and runs in node:vm with a time budget; a file's text is read
 * up to 1 MB. A pattern that cannot run is reported and skipped, never fatal.
 */
import vm from "node:vm";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { unsafePattern } from "./done-list.mjs";
import { readBlockRaw } from "./config-read.mjs";
import { isTestFile } from "./test-files.mjs";

export const MAX_PATTERNS = 8;
const MAX_TEXT = 1024 * 1024;
const PATTERN_MS = 500;
/** All configured patterns over one text share this budget, like the done list's. */
const TOTAL_MS = 2000;
/**
 * rev-E F6: every pattern run of one command shares this budget. Past it no
 * pattern runs, and a verdict that needs the missing references is "unknown:
 * patterns too slow", never orphans (a per-file budget alone let 289 files
 * take up to 10 minutes and turned each slow file into an orphan test).
 */
export const COMMAND_MS = 10000;
/** A fixed hostile text a pattern must run on quickly before `config set` stores it. */
const SAMPLE_TEXT = ("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ".repeat(40) + "\n").repeat(200) + ("x y ".repeat(500) + "\n").repeat(40);
const SAMPLE_MS = 250;
const MAX_REFS = 2000;
/** The default marker: `AC-<n>`, optionally `<story>-AC-<n>` or `<story>:AC-<n>`. */
const DEFAULT_RE = /(?:\b([SFB]-?\d+[a-z]?)[-:])?\bAC-(\d+)\b/g;

/** A value written into config.md as one JSON line: `#` escaped so no reader takes it for a comment. */
export function configJson(v) {
  return JSON.stringify(v).replace(/#/g, "\\u0023");
}

/** Why a marker pattern cannot be used, or null: the done list's safety rule, plus a group to capture. */
export function patternProblem(p) {
  const why = unsafePattern(p);
  if (why) return why;
  let re;
  try { re = new RegExp(p); } catch (e) { return `not a valid pattern (${e.message})`; }
  const groups = new RegExp(`${re.source}|`).exec("").length - 1;
  if (groups < 1) return "no group: name the parts, for example @Tag\\(\"(?<story>[A-Z]\\d+)-S(?<n>\\d+)\"\\), or put the scenario reference in a group named `ref`";
  return null;
}

/** rev-E F6: why `config set` refuses a pattern that is slow on the fixed hostile text, or null. */
export function slowOnSample(p) {
  let re;
  try { re = new RegExp(p, "g"); } catch { return null; }
  return runPattern(re, SAMPLE_TEXT, SAMPLE_MS).slow ? `too slow: it ran over ${SAMPLE_MS} ms on a fixed test text of 300 KB (a pattern with several \`.*\` or \`[\\s\\S]*?\` parts backtracks); write it with fixed parts, for example @Tag\\("(?<ref>[A-Z]\\d+-S\\d+)"\\)` : null;
}

/**
 * `execution.ac_marker_patterns` and `execution.ac_marker_example`:
 * { patterns: [{ source, re }], example, problems }. Never throws.
 */
export function readMarkerConfig(dataDir) {
  const out = { patterns: [], example: null, problems: [], budget: { left: COMMAND_MS, out: false } };
  let raw;
  try { raw = readBlockRaw(dataDir, "execution", "ac_marker_patterns"); } catch { raw = undefined; }
  if (raw !== undefined && raw !== "") {
    let list = null;
    try { list = JSON.parse(raw); } catch { out.problems.push("execution.ac_marker_patterns is not a JSON list: set it again with `shipyard-data config set ac-marker-patterns '<regex>'`"); }
    if (typeof list === "string") list = [list];
    if (Array.isArray(list)) {
      for (const p of list.slice(0, MAX_PATTERNS)) {
        const why = typeof p === "string" ? patternProblem(p) : "not a string";
        if (why) { out.problems.push(`ac_marker_patterns ${JSON.stringify(p)}: ${why}`); continue; }
        out.patterns.push({ source: p, re: new RegExp(p, "g") });
      }
    }
  }
  let ex;
  try { ex = readBlockRaw(dataDir, "execution", "ac_marker_example"); } catch { ex = undefined; }
  if (ex) { try { const v = JSON.parse(ex); if (typeof v === "string" && v.trim()) out.example = v.trim().slice(0, 200); } catch { out.example = ex.replace(/^["']|["']$/g, "").slice(0, 200); } }
  return out;
}

/** Captured references of one configured pattern over `text`, in node:vm with a time budget: { refs } or { slow: true }. */
function runPattern(re, text, budget = PATTERN_MS) {
  // Each hit is [ref, story, n] as strings (null where absent): a primitive array, so nothing of the context leaks out.
  const code = "(() => { const out = []; re.lastIndex = 0; let m; while ((m = re.exec(text)) !== null) { if (m[0] === '') { re.lastIndex++; continue; } const g = m.groups || {}; if (g.n !== undefined) out.push([null, g.story === undefined ? null : String(g.story), String(g.n)]); else { const v = g.ref !== undefined ? g.ref : m.slice(1).find((x) => x !== undefined); if (v !== undefined) out.push([String(v), null, null]); } if (out.length >= cap) break; } return out; })()";
  try {
    return { refs: Array.from(vm.runInNewContext(code, { re: new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`), text, cap: MAX_REFS }, { timeout: Math.max(1, budget) })).map((x) => Array.from(x)) };
  } catch (e) {
    if (e?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return { slow: true };
    return { refs: [] };
  }
}

/**
 * Every scenario reference in `text`: [{ story, n, tag }] where `story` is a
 * qualifier written with it (or null), `n` an AC number (or null) and `tag`
 * a scenario tag to look up (or null). `slow` names a pattern past its budget.
 */
export function refsIn(text, cfg = { patterns: [] }, { any = false } = {}) {
  const t = String(text ?? "").slice(0, MAX_TEXT);
  const out = [];
  const slow = [];
  DEFAULT_RE.lastIndex = 0;
  let m;
  while ((m = DEFAULT_RE.exec(t)) !== null && out.length < MAX_REFS) out.push({ story: m[1] ?? null, n: Number(m[2]), tag: null });
  if (any && out.length) return { refs: out, slow };
  const started = Date.now();
  const budget = cfg.budget ?? null;
  for (const p of cfg.patterns ?? []) {
    const left = Math.min(TOTAL_MS - (Date.now() - started), budget ? budget.left : Infinity);
    if (left <= 0) { slow.push(p.source); if (budget && budget.left <= 0) budget.out = true; continue; }
    const t0 = Date.now();
    const r = runPattern(p.re, t, Math.min(PATTERN_MS, left));
    if (budget) budget.left -= Date.now() - t0;
    if (r.slow) { slow.push(p.source); if (budget) budget.slow = (budget.slow ?? 0) + 1; continue; }
    for (const [v0, qs, qn] of r.refs) {
      if (qn !== null) {
        const n = Number(String(qn).match(/\d+/)?.[0]);
        // rev-E F4: a story named by the project's own `story` group is strict (see resolveRefs).
        if (n > 0) out.push(qs ? { story: qs.trim().replace(/^@/, ""), n, tag: null, strict: true } : { story: null, n, tag: null });
        continue;
      }
      const v = String(v0).trim().replace(/^@/, "");
      if (!v) continue;
      if (/^\d+$/.test(v)) { out.push({ story: null, n: Number(v), tag: null }); continue; }
      const q = v.match(/^(?:([SFB]-?\d+[a-z]?)[-:])?AC-(\d+)$/);
      if (q) { out.push({ story: q[1] ?? null, n: Number(q[2]), tag: null }); continue; }
      out.push({ story: null, n: null, tag: v });
    }
  }
  return { refs: out, slow };
}

/** Does `text` carry any scenario reference (default or the project's)? */
export function hasRef(text, cfg) {
  return refsIn(text, cfg, { any: true }).refs.length > 0;
}

/** Did any pattern of this config miss a text (slow on it, or the command's budget ran out)? */
export function patternsMissed(cfg) {
  return !!cfg?.budget && (cfg.budget.out || (cfg.budget.slow ?? 0) > 0);
}

/**
 * The scenarios of a story file's `## Acceptance Criteria` section:
 * [{ n, tags }] (`n` from its `@AC-<n>` tag; `tags` every tag on its tag
 * lines, without `@`). A scenario with no `@AC-<n>` is left out (untagged
 * stories stay advisory, as before).
 */
export function storyScenarios(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Acceptance Criteria\s*$/i.test(l));
  if (start === -1) return [];
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^##\s+/.test(lines[i])) { end = i; break; }
  const out = [];
  const seen = new Set();
  let pending = [];
  for (let i = start + 1; i < end; i++) {
    const t = lines[i].trim();
    if (t.startsWith("@")) { pending.push(...t.split(/\s+/).filter((x) => x.startsWith("@")).map((x) => x.slice(1))); continue; }
    if (t === "" || t.startsWith("#")) continue;
    if (/^Scenario( Outline)?:/.test(t)) {
      const ac = pending.map((x) => x.match(/^AC-(\d+)$/)).find(Boolean);
      if (ac && !seen.has(Number(ac[1]))) { seen.add(Number(ac[1])); out.push({ n: Number(ac[1]), tags: pending.filter((x) => !/^AC-\d+$/.test(x)) }); }
    }
    pending = [];
  }
  // A tag line with no scenario after it (a stray `@AC-<n>`) still counts as an id, as the old reader did.
  for (let i = start; i < end; i++) {
    const re = /@AC-(\d+)\b/g;
    let mm;
    while ((mm = re.exec(lines[i])) !== null) {
      const n = Number(mm[1]);
      if (!seen.has(n)) { seen.add(n); out.push({ n, tags: [] }); }
    }
  }
  return out.sort((a, b) => a.n - b.n);
}

/** Other names a story's markers may carry: its own ticket (`ticket:`, one line of frontmatter). */
export function storyAliases(text) {
  const fm = (String(text ?? "").match(/^---\r?\n([\s\S]*?)\r?\n---/) ?? [])[1] ?? "";
  const t = (fm.match(/^ticket:[ \t]*["']?([A-Za-z][A-Za-z0-9_-]{0,40})["']?[ \t]*$/m) ?? [])[1];
  return t ? [t] : [];
}

/** Split a unified diff into { file -> text } (the `b/` side's path; a deleted file keeps its `a/` path). */
export function diffByFile(diff) {
  const out = new Map();
  const parts = String(diff ?? "").split(/^(?=diff --git )/m);
  for (const p of parts) {
    const h = p.match(/^diff --git a\/(.*?) b\/(.*)$/m);
    if (!h) continue;
    const file = h[2] || h[1];
    out.set(file, (out.get(file) ?? "") + p);
  }
  return out;
}

/**
 * Resolve the references found in one file to { story -> Set(n) }.
 * `stories`: [{ id, scenarios }]; `owners(file)`: the story ids whose own
 * steps changed the file, or null when that is not known.
 */
export function resolveRefs(refs, file, stories, owners, unknown = null) {
  const out = new Map();
  const add = (sid, n) => { if (!out.has(sid)) out.set(sid, new Set()); out.get(sid).add(n); };
  const byId = new Map();
  for (const s of stories) { byId.set(s.id, s); for (const a of s.aliases ?? []) if (a && !byId.has(a)) byId.set(a, s); }
  let own = undefined;
  const ownersOf = () => { if (own === undefined) { try { own = owners ? owners(file) : null; } catch { own = null; } } return own; };
  for (const r of refs) {
    if (r.tag !== null) {
      for (const s of stories) for (const sc of s.scenarios) if (sc.tags.includes(r.tag)) add(s.id, sc.n);
      continue;
    }
    // A qualifier naming a sprint story (by id or ticket) decides; one naming none is read as
    // unqualified for the default form, and as nothing for a project pattern's story group (F4).
    if (r.story && byId.has(r.story)) {
      const s = byId.get(r.story);
      if (s.scenarios.some((x) => x.n === r.n)) add(s.id, r.n);
      continue;
    }
    if (r.story && r.strict) { unknown?.add(r.story); continue; }
    const cands = stories.filter((s) => s.scenarios.some((x) => x.n === r.n)).map((s) => s.id);
    if (cands.length <= 1) { for (const c of cands) add(c, r.n); continue; }
    const o = ownersOf();
    const mine = o ? cands.filter((c) => o.includes(c)) : [];
    for (const c of mine.length ? mine : cands) add(c, r.n);
  }
  return out;
}

/**
 * The coverage of the stories' tagged scenarios by the markers in `files`
 * ({ file -> text }): { covered: Map(story -> Set(n)), orphans: ["S012 AC-2"], slow,
 * unknownStories: story names a configured pattern's `story` group gave that no sprint story has }.
 */
export function coverage({ stories, files, cfg, owners = null }) {
  const covered = new Map();
  const slow = new Set();
  const unknown = new Set();
  for (const [file, text] of files) {
    const { refs, slow: s } = refsIn(text, cfg);
    for (const x of s) slow.add(x);
    for (const [sid, ns] of resolveRefs(refs, file, stories, owners, unknown)) {
      if (!covered.has(sid)) covered.set(sid, new Set());
      for (const n of ns) covered.get(sid).add(n);
    }
  }
  const orphans = [];
  for (const s of stories) for (const sc of s.scenarios) if (!covered.get(s.id)?.has(sc.n)) orphans.push(`${s.id} AC-${sc.n}`);
  return { covered, orphans, slow: [...slow], unknownStories: [...unknown].sort() };
}

/** How a builder writes a marker: the brief line's text, from the setting (one source). */
export function markerBrief(dataDir, story = null) {
  const cfg = readMarkerConfig(dataDir);
  const q = story ? `${story}-AC-<n>` : "<story>-AC-<n>";
  if (cfg.patterns.length) {
    return `Markers: the project's own scenario tag${cfg.example ? `, written like ${cfg.example}` : ""} (it must match ${cfg.patterns.map((p) => p.source).join(" or ")}); the scenario's own tag in the story file is the value. \`${q}\` also counts`;
  }
  return `Markers: \`// ${q}\` (or \`# ${q}\`, or the \`@AC-<n>\` tag in a test) on the code or test that satisfies each scenario`;
}

/**
 * The note for one accepted step (D1c): the scenarios it claims (`proves`,
 * `proved_by`) with no marker in its own files. { missing: ["AC-2"], claimed } or null.
 */
export function stepMarkerGap({ dataDir, story, storyText, claimed, files, cfg = null }) {
  if (!claimed.length) return null;
  const scen = storyScenarios(storyText);
  if (!scen.length) return null;
  const c = cfg ?? readMarkerConfig(dataDir);
  const stories = [{ id: story, scenarios: scen, aliases: storyAliases(storyText) }];
  const r = coverage({ stories, files, cfg: c, owners: () => [story] });
  const got = r.covered.get(story) ?? new Set();
  const want = claimed.map((x) => Number(String(x).match(/AC-(\d+)/)?.[1])).filter((n) => n > 0 && scen.some((s) => s.n === n));
  const missing = want.filter((n) => !got.has(n)).map((n) => `AC-${n}`);
  return { missing, claimed: want.length, ...(missing.length && patternsMissed(c) ? { unknown: true } : {}) };
}

/** A story file's text by id (stories, features, bugs), or null. */
export function storyTextOf(dataDir, id, readdir) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdir(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x === `${id}.md` || x.startsWith(`${id}-`));
    if (n) { try { return readFileSync(join(dataDir, "spec", sub, n), "utf8"); } catch { return null; } }
  }
  return null;
}

/** A step's frontmatter block by id (spec/steps, legacy spec/tasks), or null. */
function stepBlock(dataDir, id) {
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.endsWith(".md") && (x === `${id}.md` || x.startsWith(`${id}-`)));
    if (!n) continue;
    try { return (readFileSync(join(dataDir, "spec", sub, n), "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/) ?? [])[1] ?? null; } catch { return null; }
  }
  return null;
}

/**
 * Called when a step's return is accepted (D1c): the scenarios the step
 * claims (`proves`, `proved_by`) with no marker in the files its own commits
 * changed. One NOTE line and one event; never a refusal, never throws.
 * The hard gate stays at the sprint's end (`verify-ac-coverage`).
 */
export async function reportStepMarkers(dataDir, stepId, sha, { cwd, base = "", sprint = "" } = {}) {
  try {
    const block = stepBlock(dataDir, stepId);
    if (!block || !cwd) return null;
    const { parseFrontmatterList } = await import("./frontmatter-list.mjs");
    const claimed = [...parseFrontmatterList(block, "proves").items, ...parseFrontmatterList(block, "proved_by").items].filter((x) => /AC-\d+/.test(x));
    if (!claimed.length) return null;
    const story = ((block.match(/^(?:story|feature):\s*["']?([^"'\s#]+)/m) ?? [])[1] ?? "").trim();
    if (!story) return null;
    const text = storyTextOf(dataDir, story, readdirSync);
    if (!text) return null;
    const { ownFiles } = await import("./step-touched.mjs");
    const names = ownFiles(dataDir, stepId, sha, cwd, base || undefined) ?? [];
    const files = new Map();
    for (const f of names.slice(0, 200)) {
      let body = null;
      try { body = execFileSync("git", ["show", `${sha}:${f}`], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 4 * MAX_TEXT, timeout: 10000 }); } catch { body = null; }
      if (body !== null) files.set(f, body.slice(0, MAX_TEXT));
    }
    const gap = stepMarkerGap({ dataDir, story, storyText: text, claimed, files });
    if (!gap || !gap.missing.length) return gap;
    if (gap.unknown) { process.stdout.write(`note: ${stepId}: its scenario markers could not be checked (execution.ac_marker_patterns too slow on its files)\n`); return gap; }
    const { logEvent } = await import("./_hook_lib.mjs");
    logEvent(dataDir, "step_ac_markers_missing", { step: stepId, story, ...(sprint ? { sprint } : {}), missing: gap.missing.join(","), claimed: gap.claimed });
    const how = markerBrief(dataDir, story).replace(/^Markers: /, "");
    process.stdout.write(`note: ${stepId} claims ${gap.missing.join(", ")} with no marker in its own files: ${gap.missing.map((x) => `${story}-${x}`).join(", ")}. Send it back to the same builder now (warm fix). How to write one: ${how}. The sprint's end checks every scenario (verify-ac-coverage)\n`);
    return gap;
  } catch { return null; }
}

/** A scenario-tag token the way projects write their own: a feature id, a separator, S and a number (`F012-S3`). */
const SCHEME_TOKEN = /\b([A-Z]{1,6}-?\d{1,5})[-_.]S(\d{1,4})\b/;
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Do the project's test files carry their own scenario-tag scheme (D1d)?
 * Reads at most 300 tracked test files, 64 KB each, in the project's folder.
 * { files, example, pattern } when three or more files share one shape and
 * none uses `AC-<n>`, else null. Never sets anything: the owner decides.
 */
export function detectTagScheme(folder) {
  if (!folder) return null;
  let names = [];
  try { names = execFileSync("git", ["ls-files", "-z"], { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024, timeout: 15000 }).split("\0").filter(Boolean); } catch { return null; }
  const shapes = new Map();
  let withAc = 0, read = 0;
  for (const n of names) {
    if (!isTestFile(n)) continue;
    if (++read > 300) break;
    let text = "";
    try { text = readFileSync(join(folder, n), "utf8").slice(0, 64 * 1024); } catch { continue; }
    if (/\bAC-\d+\b/.test(text)) { withAc++; continue; }
    const seen = new Set();
    for (const line of text.split(/\r?\n/, 5000)) {
      const m = line.match(SCHEME_TOKEN);
      if (!m) continue;
      const at = line.indexOf(m[0]);
      const before = (line.slice(Math.max(0, at - 20), at).match(/\S*$/) ?? [""])[0];
      const after = (line.slice(at + m[0].length, at + m[0].length + 10).match(/^\S*/) ?? [""])[0];
      const key = `${before}\u0000${after}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const sh = shapes.get(key) ?? { before, after, files: 0, example: line.trim().slice(0, 80), parts: new Set(), tokens: new Set() };
      sh.files++;
      if (sh.parts.size < 200) sh.parts.add(m[1]);
      if (sh.tokens.size < 2000) sh.tokens.add(m[0]);
      shapes.set(key, sh);
    }
  }
  if (withAc) return null;
  const best = [...shapes.values()].sort((a, b) => b.files - a.files)[0];
  if (!best || best.files < 3 || !best.before) return null;
  // The story part and the scenario number, named: story files tag scenarios `@AC-<n>`, so the number is what maps.
  const pattern = `${escRe(best.before)}(?<story>[A-Z]{1,6}-?\\d{1,5})[-_.]S(?<n>\\d{1,4})${escRe(best.after)}`;
  if (patternProblem(pattern)) return null;
  // rev-E F4: a `ref`-style pattern for tags that name spec scenario ids, mapped by a story file's tag lines.
  const refPattern = `${escRe(best.before)}(?<ref>[A-Z]{1,6}-?\\d{1,5}[-_.]S\\d{1,4})${escRe(best.after)}`;
  return { files: best.files, example: best.example, pattern, refPattern: patternProblem(refPattern) ? null : refPattern, parts: [...best.parts], tokens: [...best.tokens] };
}
