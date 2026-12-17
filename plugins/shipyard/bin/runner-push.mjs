/**
 * runner-push — the owner's go for handing code to the project's remote build host.
 *
 * Found on a real sprint (after 4.1.0): the project had a remote build host
 * (`execution.runner_command`), but that host builds a ref it can fetch. A
 * builder pushed its commit so the host could build it; the push rule refused
 * (delivery was off, rightly), so every milestone build ran on the laptop at a
 * load of 65 to 88 for minutes at a time.
 *
 * Two rules do not bend: nothing is pushed without the owner's recorded word,
 * and the CLI never contacts a remote. So this file only records the word and
 * judges a command; the session runs the push.
 *
 *   build-gate runner allow --remote <name> --ref-prefix <prefix> --answer "<the owner's words>"
 *   build-gate runner show [--json]
 *   build-gate runner decline --answer "<the owner's words>"   (the owner's no: readiness stops asking)
 *   build-gate runner revoke --answer "<the owner's words>"
 *   build-gate runner cleanup
 *
 * With an allowance on record the push rule (hooks/builder-foreground.mjs) lets
 * through exactly `git push <remote> <sha|HEAD>:<prefix><name>` (force and
 * delete allowed, only under the prefix, only to that remote) and still refuses
 * everything else. A branch prefix (`refs/heads/...`) is refused when it covers
 * the sprint branch, the delivery prefix or a cut branch, at allow time and at
 * push time.
 *
 * The ref name a runner script can derive: `<prefix><full sha of HEAD>` of the
 * `--worktree` it is given. `runner show` prints that command.
 *
 * Record: <data>/runner-push.json, CLI-owned. Missing, unreadable or malformed
 * is "no allowance": a broken record never lets a push through.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter } from "./terminal-gate.mjs";
import { SHA_RE } from "./vocab.mjs";

export const RUNNER_PUSH_BASENAME = "runner-push.json";
export const DEFAULT_REF_PREFIX = "refs/shipyard-build/";
/** Delivery's default branch prefix (deliver.mjs DEFAULT_PREFIX); read from deliver.json when it is set. */
const DELIVER_DEFAULT_PREFIX = "story/";

const REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The prefix as a full ref prefix ending in "/", or { problem }.
 * `build/` is a branch prefix (`refs/heads/build/`); `refs/x/*` and `refs/x/` are the same.
 */
export function normalizePrefix(raw) {
  let s = String(raw ?? "").trim().replace(/\*$/, "");
  if (!s) return { problem: "the prefix is empty" };
  if (!/^[A-Za-z0-9._/-]+$/.test(s) || s.startsWith("/") || s.startsWith("-") || s.includes("..") || s.includes("//") || s.includes("@{")) {
    return { problem: "use letters, digits, '.', '_', '-' and '/' only" };
  }
  if (!s.startsWith("refs/")) s = `refs/heads/${s}`;
  if (!s.endsWith("/")) s += "/";
  if (s.split("/").filter(Boolean).length < 2) return { problem: "name a namespace under refs/, such as refs/shipyard-build/" };
  if (/^refs\/(tags|remotes|notes)\//.test(s)) return { problem: "tags, remote-tracking refs and notes are not scratch space: use refs/shipyard-build/ or a branch prefix of your own" };
  if (s === "refs/heads/") return { problem: "that is every branch: name a branch prefix, such as build/" };
  if (/^refs\/heads\/shipyard\//.test(s)) return { problem: "branches under shipyard/ are Shipyard's own and are swept when a sprint ends" };
  return { prefix: s };
}

/** The allowance on record, or null. Any read problem is null. */
export function readRunnerAllow(dataDir) {
  try {
    const p = join(dataDir, RUNNER_PUSH_BASENAME);
    if (!existsSync(p)) return null;
    const o = JSON.parse(readFileSync(p, "utf8"));
    if (!o || typeof o !== "object" || o.declined === true || !REMOTE_RE.test(String(o.remote ?? ""))) return null;
    const n = normalizePrefix(o.ref_prefix);
    if (n.problem || n.prefix !== o.ref_prefix) return null;
    if (!String(o.answer ?? "").trim()) return null;
    // Where the remote pointed and which repository, at the owner's go (review 413 #3). A record
    // without them still reads (show, cleanup), but `whereOk` never lets a push through on it.
    const urls = Array.isArray(o.push_urls) && o.push_urls.every((u) => typeof u === "string" && u) ? o.push_urls.slice() : null;
    return { remote: o.remote, ref_prefix: n.prefix, answer: String(o.answer), at: String(o.at ?? ""), push_urls: urls, top: typeof o.top === "string" ? o.top : "", common: typeof o.common === "string" ? o.common : "" };
  } catch { return null; }
}

const gitRead = (cwd, args) => {
  try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim(); } catch { return null; }
};
const real = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };

/**
 * Where a push from `cwd` to `remote` would go (review 413 #3): the push URL
 * list (`git remote get-url --push --all`, with insteadOf and pushInsteadOf
 * applied), the checkout's top level and the repository's common git folder
 * (the same for every worktree of one repository). Local, read-only: no remote
 * is contacted. null on any problem.
 */
export function pushPlace(cwd, remote) {
  if (!cwd || !REMOTE_RE.test(String(remote ?? ""))) return null;
  const urls = gitRead(cwd, ["remote", "get-url", "--push", "--all", remote]);
  const top = gitRead(cwd, ["rev-parse", "--show-toplevel"]);
  const common = gitRead(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!urls || !top || !common) return null;
  return { push_urls: urls.split(/\r?\n/).map((u) => u.trim()).filter(Boolean), top: real(top), common: real(common) };
}

/**
 * Does a push from `cwd` go where the owner's go said? Same push URLs (in
 * order) and the same repository (any worktree of it: a builder pushes from
 * its own). Unreadable, or a record without them, is no.
 */
export function whereOk(allow, cwd, place = pushPlace) {
  if (!allow?.push_urls?.length || !allow.common) return false;
  const now = place(cwd, allow.remote);
  if (!now) return false;
  return now.common === real(allow.common) && now.push_urls.length === allow.push_urls.length && now.push_urls.every((u, i) => u === allow.push_urls[i]);
}

/** The owner's recorded "builds run here", or null. */
export function readRunnerDecline(dataDir) {
  try {
    const o = JSON.parse(readFileSync(join(dataDir, RUNNER_PUSH_BASENAME), "utf8"));
    return o && o.declined === true && String(o.answer ?? "").trim() ? { answer: String(o.answer), at: String(o.at ?? "") } : null;
  } catch { return null; }
}

/**
 * Branch names a branch prefix must not cover: the sprint branch, the delivery
 * prefix (as `story/`) and the branches deliver cut. Throws when a record that
 * exists cannot be read, so the caller refuses.
 */
export function protectedBranches(dataDir) {
  const out = { branches: new Set(), prefixes: [] };
  const sprintFile = join(dataDir, "sprints", "current", "SPRINT.md");
  let sprintId = "";
  if (existsSync(sprintFile)) {
    const fm = parseFrontmatter(readFileSync(sprintFile, "utf8"));
    const b = String(fm.branch ?? "").replace(/^["']|["']$/g, "").trim();
    if (b) out.branches.add(b);
    sprintId = String(fm.id ?? "").replace(/^["']|["']$/g, "").trim();
  }
  const deliverFile = join(dataDir, "deliver.json");
  let prefix = DELIVER_DEFAULT_PREFIX;
  if (existsSync(deliverFile)) {
    const o = JSON.parse(readFileSync(deliverFile, "utf8"));
    if (typeof o?.prefix === "string" && o.prefix) prefix = o.prefix;
  }
  out.prefixes.push(prefix);
  if (/^[A-Za-z0-9._-]+$/.test(sprintId)) {
    const cutFile = join(dataDir, "deliver", `${sprintId}.json`);
    if (existsSync(cutFile)) {
      const o = JSON.parse(readFileSync(cutFile, "utf8"));
      for (const b of Array.isArray(o?.cut_branches) ? o.cut_branches : []) if (typeof b === "string" && b) out.branches.add(b);
    }
  }
  return out;
}

/** Why a branch prefix would reach a protected branch, or "". */
function branchPrefixProblem(prefix, prot) {
  if (!prefix.startsWith("refs/heads/")) return "";
  const p = prefix.slice("refs/heads/".length);
  for (const b of prot.branches) if (b.startsWith(p)) return `it covers the branch ${b}`;
  for (const d of prot.prefixes) if (d.startsWith(p) || p.startsWith(d)) return `it overlaps the delivery prefix ${d}`;
  return "";
}

/** Is this destination ref inside the allowed prefix and clear of protected branches? */
function destOk(dst, allow, protOf) {
  if (!dst.startsWith(allow.ref_prefix) || dst.length === allow.ref_prefix.length) return false;
  if (dst.includes("..") || dst.includes("*") || dst.includes("@{") || dst.includes("//") || dst.endsWith("/") || /[\s~^:?\\[]/.test(dst)) return false;
  if (dst.startsWith("refs/heads/")) {
    const prot = protOf();
    if (!prot) return false; // a record that cannot be read: no branch goes out
    const name = dst.slice("refs/heads/".length);
    if (prot.branches.has(name) || prot.prefixes.some((d) => name.startsWith(d))) return false;
  }
  return true;
}

/** Options of `git push` that change nothing about where the code goes. */
const SAFE_LONG = new Set(["--force", "--quiet", "--verbose", "--no-verify", "--porcelain", "--atomic", "--delete", "--progress", "--no-progress", "--no-follow-tags", "--no-recurse-submodules", "--recurse-submodules=no"]);
/**
 * git config can widen a push the command line names (review 413 #2):
 * `push.followTags` sends annotated tags, `push.recurseSubmodules` pushes
 * submodule commits to their own remotes. A runner push must turn both off on
 * its own line, so the owner's config cannot add a ref they never allowed.
 */
const NO_TAGS = (args) => args.includes("--no-follow-tags");
const NO_SUBMODULES = (args) => args.includes("--no-recurse-submodules") || args.includes("--recurse-submodules=no");
const SAFE_SHORT = /^-[fqvd]+$/;

/**
 * Does one `git push` send only scratch refs the owner allowed? `push` is an
 * entry of `outboundCommands` (args, gitOpts, gitEnv). Returns the refs it
 * sends, or null when it is not covered.
 */
export function pushesOnlyRunner(push, allow, { dataDir, changesDir = false } = {}) {
  if (!allow || !push || !Array.isArray(push.args)) return null;
  if (push.gitOpts || push.gitEnv || changesDir) return null;
  if (!NO_TAGS(push.args) || !NO_SUBMODULES(push.args)) return null;
  // a later flag wins in git: one that turns either back on is refused
  let tagsOn = false, subsOn = false;
  for (const t of push.args) {
    if (t === "--follow-tags") tagsOn = true; else if (t === "--no-follow-tags") tagsOn = false;
    if (t.startsWith("--recurse-submodules") && t !== "--recurse-submodules=no") subsOn = true;
    else if (t === "--no-recurse-submodules" || t === "--recurse-submodules=no") subsOn = false;
  }
  if (tagsOn || subsOn) return null;
  let del = false;
  const pos = [];
  for (let i = 0; i < push.args.length; i++) {
    const t = push.args[i];
    if (t === "--") { pos.push(...push.args.slice(i + 1)); break; }
    if (t.startsWith("--force-with-lease")) {
      // `--force-with-lease=<ref>:<sha>` names a ref: it must be one of ours too, checked with the refspecs.
      continue;
    }
    if (t.startsWith("-")) {
      if (SAFE_LONG.has(t)) { if (t === "--delete") del = true; continue; }
      if (SAFE_SHORT.test(t)) { if (t.includes("d")) del = true; continue; }
      return null;
    }
    pos.push(t);
  }
  const [remote, ...specs] = pos;
  if (remote !== allow.remote || !specs.length) return null;
  let prot;
  const protOf = () => {
    if (prot === undefined) { try { prot = protectedBranches(dataDir); } catch { prot = null; } }
    return prot;
  };
  const refs = [];
  for (const raw of specs) {
    const r = raw.startsWith("+") ? raw.slice(1) : raw;
    if (del) {
      if (raw.startsWith("+") || r.includes(":") || !destOk(r, allow, protOf)) return null;
      refs.push(r);
      continue;
    }
    const k = r.indexOf(":");
    if (k === -1) return null; // a bare name pushes a local ref of that name: never ours to judge
    const src = r.slice(0, k);
    const dst = r.slice(k + 1);
    if (src && !(SHA_RE.test(src) || src === "HEAD")) return null;
    if (!destOk(dst, allow, protOf)) return null;
    refs.push(dst);
  }
  for (const t of push.args) {
    const m = t.match(/^--force-with-lease=([^:]+)/);
    if (m && !refs.includes(m[1])) return null;
  }
  return refs;
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

const say = (line) => process.stdout.write(line + "\n");
function refuse(msg, code = 2) { process.stderr.write(`shipyard-data build-gate runner: ${msg}\n`); process.exit(code); }
function opt(args, name) { const i = args.indexOf(name); return i === -1 ? undefined : (args[i + 1] ?? ""); }

/** Refs let through on record (events), newest last, deduplicated. */
export function refsPushed(events, allow) {
  const out = [];
  for (const e of events) {
    if (e.type !== "runner_push_let_through") continue;
    if (allow && e.remote !== allow.remote) continue;
    // The event log keeps strings: the hook writes the refs space-separated.
    const list = Array.isArray(e.refs) ? e.refs : String(e.refs ?? "").split(/[\s,]+/);
    for (const r of list) {
      if (typeof r !== "string" || !r.startsWith("refs/")) continue;
      const i = out.indexOf(r);
      if (e.deleted === true) { if (i !== -1) out.splice(i, 1); }
      else if (i === -1) out.push(r);
    }
  }
  return out;
}

/** Flags every runner push carries, so git config cannot add tags or submodule pushes (review 413 #2). */
export const PUSH_FLAGS = "--no-follow-tags --no-recurse-submodules";

/** The one cleanup command, or "" when nothing is on record. Shell neutral: plain words, no substitution. */
export function cleanupCommand(remote, refs) {
  return refs.length ? `git push ${PUSH_FLAGS} ${remote} --delete ${refs.join(" ")}` : "";
}

/** The push a session runs before a runner build. */
export const pushCommand = (allow) => `git push ${PUSH_FLAGS} ${allow.remote} HEAD:${allow.ref_prefix}<full sha of HEAD>`;

/** One readiness line, or "" when nothing is owed. */
export function readinessLine(dataDir, runnerConfigured) {
  if (!runnerConfigured) return "";
  const a = readRunnerAllow(dataDir);
  const no = a ? null : readRunnerDecline(dataDir);
  if (no) return `  runner   the owner keeps code off the remote (${no.at.slice(0, 10) || "recorded"}): the runner gets only what its own script can reach`;
  if (a && !a.push_urls?.length) return `  runner   the owner's go names ${a.remote} but not where it pushes, so every runner push is held: record it again with shipyard-data build-gate runner allow --remote ${a.remote} --ref-prefix ${a.ref_prefix} --answer "<their words>"`;
  if (a) return `  runner   code goes to ${a.remote} under ${a.ref_prefix} (the owner's go of ${a.at.slice(0, 10) || "an earlier day"}): ${pushCommand(a)}`;
  return "  runner   the runner needs code on a remote: record the owner's go with shipyard-data build-gate runner allow --remote <name> --ref-prefix refs/shipyard-build/ --answer \"<their words>\", or record a no with build-gate runner decline --answer \"<their words>\"";
}

export async function main(dataDir, args = []) {
  const sub = args[0];
  if (sub === "allow") {
    const remote = String(opt(args, "--remote") ?? "").trim();
    const rawPrefix = opt(args, "--ref-prefix") ?? DEFAULT_REF_PREFIX;
    const answer = String(opt(args, "--answer") ?? "").trim();
    if (answer.length < 2) refuse('allow records the owner\'s decision: add --answer "<their words>". Whether code may go to a remote is theirs to say; ask them');
    if (!REMOTE_RE.test(remote)) refuse("--remote needs the name of a remote of this repository (such as origin), not a URL or a path");
    const n = normalizePrefix(rawPrefix);
    if (n.problem) refuse(`--ref-prefix ${rawPrefix}: ${n.problem}`);
    if (n.prefix.startsWith("refs/heads/")) {
      let prot;
      try { prot = protectedBranches(dataDir); } catch { refuse("the sprint or delivery record cannot be read, so a branch prefix cannot be checked: use a prefix outside refs/heads/ (such as refs/shipyard-build/), or fix the record", 3); }
      const why = branchPrefixProblem(n.prefix, prot);
      if (why) refuse(`--ref-prefix ${n.prefix}: ${why}; pick a prefix of its own, such as refs/shipyard-build/`, 3);
    }
    // Where the remote points and which repository, now (review 413 #3): the push rule compares both at push time.
    const { checkoutFor } = await import("./branches.mjs");
    const checkout = checkoutFor(dataDir);
    const place = checkout ? pushPlace(checkout, remote) : null;
    if (!place) refuse(`the push URL of ${remote} cannot be read in the project's checkout${checkout ? ` (${checkout})` : ""}: check that the remote exists there (git remote -v), then run runner allow again`, 3);
    const rec = { remote, ref_prefix: n.prefix, answer: answer.slice(0, 400), at: new Date().toISOString(), ...place };
    writeFileSync(join(dataDir, RUNNER_PUSH_BASENAME), JSON.stringify(rec, null, 2) + "\n");
    logEvent(dataDir, "runner_push_allowed", { remote, ref_prefix: n.prefix, answer: rec.answer });
    say(`RUNNER · code may go to ${remote} under ${n.prefix}, for the runner only. Recorded with the owner's words.`);
    say(`  ${remote} pushes to ${place.push_urls.join(", ")} from ${place.top}. If that changes, the go stops until runner allow is run again with the owner's words.`);
    say(`  Before a runner build: ${pushCommand(rec)}`);
    say("  Nothing else is pushed: no other remote, no ref outside the prefix, no sprint or story branch.");
    return;
  }
  if (sub === "decline") {
    const answer = String(opt(args, "--answer") ?? "").trim();
    if (answer.length < 2) refuse('decline records the owner\'s decision: add --answer "<their words>"');
    const had = readRunnerAllow(dataDir);
    writeFileSync(join(dataDir, RUNNER_PUSH_BASENAME), JSON.stringify({ declined: true, answer: answer.slice(0, 400), at: new Date().toISOString() }, null, 2) + "\n");
    logEvent(dataDir, "runner_push_declined", { answer: answer.slice(0, 400) });
    say("RUNNER · recorded: nothing goes to a remote for the runner. Readiness will not ask again.");
    if (had) await printCleanup(dataDir, had);
    return;
  }
  if (sub === "revoke") {
    const answer = String(opt(args, "--answer") ?? "").trim();
    if (answer.length < 2) refuse('revoke records the owner\'s decision: add --answer "<their words>"');
    const a = readRunnerAllow(dataDir);
    rmSync(join(dataDir, RUNNER_PUSH_BASENAME), { force: true });
    logEvent(dataDir, "runner_push_revoked", { answer: answer.slice(0, 400) });
    say("RUNNER · the go is withdrawn: nothing goes to the remote for the runner; builds run here.");
    if (a) await printCleanup(dataDir, a);
    return;
  }
  if (sub === "show" || sub === "cleanup" || sub === undefined) {
    const a = readRunnerAllow(dataDir);
    if (args.includes("--json")) { say(JSON.stringify({ allow: a })); return; }
    if (sub === "cleanup") {
      if (!a) { say("RUNNER · no go on record, so no scratch refs to name."); return; }
      await printCleanup(dataDir, a);
      return;
    }
    if (!a) { say("RUNNER · no go on record: nothing goes to a remote for the runner, and builds run here."); return; }
    say(`RUNNER · code may go to ${a.remote} under ${a.ref_prefix} (recorded ${a.at.slice(0, 10)}: "${a.answer.slice(0, 120)}")`);
    if (!a.push_urls?.length) say(`  This go was recorded before Shipyard noted where ${a.remote} pushes, so every runner push is held. Record it again with the owner's words: shipyard-data build-gate runner allow --remote ${a.remote} --ref-prefix ${a.ref_prefix} --answer "<their words>"`);
    else say(`  ${a.remote} pushes to ${a.push_urls.join(", ")} from ${a.top || "this repository"}.`);
    say(`  Before a runner build: ${pushCommand(a)}`);
    await printCleanup(dataDir, a);
    return;
  }
  refuse('usage: build-gate runner allow --remote <name> --ref-prefix <prefix> --answer "<words>" | runner decline --answer "<words>" | runner show [--json] | runner revoke --answer "<words>" | runner cleanup');
}

async function printCleanup(dataDir, a) {
  let events = [];
  try { events = (await import("./event-report.mjs")).readEvents(dataDir).events; } catch { events = []; }
  const cmd = cleanupCommand(a.remote, refsPushed(events, a));
  if (cmd) say(`  Scratch refs left on ${a.remote} (Shipyard does not contact a remote; run this when the builds are done): ${cmd}`);
  else say(`  No scratch ref was pushed through this go yet.`);
}
