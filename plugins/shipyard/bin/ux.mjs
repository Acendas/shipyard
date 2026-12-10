/**
 * ux.mjs — look things up in the bundled UX knowledge base.
 *
 * The pages live at bin/assets/ux/<folder>/<page>.md. This file reads them
 * with a small hand-written frontmatter reader (no YAML library, no
 * dependencies) so a skill can ask for one rule and its key numbers instead
 * of opening whole pages.
 *
 * pages()      -> [{ stem, rel, title, description, tags, status, check, platforms, numbers }]
 * brief(stem)  -> the page's rule and key numbers (frontmatter end up to the first "# " heading)
 * main(args)   -> exit code (0 ok, 1 nothing found, 2 usage / unknown page)
 *
 * This verb works outside any project, so it needs no data dir; a --data-dir
 * given out of habit is dropped, not searched for.
 *
 *   ux find <words...>       pages where every word appears (path, title, description, tags)
 *   ux brief <stem...>       the rule and key numbers of each page
 *   ux page <stem...>        absolute path of each page, to open it in full
 *   ux grep <term>           stems whose text contains the term
 *   ux numbers [stem...]     the numbers the pages state: "cited: <source id>" or "(unverified)"
 *   ux coverage              pages per folder and how many have a deterministic check
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const UX_DIR = join(dirname(fileURLToPath(import.meta.url)), "assets", "ux");

// ---------------------------------------------------------------------------
// Frontmatter reader: linear, one pass per value, no regex with a line break
// inside a repeated group.
// ---------------------------------------------------------------------------

// Split on commas that sit outside quotes and outside [] / {}.
function splitTop(s) {
  const out = [];
  let q = null, depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === "\\" && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") {
      // An apostrophe inside a plain word is not a quote opener.
      if (i === 0 || /[\s,\[{:]/.test(s[i - 1])) q = c;
    } else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}

// Index of the bracket that closes s[0] (which is `open`), or -1.
function findClose(s, open, close) {
  let q = null, depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === "\\" && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || (c === "'" && (i === 0 || /[\s,\[{:]/.test(s[i - 1])))) q = c;
    else if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function unquote(s) {
  const t = s.trim();
  if (t[0] === '"') {
    let out = "";
    for (let i = 1; i < t.length; i++) {
      const c = t[i];
      if (c === "\\" && i + 1 < t.length) {
        const n = t[++i];
        out += n === "n" ? "\n" : n === "t" ? "\t" : n;
      } else if (c === '"') return out;
      else out += c;
    }
    return out; // unterminated: keep what was read
  }
  if (t[0] === "'") {
    let out = "";
    for (let i = 1; i < t.length; i++) {
      if (t[i] === "'") {
        if (t[i + 1] === "'") { out += "'"; i++; } else return out;
      } else out += t[i];
    }
    return out;
  }
  return t;
}

// A value: [flow, list], { flow: map } or a scalar (plain or quoted).
function parseValue(raw) {
  const s = raw.trim();
  if (s[0] === "[") {
    const end = findClose(s, "[", "]");
    const inner = end === -1 ? s.slice(1) : s.slice(1, end);
    return splitTop(inner).map((x) => x.trim()).filter((x) => x !== "").map(parseValue);
  }
  if (s[0] === "{") {
    const end = findClose(s, "{", "}");
    const inner = end === -1 ? s.slice(1) : s.slice(1, end);
    const map = {};
    for (const part of splitTop(inner)) {
      const i = part.indexOf(":");
      if (i === -1) continue;
      const key = unquote(part.slice(0, i));
      if (key) map[key] = parseValue(part.slice(i + 1));
    }
    return map;
  }
  return unquote(s);
}

/**
 * parsePage(text) -> { fm, body }
 * fm: top-level keys. `numbers` is a list of flow maps. Other block lists
 * (`sources:`) are skipped on purpose; nothing here reads them.
 */
export function parsePage(text) {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/);
  const fm = {};
  if (lines[0] === undefined || lines[0].trimEnd() !== "---") return { fm, body: lines.join("\n") };
  let end = -1;
  for (let i = 1; i < lines.length; i++) if (lines[i].trimEnd() === "---") { end = i; break; }
  if (end === -1) return { fm, body: lines.join("\n") };
  let block = null; // key of the block list being read
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    if (/^\s/.test(line)) {
      if (block === "numbers") {
        const t = line.trim();
        if (t.startsWith("- {")) fm.numbers.push(parseValue(t.slice(1)));
      }
      continue;
    }
    const c = line.indexOf(":");
    if (c <= 0) { block = null; continue; }
    const key = line.slice(0, c).trim();
    const rest = line.slice(c + 1).trim();
    if (rest === "") {
      block = key;
      if (key === "numbers") fm.numbers = [];
      continue;
    }
    block = null;
    fm[key] = parseValue(rest);
  }
  return { fm, body: lines.slice(end + 1).join("\n") };
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

function asList(v) { return Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : []; }
function isTrue(v) { return v === true || String(v).trim().toLowerCase() === "true"; }

function normalizeNumber(n) {
  const name = String(n.name ?? "");
  const what = String(n.what ?? n.name ?? "");
  const value = String(n.value ?? "");
  const source = String(n.source ?? "").trim();
  const flagged = String(n.verified ?? "").trim().toLowerCase();
  // "cited" means only that the page names a source. No person has reviewed the
  // pages, so nothing here may claim a number was verified. The knowledge base
  // marks an unchecked one with `source: unverified`; no source reads the same.
  const cited = source !== "" && !(flagged === "false" || flagged === "no") && !/unverified/i.test(`${source} ${name} ${what} ${value}`);
  return { name, what, value, unit: String(n.unit ?? ""), source, cited };
}

function normalizeCheck(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  return { method: String(c.method ?? ""), deterministic: isTrue(c.deterministic), how: String(c.how ?? "") };
}

function walk(root) {
  const out = [];
  let folders = [];
  try { folders = readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const d of folders.filter((x) => x.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    let files = [];
    try { files = readdirSync(join(root, d.name)); } catch { continue; }
    for (const f of files.filter((x) => x.endsWith(".md")).sort()) out.push({ folder: d.name, file: f });
  }
  return out;
}

function loadAll(root) {
  return walk(root).map(({ folder, file }) => {
    const abs = join(root, folder, file);
    let text = "";
    try { text = readFileSync(abs, "utf8"); } catch { /* an unreadable page shows up with no title; the tests catch it */ }
    const { fm, body } = parsePage(text);
    return {
      stem: file.slice(0, -3),
      rel: `${folder}/${file}`,
      folder,
      abs,
      title: typeof fm.title === "string" ? fm.title : "",
      description: typeof fm.description === "string" ? fm.description : "",
      tags: asList(fm.tags),
      status: typeof fm.status === "string" ? fm.status : "",
      check: normalizeCheck(fm.check),
      platforms: asList(fm.platforms),
      numbers: Array.isArray(fm.numbers) ? fm.numbers.filter((n) => n && typeof n === "object").map(normalizeNumber) : [],
      body,
      text,
    };
  });
}

/** pages([root]) -> the list, sorted by folder then stem. `root` is for tests. */
export function pages(root = UX_DIR) {
  return loadAll(root).map(({ stem, rel, title, description, tags, status, check, platforms, numbers }) =>
    ({ stem, rel, title, description, tags, status, check, platforms, numbers }));
}

function briefOf(p) {
  const L = [`== ${p.stem} · ${p.title} · status: ${p.status}`];
  const bits = [];
  if (p.check) bits.push(`check: ${p.check.method} (${p.check.deterministic ? "deterministic" : "judged"}): ${p.check.how}`);
  if (p.platforms.length) bits.push(`platforms: ${p.platforms.join(", ")}`);
  if (bits.length) L.push(bits.join(" | "));
  const body = [];
  for (const line of p.body.split(/\r?\n/)) {
    if (line.startsWith("# ")) break;
    body.push(line);
  }
  const text = body.join("\n").trim();
  if (text) L.push("", text);
  return L.join("\n");
}

/** brief(stem[, root]) -> text, or null when the page does not exist. */
export function brief(stem, root = UX_DIR) {
  const p = loadAll(root).find((x) => x.stem === stem);
  return p ? briefOf(p) : null;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

// Drop `--data-dir <v>` and `--data-dir=<v>`: other verbs take it, this one reads no project.
function withoutDataDir(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--data-dir") i++;
    else if (!args[i].startsWith("--data-dir=")) out.push(args[i]);
  }
  return out;
}

function closest(stem, all) {
  const s = stem.toLowerCase();
  const sub = all.filter((p) => p.stem.includes(s) || (s.length >= 4 && s.includes(p.stem)));
  if (sub.length) return sub.slice(0, 5).map((p) => p.stem);
  const words = s.split("-").filter((w) => w.length >= 4);
  return all.filter((p) => words.some((w) => p.stem.includes(w))).slice(0, 5).map((p) => p.stem);
}

function table(rows) {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((c, i) => String(c).padEnd(w[i])).join("  ").trimEnd());
}

const USAGE = [
  "usage: ux find <words...> | brief <stem...> | page <stem...> | grep <term> | numbers [stem...] | coverage",
].join("\n");

/**
 * main(args[, io]) -> exit code. `io` ({ out, err } writers) is for tests; the
 * default is the process streams. The caller applies the returned code.
 */
export function main(args = [], io = {}) {
  const out = io.out ?? ((s) => process.stdout.write(s));
  const err = io.err ?? ((s) => process.stderr.write(s));
  const root = io.root ?? UX_DIR;
  const [verb, ...rest] = withoutDataDir(args);
  const all = loadAll(root);

  // Every stem must exist before anything is printed: a half answer next to an error is easy to misread.
  const resolve = (stems) => {
    const found = [];
    for (const stem of stems) {
      const p = all.find((x) => x.stem === stem);
      if (!p) {
        const near = closest(stem, all);
        err(`ux: no page named "${stem}".${near.length ? ` Closest: ${near.join(", ")}.` : ""}\n`);
        return null;
      }
      found.push(p);
    }
    return found;
  };

  if (verb === "find") {
    const words = rest.map((w) => w.toLowerCase()).filter(Boolean);
    if (!words.length) { err(USAGE + "\n"); return 2; }
    const hits = all.filter((p) => {
      const hay = `${p.rel} ${p.title} ${p.description} ${p.tags.join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    if (!hits.length) { err(`ux: nothing matches "${words.join(" ")}".\n`); return 1; }
    out(hits.map((p) => `${p.stem}  ${p.description}`).join("\n") + "\n");
    return 0;
  }

  if (verb === "brief") {
    if (!rest.length) { err(USAGE + "\n"); return 2; }
    const found = resolve(rest);
    if (!found) return 2;
    out(found.map(briefOf).join("\n\n") + "\n");
    return 0;
  }

  if (verb === "page") {
    if (!rest.length) { err(USAGE + "\n"); return 2; }
    const found = resolve(rest);
    if (!found) return 2;
    out(found.map((p) => p.abs).join("\n") + "\n");
    return 0;
  }

  if (verb === "grep") {
    const term = rest.join(" ").trim().toLowerCase();
    if (!term) { err(USAGE + "\n"); return 2; }
    const hits = all.filter((p) => p.text.toLowerCase().includes(term));
    if (!hits.length) { err(`ux: no page contains "${term}".\n`); return 1; }
    out(hits.map((p) => p.stem).join("\n") + "\n");
    return 0;
  }

  if (verb === "numbers") {
    let chosen = all.filter((p) => p.numbers.length);
    if (rest.length) {
      const found = resolve(rest);
      if (!found) return 2;
      chosen = found;
    }
    const rows = [["page", "what", "value", "unit", "status"]];
    for (const p of chosen) {
      for (const n of p.numbers) rows.push([p.stem, n.what, n.value, n.unit || "-", n.cited ? `cited: ${n.source}` : "(unverified)"]);
    }
    if (rows.length === 1) { out(rest.length ? "no numbers on these pages\n" : "no numbers in the pages\n"); return 0; }
    out(table(rows).join("\n") + "\n");
    return 0;
  }

  if (verb === "coverage") {
    const by = new Map();
    for (const p of all) {
      const c = by.get(p.folder) ?? { pages: 0, deterministic: 0 };
      c.pages++;
      if (p.check && p.check.deterministic) c.deterministic++;
      by.set(p.folder, c);
    }
    const rows = [["folder", "pages", "deterministic check"]];
    let n = 0, d = 0;
    for (const [folder, c] of by) { rows.push([folder, c.pages, c.deterministic]); n += c.pages; d += c.deterministic; }
    rows.push(["total", n, d]);
    out(table(rows).join("\n") + "\n");
    return 0;
  }

  err(USAGE + "\n");
  return 2;
}

// Run directly: `node ux.mjs find touch target`.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
