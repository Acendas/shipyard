/**
 * PreToolUse hook (matcher: Bash): a builder runs its commands in the foreground.
 *
 * After 4.0.2, on a real sprint: a builder started its test run in the
 * background, could not wait for it (a builder has no tool to watch or stop a
 * background command; it tried one and was told it does not exist), polled it
 * with `pgrep`, and returned. Its work was merged and its worktree removed,
 * and for six hours the agent list showed it as "waiting on 1 shell". The
 * owner found it; Shipyard's own agent list said nothing was running.
 *
 * Probed on CLI 2.1.326: a tool call made inside a subagent reaches this hook
 * with `agent_id` and `agent_type`; a background agent that returns while a
 * background command of its own still runs stays listed until that command
 * ends or is stopped; when the background call is refused here the agent runs
 * the command in the foreground and nothing is left behind.
 *
 * Rule B (push or pull request without the person's go) applies to every
 * session holding a Shipyard lock; every other rule is for the builder agent
 * only. Background rule: `run_in_background: true`. A command in
 * the foreground may take up to ten minutes, which is more than any one step
 * should need: the whole suite belongs to the wave boundary, not to a builder.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { logEvent } from "../_hook_lib.mjs";
import { heavySignatures, isHeavyArgv, readGateConfig, segments, ungatedHeavy } from "../build-gate.mjs";
import { sprintFullyDeferred } from "../milestone.mjs";
import { normalizeStage } from "../pipeline-stages.mjs";
import { parseFrontmatter } from "../terminal-gate.mjs";
import { LOCK_FILES } from "../skill-lock.mjs";
import { heldSkill } from "./agent-ledger.mjs";

export const BUILDER_FOREGROUND = "Shipyard: a builder runs its commands in the foreground. Run this again without run_in_background (set a timeout of up to 600000 ms if it is slow). A command left in the background keeps this agent listed after it returns, and a builder has no tool to wait for it or stop it. If it cannot finish in ten minutes it is not this step's command: run the narrower one (the step's own tests), and say so in your return.";

/**
 * The second rule of this hook (after 4.0.4): a builder runs the project's
 * build or test tool through `shipyard-logcap run`, where the build gate
 * decides when there is room. Five builders each ran the tool directly at the
 * same moment on a real sprint; the machine's load went to four times its
 * cores and builds failed for reasons unrelated to the code.
 */
export const BUILDER_GATED = (part) => `Shipyard: a builder runs the project's build and test tool through the build gate. Run it as \`shipyard-logcap run <name> --wait 8m -- ${part}\` (one plain command, nothing chained after it) with a timeout of 600000 ms. The gate lets it start when the machine has room; exit 75 means QUEUED, not run: run the same command again.`;

/**
 * Rule A (4.1.0): in a code-only sprint the builder writes code and tests and
 * returns; the build and the tests run once, for everyone, at the milestone.
 * A builder that runs them anyway pays a cold build per step for a result the
 * milestone run gives again.
 */
export const BUILDER_DEFERRED = "Shipyard: this step is code only. The build and the tests run once for everyone at the milestone. Write the code and the test, then return.";

/**
 * Rule B (4.1.0): Shipyard does not push or open a pull request unless the
 * person said it may (`<data>/deliver.json`, written only by `deliver allow`
 * with their words). The reason is one calm line for the person; what the
 * session should do goes in `additionalContext`, unseen (the HELD pattern of
 * unattended-ask.mjs).
 */
export const PUSH_HELD = "Shipyard does not push unless you said it may. To allow it: shipyard-data deliver allow --mode pr --answer \"<your words>\"";
export const PUSH_HELD_HOW = "This command was not run. Do not try it another way. Tell the person in one line that the work stays local, and that they can allow it with shipyard-data deliver allow --mode pr --answer \"<their words>\". Then carry on with the rest of the work.";
/** Delivery is on, but this push is not of a branch deliver cut: the owner allowed the story branches, nothing else. */
export const PUSH_ONLY_CUT_HOW = "This command was not run. The owner allowed the branches deliver cut (shipyard-data deliver status lists them), nothing else: no other branch, no tag, no deletion, no --all, --mirror or --force. Push them by name from the project's folder: git push -u <remote> <branch> the first time, git push --force-with-lease <remote> <branch> [<branch> ...] after a re-cut (shipyard-data deliver next prints the exact command). Do not try another way; if another push is needed, say so to the person in one line and carry on.";

// Both builder agents (4.1): the unit writer runs even less than the full builder, so every rule here holds for it too.
const isBuilder = (hookInput) => /(^|:)shipyard-(disciplined-builder|unit-writer)$/.test(String(hookInput?.agent_type ?? ""));
const isUnitWriter = (hookInput) => /(^|:)shipyard-unit-writer$/.test(String(hookInput?.agent_type ?? ""));

/** Execute stages in which builders are out working on their steps. */
const BUILD_STAGES = new Set(["wave_dispatch", "wave_waiting", "wave_recovery", "wave_redispatch_iter"]);

const baseName = (tok) => basename(String(tok)).replace(/\.(cmd|bat|exe|sh)$/i, "");
const isAssign = (t) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(t);
/** Words that start another program; the command is what comes after them. */
const PREFIX = new Set(["env", "command", "exec", "sudo", "nohup", "time", "nice", "caffeinate", "xargs", "timeout", "gtimeout", "doas"]);
/** Options of a launcher word that take the next word as their value (`sudo -u me`, `nice -n 5`, `xargs -n 1`). */
const PREFIX_VALUE = {
  env: new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"]),
  sudo: new Set(["-u", "--user", "-g", "--group", "-C", "-D", "--chdir", "-h", "--host", "-p", "--prompt", "-r", "--role", "-t", "--type", "-U", "--other-user", "-T", "--command-timeout"]),
  doas: new Set(["-u", "-C"]),
  nice: new Set(["-n", "--adjustment"]),
  time: new Set(["-f", "--format", "-o", "--output"]),
  xargs: new Set(["-n", "--max-args", "-L", "--max-lines", "-P", "--max-procs", "-I", "-s", "--max-chars", "-E", "-d", "--delimiter", "-a", "--arg-file"]),
  timeout: new Set(["-s", "--signal", "-k", "--kill-after"]),
  gtimeout: new Set(["-s", "--signal", "-k", "--kill-after"]),
};
/** Launcher words with one plain word of their own before the program (`timeout 60 git push`). */
const PREFIX_POSITIONAL = new Set(["timeout", "gtimeout"]);
const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh"]);
const MAX_DEPTH = 3;

/** The execute cursor's stage key, or null on any read problem. */
export function executeStageKey(dataDir) {
  try {
    const fm = parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"), "utf8"));
    return normalizeStage("ship-execute", String(fm.stage ?? "").trim())?.key ?? null;
  } catch { return null; }
}

/** Does the command run the project's build or test tool, with or without `shipyard-logcap run ... --`? */
export function runsHeavy(command, sigs, cwd = process.cwd()) {
  if (!sigs.size) return false;
  for (const seg of segments(command)) {
    const words = seg.filter((t) => !isAssign(t));
    if (!words.length) continue;
    if (baseName(words[0]) === "shipyard-logcap") {
      const cut = words.indexOf("--");
      if (cut !== -1 && isHeavyArgv(words.slice(cut + 1), sigs, cwd)) return true;
      continue;
    }
    if (isHeavyArgv(seg, sigs, cwd)) return true;
  }
  return false;
}

/** Words of one command with `VAR=` and launcher words (with their options and values) taken off the front. */
function commandWords(seg) {
  const w = seg.filter((t) => !isAssign(t));
  let i = 0;
  let fromStdin = false;
  while (i < w.length && PREFIX.has(baseName(w[i]))) {
    const p = baseName(w[i]);
    if (p === "xargs") fromStdin = true;
    i++;
    while (i < w.length && (w[i].startsWith("-") || isAssign(w[i]))) {
      const opt = w[i].split("=")[0];
      i += PREFIX_VALUE[p]?.has(opt) && !w[i].includes("=") ? 2 : 1;
    }
    if (PREFIX_POSITIONAL.has(p) && i < w.length) i++;
  }
  const out = w.slice(i);
  // Under xargs the rest of the words come from input nobody can see here.
  out.fromStdin = fromStdin;
  return out;
}

/** The first word after git's own options (`-C dir`, `-c k=v`, `--git-dir=x`). */
function gitSub(words) {
  for (let i = 1; i < words.length; i++) {
    const t = words[i];
    if (t === "-C" || t === "-c" || t === "--git-dir" || t === "--work-tree" || t === "--namespace") { i++; continue; }
    if (t.startsWith("-")) continue;
    return t;
  }
  return "";
}

/** The words that follow, options left out. */
const plain = (words, from) => words.slice(from).filter((t) => !t.startsWith("-"));

/** The words after `push` in a git command, or null when git's own options say where it runs (`-C`, `--git-dir`): that place is not checked. */
function pushArgs(words) {
  for (let i = 1; i < words.length; i++) {
    const t = words[i];
    if (t === "-C" || t === "--git-dir" || t === "--work-tree" || t.startsWith("--git-dir=") || t.startsWith("--work-tree=")) return null;
    if (t === "-c" || t === "--namespace") { i++; continue; }
    if (t.startsWith("-")) continue;
    return t === "push" ? words.slice(i + 1) : null;
  }
  return null;
}

/** `--dry-run` / `-n` sends nothing: it is not a push. */
const isDryRun = (args) => args.some((t) => t === "--dry-run" || (/^-[a-zA-Z]+$/.test(t) && t.includes("n") && !t.includes("o")));

/**
 * Every command in a line that sends something out: `{ kind: "push"|"pr", args }`,
 * where `args` are the words after `git push` (null when they cannot be read,
 * as for `git subtree push` or `git -C dir push`). Judged by what each command
 * runs, never by text in quotes or a here-document (`segments`), so `echo "..."`
 * or a commit message that names a push is not one. `sh -c`, `fish -c` and
 * `eval` are opened, a few levels deep.
 */
export function outboundCommands(command, depth = 0) {
  const out = [];
  for (const seg of segments(command)) {
    const w = commandWords(seg);
    if (!w.length) continue;
    const tool = baseName(w[0]);
    if (SHELLS.has(tool)) {
      const c = w.findIndex((t, k) => k > 0 && /^-[a-z]*c$/.test(t));
      if (c !== -1 && w[c + 1] != null) {
        if (depth < MAX_DEPTH) out.push(...outboundCommands(w[c + 1], depth + 1));
        else out.push({ kind: "push", args: null }); // too deep to read: counted, and refused, as a push
      }
      continue;
    }
    if (tool === "eval") {
      if (depth < MAX_DEPTH) out.push(...outboundCommands(w.slice(1).join(" "), depth + 1));
      else out.push({ kind: "push", args: null });
      continue;
    }
    const p = plain(w, 1);
    if (tool === "git") {
      const sub = gitSub(w);
      if (sub === "push") {
        const args = w.fromStdin ? null : pushArgs(w);
        if (!(args && isDryRun(args))) out.push({ kind: "push", args });
      } else if (sub === "subtree" && p.includes("push")) out.push({ kind: "push", args: null });
    } else if (tool === "gh" && p[0] === "pr" && (p[1] === "create" || p[1] === "new")) out.push({ kind: "pr", args: null });
    else if (tool === "glab" && p[0] === "mr" && (p[1] === "create" || p[1] === "new")) out.push({ kind: "pr", args: null });
    else if (tool === "az" && p[0] === "repos" && p[1] === "pr" && p[2] === "create") out.push({ kind: "pr", args: null });
    else if (tool === "hub" && p[0] === "pull-request") out.push({ kind: "pr", args: null });
  }
  return out;
}

/** What a command line sends out: "pr" when any part opens a pull request, else "push", else null. */
export function outboundKind(command) {
  const all = outboundCommands(command);
  if (!all.length) return null;
  return all.some((c) => c.kind === "pr") ? "pr" : "push";
}

/** Options of `git push` that take the next word as their value. */
const PUSH_VALUE = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
/** Options that push more than named branches, or delete: never covered by the owner's go for story branches. */
const PUSH_WIDE = new Set(["--all", "--mirror", "--tags", "--follow-tags", "--delete", "-d", "--prune", "--branches", "--force", "-f"]);

/**
 * Does this `git push` send only branches deliver cut? `args` are the words
 * after `push`. A bare push (no refspec) is judged by the branch checked out in
 * `cwd`; a line that changes folder first is not checked and is refused.
 */
export function pushesOnlyCut(args, cut, { cwd = process.cwd(), changesDir = false, currentBranch = branchAt } = {}) {
  if (!args || !cut || !cut.size) return false;
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    if (t === "--") { pos.push(...args.slice(i + 1)); break; }
    if (t.startsWith("-")) {
      const name = t.split("=")[0];
      if (PUSH_WIDE.has(name)) return false;
      if (/^-[a-zA-Z]+$/.test(t) && (t.includes("d") || t.includes("f"))) return false; // -d or -f in a group of short options
      if (PUSH_VALUE.has(name) && !t.includes("=")) i++;
      continue;
    }
    pos.push(t);
  }
  const refspecs = pos.slice(1); // the first plain word is the remote
  const local = (r) => String(r).replace(/^refs\/heads\//, "");
  if (!refspecs.length) {
    if (changesDir) return false;
    const b = currentBranch(cwd);
    return Boolean(b) && cut.has(b);
  }
  return refspecs.every((r) => {
    // A re-cut branch goes out with --force-with-lease (it refuses when the host has commits nobody here has seen);
    // a bare force (`--force`, `-f`, `+branch`) would throw those away, so it is not covered.
    if (r.startsWith("+")) return false;
    const spec = r;
    const [src, dst] = spec.includes(":") ? spec.split(":") : [spec, spec];
    // `story/a:story/b` would put one story's commits on another story's branch.
    return Boolean(src) && local(src) === local(dst) && cut.has(local(src));
  });
}

/** The branch checked out in `cwd`, or null on any problem. */
function branchAt(cwd) {
  try {
    return execFileSync("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim() || null;
  } catch { return null; }
}

/**
 * The branches deliver cut for the current sprint (`<data>/deliver/<sprint>.json`
 * `cut_branches`, written only by `deliver cut`). Read here rather than through
 * deliver.mjs, which loads half the CLI on a hot path. Any read problem is an
 * empty set: no branch may go out on a record that cannot be read.
 */
export function cutBranches(dataDir) {
  try {
    const id = String(parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")).id ?? "").replace(/^["']|["']$/g, "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(id)) return new Set();
    const o = JSON.parse(readFileSync(join(dataDir, "deliver", `${id}.json`), "utf8"));
    return new Set((Array.isArray(o?.cut_branches) ? o.cut_branches : []).filter((b) => typeof b === "string" && b));
  } catch { return new Set(); }
}

/** A lock file that exists but cannot be read: counted as held, so a broken lock never lets a push through. */
function lockUnreadable(dataDir) {
  for (const base of Object.values(LOCK_FILES)) {
    const p = join(dataDir, base);
    if (!existsSync(p)) continue;
    try { const o = JSON.parse(readFileSync(p, "utf8")); if (!o || typeof o !== "object") return true; } catch { return true; }
  }
  return false;
}

/**
 * The mode the person allowed in `<data>/deliver.json`. Missing, unreadable or
 * malformed is "off": a broken file must never turn into a push nobody allowed.
 */
export function deliverMode(dataDir) {
  try {
    const o = JSON.parse(readFileSync(join(dataDir, "deliver.json"), "utf8"));
    const m = String(o?.mode ?? "").trim();
    return m === "branches" || m === "pr" ? m : "off";
  } catch { return "off"; }
}

/**
 * Rule B, for any session: a deny verdict, or null. While delivery is on, only
 * the branches deliver cut may go out, each push in the line checked (`a && b`,
 * `sh -c`); `branches` opens no pull request. The reason line is the same calm
 * one; what to do differs and goes unseen.
 */
export function decidePush(hookInput, dataDir) {
  if (hookInput?.tool_name !== "Bash" || !dataDir) return null;
  const command = String(hookInput?.tool_input?.command ?? "");
  const sends = outboundCommands(command);
  if (!sends.length) return null;
  const kind = sends.some((c) => c.kind === "pr") ? "pr" : "push";
  let skill = null;
  try { skill = heldSkill(dataDir, String(hookInput?.session_id ?? "").trim()); } catch { skill = null; }
  if (!skill && lockUnreadable(dataDir)) skill = "unknown (unreadable lock)";
  if (!skill) return null; // outside a Shipyard command this is none of its business
  const mode = deliverMode(dataDir);
  if (mode === "off" || (mode === "branches" && kind === "pr")) return { reason: PUSH_HELD, context: PUSH_HELD_HOW, event: "push_refused", extra: { kind, mode, skill } };
  const cut = cutBranches(dataDir);
  const changesDir = segments(command).some((seg) => ["cd", "pushd", "popd"].includes(baseName(seg.filter((t) => !isAssign(t))[0] ?? "")));
  const cwd = String(hookInput?.cwd ?? "") || process.cwd();
  const pushes = sends.filter((c) => c.kind === "push");
  if (pushes.every((c) => pushesOnlyCut(c.args, cut, { cwd, changesDir }))) return null;
  return { reason: PUSH_HELD, context: PUSH_ONLY_CUT_HOW, event: "push_refused", extra: { kind: "push", mode, skill, why: "not_a_cut_branch" } };
}

/**
 * Rule A: a deny verdict, or null. Any read problem (the plan, the cursor, the
 * milestone module) means "not this rule", and the gated rule still applies.
 */
export function decideDeferred(hookInput, dataDir, sigs, { fullyDeferred = sprintFullyDeferred } = {}) {
  try {
    if (!sigs.size) return null;
    if (!runsHeavy(String(hookInput?.tool_input?.command ?? ""), sigs, String(hookInput?.cwd ?? process.cwd()))) return null;
    if (!BUILD_STAGES.has(executeStageKey(dataDir))) return null;
    if (fullyDeferred(dataDir) !== true) return null;
    return { reason: BUILDER_DEFERRED, event: "builder_build_refused_deferred" };
  } catch { return null; }
}

/** A deny verdict, or null. */
export function decide(hookInput, dataDir = null, opts = {}) {
  if (hookInput?.tool_name !== "Bash") return null;
  if (dataDir) {
    const push = decidePush(hookInput, dataDir);
    if (push) return push;
  }
  if (!isBuilder(hookInput)) return null;
  const cfg = dataDir ? readGateConfig(dataDir) : null;
  const sigs = cfg ? heavySignatures(cfg.commands) : new Set();
  // Rule A first, so a builder is not told to rerun in the foreground a command that would then be refused.
  // It does not depend on `build_gate`: turning off the gate does not turn a code-only step into a build step.
  // A unit writer never runs the project's build or tests, whatever the sprint mix: its whole step is
  // code-only by contract. Without this, a mixed sprint (one step with a probe) let it through the gate.
  // Judged by what runs, like Rule A, not by stage or plan, so it needs no read that could fail open.
  if (isUnitWriter(hookInput) && sigs.size && runsHeavy(String(hookInput?.tool_input?.command ?? ""), sigs, String(hookInput?.cwd ?? process.cwd()))) {
    return { reason: BUILDER_DEFERRED, event: "builder_build_refused_deferred", extra: { agent_type: "unit-writer" } };
  }
  const deferred = dataDir ? decideDeferred(hookInput, dataDir, sigs, opts) : null;
  if (deferred) return deferred;
  if (hookInput?.tool_input?.run_in_background === true) return { reason: BUILDER_FOREGROUND, event: "builder_background_refused" };
  if (!cfg || !cfg.enabled) return null;
  const part = ungatedHeavy(String(hookInput?.tool_input?.command ?? ""), sigs, String(hookInput?.cwd ?? process.cwd()));
  return part ? { reason: BUILDER_GATED(part.slice(0, 160)), event: "builder_ungated_build_refused" } : null;
}

export function run(hookInput, env) {
  let v = null;
  const dataDir = (env && env.SHIPYARD_DATA) || process.env.SHIPYARD_DATA;
  try { v = decide(hookInput, dataDir); } catch { v = null; }
  if (!v) return 0;
  try { if (dataDir) logEvent(dataDir, v.event, { agent: String(hookInput.agent_id ?? "").slice(0, 40), command: String(hookInput.tool_input?.command ?? "").replace(/\s+/g, " ").slice(0, 120), ...(v.extra ?? {}) }); } catch { /* best-effort */ }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: v.reason, ...(v.context ? { additionalContext: v.context } : {}) } }));
  return 0;
}
