/**
 * build-gate — one door for every build and test run of a project.
 *
 * Found on a real sprint (after 4.0.4): five builders each ran the project's
 * build tool at the same time on a 16 GB, 10-core machine. The load average
 * was 34 to 44, there were 26 JVMs, single probes took three to six minutes,
 * and builds failed for reasons that had nothing to do with the code ("cannot
 * find a Java installation"). The planner had warned about it in a sentence;
 * nothing could act on a sentence.
 *
 * Builders already run their builds through `shipyard-logcap run`, so the
 * door is there. A builder does nothing new: it runs the same command and the
 * CLI makes it wait.
 *
 *   nothing running            -> go (so a bad measurement can never deadlock)
 *   room for one more?         -> go
 *   otherwise wait, at most a few minutes, then QUEUED (exit 75): the builder
 *   runs the same command again and keeps its place.
 *
 * "Room" is measured, never a default number:
 *   - what one run takes (cores, memory) is read from runs that ran alone;
 *   - until one such run exists, runs go one at a time;
 *   - the machine's free memory and load are read at the moment of asking, so
 *     another session's build counts too;
 *   - a run killed while others ran lowers the limit by one for 12 hours;
 *   - `execution.build_slots` is the owner's number and replaces all of it.
 *
 * Two lanes. `local` is this machine. `runner` is the project's own script
 * (`execution.runner_command`) that runs the command somewhere else; its
 * limit is what the script answers to `--capacity`.
 *
 * Why the runner lane is gated too: a tool call ends after ten minutes. A run
 * parked in the remote host's own queue would be killed while waiting.
 *
 * Shared fixed resources (after 4.1): a port, an emulator, a database that two
 * runs cannot use at once. Memory can fit two test runs that both bind one
 * port, and a test can then reach another builder's server (a false green).
 * A run that uses a resource waits while another run holds it, whatever room
 * there is. Where the names come from:
 *   - `execution.exclusive_resources: [port:3000, emulator]` declares them; a
 *     configured test or build command holds all of them, unless
 *   - `command_resources:` (a block beside `test_commands:`, one tier per line,
 *     `e2e: [emulator]`) names what that tier holds;
 *   - a step's own command holds its step file's `uses_resources:`, and
 *     `shipyard-logcap run --uses <name>` adds names for one run.
 * No configuration: nothing holds a resource and nothing changes.
 *
 * State: <data>/.build-gate.json, CLI-owned, written under a lockfile.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants as fsConstants, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { cpus, freemem, loadavg, platform, tmpdir, totalmem } from "node:os";
import pathModule, { basename, isAbsolute, join, resolve } from "node:path";
import { logEvent, withLockfile } from "./_hook_lib.mjs";
import { homeOf } from "./shipyard-resolver.mjs";
import { parseFrontmatterList, splitItems } from "./frontmatter-list.mjs";

export const QUEUED_EXIT = 75;
export const RUNNER_UNAVAILABLE_EXIT = 69;
export const STATE_NAME = ".build-gate.json";

const TICKET_TTL_MS = 6 * 60_000;
const SHRINK_TTL_MS = 12 * 60 * 60_000;
const RUNNER_CACHE_MS = 5 * 60_000;
/** Fits inside a tool call's default two minutes; a caller that set a longer timeout passes `--wait`. */
const DEFAULT_WAIT_MS = 100_000;
/** A run that waited longer than this is not started in the same call: see `enter`. */
const START_LATE_MS = 20_000;
const RESERVE_MS = 90_000;
const POLL_MS = 2_000;
const MIN_MEASURED_SECONDS = 10;
const KEEP_SAMPLES = 8;
/** Part of the machine's memory that a second run must leave free. */
const RESERVE_FRACTION = 0.15;

// ─── Config ────────────────────────────────────────────────────────────────

function frontmatter(dataDir) {
  try {
    const text = readFileSync(join(dataDir, "config.md"), "utf8");
    return (text.match(/^---\r?\n([\s\S]*?)\r?\n---/) ?? [])[1] ?? "";
  } catch { return ""; }
}

function unquote(raw) {
  const v = raw.trim();
  const q = v[0];
  if (q === '"' || q === "'") { const end = v.indexOf(q, 1); return end > 0 ? v.slice(1, end) : v.slice(1); }
  return v.replace(/\s+#.*$/, "").trim();
}

/** Every `key: value` directly under a top-level `block:`. */
function blockEntries(fm, block) {
  const lines = fm.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^${block}:\\s*$`).test(l));
  const out = {};
  if (start === -1) return out;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*(#|$)/.test(lines[i])) continue;
    if (/^\S/.test(lines[i])) break;
    const m = lines[i].match(/^\s+([A-Za-z0-9_]+):\s*(.*)$/);
    if (m) out[m[1]] = unquote(m[2]);
  }
  return out;
}

/** `[a, b]` or `a, b` as a list of names. */
export const nameList = (raw) => splitItems(String(raw ?? "").trim().replace(/^\[|\]$/g, "")).map((x) => x.trim()).filter(Boolean);

export function readGateConfig(dataDir) {
  const fm = frontmatter(dataDir);
  const ex = blockEntries(fm, "execution");
  const n = Number(ex.build_slots);
  const tiers = { ...blockEntries(fm, "build_commands"), ...blockEntries(fm, "test_commands") };
  return {
    enabled: String(ex.build_gate ?? "").toLowerCase() !== "false",
    slots: ex.build_slots && Number.isInteger(n) && n >= 1 ? n : null,
    runner: (ex.runner_command ?? "").trim() ? ex.runner_command.trim().split(/\s+/) : null,
    commands: [...Object.values(blockEntries(fm, "test_commands")), ...Object.values(blockEntries(fm, "build_commands"))].filter(Boolean),
    tiers: Object.fromEntries(Object.entries(tiers).filter(([, v]) => v)),
    exclusive: nameList(ex.exclusive_resources),
    tierUses: Object.fromEntries(Object.entries(blockEntries(fm, "command_resources")).map(([k, v]) => [k, nameList(v)])),
  };
}

const words = (x) => String(x).trim().split(/\s+/).filter(Boolean);

/**
 * The resources a run holds: a configured tier's (its `command_resources:` line, else every
 * `exclusive_resources` name), plus the names given for this run. A command that is not a
 * configured tier holds only what it is given. Sorted, without repeats.
 */
export function resourcesFor(cfg, argv, extra = []) {
  const out = new Set(extra.map((x) => String(x).trim()).filter(Boolean));
  const run = words(argv.join(" "));
  for (const [tier, command] of Object.entries(cfg.tiers ?? {})) {
    const c = words(command);
    if (!c.length || c.length > run.length || c.some((w, i) => run[i] !== w)) continue;
    for (const r of cfg.tierUses?.[tier] ?? cfg.exclusive ?? []) out.add(r);
  }
  return [...out].sort();
}

/** A step file's `uses_resources:` (the step named by a capture name such as `P026-probe-1`). [] when none or unreadable. */
export function stepResources(dataDir, step) {
  if (!dataDir || !step) return [];
  try {
    const dir = join(dataDir, "spec", "steps");
    const file = readdirSync(dir).find((n) => n === `${step}.md` || n.startsWith(`${step}-`));
    return file ? parseFrontmatterList(readFileSync(join(dir, file), "utf8"), "uses_resources").items : [];
  } catch { return []; }
}

// ─── Which commands are builds ─────────────────────────────────────────────

/** Words that start another program: the tool is what comes after them. */
const LAUNCHERS = new Set(["env", "sh", "bash", "zsh", "python", "python3", "node", "npx", "bunx", "time", "nice", "command", "exec", "sudo", "timeout", "gtimeout", "nohup", "caffeinate"]);
/** Package runners: a tool of their own (`npm test`) or a launcher (`pnpm exec vitest`). */
const RUNNERS = new Set(["npm", "pnpm", "yarn", "bun"]);
/** Tools whose first word says too little: `go test` is a build, `go fmt` is not. */
const TWO_WORD = new Set(["go", "cargo", "dotnet", "npm", "pnpm", "yarn", "bun", "mvn", "bazel"]);
const SHELLS = new Set(["sh", "bash", "zsh"]);

const base = (tok) => basename(String(tok)).replace(/\.(cmd|bat|exe|sh)$/i, "");

/** The tool a command runs, as "tool" or "tool sub": "./gradlew test" -> "gradlew", "go test ./..." -> "go test". */
export function signatureOf(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t) || t.startsWith("-") || /^\d+[smh]?$/.test(t)) { i++; continue; }
    const b = base(t);
    if (LAUNCHERS.has(b)) { i++; if (tokens[i] === "-m") i++; continue; }
    if (RUNNERS.has(b) && ["exec", "dlx", "x"].includes(tokens[i + 1])) { i += 2; continue; }
    if (TWO_WORD.has(b)) {
      const sub = tokens.slice(i + 1).find((x) => !x.startsWith("-"));
      return sub ? `${b} ${sub}` : b;
    }
    return b;
  }
  return "";
}

/** The set of build and test tools this project configured. Empty: nothing is gated. */
export function heavySignatures(commands) {
  const out = new Set();
  for (const c of commands) {
    const s = signatureOf(String(c).trim().split(/\s+/).filter(Boolean));
    if (s) out.add(s);
  }
  return out;
}

function matches(sig, sigs) {
  if (!sig) return false;
  if (sigs.has(sig)) return true;
  // "gradlew" configured, any gradlew call matches; "go test" configured, only `go test`.
  const first = sig.split(" ")[0];
  return sigs.has(first);
}

/** Interpreters whose script file is read as text (not as shell): a quoted call of the tool inside is a build. */
const INTERPRETERS = new Set(["python", "python3", "node", "ruby", "perl", "bun", "deno"]);
/** `python3.12` is python too. */
const isInterpreter = (tok) => { const b = basename(String(tok)); return INTERPRETERS.has(b) || /^python[23](?:\.\d+)?$/.test(b); };
const TEXT_EXT = /\.(py|mjs|cjs|js|ts|rb|pl)$/i;
const MAX_SCRIPT = 64 * 1024;

/**
 * Folders a script named on the line may be read from when it is not a plain
 * `.sh` (the project, the session scratch). Compared with path.relative, so a
 * Windows path (another drive, backslashes) is judged right. `p` is the path
 * module (node:path; tests pass path.win32).
 */
export function readableHere(path, cwd, p = pathModule) {
  const abs = p.resolve(cwd, path);
  const roots = [cwd, ...(p === pathModule ? [tmpdir()] : []), ...(p.sep === "/" ? ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"] : [])];
  return roots.some((r) => {
    const rel = p.relative(p.resolve(r), abs);
    return rel === "" || (!p.isAbsolute(rel) && rel.split(/[\\/]/)[0] !== "..");
  });
}

/**
 * At most `max` bytes of a regular file as text, or null. Never opens a FIFO,
 * a device or a folder (a FIFO would block the hook until a writer comes).
 */
export function readScriptHead(path, max = MAX_SCRIPT) {
  let st;
  try { st = statSync(path); } catch { return null; }
  if (!st.isFile()) return null;
  let fd = null;
  try {
    const flags = process.platform === "win32" || fsConstants.O_NONBLOCK === undefined ? "r" : fsConstants.O_RDONLY | fsConstants.O_NONBLOCK;
    fd = openSync(path, flags);
    if (!fstatSync(fd).isFile()) return null;
    const buf = Buffer.alloc(Math.min(max, Math.max(0, fstatSync(fd).size)));
    let got = 0;
    while (got < buf.length) { const n = readSync(fd, buf, got, buf.length - got, got); if (n <= 0) break; got += n; }
    return buf.subarray(0, got).toString("utf8");
  } catch { return null; } finally { if (fd !== null) { try { closeSync(fd); } catch { /* closed */ } } }
}

/**
 * The script file a command line runs, if any: `zsh x.sh`, `./x.sh`, `nice -n 5 ./x.sh`,
 * `python3 tools/run.py`, `./tools/run` (a shebang). Returns {file, kind: "shell"|"text"|"exec", rest}.
 */
function scriptTarget(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t) || t.startsWith("-") || /^\d+[smh]?$/.test(t)) { i++; continue; }
    const b = base(t);
    if (SHELLS.has(b) || isInterpreter(t)) {
      // A check flag (`bash -n x.sh`, a syntax check; `-c` is inline code, read by inlineRunsHeavy) is not a run of the script.
      // Other shell flags (`bash -e`, `-eu -o pipefail`) still run it.
      let j = i + 1;
      while (j < tokens.length && /^[-+]/.test(tokens[j])) {
        const f = tokens[j];
        if (SHELLS.has(b)) {
          if (/^-[A-Za-z]*[nc]/.test(f) || f === "--noexec") return null;
          if (f === "-o" || f === "+o" || f === "-O" || f === "+O") j++;
        } else if (["-c", "-m", "-e", "--check", "--syntax-check", "-n"].includes(f)) return null;
        j++;
      }
      if (j >= tokens.length) return null;
      return { file: tokens[j], kind: SHELLS.has(b) ? "shell" : "text", rest: tokens.slice(j + 1) };
    }
    if (LAUNCHERS.has(b)) { i++; continue; }
    if (/\.(sh|zsh|bash)$/.test(t)) return { file: t, kind: "shell", rest: tokens.slice(i + 1) };
    if (t.includes("/")) return { file: t, kind: "exec", rest: tokens.slice(i + 1) };
    return null;
  }
  return null;
}

/**
 * The process-spawning calls of a Python or Node script, whose literal string
 * arguments are a command: `subprocess.run([...])` (also through `import
 * subprocess as sp` or `from subprocess import run`), `os.system("...")`,
 * `spawnSync("tool", [...])`, `execSync("...")`. An argument that is a name
 * is read from its assignment (`cmd = [...]`), one step back. A string
 * anywhere else (`print("./gradlew test failed")`) is text. Not seen: a
 * command built by code (joined, formatted, read from a file).
 */
const CALL = /(?:\b([A-Za-z_]\w*)[ \t]*\.[ \t]*)?\b([A-Za-z_]\w*)[ \t]*\(/g;
const PY_SPAWN = new Set(["run", "call", "check_call", "check_output", "Popen"]);
const OS_SPAWN = new Set(["system", "popen", "execv", "execvp", "execl", "execlp"]);
const NODE_SPAWN = new Set(["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]);
/** Process calls read per script, at most (each reads up to 4 KB of arguments). */
const MAX_SPAWN_CALLS = 200;
const QUOTED = /"([^"\n]{1,300})"|'([^'\n]{1,300})'|`([^`\n]{1,300})`/g;

/** The text between `(` at `open` and its matching `)`, skipping quoted strings; at most 4 KB. */
function callArgs(text, open) {
  let depth = 0, q = null;
  const end = Math.min(text.length, open + 4096);
  for (let i = open; i < end; i++) {
    const c = text[i];
    if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "(" || c === "[") depth++;
    else if ((c === ")" || c === "]") && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

const wordsOf = (t) => [...t.matchAll(QUOTED)].flatMap((x) => (x[1] ?? x[2] ?? x[3]).trim().split(/\s+/).filter(Boolean));

/** A name's literal value: `name = [...]`, `name = "..."` (`const`/`let`/`var` too), the last before `at`. */
function assigned(text, name, at) {
  const re = new RegExp(`(?:^|[ \\t;])(?:const[ \\t]+|let[ \\t]+|var[ \\t]+)?${name}[ \\t]*=[ \\t]*(?=[\\[("'\`])`, "gm");
  let m, last = null;
  while ((m = re.exec(text)) && m.index < at) last = m.index + m[0].length;
  if (last === null) return [];
  const c = text[last];
  if (c === "[" || c === "(") return wordsOf(callArgs(text, last) ?? "");
  return wordsOf(text.slice(last, text.indexOf("\n", last) === -1 ? undefined : text.indexOf("\n", last)));
}

function textCallsHeavy(text, sigs) {
  const pyMods = new Set(["subprocess", ...[...text.matchAll(/^[ \t]*import[ \t]+subprocess[ \t]+as[ \t]+(\w+)/gm)].map((m) => m[1])]);
  const osMods = new Set(["os", ...[...text.matchAll(/^[ \t]*import[ \t]+os[ \t]+as[ \t]+(\w+)/gm)].map((m) => m[1])]);
  const pyNames = new Set();
  for (const m of text.matchAll(/^[ \t]*from[ \t]+subprocess[ \t]+import[ \t]+\(?([^)\n]+)/gm)) {
    for (const part of m[1].split(",")) { const [n, , alias] = part.trim().split(/\s+/); if (PY_SPAWN.has(n)) pyNames.add(alias ?? n); }
  }
  CALL.lastIndex = 0;
  let m, examined = 0;
  while ((m = CALL.exec(text))) {
    const [, owner, name] = m;
    const spawner = NODE_SPAWN.has(name) || (PY_SPAWN.has(name) && (owner ? pyMods.has(owner) : pyNames.has(name))) || (!owner && pyNames.has(name)) || (OS_SPAWN.has(name) && owner && osMods.has(owner));
    if (!spawner) continue;
    // Each call's arguments are read up to 4 KB: bound the whole read (a hook decision stays fast).
    if (++examined > MAX_SPAWN_CALLS) return false;
    // a definition of a function by that name is not a call of it
    if (/\b(?:def|function)\s*$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
    const args = callArgs(text, m.index + m[0].length - 1);
    if (args === null) continue;
    let words = wordsOf(args);
    const first = /^\s*([A-Za-z_]\w*)\s*(?:[,)]|$)/.exec(args);
    if (first) words = [...assigned(text, first[1], m.index), ...words];
    if (words.length && matches(signatureOf(words), sigs)) return true;
  }
  return false;
}

/**
 * A script named on the command line that runs a build tool, one level deep:
 * a shell wrapper written to set an env var or hold a slot, a wrapper that runs
 * its arguments (`slot.sh ./gradlew test` where the script says `"$@"`), an
 * executable with a shebang, or an interpreter script. Reads at most 64 KB; a
 * plain `.sh` is read wherever it is (the 4.0.4 rule), anything else only inside
 * the project or a temp folder. A file that cannot be read is judged by its name only.
 */
function scriptRunsHeavy(tokens, sigs, cwd) {
  const target = scriptTarget(tokens);
  if (!target) return false;
  const path = isAbsolute(target.file) ? target.file : resolve(cwd, target.file);
  let kind = target.kind;
  if (kind !== "shell" && !readableHere(path, cwd)) return false;
  let text = readScriptHead(path);
  if (text === null) return false;
  if (kind === "exec") {
    const bang = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(text);
    const prog = bang ? base(bang[1]) === "env" ? base(bang[2] ?? "") : base(bang[1]) : "";
    if (SHELLS.has(prog)) kind = "shell";
    else if (INTERPRETERS.has(prog) || TEXT_EXT.test(path)) kind = "text";
    else return false;
  }
  if (kind === "text") return textCallsHeavy(text, sigs);
  // A comment line is not a command, and an apostrophe in one ("this session's") must not open a quote
  // that hides the rest of the script (seen on a real slot script).
  text = text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
  if (segments(text).some((seg) => matches(signatureOf(seg), sigs))) return true;
  // A wrapper that runs what it is given: the arguments are the command.
  return /"\$@"|\$@|\$\*|\$\{@\}/.test(text) && target.rest.length > 0 && matches(signatureOf(target.rest), sigs);
}

/** `sh -c "<commands>"`: the commands inside. */
function inlineRunsHeavy(tokens, sigs) {
  const i = tokens.findIndex((t) => SHELLS.has(base(t)));
  if (i === -1) return false;
  const c = tokens.findIndex((t, k) => k > i && /^-[a-z]*c$/.test(t));
  return c !== -1 && tokens[c + 1] != null && segments(tokens[c + 1]).some((seg) => matches(signatureOf(seg), sigs));
}

/** Is this argv a build or test run of the project's tool? */
export function isHeavyArgv(argv, sigs, cwd = process.cwd()) {
  if (!sigs.size) return false;
  return matches(signatureOf(argv), sigs) || scriptRunsHeavy(argv, sigs, cwd) || inlineRunsHeavy(argv, sigs);
}

/**
 * A shell command line cut into its commands, each as words. Cuts at `&&`,
 * `||`, `;`, `|`, `&`, newlines, `$(`, backticks and parentheses, outside
 * quotes only. A quoted string is one word with its quotes removed, and the
 * body of a here-document is left out.
 *
 * Why quotes matter: on a real sprint the builder hook refused a file written
 * with `cat > brief.md <<'EOF'`, a `git commit -m "..."` and a job sent to
 * another machine, because the text inside named the build tool. Text is not a
 * command.
 */
export function segments(command, depth = 0) {
  const s = String(command);
  const out = [];
  let words = [], word = "", has = false, quote = null, from = 0;
  const pending = []; // here-document end words waiting for the next line break
  const endWord = () => { if (has) words.push(word); word = ""; has = false; };
  const endSeg = () => { endWord(); if (words.length) { words.raw = s.slice(from, i).trim(); out.push(words); } words = []; };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < s.length) { word += s[i + 1]; i++; }
      else if (quote === '"' && ((c === "$" && s[i + 1] === "(") || c === "`")) {
        // Inside double quotes the shell still runs `$(...)` and backticks (review 413 #8): what they
        // run is a command of its own. Single quotes and here-documents stay text (the 4.0.6 rule).
        const end = c === "`" ? closeBacktick(s, i + 1) : closeParen(s, i + 2);
        const inner = s.slice(c === "`" ? i + 1 : i + 2, end);
        // The word keeps the text as written (a refspec built with `$(...)` is still not a plain sha).
        word += s.slice(i, Math.min(end + 1, s.length));
        if (depth < 4) for (const seg of segments(inner, depth + 1)) out.push(seg);
        else out.push(Object.assign(["sh", "-c", inner], { raw: inner })); // too deep to cut here: opened, and judged, as a shell
        i = end + 1; continue;
      }
      else word += c;
      i++; continue;
    }
    if (c === "'" || c === '"') { quote = c; has = true; i++; continue; }
    if (c === "\\" && i + 1 < s.length) { if (s[i + 1] !== "\n") { word += s[i + 1]; has = true; } i += 2; continue; }
    if (c === "<" && s[i + 1] === "<" && s[i + 2] !== "<") {
      const m = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([A-Za-z_][\w.-]*))/.exec(s.slice(i, i + 200));
      if (m) { endWord(); pending.push({ end: m[2] ?? m[3] ?? m[4], tabs: m[1] === "-" }); i += m[0].length; continue; }
    }
    if (c === "\n") {
      endSeg(); i++; from = i;
      while (pending.length) {
        const { end, tabs } = pending.shift();
        for (;;) {
          if (i >= s.length) break;
          const nl = s.indexOf("\n", i);
          const line = s.slice(i, nl === -1 ? s.length : nl);
          i = nl === -1 ? s.length : nl + 1;
          if ((tabs ? line.replace(/^\t+/, "") : line) === end) break;
        }
      }
      from = i;
      continue;
    }
    if (c === "$" && s[i + 1] === "(") { endSeg(); i += 2; from = i; continue; }
    // `2>&1`, `&>file`: part of a redirect, not a cut.
    if (c === "&" && (s[i - 1] === ">" || s[i - 1] === "<" || s[i + 1] === ">")) { word += c; has = true; i++; continue; }
    if (c === ";" || c === "|" || c === "&" || c === "`" || c === "(" || c === ")") { endSeg(); i++; from = i; continue; }
    if (c === " " || c === "\t" || c === "\r") { endWord(); i++; continue; }
    word += c; has = true; i++;
  }
  endSeg();
  return out;
}

/** Index of the `)` that closes a `$(` whose body starts at `from` (quotes inside skipped), or the end. */
function closeParen(s, from) {
  let d = 1, q = null;
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (q) { if (c === q) q = null; else if (c === "\\" && q === '"') j++; continue; }
    if (c === "\\") { j++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === "(") d++;
    else if (c === ")" && --d === 0) return j;
  }
  return s.length;
}
/** Index of the backtick that closes one opened before `from`, or the end. */
function closeBacktick(s, from) {
  for (let j = from; j < s.length; j++) {
    if (s[j] === "\\") { j++; continue; }
    if (s[j] === "`") return j;
  }
  return s.length;
}

/**
 * For the builder hook: the first part of a shell command that runs a build
 * tool outside `shipyard-logcap run`, or null.
 */
export function ungatedHeavy(command, sigs, cwd = process.cwd()) {
  if (!sigs.size) return null;
  for (const seg of segments(command)) {
    const words = seg.filter((t) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(t));
    if (!words.length || base(words[0]) === "shipyard-logcap" || words[0] === "export" || words[0] === "cd") continue;
    if (matches(signatureOf(seg), sigs) || scriptRunsHeavy(seg, sigs, cwd) || inlineRunsHeavy(seg, sigs)) return seg.raw ?? seg.join(" ");
  }
  return null;
}

// ─── What the machine has ──────────────────────────────────────────────────

/**
 * Memory another run could use, in bytes, or null when this platform has no
 * reading worth trusting. `os.freemem()` is not one on macOS: it reported
 * 0.07 GB of 16 on a machine whose own figure was 35% free.
 */
export function availableBytes() {
  try {
    const p = platform();
    if (p === "darwin") {
      const pct = Number(execFileSync("sysctl", ["-n", "kern.memorystatus_level"], { encoding: "utf8", timeout: 2000 }).trim());
      return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? Math.round((pct / 100) * totalmem()) : null;
    }
    if (p === "linux") {
      const m = readFileSync("/proc/meminfo", "utf8").match(/^MemAvailable:\s+(\d+)\s+kB/m);
      return m ? Number(m[1]) * 1024 : null;
    }
    if (p === "win32") return freemem();
  } catch { /* unknown */ }
  return null;
}

function cpuSnapshot() {
  let busy = 0, total = 0;
  for (const c of cpus()) {
    const t = c.times;
    const all = t.user + t.nice + t.sys + t.idle + t.irq;
    total += all;
    busy += all - t.idle;
  }
  return { busy, total };
}

export function machine() {
  const p = platform();
  return {
    cores: cpus().length || 1,
    total: totalmem(),
    available: availableBytes(),
    load1: p === "win32" ? null : loadavg()[0],
  };
}

// ─── State ─────────────────────────────────────────────────────────────────

const emptyState = () => ({ v: 1, holders: [], queue: [], need: { cores: [], mem: [] }, shrink: null, runner: null });

// One gate per machine and project (after 4.0.6): a quick run waits in the project's own line, so the run and
// the regular sprint together never start more builds than the machine has room for.
function readState(dataDir) {
  dataDir = homeOf(dataDir);
  try {
    const s = JSON.parse(readFileSync(join(dataDir, STATE_NAME), "utf8"));
    return { ...emptyState(), ...s, need: { cores: [], mem: [], ...(s.need ?? {}) } };
  } catch { return emptyState(); }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

export function prune(state, now = Date.now(), isAlive = alive) {
  state.holders = state.holders.filter((h) => (h.reserved ? now < h.until : isAlive(h.pid)));
  state.queue = state.queue.filter((q) => now - q.seen <= TICKET_TTL_MS);
  if (state.shrink && now - state.shrink.at > SHRINK_TTL_MS) state.shrink = null;
  return state;
}

function mutate(dataDir, fn) {
  dataDir = homeOf(dataDir);
  let out;
  withLockfile(join(dataDir, STATE_NAME + ".lock"), () => {
    const state = prune(readState(dataDir));
    out = fn(state);
    writeFileSync(join(dataDir, STATE_NAME), JSON.stringify(state, null, 1) + "\n");
  }, { ttlMs: 10_000, retryMs: 50, maxRetries: 400 });
  return out;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** What one run takes, from runs that ran alone. null fields: not measured yet. */
export function needOf(state) {
  return {
    cores: state.need.cores.length ? median(state.need.cores) : null,
    mem: state.need.mem.length ? Math.max(...state.need.mem) : null,
  };
}

/** How many local runs fit at once, and why. */
export function localLimit(state, cfg, m) {
  if (cfg.slots) return { limit: cfg.slots, why: `execution.build_slots is ${cfg.slots}` };
  const need = needOf(state);
  if (need.cores == null || need.mem == null) return { limit: 1, why: "no run has been measured alone yet" };
  const byCpu = Math.max(1, Math.floor(m.cores / Math.max(1, need.cores)));
  const byMem = need.mem > 0 ? Math.max(1, Math.floor((m.total * (1 - RESERVE_FRACTION)) / need.mem)) : byCpu;
  const shrink = state.shrink?.n ?? 0;
  const limit = Math.max(1, Math.min(byCpu, byMem) - shrink);
  return { limit, why: `one run takes about ${need.cores.toFixed(1)} of ${m.cores} cores and ${(need.mem / 2 ** 30).toFixed(1)} GB${shrink ? `, lowered by ${shrink} after a killed run` : ""}` };
}

/**
 * May this ticket run now? Pure: state in, verdict out.
 * { go, solo?, place?, of?, why }
 */
export function decide(state, ticket, cfg, m) {
  const lane = ticket.lane;
  // A resource is held across both lanes: one run at a time uses it, wherever it runs.
  const heldBy = (t) => { for (const r of t.uses ?? []) { const h = state.holders.find((x) => (x.uses ?? []).includes(r)); if (h) return { r, h }; } return null; };
  const before = (a, b) => (Number(b.first) - Number(a.first)) || (a.at - b.at);
  // The line for build room: a ticket that waits for a resource keeps no one else waiting, and a run held
  // only for a resource needs no room, so neither stands in it.
  const line = state.queue.filter((q) => q.lane === lane && (q.key === ticket.key || (!q.light && !heldBy(q)))).sort(before);
  const place = line.findIndex((q) => q.key === ticket.key);
  // A run that is not the build tool (held only for a resource) takes no build slot.
  const running = state.holders.filter((h) => h.lane === lane && !h.light).length;
  const wait = (why) => ({ go: false, place: place + 1, of: line.length, running, why });
  const busy = heldBy(ticket);
  if (busy) return { ...wait(`waiting for ${busy.r}: ${busy.h.name || "another run"} uses it`), resource: busy.r };
  // A free resource goes to the run that asked for it first.
  for (const r of ticket.uses ?? []) {
    const ahead = state.queue.filter((q) => q.key !== ticket.key && (q.uses ?? []).includes(r) && before(q, ticket) < 0);
    if (ahead.length) return { ...wait(`waiting for ${r}: ${ahead[0].name || "another run"} asked for it first`), resource: r };
  }
  if (ticket.light) return { go: true, solo: false, why: `holds ${(ticket.uses ?? []).join(", ")}` };
  if (place > 0) return wait("others are ahead in line");
  if (lane === "runner") {
    const cap = state.runner?.capacity ?? 0;
    return running < cap ? { go: true, solo: false, why: `runner has room (${running} of ${cap})` } : wait(`the runner is full (${running} of ${cap})`);
  }
  if (running === 0) return { go: true, solo: true, why: "nothing else is running" };
  const { limit, why } = localLimit(state, cfg, m);
  if (running >= limit) return wait(`${running} running, room for ${limit}: ${why}`);
  if (!cfg.slots) {
    const need = needOf(state);
    if (m.available == null) return wait("this machine's free memory cannot be read");
    if (m.available - need.mem < m.total * RESERVE_FRACTION) return wait(`not enough free memory for another run (${(m.available / 2 ** 30).toFixed(1)} GB free)`);
    if (m.load1 != null && m.load1 > m.cores) return wait(`the machine is busy (load ${m.load1.toFixed(1)} on ${m.cores} cores)`);
  }
  return { go: true, solo: false, why };
}

// ─── Runner ────────────────────────────────────────────────────────────────

/** Ask the project's runner how many runs it takes at once. null: it did not answer, so it is not used. */
export function askRunnerCapacity(runner, cwd = process.cwd()) {
  try {
    const out = execFileSync(runner[0], [...runner.slice(1), "--capacity"], { encoding: "utf8", timeout: 20_000, cwd, stdio: ["ignore", "pipe", "ignore"] });
    const n = Number(out.trim().split(/\s+/).pop());
    return Number.isInteger(n) && n >= 1 ? n : null;
  } catch { return null; }
}

/** Which lane a run takes. Refreshes the runner's capacity at most every five minutes. */
export function chooseLane(dataDir, cfg, argv, sigs, { ask = askRunnerCapacity, now = Date.now() } = {}) {
  // A wrapper script stays here: only a direct call of the tool is something a runner can repeat elsewhere.
  if (!cfg.runner || !matches(signatureOf(argv), sigs)) return "local";
  const cached = readState(dataDir).runner;
  if (cached && now - cached.at < RUNNER_CACHE_MS) return cached.capacity ? "runner" : "local";
  const capacity = ask(cfg.runner);
  mutate(dataDir, (s) => { s.runner = { capacity, at: now }; });
  if (!capacity) {
    try { logEvent(dataDir, "runner_unavailable", { reason: "no answer to --capacity" }); } catch { /* best effort */ }
    return "local";
  }
  return "runner";
}

/** The runner said it could not run the command (exit 69): stay local for five minutes. */
export function markRunnerDown(dataDir) {
  mutate(dataDir, (s) => { s.runner = { capacity: null, at: Date.now() }; });
  try { logEvent(dataDir, "runner_unavailable", { reason: "exit 69" }); } catch { /* best effort */ }
}

/**
 * What the runner is called with. `--job <id>` names this run: a run that
 * takes longer than one tool call is asked for again with the same id, and the
 * runner picks up the run it already started instead of starting a second one.
 */
export function runnerArgv(cfg, argv, cwd = process.cwd(), job = null) {
  return [...cfg.runner, "--worktree", cwd, ...(job ? ["--job", job] : []), "--", ...argv];
}

const jobId = (key, now) => `${createHash("sha256").update(String(key)).digest("hex").slice(0, 10)}-${now.toString(36)}`;

/**
 * The runner answered "still running" (exit 75): the run goes on elsewhere and
 * this call ends. The place stays taken for six minutes, by the command and
 * not by a process, so the same command run again continues the same job.
 */
export function park(dataDir, id, name = "") {
  let parked = false;
  mutate(dataDir, (state) => {
    const h = state.holders.find((x) => x.id === id);
    if (!h) return;
    Object.assign(h, { reserved: true, until: Date.now() + TICKET_TTL_MS });
    parked = true;
  });
  // The same event a wait in line writes: the worker queue reads it as "this builder is alive".
  try { logEvent(dataDir, "build_gate_waiting", { name, lane: "runner", task: taskOf(name), running: true }); } catch { /* best effort */ }
  return parked;
}

// ─── Enter and leave ───────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The step a capture name belongs to ("P026-probe-1" -> "P026"), for the queue's liveness. */
export const taskOf = (name) => (String(name).match(/^([A-Z]{1,3}\d{2,})(?:-|$)/) ?? [])[1] ?? null;

/**
 * Wait for a place. Resolves
 *   { granted: true, id, solo }                 run now
 *   { granted: false, turn: true }              a place is held for this command: run it again now
 *   { granted: false, place, of, why }          the wait ran out
 *
 * Why "run it again" instead of running: the caller's tool call has a time
 * limit that started before the wait. A build started four minutes into a
 * ten-minute call is killed at minute ten. Held for 90 seconds, the place
 * waits for a new call with its whole time ahead of it.
 */
export async function enter(dataDir, { key, name, lane, first = false, cfg, waitMs = DEFAULT_WAIT_MS, pollMs = POLL_MS, onWait = () => {}, uses = [], light = false }) {
  const started = Date.now();
  let told = false;
  for (;;) {
    const now = Date.now();
    const verdict = mutate(dataDir, (state) => {
      const held = state.holders.find((h) => h.reserved && h.key === key);
      if (held) {
        Object.assign(held, { reserved: false, until: undefined, pid: process.pid, id: `${process.pid}-${now}`, at: now, name });
        return { go: true, solo: held.solo, id: held.id, job: held.job ?? null, started: held.started ?? now, resumed: Boolean(held.job), lane: held.lane };
      }
      let t = state.queue.find((q) => q.key === key);
      if (!t) { t = { key, name, lane, first, at: now, seen: now }; state.queue.push(t); }
      t.seen = now;
      t.lane = lane;
      if (uses.length) t.uses = uses; else delete t.uses;
      if (light) t.light = true; else delete t.light;
      const v = decide(state, t, cfg, lane === "local" ? machine() : null);
      if (v.go) {
        state.queue = state.queue.filter((q) => q.key !== key);
        // A run that gets company was not measured alone.
        if (!light) for (const h of state.holders) if (h.lane === lane && !h.light) h.solo = false;
        const late = now - started > START_LATE_MS;
        const job = lane === "runner" ? jobId(key, now) : undefined;
        state.holders.push({ id: `${process.pid}-${now}`, pid: process.pid, key, name, lane, at: now, solo: v.solo, ...(uses.length ? { uses } : {}), ...(light ? { light: true } : {}), ...(job ? { job, started: now } : {}), ...(late ? { reserved: true, until: now + RESERVE_MS } : {}) });
        v.job = job ?? null;
        v.started = now;
        v.id = `${process.pid}-${now}`;
        v.turn = late;
      }
      return v;
    });
    if (verdict.go) {
      if (told) { try { logEvent(dataDir, "build_gate_admitted", { name, lane, task: taskOf(name), waited_s: Math.round((Date.now() - started) / 1000) }); } catch { /* best effort */ } }
      if (verdict.turn) return { granted: false, turn: true };
      return { granted: true, id: verdict.id, solo: verdict.solo, job: verdict.job ?? null, started: verdict.started ?? Date.now(), resumed: Boolean(verdict.resumed), lane: verdict.lane ?? lane };
    }
    if (!told) {
      told = true;
      onWait(verdict);
      try { logEvent(dataDir, "build_gate_waiting", { name, lane, task: taskOf(name), place: verdict.place, why: verdict.why, ...(verdict.resource ? { resource: verdict.resource } : {}) }); } catch { /* best effort */ }
    }
    if (Date.now() - started + pollMs > waitMs) {
      try { logEvent(dataDir, "build_gate_waiting", { name, lane, task: taskOf(name), place: verdict.place, queued: true }); } catch { /* best effort */ }
      return { granted: false, place: verdict.place, of: verdict.of, why: verdict.why };
    }
    await sleep(pollMs);
  }
}

/**
 * Samples the machine while a run that started alone is going. Resolves null
 * when the machine is already busy with something else: a reading taken then
 * says nothing about this run (seen live: `sleep 12` "took" 10 of 10 cores
 * while another project's sprint held the machine at load 31).
 */
export async function startMeter({ settleMs = 250 } = {}) {
  const n = cpus().length || 1;
  const before = cpuSnapshot();
  await sleep(settleMs);
  const after = cpuSnapshot();
  const dt0 = after.total - before.total;
  const idleBusy = dt0 > 0 ? ((after.busy - before.busy) / dt0) * n : 0;
  if (idleBusy > n * 0.5) return null;
  const startAvail = availableBytes();
  let prev = after;
  let minAvail = startAvail;
  const busy = [];
  const timer = setInterval(() => {
    const cur = cpuSnapshot();
    const dt = cur.total - prev.total;
    if (dt > 0) busy.push(((cur.busy - prev.busy) / dt) * n);
    prev = cur;
    const a = availableBytes();
    if (a != null && (minAvail == null || a < minAvail)) minAvail = a;
  }, 3000);
  timer.unref?.();
  return {
    stop() {
      clearInterval(timer);
      if (!busy.length) return null;
      const sorted = [...busy].sort((a, b) => a - b);
      const cores = Math.min(n, Math.max(1, sorted[Math.floor(sorted.length * 0.75)] - idleBusy));
      const mem = startAvail != null && minAvail != null ? Math.max(0, startAvail - minAvail) : null;
      return { cores, mem };
    },
  };
}

/**
 * The run ended. Frees the place, keeps the measurement of a run that stayed
 * alone, and lowers the limit when the run was killed while others ran.
 */
export function leave(dataDir, id, { seconds = 0, sample = null, killed = false, name = "" } = {}) {
  let measured = null, shrunk = false;
  mutate(dataDir, (state) => {
    const h = state.holders.find((x) => x.id === id);
    state.holders = state.holders.filter((x) => x.id !== id);
    if (!h || h.lane !== "local" || h.light) return; // a run held only for a resource says nothing about the build's size
    if (killed && state.holders.some((x) => x.lane === "local")) {
      state.shrink = { n: (state.shrink?.n ?? 0) + 1, at: Date.now() };
      shrunk = true;
    }
    if (h.solo && sample && sample.mem != null && seconds >= MIN_MEASURED_SECONDS && !killed) {
      state.need.cores = [...state.need.cores, sample.cores].slice(-KEEP_SAMPLES);
      state.need.mem = [...state.need.mem, sample.mem].slice(-KEEP_SAMPLES);
      measured = sample;
    }
  });
  try {
    if (measured) logEvent(dataDir, "build_need_measured", { name, cores: Number(measured.cores.toFixed(1)), mem_mb: Math.round(measured.mem / 2 ** 20), seconds });
    if (shrunk) logEvent(dataDir, "build_gate_shrunk", { name });
  } catch { /* best effort */ }
}

// ─── `shipyard-data build-gate` ────────────────────────────────────────────

export function status(dataDir) {
  const cfg = readGateConfig(dataDir);
  const state = prune(readState(dataDir));
  const m = machine();
  const sigs = [...heavySignatures(cfg.commands)];
  const { limit, why } = localLimit(state, cfg, m);
  return {
    enabled: cfg.enabled && sigs.length > 0,
    tools: sigs,
    local: { limit, why, running: state.holders.filter((h) => h.lane === "local").map((h) => h.name), waiting: state.queue.filter((q) => q.lane === "local").map((q) => q.name) },
    runner: cfg.runner ? { command: cfg.runner.join(" "), capacity: state.runner?.capacity ?? null, running: state.holders.filter((h) => h.lane === "runner").map((h) => h.name), waiting: state.queue.filter((q) => q.lane === "runner").map((q) => q.name) } : null,
    resources: { declared: cfg.exclusive, held: state.holders.filter((h) => h.uses?.length).map((h) => ({ name: h.name, uses: h.uses })), waiting: state.queue.filter((q) => q.uses?.length).map((q) => ({ name: q.name, uses: q.uses })) },
    machine: { cores: m.cores, total_gb: Number((m.total / 2 ** 30).toFixed(1)), free_gb: m.available == null ? null : Number((m.available / 2 ** 30).toFixed(1)), load: m.load1 == null ? null : Number(m.load1.toFixed(1)) },
  };
}

function sharedLine(s) {
  if (!s.resources?.declared?.length && !s.resources?.held?.length) return null;
  return `  shared   ${[...new Set([...(s.resources.declared ?? []), ...s.resources.held.flatMap((h) => h.uses)])].join(", ")}: one run at a time${s.resources.held.length ? `; held by ${s.resources.held.map((h) => `${h.name} (${h.uses.join(", ")})`).join(", ")}` : ""}`;
}

export function renderStatus(s) {
  // A shared resource is held one run at a time even when the build itself is not gated.
  const off = (why) => [why, sharedLine(s)].filter(Boolean).join("\n");
  if (!s.tools.length) return off("BUILD GATE · off: no test or build command is configured, so no build is held.");
  if (!s.enabled) return off("BUILD GATE · off (execution.build_gate: false)");
  const lines = [
    `BUILD GATE · ${s.local.running.length} running here, ${s.local.waiting.length} waiting, room for ${s.local.limit}`,
    `  why      ${s.local.why}`,
    `  machine  ${s.machine.cores} cores, ${s.machine.total_gb} GB${s.machine.free_gb == null ? ", free memory unreadable" : `, ${s.machine.free_gb} GB free`}${s.machine.load == null ? "" : `, load ${s.machine.load}`}`,
    `  held     ${s.tools.join(", ")}`,
  ];
  if (sharedLine(s)) lines.push(sharedLine(s));
  if (s.runner) lines.push(`  runner   ${s.runner.command}: ${s.runner.capacity == null ? "no answer yet" : `${s.runner.running.length} of ${s.runner.capacity} running, ${s.runner.waiting.length} waiting`}`);
  return lines.join("\n");
}

// ─── The ready check ───────────────────────────────────────────────────────

/**
 * The quick command that proves the build can start: `test_commands.ready`,
 * or, for the two tools whose "do nothing but configure" call is certain, that
 * call. Anything else: none, and the check says so instead of guessing.
 */
export function readyCommand(dataDir) {
  const fm = frontmatter(dataDir);
  const own = (blockEntries(fm, "test_commands").ready ?? "").trim();
  if (own) return { command: own, source: "test_commands.ready" };
  for (const c of readGateConfig(dataDir).commands) {
    const tok = String(c).trim().split(/\s+/)[0] ?? "";
    const b = base(tok);
    if (b === "gradlew" || b === "gradle") return { command: `${tok} help`, source: "the build tool's own configure-only call" };
    if (b === "mvnw" || b === "mvn") return { command: `${tok} -q validate`, source: "the build tool's own configure-only call" };
  }
  return null;
}

/** Did the sprint's readiness stage settle the ready check? Used by `cursor advance`. */
export function readySettled(events, sprint) {
  let start = -1;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === "pipeline_tick_completed" && e.next_stage === "readiness" && (!e.sprint || !sprint || sprint === "unknown" || e.sprint === sprint)) start = i;
  }
  if (start === -1) return true; // no readiness stage in sight: nothing to hold
  for (let i = events.length - 1; i > start; i--) {
    if (events[i].type === "build_ready_checked") return events[i].result !== "failed";
  }
  return false;
}

/** Is the ready check owed at all for this project? */
export function readyOwed(dataDir) {
  const cfg = readGateConfig(dataDir);
  return cfg.enabled && heavySignatures(cfg.commands).size > 0;
}

async function check(dataDir, args) {
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const { dirname } = await import("node:path");
  const say = (line) => process.stdout.write(line + "\n");
  const accept = args.indexOf("--accept");
  if (accept !== -1) {
    const answer = (args[accept + 1] ?? "").trim();
    if (!answer) { process.stderr.write("shipyard-data build-gate check: --accept needs the person's answer in quotes.\n"); process.exit(2); }
    logEvent(dataDir, "build_ready_checked", { result: "accepted", answer: answer.slice(0, 200) });
    say("READY CHECK · accepted by the owner: the sprint starts although the build did not.");
    return;
  }
  // The runner needs code it can fetch (runner-push.mjs). One line, never a refusal: the result and the exit stay as they are.
  try {
    const { readinessLine } = await import("./runner-push.mjs");
    const line = readinessLine(dataDir, Boolean(readGateConfig(dataDir).runner));
    if (line) say(line.trim());
  } catch { /* the line is a hint; the check goes on */ }
  if (!readyOwed(dataDir)) {
    logEvent(dataDir, "build_ready_checked", { result: "skipped", reason: "no test or build command configured" });
    say("READY CHECK · skipped: no test or build command is configured.");
    return;
  }
  const cfg = readGateConfig(dataDir);
  const ready = readyCommand(dataDir);
  if (!ready) {
    logEvent(dataDir, "build_ready_checked", { result: "skipped", reason: "no ready command" });
    say("READY CHECK · skipped: set `test_commands.ready` to a quick command that proves the build can start (a few seconds, no full suite).");
    return;
  }
  let root = "";
  try { root = readFileSync(join(dataDir, ".project-root"), "utf8").trim(); } catch { /* cwd */ }
  const logcap = join(dirname(fileURLToPath(import.meta.url)), "shipyard-logcap.mjs");
  const started = Date.now();
  const r = spawnSync(process.execPath, [logcap, "run", "ready-check", "--gate", "--", ...ready.command.split(/\s+/)], {
    cwd: root && existsSync(root) ? root : process.cwd(), encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, SHIPYARD_DATA: dataDir },
  });
  const seconds = Math.round((Date.now() - started) / 1000);
  const code = r.status ?? 1;
  if (code === QUEUED_EXIT) {
    say("READY CHECK · not run yet: another build is running on this machine. Run the same command again.");
    process.exit(QUEUED_EXIT);
  }
  const where = cfg.runner ? (readState(dataDir).runner?.capacity ? `on the runner (room for ${readState(dataDir).runner.capacity})` : "on this machine: the runner did not answer `--capacity`") : "on this machine";
  if (code === 0) {
    logEvent(dataDir, "build_ready_checked", { result: "passed", command: ready.command.slice(0, 160), seconds });
    say(`READY CHECK · the build starts (${seconds} s, ${where}): ${ready.command}`);
    return;
  }
  logEvent(dataDir, "build_ready_checked", { result: "failed", command: ready.command.slice(0, 160), exit: code, seconds });
  const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("logcap:")).slice(-15);
  say(`READY CHECK · FAILED (exit ${code}, ${where}): ${ready.command}`);
  say("  The build does not start, so no builder is dispatched. The end of its output:");
  for (const l of tail) say(`    ${l.slice(0, 200)}`);
  say("  Fix it (often an expired login or token: that is the person's to renew), then run this again.");
  say("  To start anyway, with the person's recorded answer: shipyard-data build-gate check --accept \"<their answer>\"");
  process.exit(3);
}

export async function main(dataDir, args = []) {
  if (!dataDir || !existsSync(dataDir)) { process.stderr.write("shipyard-data build-gate: no Shipyard data folder for this project.\n"); process.exit(1); }
  if (args[0] === "status") {
    const s = status(dataDir);
    process.stdout.write((args.includes("--json") ? JSON.stringify(s) : renderStatus(s)) + "\n");
    return;
  }
  if (args[0] === "check") return check(dataDir, args.slice(1));
  if (args[0] === "runner") return (await import("./runner-push.mjs")).main(dataDir, args.slice(1));
  process.stderr.write("shipyard-data build-gate: usage: build-gate status [--json] | build-gate check [--accept \"<answer>\"] | build-gate runner <allow --remote <name> --ref-prefix <prefix> --answer \"<words>\"|show [--json]|revoke --answer \"<words>\"|cleanup>\n");
  process.exit(2);
}
