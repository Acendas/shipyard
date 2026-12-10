/**
 * The id a person sees (4.1).
 *
 * A project that keeps its work in a tracker thinks in the tracker's keys.
 * Shipyard's own ids (S012, E003, T044) stay the keys of every file, event and
 * command; this module only answers "what is this record called over there",
 * so a board, a review or a progress line can show `PROJ-123 (S012)`.
 *
 * A leaf on purpose: tracker.mjs imports version.mjs, and both print ids, so
 * neither can be imported here. Only the record's own `ticket:` field counts
 * (written by `tracker link` and `tracker pull`); `external_refs` also holds
 * tickets a record merely mentions and is never used for a name.
 *
 * A record with no ticket is shown exactly as before, so a project without a
 * tracker sees no change.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIRS = ["epics", "stories", "features", "bugs", "tasks", "ideas"];
const ID_RE = /^(IDEA-\d+|[A-Za-z]+-?[A-Za-z0-9]*?\d+[a-z]?)(?=-|\.md$)/;

function frontmatter(text) {
  if (!text.startsWith("---")) return "";
  const end = text.indexOf("\n---", 3);
  return end === -1 ? "" : text.slice(3, end);
}

function scalar(block, key) {
  for (const line of block.split(/\r?\n/)) {
    if (!line.startsWith(key + ":")) continue;
    return line.slice(key.length + 1).replace(/\s+#.*$/, "").trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

/** Map of Shipyard id -> the record's own ticket key. Records with none are absent. One pass over the spec folders. */
export function displayIds(dataDir) {
  const map = new Map();
  if (!dataDir) return map;
  for (const sub of DIRS) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith(".md") || n.startsWith(".")) continue;
      let text;
      try { text = readFileSync(join(dataDir, "spec", sub, n), "utf8"); } catch { continue; }
      const block = frontmatter(text);
      const ticket = scalar(block, "ticket");
      // YAML's ways of writing "nothing" are not a ticket key.
      if (!ticket || /^(~|null|none)$/i.test(ticket)) continue;
      const id = scalar(block, "id") || (n.match(ID_RE) || [])[1] || "";
      if (id && !map.has(id)) map.set(id, ticket);
    }
  }
  return map;
}

/** The ticket key of one id, or "". */
export function ticketOf(map, id) {
  return (map && map.get(String(id))) || "";
}

/** `PROJ-123 (S012)` when the record has a ticket, else the id unchanged. */
export function showId(map, id) {
  const t = ticketOf(map, id);
  return t ? `${t} (${id})` : String(id);
}

/** The short name for a place with no room for both: the ticket when there is one, else the id. */
export function shortId(map, id) {
  return ticketOf(map, id) || String(id);
}
