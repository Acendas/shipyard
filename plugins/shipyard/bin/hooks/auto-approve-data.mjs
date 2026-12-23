/**
 * PreToolUse hook: auto-approve Edit/Write to Shipyard data files +
 * gate "claim of success" terminal-cursor writes.
 *
 * Original mandate. Works around Claude Code permission bugs (#39973,
 * #41763) where Edit/Write to plugin data dirs trigger permission prompts
 * at wave boundaries. A PreToolUse hook returning
 * `permissionDecision: "allow"` runs before the permission evaluator and
 * short-circuits the prompt.
 *
 * Deterministic-state deny (v2.9.0). Model Write/Edit to the pipeline
 * state files — EXECUTE-CURSOR.md, REVIEW-CURSOR.md, PROGRESS.md,
 * HANDOFF.md — is DENIED outright with a pointer to
 * `shipyard-data cursor advance|pause|escalate|noop`. The CLI is the only
 * writer; it runs the same terminal-evidence gate and stale-cycle guard
 * in-process (bin/cursor-cli.mjs), appends the pipeline event, and
 * rewrites the cursor atomically — so the event log and the cursor can no
 * longer disagree, and the v2.6.0 hook-era gates (evaluateTerminalGate /
 * evaluateLoopLeakGuard, still exported by terminal-gate.mjs for
 * compatibility) execute on
 * every advance instead of only on writes the model happened to route
 * through Write/Edit. This supersedes — and is strictly stronger than —
 * the v2.6.0 terminal-cursor gate and stale-cycle guard that
 * previously ran here; both incidents (confedit 2026-05-19 inline bypass,
 * acme-app leaked-wakeup phantom start) are blocked at this layer because
 * the model cannot author cursor state at all.
 *
 * CLI-owned frontmatter keys (gap-closer). shipyard-data has typed atomic
 * mutators for feature/task/idea/backlog/config frontmatter (`feature set`,
 * `feature set-status`, `task set-status`, `task append-verify`,
 * `idea set-status`, `backlog set`, `config set`/`set-model`/`set-effort`, ...) —
 * docs/shipyard-dev.md repeatedly calls hand-editing that frontmatter "the
 * perl-glue corruption class" (welded/duplicated keys), but nothing
 * enforced it: a live customer's entire auto-approve log showed 236 allow /
 * 764 pass / 0 deny. This is a THIRD deny class, narrower than the two
 * above: it denies Edit/MultiEdit (never Write — creating a brand-new
 * task/idea file by hand is a documented required flow) targeting
 * spec/features/*.md, spec/tasks/*.md, spec/ideas/*.md, backlog/BACKLOG.md,
 * or config.md, and ONLY when the edited text contains a CLI-owned key at
 * (near-)line-start. Body prose and non-owned keys on the same files stay
 * normal Edit-tool surface — a false DENY here is worse than a miss, so
 * detection is deliberately conservative.
 *
 * STDOUT CONTRACT: outputs JSON to stdout when approving OR denying. When
 * the file is outside the data dir and not a cursor path, returns 0
 * silently and lets the default permission evaluator decide.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { parseFrontmatterList } from "../frontmatter-list.mjs";
import { globToRe } from "../risk.mjs";
import { basename, dirname, join, resolve as pathResolve, sep } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  dataDirContains,
  logBreadcrumb,
  logEvent,
  resolveShipyardData,
} from "../_hook_lib.mjs";

const LOG_NAME = ".auto-approve.log";

// Pipeline state files with a single deterministic writer (the
// shipyard-data CLI / the render-progress pipeline). Model writes to these
// under sprints/current/ are denied — see the v2.9.0 header note.
const CLI_OWNED_BASENAMES = new Set([
  ".shipyard-version",
  "EXECUTE-CURSOR.md",
  "REVIEW-CURSOR.md",
  "PROGRESS.md",
  "HANDOFF.md",
  // v-perf-P1: the verification-evidence ledger (bin/verify-ledger.mjs) —
  // the CLI computes tree-id/porcelain state itself so the model cannot
  // fabricate a clean-tree claim; hand-authoring this file would defeat
  // that guarantee.
  ".verification-ledger.json",
  "metrics.json",
  "metrics.md",
  // v4 (F026): the chained-discuss queue — bin/discuss-queue.mjs is the single
  // writer; a model edit would desync position/status from what `next` hands out.
  ".discuss-queue.json",
  // v4.18: the question queue of an asynchronous discussion — bin/discuss-questions.mjs
  // is the single writer (ids, answer cursor and waiting times live in it).
  ".discuss-questions.json",
  // v4 (F022): the migration journal that makes `migrate --reverse` exact.
  ".migration-v4.json",
  // v4.2 (E004): the business risk profile — bin/risk.mjs is the single writer
  // (`shipyard-data risk profile add-harm|remove-harm`); a hand edit could drop
  // a harm's human gate without an event.
  "risk-profile.json",
  // after 4.0.3: where the project's knowledge lives — bin/sources.mjs is the single writer
  // (`shipyard-data sources add|remove|always|none`, each with the owner's answer).
  "sources.json",
  // 4.0.7: the design system's decision and the owner's sign-off, with the hash of what was signed.
  // bin/design-system.mjs is the single writer; the values, rules and pages beside it are edited freely.
  "design-system.json",
  // after 4.0.7: whether the guided tutorial was offered and taken — bin/init-data.mjs and
  // `shipyard-data quick finish` are the writers; the offer line is shown once because of it.
  "onboarding.json",
  // 4.1: the owner's go for one branch or pull request per story (bin/deliver.mjs, written
  // only with their words), the ticket-shape profile (bin/authoring.mjs, same rule) and the
  // impact map of a plan (bin/impact.mjs validates each entry before it is stored).
  "deliver.json",
  "authoring.json",
  ".impact.json",
  // after 4.1: the owner's go for scratch refs on the runner's remote (bin/runner-push.mjs, written only with their words).
  "runner-push.json",
  // after 4.1: the ports given to builders (bin/port.mjs); a hand edit could give one port twice.
  ".ports.json",
]);

// After 4.1.1: written only by `rubric accept|add|set|remove|done-rule add|remove --answer`; guarded at the data folder's root only.
const OWNER_RULE_FILES = new Set(["rubric.md", "done.md"]);

// v3.7.0: the two skill-mutex lock files are now CLI-owned too —
// bin/skill-lock.mjs is the single writer (shipyard-data lock
// acquire|release|check|status). Kept as a separate set (rather than
// merged into CLI_OWNED_BASENAMES) because the deny hint text differs —
// see the basename branch below.
const LOCK_BASENAMES = new Set([".active-session.json", ".active-execution.json", ".active-discuss.json"]);

// v-frontmatter-gap: CLI-owned feature/task/idea/backlog/config frontmatter
// keys. Keyed by the exact key name; value is the hint naming the CLI
// command(s) that own it, printed verbatim in the deny reason. Grouped by
// owning CLI per docs/shipyard-dev.md's "CLI surface (current)" section —
// keep this in sync when a new typed mutator lands there.
const FRONTMATTER_KEY_COMMANDS = Object.freeze({
  status:
    "shipyard-data story set-status <id> <status>  |  shipyard-data task set-status <TID> <status>  |  shipyard-data idea set-status <IDEA-NNN> <status>",
  rice_reach: "shipyard-data story set <id> rice_reach=<n>",
  rice_impact: "shipyard-data story set <id> rice_impact=<n>",
  rice_confidence: "shipyard-data story set <id> rice_confidence=<n>",
  rice_effort: "shipyard-data story set <id> rice_effort=<n>",
  story_points: "shipyard-data story set <id> story_points=<n>",
  epic: "shipyard-data story set <id> epic=<EID>",
  updated: "shipyard-data story set <id> updated=<ISO date>",
  synced_at: "shipyard-data story set <id> synced_at=<ISO date>",
  references: "shipyard-data story add-ref <id> <path>  |  shipyard-data story remove-ref <id> <path>",
  external_refs: "shipyard-data story add-external-ref <id> <key>",
  fix_version: "shipyard-data version set <version> <id> [--reason \"...\"]  |  shipyard-data version clear <id> --reason \"...\"",
  dependencies:
    "shipyard-data story add-dep <A> <B>  |  shipyard-data story remove-dep <A> <B>",
  tasks: "shipyard-data story set-steps <SID> <PID,PID,...>  |  shipyard-data story clear-steps <SID>",
  steps: "shipyard-data story set-steps <SID> <PID,PID,...>  |  shipyard-data story clear-steps <SID>",
  blocked_reason: 'shipyard-data task set-status <TID> blocked --reason "..."',
  blocked_since: 'shipyard-data task set-status <TID> blocked --reason "..."',
  attention_reason:
    'shipyard-data task set-status <TID> needs-attention --reason "..."',
  attention_since:
    'shipyard-data task set-status <TID> needs-attention --reason "..."',
  verify_history:
    'shipyard-data task append-verify <TID> iteration=<N> command="<cmd>" exit=<code> capture=<path>',
  graduated_to: "shipyard-data idea set-status <IDEA-NNN> graduated --to <FNNN>",
  last_groomed: "shipyard-data backlog set last_groomed <date|today>",
  product_spec_path: "shipyard-data config set product-spec-path <path>",
  models:
    "shipyard-data config set-model <think|build|orchestrate|light> <fable|opus|sonnet|haiku|inherit>",
  agent_effort:
    "shipyard-data config set-effort <build|build_trivial|fixer|operational|operational_fix|think|coordinator|simplifier> <low|medium|high|inherit>",
});

// Bounded leading whitespace (0/2/4 spaces) catches owned top-level keys while
// avoiding body prose ("...Related tasks: T001..."). Nested config block edits
// are handled separately by reading config.md and checking the enclosing block.
const FRONTMATTER_KEY_RES = new Map(
  Object.keys(FRONTMATTER_KEY_COMMANDS).map((key) => [
    key,
    new RegExp(`^[ \\t]{0,4}${key}:(?:\\s|$)`, "m"),
  ]),
);

/**
 * The owned key an edit changes, or null. A key line that is only an anchor (the same line, with the same
 * indented lines under it, on both sides) is not a change: after 4.0.2, live, an edit that added two fields
 * after `story_points: 5` was refused for "story_points", and the session went looking for another anchor.
 */
function ownedKeyChanged(toolName, toolInput) {
  const blocks = (text, re) => {
    const lines = String(text).split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      const own = [lines[i].trimEnd()];
      const indent = lines[i].match(/^[ \t]*/)[0].length;
      for (let j = i + 1; j < lines.length && lines[j].trim() && lines[j].match(/^[ \t]*/)[0].length > indent; j++) own.push(lines[j].trimEnd());
      out.push(own.join("\n"));
    }
    return out.sort().join("\n\u0000");
  };
  for (const { oldString, newString } of editPairs(toolName, toolInput)) {
    for (const [key, re] of FRONTMATTER_KEY_RES) {
      if (!re.test(oldString) && !re.test(newString)) continue;
      const line = new RegExp(re.source);
      if (blocks(oldString, line) !== blocks(newString, line)) return key;
    }
  }
  return null;
}

function editPairs(toolName, toolInput) {
  if (toolName === "MultiEdit" && Array.isArray(toolInput.edits)) {
    return toolInput.edits.map((e) => ({
      oldString: e?.old_string || "",
      newString: e?.new_string || "",
    }));
  }
  return [{
    oldString: toolInput.old_string || "",
    newString: toolInput.new_string || "",
  }];
}

function enclosingTopLevelBlock(content, index) {
  const prefix = content.slice(0, index);
  let found = null;
  const re = /^([A-Za-z_][A-Za-z0-9_]*):\s*$/gm;
  for (let m; (m = re.exec(prefix)) !== null;) found = m[1];
  return found;
}

function findOwnedConfigNestedKey(filePath, toolName, toolInput, shipyardData) {
  if (filePath !== join(shipyardData, "config.md")) return null;
  let content;
  try {
    content = readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
  for (const { oldString, newString } of editPairs(toolName, toolInput)) {
    if (!oldString || oldString === newString) continue;
    let index = content.indexOf(oldString);
    while (index !== -1) {
      const block = enclosingTopLevelBlock(content, index);
      if (block === "models" || block === "agent_effort") return block;
      index = content.indexOf(oldString, index + Math.max(1, oldString.length));
    }
  }
  return null;
}

/**
 * fixI (rev-F2 N-B): `fix_from:` marks a fix step, and a wave of fix steps skips its build and tests,
 * so only `sprint fix-step add` / `adopt` write it. An Edit, MultiEdit or Write to a step file that adds
 * the key or changes its value is refused; one that keeps the line as it is (an anchor, a full rewrite of
 * a fix step) or removes it passes. Returns true when refused.
 */
const FIX_FROM_HINT = 'shipyard-data sprint fix-step add --story <S###> --title "<t>" --from review|milestone|gap|journey|mutation  |  shipyard-data sprint fix-step adopt --story <S###> --commits <a..b>';
function fixFromOf(text) {
  const m = String(text ?? "").match(/^[ \t]{0,4}fix_from:[ \t]*(.*)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
}
function fixFromForged(toolName, toolInput, filePath, shipyardData) {
  if (!/\.md$/i.test(filePath)) return false;
  const specDir = join(shipyardData, "spec");
  if (!dataDirContains(filePath, join(specDir, "steps")) && !dataDirContains(filePath, join(specDir, "tasks"))) return false;
  if (toolName === "Write") {
    const now = fixFromOf(toolInput.content);
    if (now === null) return false;
    let before = null;
    try { before = fixFromOf(readFileSync(filePath, "utf8")); } catch { before = null; }
    return now !== before;
  }
  if (toolName === "Edit" || toolName === "MultiEdit") {
    for (const { oldString, newString } of editPairs(toolName, toolInput)) {
      const now = fixFromOf(newString);
      if (now !== null && now !== fixFromOf(oldString)) return true;
    }
  }
  return false;
}

function isFrontmatterOwnedPath(filePath, shipyardData) {
  if (/\.md$/i.test(filePath)) {
    const specDir = join(shipyardData, "spec");
    if (
      dataDirContains(filePath, join(specDir, "stories")) ||
      dataDirContains(filePath, join(specDir, "steps")) ||
      dataDirContains(filePath, join(specDir, "features")) ||
      dataDirContains(filePath, join(specDir, "tasks")) ||
      dataDirContains(filePath, join(specDir, "ideas"))
    ) {
      return true;
    }
  }
  if (filePath === join(shipyardData, "backlog", "BACKLOG.md")) return true;
  if (filePath === join(shipyardData, "config.md")) return true;
  return false;
}

// Mirror the matcher in hooks.json. CLAUDE.md's "mirror the tool allowlist"
// rule exists because these drifted for months in the past — the MultiEdit
// gap is the cautionary tale. Test in test_auto_approve_data.mjs asserts
// these match the hooks.json matcher string.
const GUARDED_TOOLS = new Set(["Edit", "Write", "NotebookEdit", "MultiEdit"]);

function expandTilde(p) {
  if (!p) return p;
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) return pathResolve(homedir(), p.slice(2));
  return p;
}

/**
 * Equivalent of Python's os.path.realpath: resolve symlinks in any
 * existing prefix of the path, then append the unresolved tail. Critical
 * for symlink-escape defense — if a Write targets `<sd>/evil/pwned.txt`
 * where `<sd>/evil` is a symlink pointing outside `<sd>`, we MUST resolve
 * the symlink even though `pwned.txt` doesn't exist yet.
 *
 * Algorithm:
 *  1. Try realpathSync on the full path. If it succeeds, return.
 *  2. On ENOENT, walk up to the deepest existing ancestor, realpath that,
 *     then re-append the unresolved suffix.
 *  3. If even the root doesn't resolve, fall back to pathResolve (no
 *     symlink resolution, but at least an absolute path).
 */
function tryRealpath(p) {
  if (!p) return null;
  const expanded = expandTilde(p);
  try {
    return realpathSync(expanded);
  } catch {
    // walk up looking for an existing ancestor
    const segments = [];
    let current = pathResolve(expanded);
    while (true) {
      try {
        const realParent = realpathSync(current);
        // Re-append the segments we walked past, in original order
        return segments.length === 0
          ? realParent
          : pathResolve(realParent, ...segments.reverse());
      } catch {
        const parent = dirname(current);
        if (parent === current) break;
        segments.push(basename(current));
        current = parent;
      }
    }
    try {
      return pathResolve(expanded);
    } catch {
      return null;
    }
  }
}

/**
 * True when this very session holds the discuss lock and no execution lock.
 * Strict on the session id: a lock without one, or a call without one, is
 * never treated as a match — a sprint's builders running beside a discussion
 * must not be refused.
 */
export function discussOnly(dataDir, sessionId) {
  const session = String(sessionId ?? "").trim();
  if (!session) return false;
  const held = (base) => {
    try {
      const o = JSON.parse(readFileSync(join(dataDir, base), "utf8"));
      return Boolean(o && o.skill && !o.cleared && String(o.session_id ?? "").trim() === session);
    } catch { return false; }
  };
  return held(".active-discuss.json") && !held(".active-execution.json");
}

/**
 * May a discussion write this project file? Its rule files always
 * (`CLAUDE.md`, `AGENTS.md`, `.claude/rules/`: Phase 6 amends them after the
 * owner says so); beyond
 * that only what the owner listed in config.md (`discuss_writable: [docs/decisions.md, docs/design/**]`),
 * the documents where this project records its decisions. A pattern matches
 * the path from any folder down (`docs/game-design.md` matches
 * `/any/where/project/docs/game-design.md`).
 */
export function discussMayWrite(dataDir, filePath) {
  const p = String(filePath).replace(/\\/g, "/");
  if (/(^|\/)\.claude\/rules\//.test(p) || /(^|\/)(CLAUDE|AGENTS)\.md$/.test(p)) return true; // the project's own rule files
  let patterns = [];
  try {
    const m = readFileSync(join(dataDir, "config.md"), "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/);
    patterns = m ? parseFrontmatterList(m[1], "discuss_writable").items : [];
  } catch { patterns = []; }
  if (!patterns.length) return false;
  const segs = p.split("/").filter(Boolean);
  for (const raw of patterns) {
    const re = globToRe(raw);
    if (!re) continue;
    for (let i = 0; i < segs.length; i++) if (re.test(segs.slice(i).join("/"))) return true;
  }
  return false;
}

/**
 * Is this path part of the project a discussion must not edit? After 4.0.2, live: a discussion drafted three
 * story texts in its own scratch folder (under the system's temp folder) and each write was refused as "a
 * project file"; the drafts then went into the data folder instead and stayed there. The project is its
 * folder (`.project-root`) and the repository that folder is in. When neither is known the old answer stands
 * (everything outside the data folder), except a temp folder, which is never the project.
 */
export function insideProject(dataDir, filePath) {
  const p = String(filePath);
  const under = (root) => Boolean(root) && (p === root || p.startsWith(root.endsWith(sep) ? root : root + sep));
  let root = "";
  try { root = tryRealpath(readFileSync(join(dataDir, ".project-root"), "utf8").trim()) || ""; } catch { root = ""; }
  if (!root && process.env.CLAUDE_PROJECT_DIR) root = tryRealpath(process.env.CLAUDE_PROJECT_DIR) || "";
  if (root) {
    if (under(root)) return true;
    for (let d = root, up = dirname(d); up !== d; d = up, up = dirname(d)) {
      if (existsSync(join(up, ".git"))) return under(up);
    }
    return false;
  }
  for (const t of [tmpdir(), "/tmp", "/private/tmp"]) { if (under(tryRealpath(t) || t)) return false; }
  return true;
}

/**
 * A Shipyard helper never writes into Shipyard's own folder. Seen live: a unit writer on the light model sent its
 * test file to the path of the test rules it had just been told to read. Outside the project, so the platform asked
 * the person for permission and an unattended build stood still until they answered. Refused here instead, before
 * any other rule, for a path however it is spelled (`..`, a link, a notebook). True when the call was refused.
 */
async function refusedPluginWrite(hookInput, toolName, raw) {
  if (!raw || !hookInput?.agent_id || !/(^|:)shipyard-[\w-]+$/.test(String(hookInput?.agent_type ?? ""))) return false;
  let pluginRoot = null, target = null;
  try {
    pluginRoot = tryRealpath(pathResolve(dirname(fileURLToPath(import.meta.url)), "..", ".."));
    const abs = pathResolve(String(hookInput?.cwd || process.cwd()), String(raw));
    target = tryRealpath(abs) || tryRealpath(dirname(abs)) && join(tryRealpath(dirname(abs)), basename(abs)) || abs;
  } catch { return false; }
  // macOS and Windows disks ignore letter case: a path spelled in another case is the same file.
  const fold = (p) => (process.platform === "darwin" || process.platform === "win32" ? String(p).toLowerCase() : String(p));
  const within = (p, root) => fold(p) === fold(root) || fold(p).startsWith(fold(root) + sep);
  if (!pluginRoot || !target || !within(target, pluginRoot)) return false;
  let data = null;
  try { data = tryRealpath(await resolveShipyardData()); } catch { data = null; }
  if (data && within(target, data)) return false; // a data folder kept inside the plugin folder
  if (data) {
    try { logBreadcrumb(data, LOG_NAME, "deny", [toolName, target, "plugin_own_file"]); } catch { /* best-effort */ }
    try { logEvent(data, "plugin_file_write_refused", { tool: toolName, file: basename(target), agent: String(hookInput.agent_type).slice(0, 60) }); } catch { /* best-effort */ }
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: "Shipyard: a helper aimed a file at Shipyard's own folder instead of the project. It was not written, and the helper goes on.",
    additionalContext: "That path is a file of the Shipyard plugin (a reference you were told to read), not a file of the project. Do not write there. Write your file at its path inside the project folder you work in, as your step file names it." } }));
  return true;
}

export async function run(hookInput, _env) {
  const toolName = hookInput?.tool_name || "";
  if (!GUARDED_TOOLS.has(toolName)) return 0;

  const toolInput = hookInput?.tool_input;
  if (!toolInput || typeof toolInput !== "object") return 0;

  if (await refusedPluginWrite(hookInput, toolName, toolInput.file_path || toolInput.notebook_path || "")) return 0;

  const filePathRaw = toolInput.file_path || "";
  if (!filePathRaw) return 0;

  // Reject `..` segments before resolution (defense in depth — symlink
  // escapes are still caught by realpath() containment, but a pre-check
  // also rejects path-traversal payloads that don't even involve symlinks).
  const normalizedSlashes = filePathRaw.replace(/\\/g, "/");
  if (normalizedSlashes.split("/").includes("..")) return 0;

  const filePath = tryRealpath(filePathRaw);
  if (!filePath) return 0;

  let shipyardData = await resolveShipyardData();
  if (!shipyardData) return 0;

  shipyardData = tryRealpath(shipyardData);
  if (!shipyardData) return 0;

  // Review 413 #9: the ports record is shared by every project of this install, in the plugin data root
  // beside projects/. Outside the data folder, so guarded here by its exact path.
  if (basename(dirname(shipyardData)) === "projects" && tryRealpath(filePath) === join(dirname(dirname(shipyardData)), ".ports.json")) {
    logBreadcrumb(shipyardData, LOG_NAME, "deny", [toolName, filePath, "cli_owned_state"]);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
      permissionDecisionReason: ".ports.json is the ports given to builders of every project; its single writer is the shipyard-data CLI. Do not Write/Edit it. Use instead: shipyard-data port --for <step> | port --release <name> | port list" } }));
    return 0;
  }

  if (dataDirContains(filePath, shipyardData)) {
    // Deterministic-state deny (v2.9.0). These files have exactly one
    // writer — the shipyard-data CLI (which runs the terminal-evidence
    // gate + stale-cycle guard in-process on every advance). A model
    // Write/Edit here is either an outdated skill body or an improvising
    // model routing around the pipeline; both get the same answer.
    const base = basename(filePath);
    // 4.1: every sprint's delivery record (`<data>/deliver/<sprint>.json`) is CLI-owned. Its name is the
    // sprint's, so it is guarded by folder, not by basename. A hand-written record with every unit
    // "merged", or no units at all, would pass the archive gate on work nobody delivered.
    if (dataDirContains(filePath, join(shipyardData, "deliver"))) {
      logBreadcrumb(shipyardData, LOG_NAME, "deny", [toolName, filePath, "cli_owned_state"]);
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            "deliver/ holds each sprint's delivery record (the plan, the cut branches and their shas, the pull requests); its single writer is the shipyard-data CLI. " +
            "Do not Write/Edit it. Use instead:\n" +
            "  - the plan:            shipyard-data deliver plan [--onto <branch>]\n" +
            "  - the branches:        shipyard-data deliver cut\n" +
            "  - what the host shows: shipyard-data deliver record <unit> --pr <url> --state <state>\n" +
            '  - the owner says wait: shipyard-data deliver park <unit|all> --answer "<their words>"\n' +
            "  - where it stands:     shipyard-data deliver status   |   shipyard-data deliver next",
        },
      }));
      return 0;
    }
    // After 4.1.1: the project's rubric rows and done rules at the data folder's root are written only by
    // `shipyard-data rubric accept|add|done-rule add --answer` (the owner's word). Guarded by exact path: a done.md deeper
    // in the data folder (a spec note) is not this file. Two string compares, no I/O.
    if (dirname(filePath) === shipyardData && OWNER_RULE_FILES.has(base)) {
      logBreadcrumb(shipyardData, LOG_NAME, "deny", [toolName, filePath, "cli_owned_state"]);
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            `${base} holds the rules this project's owner accepted; its single writer is the shipyard-data CLI, with the owner's words. ` +
            "Do not Write/Edit it. Use instead:\n" +
            "  - the proposals:  shipyard-data rubric propose\n" +
            '  - accept one:     shipyard-data rubric accept <rp-id> --answer "<the owner\'s words>" [--done-rule] [--must]\n' +
            '  - a rule of the owner\'s own: shipyard-data rubric add --kind <code|tests|ui> --rule "<rule>" --answer "<the owner\'s words>" [--must]\n' +
            '  - replace a plugin rule for this project: shipyard-data rubric add --kind <code|tests|ui> --id <rb-id> --rule "<the project\'s rule>" --answer "<the owner\'s words>" [--must]\n' +
            '  - change a row (must or draft, kind, words): shipyard-data rubric set <id> [--must|--draft] [--kind <code|tests|ui>] [--rule "<rule>"] --answer "<the owner\'s words>"\n' +
            '  - take a row out:  shipyard-data rubric remove <id> --answer "<the owner\'s words>"\n' +
            '  - say no to a proposal: shipyard-data rubric reject <rp-id> --answer "<the owner\'s words>"\n' +
            '  - a done rule:     shipyard-data rubric done-rule add|remove "<line>" --answer "<the owner\'s words>"',
        },
      }));
      return 0;
    }
    if (CLI_OWNED_BASENAMES.has(base)) {
      logBreadcrumb(shipyardData, LOG_NAME, "deny", [
        toolName,
        filePath,
        "cli_owned_state",
      ]);
      let reason;
      if (base === ".verification-ledger.json") {
        reason = `${base} is the verification-evidence ledger with a single writer — the shipyard-data CLI, ` +
          "which computes the tree-id and porcelain state itself so this file can't carry a fabricated " +
          "clean-tree claim. Do not Write/Edit it. Use instead:\n" +
          "  - record a pass:  shipyard-data verify record --key <k> --command <literal> --exit <n> --capture <path>\n" +
          "  - check freshness: shipyard-data verify check --key <k> --command <literal> [--ttl-hours <n>]";
      } else if (base === "metrics.json" || base === "metrics.md") {
        reason = `${base} is CLI-owned metrics state. metrics.json is authoritative and metrics.md is generated. ` +
          "Do not Write/Edit it. Use instead:\n" +
          "  - record retro metrics: shipyard-data metrics record-retro sprint=<sprint-NNN> ...\n" +
          "  - regenerate summary:   shipyard-data metrics regenerate\n" +
          "  - velocity is recorded by shipyard-data archive-sprint <sprint-NNN>";
      } else if (base === "design-system.json") {
        reason = "design-system.json is the owner's decision about this project's design system and the hash of what they signed; it has a single writer, the shipyard-data CLI. " +
          "Do not Write/Edit it. Edit tokens.json, rules.json, DESIGN-SYSTEM.md and the component pages beside it, then:\n" +
          "  - what is left:   shipyard-data design-system check\n" +
          '  - the sign-off:   shipyard-data design-system approve --answer "<the owner\'s words>"\n' +
          '  - their own, or none: shipyard-data design-system adopt --path <p> --answer "…"   |   shipyard-data design-system none --answer "…"';
      } else if (base === "onboarding.json") {
        reason = "onboarding.json records whether this project was offered the guided tutorial and whether it was taken; it has a single writer, the shipyard-data CLI. " +
          "Do not Write/Edit it. The offer is read with `shipyard-data onboarding status`; a finished tutorial run records itself with `shipyard-data quick finish`.";
      } else if (base === "sources.json") {
        reason = "sources.json is where this project's knowledge lives, as its owner said it; it has a single writer, the shipyard-data CLI. " +
          "Do not Write/Edit it. Use instead, with the owner's own words:\n" +
          "  - see it:            shipyard-data sources list\n" +
          "  - the question:      shipyard-data sources suggest\n" +
          '  - name a place:      shipyard-data sources add "<name>" --holds "<what it holds>" [--tool <word>|--path <folder>|--url <address>] [--always] --answer "<their words>"\n' +
          '  - drop one, or all:  shipyard-data sources remove "<name>" --answer "…"   |   shipyard-data sources none --answer "…"';
      } else {
        reason = `${base} is deterministic pipeline state with a single writer — the shipyard-data CLI. ` +
          "Do not Write/Edit it. Use instead:\n" +
          "  - advance a stage:  shipyard-data cursor advance <execute|review> <stage> [k=v ...] [--note \"...\"]\n" +
          "  - pause:            shipyard-data cursor pause <execute|review> --note \"...\"\n" +
          "  - escalate:         shipyard-data cursor escalate <execute|review> reason=<short>\n" +
          "  - already-complete: shipyard-data cursor noop <execute|review>\n" +
          "PROGRESS.md is auto-rendered from the event log; HANDOFF.md is retired (pause state lives in the cursor).";
      }
      const response = {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: reason,
        },
      };
      process.stdout.write(JSON.stringify(response));
      return 0;
    }
    if (LOCK_BASENAMES.has(base)) {
      logBreadcrumb(shipyardData, LOG_NAME, "deny", [
        toolName,
        filePath,
        "cli_owned_state",
      ]);
      const response = {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            `${base} is a skill-mutex lock file with a single writer — the shipyard-data CLI. ` +
            "Do not Write/Edit it. Skill locks are CLI-owned — use shipyard-data lock acquire|release|check.",
        },
      };
      process.stdout.write(JSON.stringify(response));
      return 0;
    }

    if (fixFromForged(toolName, toolInput, filePath, shipyardData)) {
      logBreadcrumb(shipyardData, LOG_NAME, "deny", [toolName, filePath, "cli_owned_frontmatter_key:fix_from"]);
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            'Shipyard: "fix_from:" marks a fix step and is written by a command, not by hand. ' +
            `Use:\n  ${FIX_FROM_HINT}\n` +
            "The rest of this file (the body, and the fields no command owns) can be edited as usual.",
        },
      }));
      return 0;
    }

    // CLI-owned frontmatter-key deny (gap-closer, see module header).
    // Edit/MultiEdit only — Write to these files stays legitimate (new
    // task/idea files, and full-body rewrites of feature/config docs).
    if (
      (toolName === "Edit" || toolName === "MultiEdit") &&
      isFrontmatterOwnedPath(filePath, shipyardData)
    ) {
      const hitKey =
        ownedKeyChanged(toolName, toolInput) ||
        findOwnedConfigNestedKey(filePath, toolName, toolInput, shipyardData);
      if (hitKey) {
        logBreadcrumb(shipyardData, LOG_NAME, "deny", [
          toolName,
          filePath,
          `cli_owned_frontmatter_key:${hitKey}`,
        ]);
        const response = {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason:
              `Shipyard: "${hitKey}:" is written by a command, not by hand (a hand edit has left doubled and joined keys before). ` +
              `Use:\n  ${FRONTMATTER_KEY_COMMANDS[hitKey]}\n` +
              "The rest of this file (the body, and the fields no command owns) can be edited as usual.",
          },
        };
        process.stdout.write(JSON.stringify(response));
        return 0;
      }
    }

    // Audit-only (v3.5.0 CLI-absorption): feature-file frontmatter and
    // BACKLOG.md are now CLI-owned surfaces (shipyard-data feature set|
    // set-status, backlog add|remove|rank|set) — skill bodies should route
    // mutations through the CLI instead of hand-Editing these files. This
    // does NOT deny the write (feature/epic *bodies* and the BACKLOG.md
    // Overrides section remain legitimate Edit-tool surface, and denying
    // here would be a false-positive on those). It only leaves a event-log
    // breadcrumb so drift back to hand-editing frontmatter is visible in
    // `shipyard-context diagnose` instead of silent.
    const featuresDir = join(shipyardData, "spec", "features");
    const storiesDir = join(shipyardData, "spec", "stories");
    const isBacklogMd = base === "BACKLOG.md";
    // `[a-z]?` covers child/sub-feature files (F071d-…md); without it a
    // hand-Edit of a sub-feature's frontmatter left no audit breadcrumb.
    const isFeatureFile =
      (/^F\d{3,}[a-z]?-.*\.md$/.test(base) && dataDirContains(filePath, featuresDir)) ||
      (/^S\d{3,}[a-z]?-.*\.md$/.test(base) && dataDirContains(filePath, storiesDir));
    if (isBacklogMd || isFeatureFile) {
      try {
        logEvent(shipyardData, "model_state_file_write", { file: filePath });
      } catch { /* audit-only, never block on it */ }
    }

    logBreadcrumb(shipyardData, LOG_NAME, "allow", [toolName, filePath, shipyardData]);
    const response = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        permissionDecisionReason: "Shipyard data file — auto-approved",
      },
    };
    process.stdout.write(JSON.stringify(response));
    return 0;
  }

  // A discussion decides what to build; it does not build (v4.20). The rule
  // was prose ("Do not start building inside /ship-discuss") and a chained
  // discussion still edited the project's docs and a test file itself: no
  // task record, no test-first, no review. While THIS session holds the
  // discuss lock and no execution lock, a project file is read-only. The one
  // exception is the project's own rule files, which Phase 6 may amend after
  // the owner says so.
  const discussing = discussOnly(shipyardData, hookInput?.session_id);
  if (discussing && insideProject(shipyardData, filePath) && !discussMayWrite(shipyardData, filePath)) {
    try { logEvent(shipyardData, "discuss_project_write_denied", { file: basename(filePath) }); } catch { /* best-effort */ }
    logBreadcrumb(shipyardData, LOG_NAME, "deny-discuss", [toolName, filePath, shipyardData]);
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason:
          `Shipyard: a discussion writes specs, never the project. ${filePath} is a project file. ` +
          "For a small change, file it and stop: `shipyard-data next-id tasks`, write <SHIPYARD_DATA>/spec/tasks/T<id>-<slug>.md (What, Done When), " +
          "then tell the owner `/ship-execute --task T<id>` — that command writes the test first, runs the suite and makes one commit. " +
          "Anything larger becomes a story. A discussion may write the project's rule files (CLAUDE.md, AGENTS.md, .claude/rules/…) and the documents the owner listed as its decision record " +
          "(`shipyard-data config set discuss-writable docs/decisions.md,docs/design/**`). If this file is where the project records decisions and it is not listed, say so to the owner; do not write it another way.",
      },
    }));
    return 0;
  }

  // A discussion writing one of the documents it may write: remember which
  // file, so `lock release discuss` can require THAT file to be committed even
  // while a sprint runs in the same folder (then a dirty file cannot otherwise
  // be attributed to anyone). Seen live: a decision record left uncommitted
  // beside a running sprint, in the way of that sprint's next merge.
  if (discussing) {
    try { logEvent(shipyardData, "discuss_wrote_project_file", { file: filePath.replace(/\\/g, "/").slice(-180), session: String(hookInput?.session_id ?? "") }); } catch { /* best-effort */ }
  }

  // Outside the data dir → let default permission evaluation proceed.
  logBreadcrumb(shipyardData, LOG_NAME, "pass", [toolName, filePath, shipyardData]);
  return 0;
}
