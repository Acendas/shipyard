/**
 * `shipyard-data shortcuts [--base <sha>] [--json]` (4.1)
 *
 * The shortcut ledger. A deliberate shortcut is marked in the code with a
 * comment whose text starts `shortcut:`, then the limit, a comma, then when to
 * revisit it:
 *
 *   // shortcut: cart kept in memory only, when a second process writes carts
 *   # shortcut: retries are fixed at 3, when a slow network is reported
 *
 * Why a ledger and not a TODO: a TODO says "unfinished" and blocks the stub
 * scan; a shortcut says "finished on purpose, with a known limit", and the
 * review lists every one added in the sprint so the owner sees the debt he is
 * taking on. A marker with no "when" is tagged `no-trigger`: a limit nobody
 * will ever come back to.
 *
 * With --base: only markers on lines ADDED in <base>..HEAD (read from a -U0
 * diff, like scan-stubs). Without: every marker in the tracked files of the
 * data folder's own project folder (`projectFolder`, never the working
 * directory: a command typed inside another repository must not list that one).
 *
 * A list, not a gate: exit 0 always, also when nothing could be read (it says so).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Bounds: a real repository can hold vendored trees; the ledger never reads
// more than this. Over the bound it says so instead of reading on.
const MAX_FILES = 5000;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DIFF_BYTES = 64 * 1024 * 1024;

// The marker rule, said once for --help and the review:
//   a comment opener (// /// # /* /** -- ; ;; <!--) at the start of a line or
//   after code and a space, then a space, then `shortcut:`; the limit ends at
//   the first ", " followed by a word (so "1,000 rows" stays whole).
// Read by hand, not by one regular expression: an unanchored pattern with a
// repeated opener backtracks on a line of 60 000 `;` (a source map) and hung
// the review for seconds per line. Every step below is one pass over a line
// that is at most MAX_LINE characters long.
export const MARKER_RULE = 'A shortcut is a comment opener (// # /* -- ; <!--) at the start of a line or after code and a space, then a space, then "shortcut: <the limit>, <when to revisit>". The limit ends at the first ", " followed by a word, so "1,000 rows" stays whole. With no such ", " the marker has no revisit point and is tagged no-trigger.';
const OPENERS = new Set(["//", "///", "#", "/*", "/**", "--", ";", ";;", "<!--"]);
const MAX_LINE = 4000;
const isSpace = (c) => c === " " || c === "\t";
const isWordChar = (c) => /[A-Za-z0-9]/.test(c ?? "");

/** True when `text` holds an unclosed quote: the marker would sit inside a string. */
function insideQuotes(text) {
  let open = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (open) { if (c === "\\") i++; else if (c === open) open = null; }
    else if (c === '"' || c === "'" || c === "`") open = c;
  }
  return open !== null;
}

/**
 * Read one line. Returns null when it carries no marker, else
 * { limit, when, complete, at }: `complete` means both parts are there, `at`
 * is where the comment opener starts (scan-stubs looks only at the code
 * before it).
 */
export function parseShortcut(line) {
  let text = String(line ?? "");
  if (text.endsWith("\r")) text = text.slice(0, -1); // a CRLF file read by a "\n" split
  if (text.length > MAX_LINE) return null;
  const lower = text.toLowerCase();
  for (let idx = lower.indexOf("shortcut:"); idx !== -1; idx = lower.indexOf("shortcut:", idx + 1)) {
    // one or more spaces, then the opener, then the line start or a space before it
    let o = idx;
    while (o > 0 && isSpace(text[o - 1])) o--;
    if (o === idx || o === 0) continue;
    let st = o;
    while (st > 0 && !isSpace(text[st - 1])) st--;
    const opener = text.slice(st, o);
    if (!OPENERS.has(opener)) continue;
    if (insideQuotes(text.slice(0, st))) continue;
    let body = text.slice(idx + "shortcut:".length);
    const close = opener.startsWith("/*") ? body.indexOf("*/") : opener === "<!--" ? body.indexOf("-->") : -1;
    if (close !== -1) body = body.slice(0, close);
    body = body.trim();
    let cut = -1;
    for (let c = body.indexOf(", "); c !== -1; c = body.indexOf(", ", c + 1)) {
      let w = c + 2;
      while (isSpace(body[w])) w++;
      if (isWordChar(body[w])) { cut = c; break; }
    }
    const limit = (cut === -1 ? body : body.slice(0, cut)).trim();
    const when = (cut === -1 ? "" : body.slice(cut + 1)).trim();
    return { limit, when, complete: Boolean(limit && when), at: st };
  }
  return null;
}

function git(args, cwd, maxBuffer = 16 * 1024 * 1024) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer, stdio: ["ignore", "pipe", "ignore"], timeout: 30000 });
}

const row = (file, line, p) => ({ file, line, limit: p.limit || "(no limit written)", when: p.when || null, tag: p.when ? null : "no-trigger" });

// Prose files talk about markers; they do not carry them (a Markdown heading
// "# shortcut: ..." is a title, not a limit the code took on).
const PROSE_RE = /\.(?:md|markdown|mdx|rst|txt|adoc)$/i;

/** A diff header path: unquoted, without git's trailing tab, without the b/ prefix. */
function headerPath(p) {
  let x = p.endsWith("\t") ? p.slice(0, -1) : p;
  if (x.startsWith('"') && x.endsWith('"') && x.length >= 2) x = x.slice(1, -1).replace(/\\(["\\])/g, "$1").replace(/\\t/g, "\t");
  return x === "/dev/null" ? null : x.replace(/^b\//, "");
}

/**
 * Markers on added lines of base..head, inside `root` only (--relative), with
 * paths relative to it. Hunk lines are counted from the @@ header, so an added
 * line that starts "++ " (shown as "+++ ") is content, not a file header.
 */
function fromDiff(root, base, head) {
  let text;
  try { git(["rev-parse", "--verify", `${base}^{commit}`], root); } catch { return { rows: [], error: `${base} is not a commit in ${root}` }; }
  try { text = git(["-c", "core.quotePath=false", "diff", "-U0", "--relative", "--no-color", "--no-ext-diff", `${base}..${head}`, "--", "."], root, MAX_DIFF_BYTES); } catch (err) { return { rows: [], error: `git diff ${base}..${head} could not be read (${String(err.code ?? err.message).slice(0, 80)})` }; }
  const rows = [];
  let file = null, at = 0, oldLeft = 0, newLeft = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (oldLeft > 0 || newLeft > 0) {
      if (raw.startsWith("\\")) continue; // "\ No newline at end of file"
      if (raw.startsWith("-")) { oldLeft--; continue; }
      if (raw.startsWith("+")) {
        newLeft--;
        const body = raw.slice(1);
        if (file && body.length <= MAX_LINE && body.toLowerCase().includes("shortcut:")) {
          const p = parseShortcut(body);
          if (p) rows.push(row(file, at, p));
        }
        at += 1;
        continue;
      }
      oldLeft = 0; newLeft = 0; // not a hunk line: the counts were wrong, read it as a header
    }
    if (raw.startsWith("+++ ")) { const p = headerPath(raw.slice(4)); file = p && !PROSE_RE.test(p) ? p : null; continue; }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (h) { oldLeft = h[1] === undefined ? 1 : Number(h[1]); at = Number(h[2]); newLeft = h[3] === undefined ? 1 : Number(h[3]); }
  }
  return { rows, error: null };
}

/** Every marker in the tracked files under `root`, bounded by file count and size. */
function fromTree(root) {
  let names;
  try { names = git(["-c", "core.quotePath=false", "ls-files", "-z"], root).split("\0").filter(Boolean); } catch { return { rows: [], error: `git ls-files could not be read in ${root}` }; }
  const rows = [];
  const truncated = names.length > MAX_FILES;
  for (const name of names.slice(0, MAX_FILES)) {
    if (PROSE_RE.test(name)) continue;
    const path = join(root, name);
    let text;
    try {
      if (statSync(path).size > MAX_FILE_BYTES) continue;
      text = readFileSync(path, "utf8");
    } catch { continue; }
    if (text.includes("\0")) continue; // binary
    if (!text.toLowerCase().includes("shortcut:")) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > MAX_LINE || !lines[i].toLowerCase().includes("shortcut:")) continue;
      const p = parseShortcut(lines[i]);
      if (p) rows.push(row(name, i + 1, p));
    }
  }
  return { rows, error: null, truncated: truncated ? `only the first ${MAX_FILES} of ${names.length} tracked files were read` : null };
}

/**
 * The data folder's own project folder (`.project-root`), when it is inside a
 * git work tree. Not `repoFor`: that wants `.git` in the folder itself, and a
 * project in a subfolder of a repository would then list nothing, or (read at
 * the repository root) its sibling projects' shortcuts.
 */
export function projectFolder(dataDir) {
  try {
    const root = readFileSync(join(dataDir, ".project-root"), "utf8").trim();
    if (!root || !existsSync(root)) return null;
    git(["rev-parse", "--show-toplevel"], root);
    return root;
  } catch { return null; }
}

/**
 * findShortcuts(root, { base, head }) -> { rows, error, truncated }.
 * `root` is the project folder to read (inside a git work tree); null means it is not known.
 */
export function findShortcuts(root, opts = {}) {
  if (!root) return { rows: [], error: "no project repository is recorded for this data folder (.project-root)" };
  const res = opts.base ? fromDiff(root, opts.base, opts.head || "HEAD") : fromTree(root);
  return { truncated: null, ...res };
}

/** One text line per marker: `src/cart.ts:12  cart kept in memory · revisit: when ...`. */
export function shortcutLine(r) {
  return `${r.file}:${r.line}  ${r.limit} · ${r.when ? `revisit: ${r.when}` : "no-trigger (no revisit point written)"}`;
}

const USAGE = "Usage: shipyard-data shortcuts [--base <sha>] [--json]";

export function main(dataDir, args = []) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--help" || a === "-h") { process.stdout.write(`${USAGE}\n\n${MARKER_RULE}\nWithout --base: every marker in the project's tracked files. With --base: only lines added since that commit. A list, not a check: it always exits 0.\n`); return; }
    if (a === "--json") o.json = true;
    else if (a === "--base") {
      o.base = args[++i];
      if (!o.base) { process.stderr.write(`shipyard-data shortcuts: --base needs a commit\n  ${USAGE}\n`); process.exit(2); }
    } else { process.stderr.write(`shipyard-data shortcuts: unknown argument "${a}"\n  ${USAGE}\n`); process.exit(2); }
  }
  const root = projectFolder(dataDir);
  const res = findShortcuts(root, { base: o.base });
  if (o.json) { process.stdout.write(JSON.stringify({ root, base: o.base ?? null, ...res }) + "\n"); return; }
  if (res.error) { process.stdout.write(`shortcuts: not counted: ${res.error}\n`); return; }
  const scope = o.base ? `added since ${o.base.slice(0, 12)}` : "in the tracked files";
  if (!res.rows.length) process.stdout.write(`shortcuts: none ${scope}\n`);
  else {
    const open = res.rows.filter((r) => r.tag === "no-trigger").length;
    process.stdout.write(`shortcuts: ${res.rows.length} ${scope}${open ? ` (${open} with no revisit point)` : ""}\n`);
    for (const r of res.rows) process.stdout.write(`  ${shortcutLine(r)}\n`);
  }
  if (res.truncated) process.stdout.write(`shortcuts: ${res.truncated}\n`);
}
