/**
 * PreToolUse hook (matchers: Edit|Write|NotebookEdit|MultiEdit, and Bash):
 * while /ship-execute runs, only Shipyard's own agents change the repository.
 *
 * The rule was prose only: "The orchestrator never writes, edits, or fixes
 * code directly. Always delegate." On sprints of one small step in solo mode
 * the orchestrator read "solo" as "build it myself": it wrote the test and
 * the fix with shell here-documents, `sed -i` and Python one-offs, committed
 * them, and recorded the step's return itself. No builder ran, so none of the
 * builder's discipline applied to the change. Elsewhere a general-purpose
 * agent was handed the step and committed it, outside every builder rule.
 *
 * Scope. A tool call in a session that holds the execution lock for
 * ship-execute (`.active-execution.json`, see skill-lock.mjs), made by the
 * session itself or by an agent that is not one of Shipyard's (`agent_type`
 * not `shipyard:*`). Shipyard's agents are never refused, nor is any other
 * session or any other command. While the ship-execute cursor stands at a
 * refactor stage (`sprint_refactor`, `wave_<N>_refactor`), an agent that is
 * not one of Shipyard's is not refused either: Shipyard dispatches its
 * refactor pass there as a `general-purpose` agent. The session itself stays
 * refused at every stage. Only writes to files of the repository are
 * refused: the Shipyard data folder, /tmp, `.shipyard*`, `.git/` and `.claude/`
 * (except `.claude/worktrees/`, where builders work) stay writable.
 *
 * Detected: Edit/Write/MultiEdit/NotebookEdit on a repository file; in Bash,
 * an output redirection (> >> >| &>) or `tee` onto a repository file,
 * `sed -i` / `perl -i` on one, `cp` / `mv` / `git mv` onto one, Python code
 * (`-c`, stdin or a here-document, or a script kept outside the repository)
 * that opens a repository file for writing or calls write_text / write_bytes
 * on it, `node -e` code whose write call names a repository file,
 * `git commit`, `git apply`, `git am` and `patch`. Integration
 * (`git merge`, `git rebase`, `git cherry-pick`, `git stash`, `git worktree`)
 * is never refused. Any error fails open.
 *
 * Not refused, on purpose: a target git ignores (a build log; one
 * `git check-ignore`, run only when the call would be refused; a builder's
 * worktree is still refused), a target the code builds at run time (a
 * variable, argv), a relative target after a `cd` that cannot be followed, and
 * a commit known to be in another repository (`git -C <dir>`,
 * `cd <dir> && git commit`; after a `cd` that cannot be followed a commit is
 * still refused).
 * A path with a backslash in it is not judged, so the hook does nothing on
 * Windows. It is a reminder, not a wall: `rm`, `touch`, a script file and
 * other ways to write are not looked for.
 *
 * The land-now lane (`/ship-execute --task T###`, references/mode-task.md) is
 * built in the session itself. It is known from what the CLI wrote: the cursor
 * stands at `single_task` and records `task: T###`
 * (`cursor advance execute single_task task=<ID>`), and that task's record in
 * `spec/tasks/` has a land-now kind. A sprint step run alone (`--task P###`)
 * goes to a builder and stays refused.
 *
 * Two commits of the session's own are Shipyard's flow, and each passes only
 * under the flow's own condition for it (a write elsewhere in the same command
 * is still refused):
 *   - preflight's initial commit (ship-execute SKILL.md, Pre-flight step 3),
 *     while `git log -1` fails in the repository, the same test that step
 *     uses: "`git log -1` — fails → no commits";
 *   - the readiness residue commit, when the command is the one
 *     `readiness-check` printed as `commit_dirty` and recorded since the
 *     execution lock was taken (readiness-commit.mjs): the same words, with
 *     or without a leading `cd <root> &&`, a trailing `2>&1`, and in either
 *     quote style. A record that cannot be read lets nothing through.
 */
import { readFileSync, readdirSync, realpathSync, existsSync, statSync } from "node:fs";
import { join, resolve as resolvePath, isAbsolute, dirname, relative, sep, basename } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { logEvent } from "../_hook_lib.mjs";
import { LOCK_FILES } from "../skill-lock.mjs";
import { normalizeStage } from "../pipeline-stages.mjs";
import { readReadinessCommit } from "../readiness-commit.mjs";
import { TASK_KINDS } from "../vocab.mjs";

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const EXECUTE_CURSOR = join("sprints", "current", "EXECUTE-CURSOR.md");
const REFACTOR_STAGES = new Set(["sprint_refactor", "wave_refactor"]);

export const ORCHESTRATOR_REFUSED = (what) =>
  `Shipyard: refused (${what}). While /ship-execute runs, this session is the orchestrator, and the orchestrator never writes, edits or commits repository files: not a one-line fix, not a test, not in solo mode. ` +
  "Every step is built by a Shipyard builder agent: `shipyard:shipyard-disciplined-builder` for a step that proves itself, `shipyard:shipyard-unit-writer` for a code-only step (`Verify: deferred`). Dispatch it the way the `dispatching-task-loop` playbook says (its section Which agent picks the agent): name it `builder-<step id>`, take model and effort from `shipyard-data resolve-model build --subject <step id>`, and in solo mode omit `isolation` so it builds in place on the working branch. " +
  "The builder writes the test or the code its step names, runs the probe when the step has one, commits, and records its own `shipyard-data task-return`; you then run the orchestrator-side gate (`shipyard-data step accept-return`). " +
  "A later fix (a review finding, a failing test, a leftover change) goes back to that builder with SendMessage, or to a new builder for a fix step (`shipyard-data sprint fix-step add`). Never hand the change to a general-purpose agent, and never record `task-return` for a step no builder built. " +
  "Files outside the repository (the Shipyard data folder, /tmp) stay writable.";

export const LAND_NOW_HINT =
  " If this run is a land-now task (`/ship-execute --task T###`), it is built in this session once the cursor records it: `shipyard-data cursor advance execute single_task task=<ID>`, or at that stage `shipyard-data cursor set execute task=<ID>`.";

export const FOREIGN_AGENT_REFUSED = (type, what) =>
  `Shipyard: refused (${what}). While /ship-execute runs, only Shipyard's own agents change the repository, and this agent (${type || "unknown type"}) is not one of them. ` +
  "Do not change repository files by any other means. Finish without the change and say in your reply that it has to be built by a Shipyard builder agent, which the orchestrator dispatches.";

/** True for one of Shipyard's own agents (`shipyard:shipyard-disciplined-builder`, ...). */
export function isShipyardAgent(hookInput) {
  const t = String(hookInput?.agent_type ?? "");
  return /^shipyard[\w.-]*:/.test(t) || /(^|:)shipyard-[\w-]+$/.test(t);
}

/** True when the execution lock is held by ship-execute for this session. A lock or a call with no session id matches nothing. */
export function executeHeld(dataDir, sessionId) {
  const session = String(sessionId ?? "").trim();
  if (!dataDir || !session) return false;
  try {
    const o = JSON.parse(readFileSync(join(dataDir, LOCK_FILES.execution), "utf8"));
    if (!o || o.cleared || o.skill !== "ship-execute") return false;
    return String(o.session_id ?? "").trim() === session;
  } catch {
    return false;
  }
}

/** { stage, task } as the CLI wrote them on the ship-execute cursor, or null. */
function cursorFields(dataDir) {
  try {
    const text = readFileSync(join(dataDir, EXECUTE_CURSOR), "utf8");
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fm) return null;
    const field = (k) => { const m = fm[1].match(new RegExp(`^${k}:[ \\t]*["']?([\\w-]+)["']?[ \\t]*$`, "m")); return m ? m[1] : ""; };
    return { stage: field("stage"), task: field("task") };
  } catch {
    return null;
  }
}

/**
 * True for a land-now run: the cursor stands at `single_task`, records a task
 * `T###`, and that task's record in spec/tasks has a land-now kind.
 */
export function landNowRun(dataDir) {
  if (!dataDir) return false;
  try {
    const c = cursorFields(dataDir);
    if (!c || c.stage !== "single_task" || !/^T\d+$/.test(c.task)) return false;
    const dir = join(dataDir, "spec", "tasks");
    const name = readdirSync(dir).find((x) => x.endsWith(".md") && (x.startsWith(`${c.task}-`) || x === `${c.task}.md`));
    if (!name) return false;
    const fm = readFileSync(join(dir, name), "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const kind = fm && fm[1].match(/^kind:[ \t]*["']?([\w-]+)["']?[ \t]*$/m);
    return !!kind && TASK_KINDS.includes(kind[1]);
  } catch {
    return false;
  }
}

/** When the execution lock was taken (its `started`, in ms), or null when it cannot be read. */
function lockStarted(dataDir) {
  try {
    const t = Date.parse(String(JSON.parse(readFileSync(join(dataDir, LOCK_FILES.execution), "utf8"))?.started ?? ""));
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

/**
 * May the session's own `git commit` in this command run? Preflight's initial
 * commit while `git log -1` fails; the readiness residue commit when the
 * command is exactly the recorded one, recorded since the lock was taken.
 */
export function commitAllowed(command, root, dataDir, opts = {}) {
  try {
    git(root, ["log", "-1"]);
  } catch {
    return true;
  }
  const rec = dataDir ? readReadinessCommit(dataDir) : null;
  const started = dataDir ? lockStarted(dataDir) : null;
  if (!rec || started === null || Date.parse(rec.at) < started) return false;
  const ran = String(command).trim();
  const want = rec.command.trim();
  if (ran === want) return true;
  // An expansion means different things in different quotes: such a record matches letter for letter only.
  if (/[$`\\]/.test(want)) return false;
  const cwd = opts.cwd || root;
  return commandShape(ran, cwd, root) === commandShape(want, root, root);
}

function real(p) {
  try { return realpathSync(p); } catch { return p; }
}

/**
 * A command as its words: quotes and descriptor copies (`2>&1`) are gone, and
 * so is a leading `cd` into the repository's root. Any other difference stays.
 */
function commandShape(command, cwd, root) {
  const cmds = parseShell(command).filter((c) => !c.sub)
    .map((c) => [c.argv.map((w) => w.text), c.redirs.map((r) => [r.op, r.target]), c.heredocs, c.herestrings]);
  const first = cmds[0]?.[0] ?? [];
  if (cmds.length > 1 && first.length === 2 && first[0] === "cd" && !cmds[0][1].length && !/[$`~]/.test(first[1])) {
    const to = resolvePath(cwd, first[1]);
    if (to === root || real(to) === real(root)) cmds.shift();
  }
  return JSON.stringify(cmds);
}

/** True when the ship-execute cursor stands at `sprint_refactor` or `wave_<N>_refactor`. */
export function refactorStage(dataDir) {
  if (!dataDir) return false;
  try {
    const stage = cursorFields(dataDir)?.stage;
    return !!stage && REFACTOR_STAGES.has(normalizeStage("ship-execute", stage)?.key);
  } catch {
    return false;
  }
}

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 4000 }).trim();
}

/** The main checkout's root (a worktree resolves to the checkout it belongs to), or null. */
export function repoRoot(cwd) {
  try {
    const out = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).split("\n").pop();
    if (out && !out.startsWith("-")) {
      const common = isAbsolute(out) ? out : resolvePath(cwd, out);
      if (basename(common) === ".git") return dirname(common);
    }
  } catch { /* fall through */ }
  try {
    const top = git(cwd, ["rev-parse", "--show-toplevel"]);
    return top || null;
  } catch {
    return null;
  }
}

function inside(p, root) {
  const rel = relative(root, p);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** True when `path` (relative to `cwd`) names a file of the repository at `root`. */
export function repoFile(path, cwd, root, dataDir = null) {
  if (path === undefined || path === null || !root) return false;
  const p = String(path).trim();
  if (!p || p.startsWith("~") || p.startsWith("-") || /[$`*?]/.test(p)) return false;
  if (/["'\n\r|;<>^\\]/.test(p)) return false; // a script or an expression, not a file name
  if (p === "/dev/null" || p.startsWith("/dev/") || p.startsWith("/proc/")) return false;
  const abs = isAbsolute(p) ? resolvePath(p) : resolvePath(cwd || root, p);
  if (dataDir && inside(abs, resolvePath(dataDir))) return false;
  if (!inside(abs, root)) return false;
  const rel = relative(root, abs);
  if (rel === "") return false;
  const parts = rel.split(sep);
  if (parts[0] === ".git" || parts[0].startsWith(".shipyard")) return false;
  if (parts[0] === ".claude" && parts[1] !== "worktrees") return false;
  return true;
}

// ---------------------------------------------------------------- shell ----

function skipParens(src, i) {
  // src[i] === "(" ; returns the index after its matching ")"
  let depth = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "'") { const j = src.indexOf("'", i + 1); i = j === -1 ? n : j + 1; continue; }
    if (c === '"') { i++; while (i < n && src[i] !== '"') { if (src[i] === "\\") i++; i++; } i++; continue; }
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth === 0) return i + 1; }
    i++;
  }
  return n;
}

// Words that may stand before `[[` in a command.
const TEST_LEAD = new Set(["if", "while", "until", "elif", "!", "then", "do", "else", "{", "time"]);

/**
 * Split a shell command into simple commands:
 *   { argv: [{text, quoted}], redirs: [{op, target}], heredocs: [body], herestrings: [text] }
 * Not a shell: enough to see what a command writes. Quotes, escapes, $(...),
 * backticks and here-documents are followed; what it cannot follow stays a word.
 * `(( ... ))` is skipped and `<` `>` inside `[[ ... ]]` are comparisons. A
 * subshell's `(` and `)` come out as empty commands with `sub: 1` / `sub: -1`.
 */
export function parseShell(src) {
  src = String(src ?? "");
  const cmds = [];
  const n = src.length;
  let i = 0;
  const newCmd = () => ({ argv: [], redirs: [], heredocs: [], herestrings: [] });
  let cur = newCmd();
  let word = null;
  let pending = null; // redirection operator waiting for its word
  let inTest = false; // between `[[` and `]]`
  const heredocQueue = [];

  const startWord = (quoted = false) => { if (word === null) word = { text: "", quoted }; if (quoted) word.quoted = true; };
  const endWord = () => {
    if (word === null) return;
    if (pending) {
      if (pending === "<<" || pending === "<<-") heredocQueue.push({ delim: word.text, strip: pending === "<<-", cmd: cur });
      else if (pending === "<<<") cur.herestrings.push(word.text);
      else cur.redirs.push({ op: pending, target: word.text });
      pending = null;
    } else {
      if (!word.quoted && word.text === "[[" && cur.argv.every((w) => TEST_LEAD.has(w.text))) inTest = true;
      else if (!word.quoted && word.text === "]]") inTest = false;
      cur.argv.push(word);
    }
    word = null;
  };
  const endCmd = () => {
    endWord();
    pending = null;
    inTest = false;
    if (cur.argv.length || cur.redirs.length || cur.heredocs.length || cur.herestrings.length) cmds.push(cur);
    cur = newCmd();
  };
  const readHeredocs = () => {
    while (heredocQueue.length) {
      const h = heredocQueue.shift();
      const lines = [];
      while (i < n) {
        let j = src.indexOf("\n", i);
        if (j === -1) j = n;
        const line = src.slice(i, j);
        i = j + 1;
        if ((h.strip ? line.replace(/^\t+/, "") : line) === h.delim) break;
        lines.push(line);
      }
      h.cmd.heredocs.push(lines.join("\n"));
    }
  };

  while (i < n) {
    const c = src[i];
    if (c === "\\") {
      if (src[i + 1] === "\n") { i += 2; continue; }
      startWord(true);
      if (i + 1 < n) word.text += src[i + 1];
      i += 2;
      continue;
    }
    if (c === "'") {
      const j = src.indexOf("'", i + 1);
      const end = j === -1 ? n : j;
      startWord(true);
      word.text += src.slice(i + 1, end);
      i = end + 1;
      continue;
    }
    if (c === '"') {
      startWord(true);
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === "\\" && i + 1 < n && '"\\$`\n'.includes(src[i + 1])) { word.text += src[i + 1]; i += 2; continue; }
        if (src[i] === "$" && src[i + 1] === "(") { const j = skipParens(src, i + 1); word.text += src.slice(i, j); i = j; continue; }
        if (src[i] === "`") { const j = src.indexOf("`", i + 1); const e = j === -1 ? n : j + 1; word.text += src.slice(i, e); i = e; continue; }
        word.text += src[i];
        i++;
      }
      i++;
      continue;
    }
    if (c === "$" && src[i + 1] === "(") {
      const j = skipParens(src, i + 1);
      startWord();
      word.text += src.slice(i, j);
      i = j;
      continue;
    }
    if (c === "$" && src[i + 1] === "{") {
      const j = src.indexOf("}", i + 2);
      const e = j === -1 ? n : j + 1;
      startWord();
      word.text += src.slice(i, e);
      i = e;
      continue;
    }
    if (c === "`") {
      const j = src.indexOf("`", i + 1);
      const e = j === -1 ? n : j + 1;
      startWord();
      word.text += src.slice(i, e);
      i = e;
      continue;
    }
    if (c === "#" && word === null) {
      const j = src.indexOf("\n", i);
      i = j === -1 ? n : j;
      continue;
    }
    if (c === "\n") { endCmd(); i++; readHeredocs(); continue; }
    if (c === " " || c === "\t" || c === "\r") { endWord(); i++; continue; }
    if (inTest && "<>()&|".includes(c)) { startWord(); word.text += c; i++; continue; }
    if (c === "(" && src[i + 1] === "(" && word === null) { endCmd(); i = skipParens(src, i); continue; } // arithmetic
    if (c === "(" || c === ")") { endCmd(); cmds.push({ ...newCmd(), sub: c === "(" ? 1 : -1 }); i++; continue; }
    if (c === ";") { endCmd(); i++; continue; }
    if (c === "|") { endCmd(); i += src[i + 1] === "|" || src[i + 1] === "&" ? 2 : 1; continue; }
    if (c === "&") {
      if (src[i + 1] === "&") { endCmd(); i += 2; continue; }
      if (src[i + 1] === ">") {
        endWord();
        const op = src[i + 2] === ">" ? "&>>" : "&>";
        i += op.length;
        pending = op;
        continue;
      }
      endCmd();
      i++;
      continue;
    }
    if (c === ">" || c === "<") {
      // a word made only of digits right before the operator is its file descriptor
      if (word !== null && !word.quoted && /^\d+$/.test(word.text)) word = null;
      else endWord();
      if (c === ">") {
        if (src[i + 1] === "(") { i = skipParens(src, i + 1); continue; } // process substitution
        if (src[i + 1] === "&") {
          // >&N or >&- duplicates a descriptor; >&file writes the file
          let j = i + 2;
          while (j < n && (src[j] === " " || src[j] === "\t")) j++;
          if (/[\d-]/.test(src[j] ?? "")) { i = j + 1; while (i < n && /\d/.test(src[i])) i++; continue; }
          pending = "&>";
          i += 2;
          continue;
        }
        if (src[i + 1] === ">") { pending = ">>"; i += 2; continue; }
        if (src[i + 1] === "|") { pending = ">|"; i += 2; continue; }
        pending = ">";
        i++;
        continue;
      }
      if (src[i + 1] === "(") { i = skipParens(src, i + 1); continue; } // process substitution
      if (src[i + 1] === "<" && src[i + 2] === "<") { pending = "<<<"; i += 3; continue; }
      if (src[i + 1] === "<" && src[i + 2] === "-") { pending = "<<-"; i += 3; continue; }
      if (src[i + 1] === "<") { pending = "<<"; i += 2; continue; }
      if (src[i + 1] === "&") { i += 2; while (i < n && /[\d-]/.test(src[i])) i++; continue; }
      if (src[i + 1] === ">") { pending = "<>"; i += 2; continue; }
      pending = "<";
      i++;
      continue;
    }
    startWord();
    word.text += c;
    i++;
  }
  endCmd();
  readHeredocs();
  return cmds;
}

const WRITE_REDIRS = new Set([">", ">>", ">|", "&>", "&>>", "<>"]);
const PREFIX_WORDS = new Set(["{", "}", "!", "then", "do", "done", "else", "elif", "if", "while", "until", "time", "exec", "command", "builtin", "nohup", "sudo", "fi"]);
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Expand $NAME / ${NAME} / $PWD / $(pwd) with what the command itself set; [] when it cannot. */
function expand(text, ctx) {
  let out = [String(text).replace(/\$\(\s*git\s+rev-parse\s+--show-toplevel\s*\)/g, () => ctx.root)];
  for (let guard = 0; guard < 6; guard++) {
    const next = [];
    let changed = false;
    for (const s of out) {
      const m = s.match(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)|\$\(\s*pwd\s*\)|`\s*pwd\s*`/);
      if (!m) { next.push(s); continue; }
      changed = true;
      const name = m[1] || m[2] || "PWD";
      let values;
      if (name === "PWD") values = [ctx.cwd];
      else if (ctx.loops[name]) values = ctx.loops[name];
      else if (ctx.vars[name] !== undefined) values = [ctx.vars[name]];
      else if (["SHIPYARD_DATA", "HOME", "TMPDIR", "CLAUDE_CONFIG_DIR", "CLAUDE_PLUGIN_DATA"].includes(name) && process.env[name]) values = [process.env[name]];
      else if (name === "SHIPYARD_DATA" && ctx.dataDir) values = [ctx.dataDir];
      else return [];
      for (const v of values) next.push(s.slice(0, m.index) + v + s.slice(m.index + m[0].length));
    }
    out = next;
    if (!changed) break;
  }
  return out.filter((s) => !/[$`]/.test(s));
}

/** repoFile from where the command stands; after a `cd` that could not be followed a relative path is unknown. */
function ctxRepo(p, ctx) {
  if (ctx.cwdKnown === false && !isAbsolute(String(p ?? "").trim())) return false;
  return repoFile(p, ctx.cwd, ctx.root, ctx.dataDir);
}

function anyRepo(words, ctx) {
  for (const w of words) for (const p of expand(w, ctx)) if (ctxRepo(p, ctx)) return p;
  return null;
}

/** A finding: what the command does, and the file it writes when that is one file. */
function hit(what, p, ctx) {
  if (p === undefined || p === null) return { what, path: null };
  const t = String(p).trim();
  return { what, path: isAbsolute(t) ? resolvePath(t) : resolvePath(ctx.cwd || ctx.root, t) };
}

function stripPrefix(words) {
  const w = words.slice();
  for (let guard = 0; guard < 12 && w.length; guard++) {
    const head = w[0];
    if (PREFIX_WORDS.has(head)) { w.shift(); continue; }
    if (ASSIGN.test(head)) { w.shift(); continue; }
    if (head === "env") { w.shift(); while (w.length && (w[0].startsWith("-") || ASSIGN.test(w[0]))) w.shift(); continue; }
    if (head === "timeout") {
      w.shift();
      while (w.length && w[0].startsWith("-")) { const o = w.shift(); if ((o === "-s" || o === "-k" || o === "--signal" || o === "--kill-after") && w.length) w.shift(); }
      if (w.length) w.shift();
      continue;
    }
    if (head === "nice" || head === "stdbuf" || head === "ionice") { w.shift(); while (w.length && w[0].startsWith("-")) w.shift(); continue; }
    break;
  }
  return w;
}

// ---------------------------------------------------------------- python ----

function pyArgs(code, open) {
  // code[open] === "(" ; returns { args: [string], end }
  const args = [];
  let depth = 0;
  let cur = "";
  let i = open;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (c === "'" || c === '"') {
      const triple = code.slice(i, i + 3) === c.repeat(3);
      const q = triple ? c.repeat(3) : c;
      let j = i + q.length;
      while (j < n && code.slice(j, j + q.length) !== q) { if (code[j] === "\\") j++; j++; }
      cur += code.slice(i, j + q.length);
      i = j + q.length;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") { depth++; if (depth > 1) cur += c; i++; continue; }
    if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) { if (cur.trim()) args.push(cur.trim()); return { args, end: i + 1 }; }
      cur += c;
      i++;
      continue;
    }
    if (c === "," && depth === 1) { args.push(cur.trim()); cur = ""; i++; continue; }
    cur += c;
    i++;
  }
  return { args, end: n };
}

function pyLiteral(expr) {
  // a backslash is matched by the first branch only, so the pattern cannot backtrack between the two
  const m = String(expr).trim().match(/^[rRuUbB]{0,2}(['"])((?:\\.|(?!\1)[^\\])*)\1$/s);
  return m ? m[2] : null;
}

function receiverBefore(code, idx) {
  // the expression right before ".name(" at idx (idx points at the ".")
  let j = idx - 1;
  while (j >= 0 && code[j] === " ") j--;
  if (code[j] === ")") {
    let depth = 0;
    let k = j;
    for (; k >= 0; k--) {
      if (code[k] === ")") depth++;
      else if (code[k] === "(") { depth--; if (depth === 0) break; }
    }
    let s = k - 1;
    while (s >= 0 && /[\w.]/.test(code[s])) s--;
    return code.slice(s + 1, j + 1);
  }
  let s = j;
  while (s >= 0 && /[\w.]/.test(code[s])) s--;
  return code.slice(s + 1, j + 1);
}

function pyResolve(expr, code, depth = 0) {
  const e = String(expr ?? "").trim();
  if (!e || depth > 4) return null;
  const lit = pyLiteral(e);
  if (lit !== null) return /[{}]/.test(lit) && /^[fF]/.test(e) ? null : [lit];
  let m = e.match(/^(?:pathlib\.)?(?:Pure)?(?:Posix)?Path\((.*)\)$/s);
  if (m) {
    const parts = pyArgs(`(${m[1]})`, 0).args;
    if (!parts.length) return null;
    const resolved = parts.map((p) => pyResolve(p, code, depth + 1));
    if (resolved.some((r) => !r)) return null;
    return [resolved.map((r) => r[0]).join("/")];
  }
  m = e.match(/^os\.path\.join\((.*)\)$/s);
  if (m) {
    const parts = pyArgs(`(${m[1]})`, 0).args.map((p) => pyResolve(p, code, depth + 1));
    if (!parts.length || parts.some((r) => !r)) return null;
    return [parts.map((r) => r[0]).join("/")];
  }
  m = e.match(/^(.+?)\s*\/\s*([rRuU]?(['"]).*\3)$/s);
  if (m) {
    const left = pyResolve(m[1], code, depth + 1);
    const right = pyLiteral(m[2]);
    if (left && right !== null) return left.map((l) => `${l}/${right}`);
    return null;
  }
  if (/^[A-Za-z_]\w*$/.test(e)) {
    const out = [];
    const assign = new RegExp(`(?:^|[\\s;])${e}\\s*=(?!=)\\s*([^\\n;]+)`, "g");
    let a;
    while ((a = assign.exec(code))) {
      const r = pyResolve(a[1], code, depth + 1);
      if (r) out.push(...r);
    }
    const loop = new RegExp(`\\bfor\\s+${e}\\s+in\\s*[\\[(]([^\\])]*)[\\])]`, "g");
    while ((a = loop.exec(code))) {
      for (const item of pyArgs(`(${a[1]})`, 0).args) { const l = pyLiteral(item); if (l !== null) out.push(l); }
    }
    return out.length ? out : null;
  }
  return null;
}

const MODE_RE = /^[rwxabtU+]{1,4}$/;
const isWriteMode = (expr) => {
  const lit = pyLiteral(expr);
  return lit !== null && MODE_RE.test(lit) && /[wax+]/.test(lit);
};
const OPEN_FUNCS = new Set(["", "io", "codecs", "builtins", "gzip", "bz2", "lzma"]);

/** Write targets of Python code: { targets: [[path...]], unknown: bool }. */
export function pythonWriteTargets(code) {
  code = String(code ?? "");
  const targets = [];
  let unknown = false;
  const push = (expr) => {
    const r = pyResolve(expr, code);
    if (r) targets.push(r);
    else unknown = true;
  };
  const openRe = /(\.)?\bopen\s*\(/g;
  let m;
  while ((m = openRe.exec(code))) {
    const paren = m.index + m[0].length - 1;
    const { args } = pyArgs(code, paren);
    const pos = args.filter((a) => !/^\w+\s*=(?!=)/.test(a));
    const kw = Object.fromEntries(args.filter((a) => /^\w+\s*=(?!=)/.test(a)).map((a) => { const k = a.indexOf("="); return [a.slice(0, k).trim(), a.slice(k + 1).trim()]; }));
    const receiver = m[1] ? receiverBefore(code, m.index) : "";
    if (OPEN_FUNCS.has(receiver)) {
      if (isWriteMode(pos[1] ?? kw.mode ?? "")) push(pos[0] ?? kw.file ?? "");
    } else if (receiver === "os") {
      if (/O_WRONLY|O_RDWR|O_CREAT|O_APPEND|O_TRUNC/.test(pos[1] ?? kw.flags ?? "")) push(pos[0] ?? "");
    } else if (isWriteMode(pos[0] ?? kw.mode ?? "")) {
      push(receiver);
    }
  }
  const writeRe = /\.write_(?:text|bytes)\s*\(/g;
  while ((m = writeRe.exec(code))) push(receiverBefore(code, m.index));
  const moveRe = /\b(?:shutil\.(?:copy|copy2|copyfile|move)|os\.(?:rename|replace))\s*\(/g;
  while ((m = moveRe.exec(code))) {
    const { args } = pyArgs(code, m.index + m[0].length - 1);
    if (args[1] !== undefined) push(args[1]);
  }
  return { targets, unknown };
}

function pythonFinding(code, ctx, label) {
  // a target the code builds at run time (a variable with no literal, argv) is not judged
  for (const t of pythonWriteTargets(code).targets) for (const p of t) if (ctxRepo(p, ctx)) return hit(`${label} writes ${p}`, p, ctx);
  return null;
}

const NODE_WRITE = /\b(writeFileSync|appendFileSync|writeFile|appendFile|createWriteStream|copyFileSync|copyFile|renameSync|rename)\s*\(/g;

function jsLiteral(expr) {
  const e = String(expr ?? "").trim();
  const q = e[0];
  if (e.length < 2 || !"'\"`".includes(q) || e[e.length - 1] !== q) return null;
  const body = e.slice(1, -1);
  return body.includes(q) || body.includes("\\") || body.includes("${") ? null : body;
}

/** The files `node -e` code writes, where the write call names one: a string, or a name bound to one. */
export function nodeWriteTargets(code) {
  code = String(code ?? "");
  const out = [];
  NODE_WRITE.lastIndex = 0;
  let m;
  while ((m = NODE_WRITE.exec(code))) {
    const { args } = pyArgs(code, m.index + m[0].length - 1);
    const arg = /^(copyFile|rename)/.test(m[1]) ? args[1] : args[0];
    if (arg === undefined) continue;
    let lit = jsLiteral(arg);
    if (lit === null && /^[A-Za-z_][\w]*$/.test(arg)) {
      const bound = code.match(new RegExp(`\\b(?:const|let|var)\\s+${arg}\\s*=\\s*(['"\`][^'"\`\\n]*['"\`])`));
      if (bound) lit = jsLiteral(bound[1]);
    }
    if (lit !== null) out.push(lit);
  }
  return out;
}

function readSmall(abs) {
  try {
    if (!existsSync(abs) || statSync(abs).size > 512 * 1024) return null;
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

// --------------------------------------------------------------- commands ----

function nonOptions(args) {
  return args.filter((a) => !a.startsWith("-") || a === "-");
}

/** Does a git command run in `dir` act on this repository? Yes, unless it is known to stand somewhere else. */
function gitHere(dir, known, moved, ctx) {
  if (!moved || !known) return true;
  return inside(dir, ctx.root) || inside(real(dir), ctx.root);
}

/** Every repository write one simple command makes: [{ what, path }]. */
function commandFindings(cmd, ctx, depth) {
  const out = [];
  for (const r of cmd.redirs) {
    if (!WRITE_REDIRS.has(r.op)) continue;
    const p = anyRepo([r.target], ctx);
    if (p) out.push(hit(`shell redirection onto ${p}`, p, ctx));
  }
  const f = wordsFinding(cmd, ctx, depth);
  if (Array.isArray(f)) out.push(...f);
  else if (f) out.push(f);
  return out;
}

function wordsFinding(cmd, ctx, depth) {
  const words = stripPrefix(cmd.argv.map((w) => w.text));
  if (!words.length) return null;
  const name = basename(words[0]);
  const args = words.slice(1);

  if (name === "git") {
    let k = 0;
    let gitCwd = ctx.cwd;
    let known = ctx.cwdKnown !== false;
    let moved = !!ctx.cwdMoved;
    while (k < args.length && args[k].startsWith("-")) {
      const o = args[k++];
      if (o === "-C" && k < args.length) {
        const d = expand(args[k++], ctx);
        moved = true;
        if (d.length === 1 && (known || isAbsolute(d[0]))) { gitCwd = resolvePath(ctx.cwd, d[0]); known = true; }
        else known = false;
      } else if (o === "-c" && k < args.length) k++;
    }
    const sub = args[k];
    const rest = args.slice(k + 1);
    const here = () => gitHere(gitCwd, known, moved, ctx);
    if (sub === "commit" && !rest.includes("--dry-run") && !ctx.commitAllowed && here()) return hit("git commit");
    if (sub === "apply" && !rest.some((a) => ["--check", "--stat", "--numstat", "--summary"].includes(a)) && here()) return hit("git apply");
    if (sub === "am" && !rest.some((a) => ["--abort", "--show-current-patch"].includes(a)) && here()) return hit("git am");
    if (sub === "mv") { const at = { ...ctx, cwd: gitCwd, cwdKnown: known }; const p = anyRepo(nonOptions(rest), at); if (p) return hit(`git mv onto ${p}`, p, at); }
    return null;
  }
  if (name === "sed" || name === "gsed") {
    const inPlace = args.some((a) => a === "--in-place" || a.startsWith("--in-place=") || /^-[A-Za-z]*i/.test(a));
    if (!inPlace) return null;
    const files = [];
    let script = args.some((a) => ["-e", "-f", "--expression", "--file"].includes(a) || /^--(expression|file)=/.test(a));
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (["-e", "-f", "--expression", "--file", "-l", "--line-length"].includes(a)) { k++; continue; }
      if (a === "-i" && args[k + 1] === "") { k++; continue; } // BSD sed: -i '' is the backup suffix
      if (a.startsWith("-") && a !== "-") continue;
      if (!script) { script = true; continue; }
      files.push(a);
    }
    const p = anyRepo(files, ctx);
    return p ? hit(`sed -i on ${p}`, p, ctx) : null;
  }
  if (name === "perl") {
    // -i alone, -i.bak, or after flags that take no argument (-pi). Not -Ilib, not -line.
    if (!args.some((a) => /^-[acnpsStTuUwWX]*i/.test(a))) return null;
    const files = [];
    let script = args.some((a) => /^-[A-Za-z]*[eE]$/.test(a));
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (/^-[A-Za-z]*[eE]$/.test(a)) { k++; continue; }
      if (a.startsWith("-")) continue;
      if (!script) { script = true; continue; }
      files.push(a);
    }
    const p = anyRepo(files, ctx);
    return p ? hit(`perl -i on ${p}`, p, ctx) : null;
  }
  if (name === "tee") {
    const p = anyRepo(nonOptions(args), ctx);
    return p ? hit(`tee onto ${p}`, p, ctx) : null;
  }
  if (name === "cp" || name === "mv" || name === "install") {
    let dest = null;
    for (let k = 0; k < args.length; k++) {
      if (args[k] === "-t" || args[k] === "--target-directory") dest = args[k + 1];
      else if (args[k].startsWith("--target-directory=")) dest = args[k].slice(19);
    }
    if (dest === null) { const ops = nonOptions(args); if (ops.length >= 2) dest = ops[ops.length - 1]; }
    const p = dest === null ? null : anyRepo([dest], ctx);
    return p ? hit(`${name} onto ${p}`, p, ctx) : null;
  }
  if (name === "patch") {
    if (args.includes("--dry-run")) return null;
    let dir = ctx.cwd;
    let known = ctx.cwdKnown !== false;
    const into = (v) => { const d = expand(v ?? "", ctx); if (d.length === 1 && (known || isAbsolute(d[0]))) { dir = resolvePath(ctx.cwd, d[0]); known = true; } };
    for (let k = 0; k < args.length; k++) {
      if (args[k] === "-d" || args[k] === "--directory") into(args[k + 1]);
      else if (args[k].startsWith("--directory=")) into(args[k].slice(12));
    }
    const at = { ...ctx, cwd: dir, cwdKnown: known };
    const files = nonOptions(args).filter((a) => a !== "-");
    if (files.length) { const p = anyRepo([files[0]], at); return p ? hit(`patch of ${p}`, p, at) : null; }
    return known && inside(dir, ctx.root) ? hit("patch") : null;
  }
  // a script named by a relative path cannot be found after a cd that could not be followed
  const scriptFiles = (script) => expand(script, ctx).filter((p) => isAbsolute(p) || ctx.cwdKnown !== false);
  if (/^(python(\d+(\.\d+)?)?|pypy3?)$/.test(name)) {
    const ci = args.findIndex((a) => a === "-c" || /^-[A-Za-z]*c$/.test(a));
    if (ci !== -1) return args[ci + 1] !== undefined ? pythonFinding(args[ci + 1], ctx, "python -c") : null;
    if (args.some((a) => a === "-m" || /^-[A-Za-z]*m$/.test(a))) return null;
    const script = args.find((a) => !a.startsWith("-") || a === "-");
    if (script === undefined || script === "-") {
      const code = [...cmd.heredocs, ...cmd.herestrings].join("\n");
      return code ? pythonFinding(code, ctx, "python on stdin") : null;
    }
    for (const p of scriptFiles(script)) {
      const abs = isAbsolute(p) ? p : resolvePath(ctx.cwd, p);
      if (inside(abs, ctx.root)) continue; // the project's own scripts (test runners, ...) are not the session's code
      const code = readSmall(abs);
      if (code) { const f = pythonFinding(code, ctx, `python ${p}`); if (f) return f; }
    }
    return null;
  }
  if (name === "node" || name === "bun" || name === "deno") {
    const ei = args.findIndex((a) => ["-e", "--eval", "-p", "--print"].includes(a));
    const code = ei !== -1 ? args[ei + 1] : (args.length === 0 || args[0] === "-" ? [...cmd.heredocs, ...cmd.herestrings].join("\n") : null);
    if (!code) return null;
    for (const p of nodeWriteTargets(code)) if (ctxRepo(p, ctx)) return hit(`${name} code writes ${p}`, p, ctx);
    return null;
  }
  if ((name === "bash" || name === "sh" || name === "zsh") && depth < 2) {
    const ci = args.findIndex((a) => a === "-c" || /^-[A-Za-z]*c$/.test(a));
    if (ci !== -1 && args[ci + 1] !== undefined) return shellFindings(args[ci + 1], { ...ctx }, depth + 1);
    const script = args.find((a) => !a.startsWith("-"));
    if (script === undefined) {
      const code = [...cmd.heredocs, ...cmd.herestrings].join("\n");
      return code ? shellFindings(code, { ...ctx }, depth + 1) : null;
    }
    for (const p of scriptFiles(script)) {
      const abs = isAbsolute(p) ? p : resolvePath(ctx.cwd, p);
      if (inside(abs, ctx.root)) continue;
      const code = readSmall(abs);
      if (code) { const f = shellFindings(code, { ...ctx }, depth + 1); if (f.length) return f; }
    }
  }
  return null;
}

function track(cmd, ctx) {
  const words = cmd.argv.map((w) => w.text);
  if (!words.length) return;
  if (words.every((w) => ASSIGN.test(w)) || (words[0] === "export" && words.slice(1).every((w) => ASSIGN.test(w)))) {
    for (const w of words) {
      if (!ASSIGN.test(w)) continue;
      const k = w.indexOf("=");
      const v = expand(w.slice(k + 1), ctx);
      if (v.length === 1) ctx.vars[w.slice(0, k)] = v[0];
      else delete ctx.vars[w.slice(0, k)];
    }
    return;
  }
  const w = stripPrefix(words);
  if (w[0] === "for" && w[2] === "in" && /^[A-Za-z_]\w*$/.test(w[1] ?? "")) {
    const items = [];
    for (const item of w.slice(3)) items.push(...expand(item, ctx));
    ctx.loops[w[1]] = items;
    return;
  }
  if (w[0] === "cd" || w[0] === "pushd") {
    // Where the command stands after this. A target that cannot be followed
    // (`$(mktemp -d)`, an unset name, `-`, `~user`) leaves it unknown.
    ctx.cwdMoved = true;
    let t = w[1] === "--" ? w[2] : w[1];
    if (t === undefined && w[0] === "cd") t = "~";
    if (t === "~" || (t ?? "").startsWith("~/")) t = process.env.HOME ? process.env.HOME + t.slice(1) : undefined;
    const d = t === undefined || t === "-" || t.startsWith("~") ? [] : expand(t, ctx);
    if (d.length === 1 && (isAbsolute(d[0]) || ctx.cwdKnown !== false)) { ctx.cwd = resolvePath(ctx.cwd, d[0]); ctx.cwdKnown = true; }
    else ctx.cwdKnown = false;
  }
}

/** Every repository write a shell command makes, in order: [{ what, path }]. */
export function shellFindings(command, ctx, depth = 0) {
  const local = {
    cwd: ctx.cwd, cwdKnown: ctx.cwdKnown !== false, cwdMoved: !!ctx.cwdMoved, root: ctx.root, dataDir: ctx.dataDir ?? null,
    commitAllowed: !!ctx.commitAllowed, vars: { ...(ctx.vars ?? {}) }, loops: { ...(ctx.loops ?? {}) },
  };
  const out = [];
  const subshells = []; // what a `cd` or an assignment inside ( ... ) changes ends with it
  for (const cmd of parseShell(command)) {
    if (cmd.sub === 1) { subshells.push({ cwd: local.cwd, cwdKnown: local.cwdKnown, cwdMoved: local.cwdMoved, vars: { ...local.vars }, loops: { ...local.loops } }); continue; }
    if (cmd.sub === -1) { const was = subshells.pop(); if (was) Object.assign(local, was); continue; }
    out.push(...commandFindings(cmd, local, depth));
    track(cmd, local);
  }
  return out;
}

/** The first repository write a shell command makes, as a short phrase, or null. */
export function shellFinding(command, ctx, depth = 0) {
  return shellFindings(command, ctx, depth)[0]?.what ?? null;
}

const WORKTREES = join(".claude", "worktrees");

/** Which of these paths git ignores (one `git check-ignore`), or null when git could not say. */
function ignoredPaths(root, paths) {
  const r = spawnSync("git", ["check-ignore", "-z", "--stdin"], { cwd: root, input: paths.join("\0"), encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], timeout: 4000 });
  if (r.status === 1) return new Set(); // none of them
  if (r.status !== 0) return null;
  return new Set(String(r.stdout).split("\0").filter(Boolean));
}

/**
 * Drop the findings whose target git ignores: a build log is not a change to
 * the repository. A builder's worktree is never dropped (`.claude/` is often
 * ignored). Returns null when git could not say, and the call then passes.
 */
function withoutIgnored(findings, root) {
  const asks = (f) => f.path && inside(f.path, root) && !inside(f.path, join(root, WORKTREES));
  const paths = [...new Set(findings.filter(asks).map((f) => f.path))].slice(0, 64);
  if (!paths.length) return findings;
  const ignored = ignoredPaths(root, paths);
  if (ignored === null) return null;
  return findings.filter((f) => !(asks(f) && ignored.has(f.path)));
}

/** A refusal { reason, event, what } for this tool call, or null. */
export function decide(hookInput, dataDir, opts = {}) {
  const tool = String(hookInput?.tool_name ?? "");
  if (!FILE_TOOLS.has(tool) && tool !== "Bash") return null;
  const agentId = hookInput?.agent_id ? String(hookInput.agent_id) : "";
  if (agentId && (isShipyardAgent(hookInput) || !hookInput?.agent_type)) return null;
  if (!executeHeld(dataDir, hookInput?.session_id)) return null;
  if (agentId && refactorStage(dataDir)) return null;
  if (!agentId && landNowRun(dataDir)) return null;
  const cwd = String(hookInput?.cwd || process.cwd());
  const root = opts.root ?? repoRoot(cwd);
  if (!root) return null;
  let findings = [];
  if (FILE_TOOLS.has(tool)) {
    const p = hookInput?.tool_input?.file_path ?? hookInput?.tool_input?.notebook_path;
    if (repoFile(p, cwd, root, dataDir)) findings = [hit(`${tool} on ${p}`, p, { cwd, root })];
  } else {
    const command = String(hookInput?.tool_input?.command ?? "");
    findings = shellFindings(command, { cwd, root, dataDir });
    if (!agentId && findings.some((f) => f.what === "git commit") && commitAllowed(command, root, dataDir, { cwd })) {
      findings = shellFindings(command, { cwd, root, dataDir, commitAllowed: true });
    }
  }
  if (!findings.length) return null;
  findings = withoutIgnored(findings, root); // the only extra git call, and only for a call about to be refused
  const what = findings?.[0]?.what;
  if (!what) return null;
  if (agentId) return { reason: FOREIGN_AGENT_REFUSED(String(hookInput.agent_type), what), event: "foreign_agent_write_refused", what };
  const hint = cursorFields(dataDir)?.stage === "single_task" ? LAND_NOW_HINT : "";
  return { reason: ORCHESTRATOR_REFUSED(what) + hint, event: "orchestrator_write_refused", what };
}

export function run(hookInput, env) {
  const dataDir = (env && env.SHIPYARD_DATA) || process.env.SHIPYARD_DATA;
  let v = null;
  try { v = decide(hookInput, dataDir); } catch { v = null; }
  if (!v) return 0;
  try { logEvent(dataDir, v.event, { what: v.what.slice(0, 160), agent: String(hookInput?.agent_type ?? "orchestrator").slice(0, 60) }); } catch { /* best-effort */ }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: v.reason } }));
  return 0;
}
