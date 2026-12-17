/**
 * `shipyard-data map [--budget <chars>] [--path <dir>]... [--json]` (4.1)
 *
 * What does the project already define? The planner writes each unit's exact
 * `gives:` and `uses:`, so the planner is the one who decides that new code is
 * needed. Without a list of what exists it plans a second `formatMoney` and the
 * light model writes it. This prints the top-level functions, types and exports,
 * shared code first, small enough to read before a story's units are written.
 *
 * `definitionsIn` is the one definition reader: the map lists from it, and the
 * plan score asks it whether today's code already defines a symbol. The two
 * want opposite mistakes. The map must never print a name that is not a
 * definition (a miss is fine). The plan score must not stop seeing a
 * definition it saw before (a miss refuses a good plan). So each entry says
 * whether it is `listed`: the map takes those, the plan score takes all.
 */
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { repoFor } from "./branches.mjs";
import { LEDGER_BASENAME } from "./verify-ledger.mjs";

const DEFAULT_BUDGET = 4000;
const MAX_BUDGET = 100_000;
const MAX_FILES = 4000;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_LINE = 400;
const MAX_NAMES = 20;
const MAX_EXPORT_LINES = 200;

const LANGUAGE = {};
for (const [lang, exts] of Object.entries({
  js: "js jsx mjs cjs ts tsx mts cts", py: "py", go: "go", rust: "rs", java: "java", kotlin: "kt kts",
  swift: "swift", csharp: "cs", c: "c cc cpp cxx", header: "h hpp hh hxx", ruby: "rb", php: "php",
})) for (const e of exts.split(" ")) LANGUAGE[e] = lang;

/** Does the map read this file type? (`ts` or `.ts`) — the one answer plan-score asks for. */
export const readsLanguage = (ext) => Boolean(LANGUAGE[String(ext ?? "").replace(/^\./, "").toLowerCase()]);

// Source types with no patterns here. They are named in the last line, so
// "language not covered" never reads as "nothing is defined".
const UNCOVERED = new Set(("vue svelte astro scala clj cljs ex exs erl hs ml mli fs dart lua pl pm r jl zig nim m mm " +
  "sh bash zsh fish ps1 sql groovy vb sol proto graphql gql tf elm cr d pas asm s f90 coffee gd ino cu inl").split(" "));
// Known to hold no code. A type in none of the three lists is counted as "other", not dropped.
const NOT_CODE = new Set(("md markdown mdx txt rst adoc json json5 jsonc yml yaml toml ini cfg conf properties env xml html htm css scss sass less " +
  "svg png jpg jpeg gif webp avif ico icns bmp pdf ttf otf woff woff2 eot mp3 mp4 wav ogg webm zip gz tgz tar jar aar so dll dylib a o exe bin class pyc " +
  "lock sum mod gradle pro plist storyboard xib strings csv tsv map snap pem crt cer key keystore jks db sqlite pbxproj xcconfig xcworkspacedata " +
  "bat cmd gitignore example sample template tmpl dist bak log").split(" "));

const SKIP_DIRS = new Set(("test tests __tests__ __test__ __mocks__ spec specs e2e fixtures testdata androidtest testfixtures " +
  "node_modules vendor vendored third_party thirdparty external dist build out target obj coverage " +
  "generated __generated__ pods venv .venv site-packages").split(" "));
const SKIP_FILES = [
  /\.(?:test|spec)\.[^.]+$/i, /^test_.*\.py$/, /_test\.(?:go|py|rb|c|cc|cpp)$/, /_spec\.rb$/, /Tests?\.(?:java|kt|cs|swift|php)$/,
  /\.min\.[^.]+$/i, /\.d\.[mc]?ts$/i, /\.pb\.go$|_pb2(?:_grpc)?\.py$/, /\.(?:generated|g|designer)\.[^.]+$/i,
];
const SHARED = new Set("util utils lib libs common core shared service services component components hook hooks model models api".split(" "));

// ---------------------------------------------------------------- the one definition reader

// Any language, any depth: what the plan score has always counted. `const`/`let`/`var`/`val`
// count only at the start of a line: indented, they are somebody's local variable.
const ANY_NAMED = /(?<![\w$.])(?:function\*?|class|def|fn|func|fun|type|interface|struct|enum|trait|object|record)(?=\s+([A-Za-z_$][\w$]*))/g;
const ANY_TOP = /^(?:export\s+(?:default\s+)?)?(?:pub(?:\([^)]*\))?\s+)?(?:const|let|var|val)\s+([A-Za-z_$][\w$]*)/;
const COMMENT_START = /^\s*(?:\/\/|\/\*|\*|#)/;

const ANNOTATIONS = "(?:@[\\w.]+(?:\\([^()]*\\))?\\s+)*";
const mods = (words) => `${ANNOTATIONS}(?:(?:${words})\\s+)*`;
const NAME = "([A-Za-z_][\\w]*)";
const re = (src) => new RegExp(src);

const PATTERNS = {
  js: [
    re("^export\\s+(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?(?:function\\b\\s*\\*?|(?:abstract\\s+)?class\\b|interface\\b|type\\b|enum\\b|namespace\\b|const\\s+enum\\b|const\\b|let\\b|var\\b)\\s*([A-Za-z_$][\\w$]*)"),
    /^(?:module\.)?exports\.([A-Za-z$][\w$]*)\s*=(?!=)/,
  ],
  py: [/^(?:async\s+)?def\s+([A-Za-z]\w*)\s*[([]/, /^class\s+([A-Za-z]\w*)\b/],
  go: [/^func\s+([A-Za-z_]\w*)\s*[[(]/, /^type\s+([A-Za-z_]\w*)[\s[=]/],
  rust: [
    re(`^pub(?:\\([^)]*\\))?\\s+(?:(?:async|const|unsafe|extern(?:\\s+"[^"]*")?)\\s+)*(?:fn|struct|enum|trait|type|union)\\s+${NAME}`),
    re(`^pub(?:\\([^)]*\\))?\\s+(?:const|static)\\s+(?:mut\\s+)?${NAME}\\s*:`),
  ],
  java: [re(`^${mods("public|protected|abstract|final|static|sealed|non-sealed|strictfp")}(?:class|interface|enum|record|@interface)\\s+${NAME}`)],
  kotlin: [
    re(`^${mods("public|internal|open|abstract|final|sealed|data|value|inline|enum|annotation|fun|expect|actual")}(?:class|interface|object|typealias)\\s+${NAME}`),
    re(`^${mods("public|internal|inline|suspend|operator|infix|tailrec|expect|actual|external")}fun\\s+(?:<[^()]*?>\\s+)?(?:[\\w<>?.]+\\.)?${NAME}\\s*\\(`),
  ],
  swift: [re(`^${mods("public|open|internal|final|indirect")}(?:class|struct|enum|protocol|actor|typealias)\\s+${NAME}`)],
  ruby: [/^(?:class|module)\s+([A-Z]\w*(?:::[A-Z]\w*)*)/, /^def\s+([a-z]\w*[?!]?)/],
  php: [re(`^(?:(?:abstract|final|readonly)\\s+)*(?:class|interface|trait|enum)\\s+${NAME}`), /^function\s+&?\s*([A-Za-z_]\w*)\s*\(/],
};
const NOT_A_NAME = new Set("extends implements func var let fun if for while switch return sizeof operator defined".split(" "));

// C# types sit one level in when the namespace has braces; an indented one must say public or internal.
const CSHARP = /^( {0,4}|\t)((?:(?:public|internal|static|abstract|sealed|partial|readonly|ref|unsafe)\s+)*)(?:record\s+(?:class\s+|struct\s+)?|class\s+|interface\s+|struct\s+|enum\s+)([A-Za-z_]\w*)/;

// C: each type word must be followed by a separator, so there is only one way to read a line.
const C_TYPE = "(?:[A-Za-z_]\\w*(?:::[A-Za-z_]\\w*)*(?:<[^<>()]*>)?[\\s*&]+)+";
const C_FUNCTION = re(`^${C_TYPE}([A-Za-z_]\\w*)\\s*\\(`);
const C_METHOD = re(`^${C_TYPE}(?:[A-Za-z_]\\w*::)+~?([A-Za-z_]\\w*)\\s*\\(`);
const C_NOT_FUNCTION = /^(?:return|if|else|while|for|switch|sizeof|typedef|using|case|new|delete|throw|goto|namespace)\b/;
const C_TAG = /^(?:typedef\s+)?(?:struct|enum|union|class)\s+([A-Za-z_]\w*)\s*(?:final\s*)?(?:\{|$|:(?!:))/;
const C_TYPEDEF = /^typedef\b[^;(){}]*?\b([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*;/;
const C_TYPEDEF_FN = /^typedef\b[^;(]*\(\s*\*\s*([A-Za-z_]\w*)\s*\)/;

// A `/` here starts a regular expression, not a division: what is in it must not open a string or a comment.
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%>~^]|\breturn)\s*$/;

/**
 * Read past comments and strings. `inside[n]`: the line starts in a block
 * comment or a multi-line string, so a name there is text. `code[n]`: the line
 * with comments and string contents taken out. `lost`: something never closed,
 * so the tracker misread the file somewhere.
 */
function scan(lines, lang) {
  const inside = new Array(lines.length).fill(false);
  const code = new Array(lines.length).fill("");
  const block = lang !== "py" && lang !== "ruby";
  const hash = lang === "py" || lang === "ruby" || lang === "php";
  const multi = lang === "py" ? ['"""', "'''"] : lang === "js" || lang === "go" ? ["`"]
    : lang === "java" || lang === "kotlin" || lang === "swift" ? ['"""'] : [];
  let open = null; // what closes the comment or string we are in
  let raw = false; // the open string has no backslash escapes
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n];
    if (lang === "ruby") {
      if (open === "=end") { inside[n] = true; if (l.startsWith("=end")) open = null; continue; }
      if (l.startsWith("=begin")) { inside[n] = true; open = "=end"; continue; }
    }
    inside[n] = open !== null;
    let kept = "";
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (open) {
        if (c === "\\" && !raw && open !== "*/") i++;
        else if (l.startsWith(open, i)) { i += open.length - 1; if (open !== "*/") kept += open; open = null; }
        continue;
      }
      if (c === "\\") { i++; continue; }
      if (hash && c === "#") break;
      const starts = multi.find((q) => l.startsWith(q, i));
      if (starts) {
        open = starts;
        raw = (lang === "go" && starts === "`") || lang === "kotlin" || (lang === "py" && /r[bf]?$/i.test(l.slice(Math.max(0, i - 2), i)));
        kept += starts; i += starts.length - 1; continue;
      }
      if (block && c === "/" && l[i + 1] === "/") break;
      if (block && c === "/" && l[i + 1] === "*") { open = "*/"; raw = false; kept += " "; i++; continue; }
      // Rust: `'a` is a lifetime; only `'x'` and `'\n'` are characters.
      if (lang === "rust" && c === "'" && !/^'(?:\\[^']{1,10}|[^'\\])'/.test(l.slice(i, i + 14))) { kept += c; continue; }
      if (c === '"' || c === "'") { // closes on its own line, or runs to the end of it
        const before = l.slice(Math.max(0, i - 2), i);
        const plain = (lang === "csharp" && before.includes("@")) || (lang === "rust" && /r#?$/.test(before)) || (lang === "py" && /r[bf]?$/i.test(before));
        for (i++; i < l.length && l[i] !== c; i++) if (l[i] === "\\" && !plain) i++;
        kept += c + c;
        continue;
      }
      if (lang === "js" && c === "/" && BEFORE_REGEX.test(l.slice(Math.max(0, i - 12), i))) {
        let set = false;
        for (i++; i < l.length && (set || l[i] !== "/"); i++) {
          if (l[i] === "\\") i++;
          else if (l[i] === "[") set = true;
          else if (l[i] === "]") set = false;
        }
        kept += "/ /";
        continue;
      }
      kept += c;
    }
    code[n] = kept;
  }
  return { inside, code, lost: open !== null };
}

// An import or a re-export names somebody else's definition.
const IMPORTS = /^\s*(?:import\b|export\s+(?:type\s+)?\{|export\s*\*)/;
function withoutImports(code) {
  let held = 0; // lines of an open `import {` so far
  return code.map((l) => {
    if (held) { held = l.includes("}") || held >= MAX_EXPORT_LINES ? 0 : held + 1; return ""; }
    if (!IMPORTS.test(l)) return l;
    if (l.includes("{") && !l.includes("}")) held = 1;
    return "";
  });
}

function languageDefinitions(lines, lang, inside) {
  const out = [];
  const add = (name, listed = true) => { if (name && !NOT_A_NAME.has(name)) out.push({ name, listed }); };
  const local = new Set(); // JS: what this file itself declares at the top, for `export { a, b }`
  const named = [];
  let exporting = null;    // JS: the lines of an `export {` that is still open
  let typedefOpen = false;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (inside[n] || line.length > MAX_LINE) continue;
    if (lang === "js") {
      const decl = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\b\s*\*?|class\b|const\b|let\b|var\b|interface\b|type\b|enum\b)\s*([A-Za-z_$][\w$]*)/.exec(line);
      if (decl) local.add(decl[1]);
      if (exporting) {
        // `from` makes it a re-export: somebody else's definition.
        if (line.startsWith("}")) { if (!/\bfrom\b/.test(line)) named.push(...exporting.join(",").split(",")); exporting = null; }
        else if (exporting.length < MAX_EXPORT_LINES) exporting.push(line.replace(/\/\/.*$/, ""));
        continue;
      }
      if (/^export\s*\{\s*$/.test(line)) { exporting = []; continue; }
      const one = /^(?:export\s*|module\.exports\s*=\s*)\{([^{}]*)\}\s*;?\s*(?:\/\/.*)?$/.exec(line);
      if (one) { named.push(...one[1].split(",")); continue; }
    }
    if (lang === "csharp") {
      const m = CSHARP.exec(line);
      if (m && (!m[1] || /\b(?:public|internal)\b/.test(m[2]))) add(m[3]);
      continue;
    }
    if (lang === "c" || lang === "header") {
      const header = lang === "header";
      const code = line.replace(/\/\/.*$|\/\*.*$/, "").trimEnd();
      if (!C_NOT_FUNCTION.test(code) && !code.endsWith(";")) {
        const method = C_METHOD.exec(code);
        const fn = method ?? C_FUNCTION.exec(code);
        // `static` in a source file is private to it; in a header it is shared.
        if (fn) add(fn[1], !method && (header || !/^static\b/.test(code)));
      }
      if (header) {
        const tag = C_TAG.exec(code), type = C_TYPEDEF_FN.exec(code) ?? C_TYPEDEF.exec(code);
        if (tag) add(tag[1]);
        if (type) add(type[1]);
        if (/^typedef\s+(?:struct|enum|union)\b/.test(code) && !code.includes(";")) typedefOpen = true;
        else if (typedefOpen && code.startsWith("}")) { add(/^\}\s*([A-Za-z_]\w*)\s*;/.exec(code)?.[1]); typedefOpen = false; }
      }
      continue;
    }
    if (lang === "ruby") add(/^\s*def\s+(?:self\.)?([a-z_]\w*[?!]?)/.exec(line)?.[1], false); // a method, for the gate
    if (lang === "go") {
      add(/^func\s+\([^)]*\)\s*([A-Za-z_]\w*)\s*[[(]/.exec(line)?.[1], false); // a method: only with its receiver
    }
    for (const p of PATTERNS[lang]) {
      const m = p.exec(line);
      if (!m) continue;
      if (lang === "go" && (m[1] === "main" || m[1] === "init")) break;
      add(lang === "ruby" && m[1] === "self" ? null : m[1]);
      break;
    }
  }
  for (const part of named) {
    const m = /^\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*$/.exec(part);
    if (m && local.has(m[1]) && m[2] !== "default") add(m[2] ?? m[1]);
  }
  return out;
}

/**
 * Every definition in one file's text: `[{ name, listed }]`. `ext` picks the
 * language (".ts" or "ts"); an unknown one gets only the any-language words,
 * on every line that does not start like a comment.
 */
export function definitionsIn(text, ext) {
  const lines = String(text ?? "").replace(/^﻿/, "").split(/\r?\n/);
  const out = [];
  const lang = LANGUAGE[String(ext ?? "").replace(/^\./, "").toLowerCase()];
  const read = lang ? scan(lines, lang) : null;
  // A misread must not hide a real definition from the plan score: fall back to the plain lines.
  for (const l of read && !read.lost ? withoutImports(read.code) : lines) {
    if (COMMENT_START.test(l)) continue;
    for (const m of l.matchAll(ANY_NAMED)) out.push({ name: m[1], listed: false });
    const top = ANY_TOP.exec(l);
    if (top) out.push({ name: top[1], listed: false });
  }
  if (lang) out.push(...languageDefinitions(lines, lang, read.inside));
  return out;
}

// ---------------------------------------------------------------- the project's folder

const MAX_SPRINTS = 200;
const real = (p) => { try { return realpathSync(p); } catch { return null; } };
const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** The folders `verify record` stored with its proofs: this sprint's, else the newest earlier ledger's. */
function recordedScopes(dataDir) {
  const read = (sprint) => {
    try {
      const file = join(dataDir, "sprints", sprint, LEDGER_BASENAME);
      const st = statSync(file);
      if (st.size > MAX_FILE_BYTES * 4) return null;
      const scopes = Object.values(JSON.parse(readFileSync(file, "utf8"))).map((e) => e?.scope).filter((x) => typeof x === "string");
      return scopes.length ? { scopes, at: st.mtimeMs } : null;
    } catch { return null; }
  };
  const current = read("current");
  if (current) return current.scopes;
  let names = [];
  try { names = readdirSync(join(dataDir, "sprints")).slice(0, MAX_SPRINTS); } catch { return []; }
  return names.map(read).filter(Boolean).sort((a, b) => b.at - a.at)[0]?.scopes ?? [];
}

/**
 * Where the project sits inside the repository at `root` ("" = all of it).
 * Never from the working directory: `cd src/util` once left a map of one file.
 * The session's own project folder wins (CLAUDE_PROJECT_DIR, set by Claude
 * Code), then what the data folder recorded. Two recorded projects give the
 * folder they share, so a doubt shows more and never less.
 */
export function scopeOf(dataDir, root) {
  const top = real(root);
  if (!top) return "";
  const session = process.env.CLAUDE_PROJECT_DIR ? real(process.env.CLAUDE_PROJECT_DIR) : null;
  if (session === top) return "";
  if (session?.startsWith(top + sep)) {
    const scope = relative(top, session).replace(/\\/g, "/");
    if (!scope.startsWith(".claude/")) return scope; // a worktree is not the project
  }
  const parts = recordedScopes(dataDir).map((x) => x.replace(/\\/g, "/").split("/").filter(Boolean));
  if (!parts.length) return "";
  let shared = 0;
  while (parts[0][shared] !== undefined && parts.every((p) => p[shared] === parts[0][shared])) shared++;
  const scope = parts[0].slice(0, shared).join("/");
  return scope && !scope.split("/").includes("..") && isDir(join(top, scope)) ? scope : "";
}

// ---------------------------------------------------------------- the map

const cleanPath = (p) => String(p).replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "").replace(/^\.$/, "");
const isSkipped = (rel) => {
  const parts = rel.split("/");
  const base = parts.pop();
  return parts.some((p) => SKIP_DIRS.has(p.toLowerCase())) || SKIP_FILES.some((r) => r.test(base));
};
const sharedRank = (rel) => {
  const parts = rel.toLowerCase().split("/");
  const stem = parts.pop().replace(/\.[^.]*$/, "");
  return [...parts, stem].some((p) => SHARED.has(p)) ? 0 : 1;
};
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function readSources(root, files) {
  const found = [];
  let read = 0, unread = 0, skipped = 0, bytes = 0;
  for (const rel of files) {
    try {
      const st = lstatSync(join(root, rel)); // lstat: a link may point outside the project
      if (!st.isFile()) continue;
      if (st.size > MAX_FILE_BYTES || read >= MAX_FILES || bytes + st.size > MAX_TOTAL_BYTES) { unread++; continue; }
      const text = readFileSync(join(root, rel), "utf8");
      if (/@generated|DO NOT EDIT|<auto-generated/.test(text.slice(0, 600))) { skipped++; continue; }
      read++; bytes += st.size;
      const names = [...new Set(definitionsIn(text, extname(rel)).filter((d) => d.listed).map((d) => d.name))];
      if (names.length) found.push({ rel, names });
    } catch { unread++; }
  }
  return { found, read, unread, skipped };
}

const fileText = (f) => `${f.file} ${f.names.join(", ")}${f.more ? ` +${f.more} more` : ""}`;
const folderLine = (f) => `${f.folder}/: ${f.files.map(fileText).join("; ")}`;

function lastLine(m) {
  const bits = m.scope ? [`paths are from ${m.scope}/ (the rest of the repository is not shown)`] : [];
  bits.push(`read ${m.read} file${m.read === 1 ? "" : "s"}`);
  if (!m.folders.length && !m.left_out && m.read) bits.push("no top-level definitions found in them");
  if (m.left_out) bits.push(`${m.left_out} left out by the ${m.budget} character budget (see them with --path <folder>)`);
  // A real source folder can be called `target` or `coverage`: never let it vanish without a word.
  if (m.skipped) bits.push(`${m.skipped} skipped as tests, generated, vendored or build files (search them with Grep)`);
  if (m.unread) bits.push(`${m.unread} not read (too large or past the read limit: search them with Grep)`);
  if (m.missing.length) bits.push(`no tracked files under ${m.missing.join(", ")}`);
  const types = Object.entries(m.uncovered).sort((a, b) => b[1] - a[1] || compare(a[0], b[0]));
  if (types.length) {
    const shown = types.slice(0, 8).map(([e, n]) => `.${e} (${n})`).join(", ");
    bits.push(`not covered, so search these with Grep: ${shown}${types.length > 8 ? `, ${types.length - 8} more types` : ""}`);
  }
  const other = Object.entries(m.other).sort((a, b) => b[1] - a[1] || compare(a[0], b[0]));
  const others = other.reduce((n, [, c]) => n + c, 0);
  if (others) bits.push(`${others} file${others === 1 ? "" : "s"} of other types not read (${other.slice(0, 5).map(([e]) => `.${e}`).join(", ")})`);
  return `map: ${bits.join("; ")}`;
}

/**
 * The map of one project folder, cut to the budget (the whole text, last line
 * included; the last line is printed even when it alone is over).
 * `opts.paths` are folders or files relative to `root`; `opts.scope` is where
 * `root` sits in its repository, to be said in the last line.
 */
export function codeMap(root, opts = {}) {
  const budget = opts.budget ?? DEFAULT_BUDGET;
  // Untracked files too (#28): before the first commit nothing is tracked, and
  // the map read 0 files with no reason given. Ignored files stay out.
  const git = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 30_000 });
  if (git.status !== 0 || typeof git.stdout !== "string") {
    return { error: `git could not list the files of ${root} (${git.error?.code ?? `exit ${git.status}`}): fix git there, or search the code with Grep before writing each \`gives:\`` };
  }
  const paths = (opts.paths ?? []).map(cleanPath);
  const under = (rel, p) => !p || rel === p || rel.startsWith(`${p}/`);
  const tracked = git.stdout.split("\0").filter(Boolean);
  const missing = paths.filter((p) => !tracked.some((rel) => under(rel, p)));
  const uncovered = {};
  const other = {};
  const sources = [];
  let skippedByName = 0;
  for (const rel of tracked) {
    if (paths.length && !paths.some((p) => under(rel, p))) continue;
    const ext = extname(rel).slice(1).toLowerCase();
    if (isSkipped(rel)) { if (LANGUAGE[ext]) skippedByName++; continue; }
    if (LANGUAGE[ext]) sources.push(rel);
    else if (UNCOVERED.has(ext)) uncovered[ext] = (uncovered[ext] ?? 0) + 1;
    else if (ext && !NOT_CODE.has(ext)) other[ext] = (other[ext] ?? 0) + 1;
  }
  // Shared code first, and before the read limit, so a big project loses its leaves and not its libraries.
  sources.sort((a, b) => sharedRank(a) - sharedRank(b) || compare(a, b));
  const { found, read, unread, skipped } = readSources(root, sources);

  const map = { folders: [], budget, read, unread, skipped: skipped + skippedByName, left_out: 0, missing, uncovered, other, scope: opts.scope ?? "" };
  // The last line is longest when everything is left out: hold that much back for it.
  let room = budget - lastLine({ ...map, left_out: found.length }).length - 1; // and its newline
  const byFolder = new Map();
  for (const { rel, names } of found) {
    const slash = rel.lastIndexOf("/");
    const folder = slash < 0 ? "." : rel.slice(0, slash);
    const entry = { file: rel.slice(slash + 1), names: names.slice(0, MAX_NAMES), ...(names.length > MAX_NAMES ? { more: names.length - MAX_NAMES } : {}) };
    const open = byFolder.get(folder);
    const cost = open ? fileText(entry).length + 2 : folderLine({ folder, files: [entry] }).length + 1;
    if (cost > room) { map.left_out++; continue; }
    room -= cost;
    if (open) open.files.push(entry);
    else {
      const added = { folder, shared: sharedRank(rel) === 0, files: [entry] };
      byFolder.set(folder, added);
      map.folders.push(added);
    }
  }
  return map;
}

export function renderMap(map) {
  return [...map.folders.map(folderLine), lastLine(map)].join("\n") + "\n";
}

// ---------------------------------------------------------------- CLI

const USAGE = "  Usage: map [--budget <chars>] [--path <folder>]... [--json]\n";

export function main(dataDir, args = []) {
  const fail = (code, msg) => {
    process.stderr.write(`shipyard-data map: ${msg}\n${code === 2 ? USAGE : ""}`);
    process.exitCode = code;
    return code;
  };
  const opts = { paths: [] };
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") { json = true; continue; }
    if (a !== "--budget" && a !== "--path") return fail(2, `unknown argument "${a}"`);
    const v = args[++i];
    if (v === undefined || v.startsWith("--")) return fail(2, `${a} needs a value`);
    if (a === "--budget") {
      if (!/^\d+$/.test(v) || Number(v) < 1) return fail(2, `--budget takes a number of characters, not "${v}"`);
      opts.budget = Math.min(Number(v), MAX_BUDGET);
      continue;
    }
    const p = v.replace(/\\/g, "/");
    if (isAbsolute(v) || p.startsWith("/") || /^[A-Za-z]:/.test(p) || p.split("/").includes("..")) {
      return fail(2, `--path takes a folder inside the project, written from the project's folder (src/cart), not "${v}"`);
    }
    opts.paths.push(p);
  }
  const repo = repoFor(dataDir);
  if (!repo) return fail(3, "this data folder records no git repository: run it from the project it belongs to, or search the code with Grep before writing each `gives:`");
  const scope = scopeOf(dataDir, repo);
  const map = codeMap(scope ? join(repo, scope) : repo, { ...opts, scope });
  if (map.error) return fail(3, map.error);
  process.stdout.write(json ? JSON.stringify(map) + "\n" : renderMap(map));
  return 0;
}
