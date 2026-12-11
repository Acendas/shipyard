// The runner's go (bin/runner-push.mjs) and the push rule that honours it (hooks/builder-foreground.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decidePush, run } from "../bin/hooks/builder-foreground.mjs";
import { cleanupCommand, normalizePrefix, pushCommand, readRunnerAllow, refsPushed } from "../bin/runner-push.mjs";
import { outboundCommands } from "../bin/hooks/builder-foreground.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, "bin", "shipyard-data.mjs");
const SHA = "0123456789abcdef0123456789abcdef01234567";

const G_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const gitIn = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: G_ENV });

/** A data folder with a checkout `repo/` whose origin is `host.git` (review 413 #3: the go is tied to both). */
function project({ allow = null, deliver = null, branch = "sprint-work", cut = [] } = {}) {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "runner-push-")));
  mkdirSync(join(d, "sprints", "current"), { recursive: true });
  const repo = join(d, "repo");
  mkdirSync(repo);
  gitIn(repo, "init", "-q");
  gitIn(repo, "remote", "add", "origin", join(d, "host.git"));
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "sprints", "current", "SPRINT.md"), `---\nid: sprint-001\nbranch: ${branch}\nstatus: active\n---\n`);
  writeFileSync(join(d, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: "s1", pid: process.pid }));
  if (allow) writeFileSync(join(d, "runner-push.json"), JSON.stringify({ at: "2026-12-10T00:00:00Z", answer: "yes, push scratch refs for the build host", push_urls: [join(d, "host.git")], top: repo, common: join(repo, ".git"), ...allow }));
  if (deliver) writeFileSync(join(d, "deliver.json"), JSON.stringify(deliver));
  if (cut.length) { mkdirSync(join(d, "deliver"), { recursive: true }); writeFileSync(join(d, "deliver", "sprint-001.json"), JSON.stringify({ cut_branches: cut })); }
  return d;
}
const NF = "--no-follow-tags --no-recurse-submodules";
const ALLOW = { remote: "origin", ref_prefix: "refs/shipyard-build/" };
const hook = (command, cwd) => ({ tool_name: "Bash", session_id: "s1", cwd, tool_input: { command } });
const push = (d, command, cwd = join(d, "repo")) => decidePush(hook(command, cwd), d);
const cli = (d, ...args) => spawnSync(process.execPath, [CLI, "build-gate", ...args, "--data-dir", d], { encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: d } });

test("no go on record: a push to the scratch prefix is refused as today", () => {
  const d = project();
  try {
    const v = push(d, `git push origin ${SHA}:refs/shipyard-build/${SHA}`);
    assert.equal(v?.event, "push_refused");
    assert.match(v.context, /work stays local/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with the go: exactly a sha (or HEAD) to the prefix on that remote passes, and is logged", () => {
  const d = project({ allow: ALLOW });
  try {
    for (const c of [`git push ${NF} origin ${SHA}:refs/shipyard-build/${SHA}`, `git push ${NF} origin HEAD:refs/shipyard-build/${SHA}`, `git push ${NF} --force origin +${SHA}:refs/shipyard-build/x`, `git push ${NF} -q origin ${SHA}:refs/shipyard-build/a/b`]) {
      const v = push(d, c);
      assert.equal(v?.allow, true, c);
      assert.equal(v.event, "runner_push_let_through");
    }
    let out = "";
    const write = process.stdout.write;
    process.stdout.write = (s) => { out += s; return true; };
    try { run(hook(`git push ${NF} origin ${SHA}:refs/shipyard-build/${SHA}`, join(d, "repo")), { SHIPYARD_DATA: d }); } finally { process.stdout.write = write; }
    assert.equal(out, "", "a let-through push is not denied");
    const ev = readFileSync(join(d, ".shipyard-events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "runner_push_let_through");
    assert.equal(ev.at(-1).refs, `refs/shipyard-build/${SHA}`);
    assert.deepEqual(refsPushed(ev, ALLOW), [`refs/shipyard-build/${SHA}`]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("with the go: everything outside it is still refused", () => {
  const d = project({ allow: ALLOW, cut: ["story/s012"] });
  try {
    const refused = [
      `git push origin ${SHA}:refs/heads/main`, // same sha, a branch outside the prefix
      `git push origin ${SHA}:sprint-work`, // the sprint branch
      `git push origin ${SHA}:refs/heads/story/s012`, // a story branch
      `git push upstream ${SHA}:refs/shipyard-build/${SHA}`, // the prefix on another remote
      `git push https://example.com/r.git ${SHA}:refs/shipyard-build/x`, // a URL as the remote
      `git push origin ${SHA}:refs/shipyard-build-x/y`, // looks like the prefix, is not
      `git push origin ${SHA}:refs/shipyard-build/`, // the prefix itself
      `git push origin ${SHA}:refs/shipyard-build/../heads/main`,
      `git push origin ${SHA}:refs/shipyard-build/x ${SHA}:refs/heads/main`, // one in, one out
      `git push --force origin ${SHA}:refs/shipyard-build/x && git push origin main`,
      `git push origin refs/shipyard-build/x`, // a bare name pushes a local ref of that name
      `git push --all origin`,
      `git push --mirror origin`,
      `git push --repo=upstream origin ${SHA}:refs/shipyard-build/x`,
      `git -c remote.origin.pushurl=https://example.com/r.git push origin ${SHA}:refs/shipyard-build/x`,
      `GIT_DIR=/elsewhere git push origin ${SHA}:refs/shipyard-build/x`,
      `cd ../other && git push origin ${SHA}:refs/shipyard-build/x`,
      `git push origin main:refs/shipyard-build/x`, // a branch name as the source
      `git push origin --delete refs/heads/main`,
    ];
    for (const c of refused) assert.equal(push(d, c)?.event, "push_refused", c);
    assert.equal(push(d, "gh pr create --fill")?.event, "push_refused", "the go never opens a pull request");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("text in quotes or a here-document is not judged", () => {
  const d = project();
  try {
    assert.equal(push(d, `echo "git push upstream ${SHA}:refs/heads/main"`), null);
    assert.equal(push(d, `cat <<'EOF'\ngit push upstream ${SHA}:refs/heads/main\nEOF`), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("delete under the prefix passes; the cleanup command names what was pushed", () => {
  const d = project({ allow: ALLOW });
  try {
    assert.equal(push(d, `git push ${NF} origin --delete refs/shipyard-build/a refs/shipyard-build/b`)?.allow, true);
    assert.equal(push(d, `git push ${NF} origin :refs/shipyard-build/a`)?.allow, true);
    const ev = [
      { type: "runner_push_let_through", remote: "origin", refs: ["refs/shipyard-build/a"] },
      { type: "runner_push_let_through", remote: "origin", refs: ["refs/shipyard-build/b"] },
      { type: "runner_push_let_through", remote: "origin", refs: ["refs/shipyard-build/a"], deleted: true },
      { type: "runner_push_let_through", remote: "other", refs: ["refs/shipyard-build/z"] },
    ];
    assert.deepEqual(refsPushed(ev, ALLOW), ["refs/shipyard-build/b"]);
    assert.equal(cleanupCommand("origin", []), "");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("the printed cleanup command really removes the scratch refs (temp bare repository)", () => {
  const t = mkdtempSync(join(tmpdir(), "runner-bare-"));
  try {
    const g = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    g(t, "init", "-q", "--bare", "host.git");
    g(t, "init", "-q", "work");
    const w = join(t, "work");
    writeFileSync(join(w, "a.txt"), "a");
    g(w, "add", "a.txt"); g(w, "commit", "-qm", "a");
    g(w, "remote", "add", "origin", join(t, "host.git"));
    const sha = g(w, "rev-parse", "HEAD").trim();
    g(w, "push", "-q", "origin", `HEAD:refs/shipyard-build/${sha}`, "HEAD:refs/shipyard-build/second");
    // one named ref is already gone (the owner removed it by hand): the others are still removed
    const cmd = cleanupCommand("origin", [`refs/shipyard-build/${sha}`, "refs/shipyard-build/gone", "refs/shipyard-build/second"]).split(" ");
    execFileSync(cmd[0], cmd.slice(1), { cwd: w, stdio: "ignore" });
    assert.equal(g(w, "ls-remote", "origin", "refs/shipyard-build/*").trim(), "");
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test("delivery on: a runner push and a cut branch pass together; delivery off keeps the cut branch held", () => {
  const on = project({ allow: ALLOW, deliver: { mode: "branches", prefix: "story/" }, cut: ["story/s012"] });
  const off = project({ allow: ALLOW, cut: ["story/s012"] });
  try {
    assert.equal(push(on, `git push ${NF} origin ${SHA}:refs/shipyard-build/x && git push origin story/s012`)?.allow, true);
    assert.equal(push(on, "git push origin story/s012"), null);
    assert.equal(push(off, "git push origin story/s012")?.event, "push_refused");
  } finally { rmSync(on, { recursive: true, force: true }); rmSync(off, { recursive: true, force: true }); }
});

test("a branch prefix that reaches the sprint branch or a story branch is refused, at allow and at push", () => {
  const d = project({ branch: "build/sprint-1" });
  try {
    let r = cli(d, "runner", "allow", "--remote", "origin", "--ref-prefix", "build/", "--answer", "yes");
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /covers the branch build\/sprint-1/);
    r = cli(d, "runner", "allow", "--remote", "origin", "--ref-prefix", "story/scratch", "--answer", "yes");
    assert.equal(r.status, 3, "overlaps story/");
    r = cli(d, "runner", "allow", "--remote", "origin", "--ref-prefix", "ci/", "--answer", "yes");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readRunnerAllow(d).ref_prefix, "refs/heads/ci/");
    // the sprint branch moves under the prefix later: the push is refused then
    writeFileSync(join(d, "sprints", "current", "SPRINT.md"), "---\nid: sprint-001\nbranch: ci/next\n---\n");
    assert.equal(push(d, `git push origin ${SHA}:refs/heads/ci/next`)?.event, "push_refused");
    assert.equal(push(d, `git push ${NF} origin ${SHA}:refs/heads/ci/scratch-1`)?.allow, true);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("runner allow needs the owner's words, a bare remote name and a sane prefix; revoke withdraws it", () => {
  const d = project();
  try {
    assert.equal(cli(d, "runner", "allow", "--remote", "origin").status, 2);
    assert.equal(cli(d, "runner", "allow", "--remote", "https://x/y.git", "--answer", "yes").status, 2);
    for (const p of ["*", "refs/tags/", "refs/heads/", "shipyard/", "a/../b", ""]) assert.ok(normalizePrefix(p).problem, p);
    assert.equal(normalizePrefix("refs/shipyard-build/*").prefix, "refs/shipyard-build/");
    let r = cli(d, "runner", "allow", "--remote", "origin", "--answer", "yes, for the build host");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /git push --no-follow-tags --no-recurse-submodules origin HEAD:refs\/shipyard-build\/<full sha of HEAD>/);
    assert.match(cli(d, "runner", "show").stdout, /code may go to origin under refs\/shipyard-build\//);
    r = cli(d, "runner", "revoke", "--answer", "stop");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readRunnerAllow(d), null);
    assert.equal(push(d, `git push origin ${SHA}:refs/shipyard-build/x`)?.event, "push_refused");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("a broken record is no go", () => {
  const d = project();
  try {
    writeFileSync(join(d, "runner-push.json"), "{not json");
    assert.equal(readRunnerAllow(d), null);
    writeFileSync(join(d, "runner-push.json"), JSON.stringify({ remote: "origin", ref_prefix: "refs/heads/", answer: "x" }));
    assert.equal(readRunnerAllow(d), null);
    writeFileSync(join(d, "runner-push.json"), JSON.stringify({ remote: "origin", ref_prefix: "refs/shipyard-build/" }));
    assert.equal(readRunnerAllow(d), null, "no owner's words");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("build-gate check says the runner needs code on a remote, and changes nothing else", () => {
  const d = project();
  try {
    writeFileSync(join(d, "config.md"), "---\nexecution:\n  runner_command: ./tools/remote-build\n---\n");
    let r = cli(d, "check");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /the runner needs code on a remote: record the owner's go with shipyard-data build-gate runner allow/);
    assert.match(r.stdout, /READY CHECK · skipped/);
    writeFileSync(join(d, "runner-push.json"), JSON.stringify({ ...ALLOW, answer: "yes", at: "2026-12-10T00:00:00Z", push_urls: [join(d, "host.git")], top: join(d, "repo"), common: join(d, "repo", ".git") }));
    r = cli(d, "check");
    assert.match(r.stdout, /code goes to origin under refs\/shipyard-build\//);
    writeFileSync(join(d, "config.md"), "---\nexecution:\n  build_gate: true\n---\n");
    assert.doesNotMatch(cli(d, "check").stdout, /runner/, "no runner, no line");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("another command in the same line that rewires git takes the push out of the go", () => {
  const d = project({ allow: ALLOW });
  try {
    for (const c of [
      `git remote set-url origin https://example.com/r.git && git push origin ${SHA}:refs/shipyard-build/x`,
      `git config remote.origin.pushurl https://example.com/r.git; git push origin ${SHA}:refs/shipyard-build/x`,
      `export GIT_DIR=/elsewhere; git push origin ${SHA}:refs/shipyard-build/x`,
      `GIT_DIR=/elsewhere; git push origin ${SHA}:refs/shipyard-build/x`,
      `set -x GIT_DIR /elsewhere; git push origin ${SHA}:refs/shipyard-build/x`,
    ]) assert.equal(push(d, c)?.event, "push_refused", c);
    assert.equal(push(d, `git status && git push ${NF} origin ${SHA}:refs/shipyard-build/x`)?.allow, true, "an unrelated command does not");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("the owner's no is recorded: readiness stops asking, and pushes stay refused", () => {
  const d = project();
  try {
    writeFileSync(join(d, "config.md"), "---\nexecution:\n  runner_command: ./tools/remote-build\n---\n");
    assert.equal(cli(d, "runner", "decline").status, 2, "needs the owner's words");
    const r = cli(d, "runner", "decline", "--answer", "no, builds stay here");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readRunnerAllow(d), null);
    const c = cli(d, "check").stdout;
    assert.doesNotMatch(c, /needs code on a remote/);
    assert.match(c, /the owner keeps code off the remote/);
    assert.equal(push(d, `git push origin ${SHA}:refs/shipyard-build/x`)?.event, "push_refused");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("a broken delivery record does not stop a prefix outside refs/heads/, and blocks a branch prefix", () => {
  const d = project();
  try {
    writeFileSync(join(d, "deliver.json"), "{broken");
    assert.equal(cli(d, "runner", "allow", "--remote", "origin", "--answer", "yes").status, 0);
    assert.equal(push(d, `git push ${NF} origin ${SHA}:refs/shipyard-build/x`)?.allow, true);
    assert.equal(cli(d, "runner", "allow", "--remote", "origin", "--ref-prefix", "ci/", "--answer", "yes").status, 3);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ── Review 413 #2: git config can widen an allowed push (tags, submodules). ──
test("413 #2: the printed push names --no-follow-tags --no-recurse-submodules, and a push without them is refused", () => {
  const d = project({ allow: ALLOW });
  try {
    assert.match(pushCommand(ALLOW), /^git push --no-follow-tags --no-recurse-submodules origin HEAD:refs\/shipyard-build\/<full sha of HEAD>$/);
    assert.equal(push(d, `git push origin HEAD:refs/shipyard-build/${SHA}`)?.event, "push_refused", "plain form: config could add tags");
    assert.equal(push(d, `git push --no-follow-tags origin HEAD:refs/shipyard-build/${SHA}`)?.event, "push_refused", "submodules still open");
    assert.equal(push(d, `git push --no-recurse-submodules origin HEAD:refs/shipyard-build/${SHA}`)?.event, "push_refused", "tags still open");
    assert.equal(push(d, `git push --no-follow-tags --recurse-submodules=no origin HEAD:refs/shipyard-build/${SHA}`)?.allow, true);
    assert.equal(push(d, `git push ${NF} --follow-tags origin HEAD:refs/shipyard-build/${SHA}`)?.event, "push_refused");
    assert.equal(push(d, `git push ${NF} --recurse-submodules=on-demand origin HEAD:refs/shipyard-build/${SHA}`)?.event, "push_refused");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("413 #2: with push.followTags=true in config, the printed command sends no tag (temp bare repository)", () => {
  const t = realpathSync(mkdtempSync(join(tmpdir(), "runner-tags-")));
  try {
    gitIn(t, "init", "-q", "--bare", "host.git");
    gitIn(t, "init", "-q", "work");
    const w = join(t, "work");
    writeFileSync(join(w, "a.txt"), "a");
    gitIn(w, "add", "a.txt"); gitIn(w, "-c", "commit.gpgsign=false", "commit", "-qm", "a");
    gitIn(w, "-c", "tag.gpgsign=false", "tag", "-a", "v1", "-m", "release");
    gitIn(w, "config", "push.followTags", "true");
    gitIn(w, "remote", "add", "origin", join(t, "host.git"));
    const sha = gitIn(w, "rev-parse", "HEAD").trim();
    const cmd = pushCommand({ remote: "origin", ref_prefix: "refs/shipyard-build/" }).replace("<full sha of HEAD>", sha).split(" ");
    execFileSync(cmd[0], cmd.slice(1), { cwd: w, stdio: "ignore" });
    const refs = gitIn(join(t, "host.git"), "for-each-ref", "--format=%(refname)").trim().split("\n");
    assert.deepEqual(refs, [`refs/shipyard-build/${sha}`], "no tag went out");
  } finally { rmSync(t, { recursive: true, force: true }); }
});

// ── Review 413 #3: the go names a remote by name only. ──
test("413 #3: runner allow records the push URLs and the repository; a changed URL or another repository is no go", () => {
  const d = project();
  try {
    let r = cli(d, "runner", "allow", "--remote", "origin", "--answer", "yes, for the build host");
    assert.equal(r.status, 0, r.stderr);
    const rec = JSON.parse(readFileSync(join(d, "runner-push.json"), "utf8"));
    assert.deepEqual(rec.push_urls, [join(d, "host.git")]);
    assert.equal(rec.top, join(d, "repo"));
    const ok = `git push ${NF} origin HEAD:refs/shipyard-build/${SHA}`;
    assert.equal(push(d, ok)?.allow, true);
    // where the name points changed in an earlier call: no go, and the way through is the owner's word
    gitIn(join(d, "repo"), "remote", "set-url", "--push", "origin", "/tmp/elsewhere.git");
    let v = push(d, ok);
    assert.equal(v?.event, "push_refused");
    assert.match(v.context, /runner allow/);
    gitIn(join(d, "repo"), "remote", "set-url", "--delete", "--push", "origin", "/tmp/elsewhere.git");
    assert.equal(push(d, ok)?.allow, true, "back as recorded");
    gitIn(join(d, "repo"), "config", "url./tmp/x.git.pushInsteadOf", join(d, "host.git"));
    assert.equal(push(d, ok)?.event, "push_refused", "pushInsteadOf rewrites the URL");
    gitIn(join(d, "repo"), "config", "--unset", "url./tmp/x.git.pushInsteadOf");
    // the same command from another repository that also has an origin
    const other = join(d, "other");
    mkdirSync(other); gitIn(other, "init", "-q"); gitIn(other, "remote", "add", "origin", join(d, "host.git"));
    assert.equal(push(d, ok, other)?.event, "push_refused", "another repository");
    // a worktree of the same repository is the same repository
    writeFileSync(join(d, "repo", "a.txt"), "a");
    gitIn(join(d, "repo"), "add", "a.txt"); gitIn(join(d, "repo"), "-c", "commit.gpgsign=false", "commit", "-qm", "a");
    gitIn(join(d, "repo"), "worktree", "add", "-q", join(d, "wt"), "-b", "shipyard/wt-x");
    assert.equal(push(d, ok, join(d, "wt"))?.allow, true, "a builder's worktree");
    // unreadable: no go
    assert.equal(push(d, ok, join(d, "nowhere"))?.event, "push_refused");
    // an old record without the URLs is no go
    writeFileSync(join(d, "runner-push.json"), JSON.stringify({ ...ALLOW, answer: "yes", at: "2026-12-10T00:00:00Z" }));
    v = push(d, ok);
    assert.equal(v?.event, "push_refused");
    assert.match(v.context, /runner allow/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("413 #3: HOME=, XDG_CONFIG_HOME= and GIT_CONFIG*= on the line are refused like GIT_*", () => {
  const d = project({ allow: ALLOW });
  try {
    for (const pre of ["HOME=/tmp/h ", "XDG_CONFIG_HOME=/tmp/h ", "GIT_CONFIG_GLOBAL=/tmp/g ", "env HOME=/tmp/h ", "export HOME=/tmp/h; ", "HOME=/tmp/h; "]) {
      assert.equal(push(d, `${pre}git push ${NF} origin HEAD:refs/shipyard-build/${SHA}`)?.event, "push_refused", pre);
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// ── Review 413 #8: Rule B missed several ways to run a push. ──
test("413 #8: a push inside \"$(...)\", inside \"`...`\", through an alias, send-pack or env -S is judged", () => {
  const d = project();
  try {
    for (const c of [
      'echo "$(git push origin main)"',
      'echo "`git push origin main`"',
      'echo "a $(echo "$(git push origin main)") b"',
      "git -c alias.x=push x origin main",
      "git send-pack origin main",
      'env -S "git push origin main"',
      "env --split-string='git push origin main'",
    ]) assert.equal(push(d, c)?.event, "push_refused", c);
    gitIn(join(d, "repo"), "config", "alias.x", "push");
    gitIn(join(d, "repo"), "config", "alias.y", "!git push origin");
    assert.equal(push(d, "git x origin main")?.event, "push_refused", "an alias from the local config");
    assert.equal(push(d, "git y main")?.event, "push_refused", "a shell alias that pushes");
    assert.equal(push(d, "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.z GIT_CONFIG_VALUE_0=push git z origin main")?.event, "push_refused");
    assert.equal(push(d, "git status && git log -1"), null, "a builtin is never an alias");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("413 #8 (the 4.0.6 rule kept): single-quoted text and here-documents stay unjudged", () => {
  const d = project();
  try {
    for (const c of [
      "echo 'git push origin main'",
      "echo '$(git push origin main)'",
      "git commit -m 'run `git push origin main` later'",
      "echo \"git push origin main\"",
      "git commit -m \"never \\$(git push origin main)\"",
      "cat > brief.md <<'EOF'\n$(git push origin main)\n`git push origin main`\nEOF",
      "cat <<EOF\ngit push origin main\nEOF",
    ]) assert.equal(push(d, c), null, c);
    assert.deepEqual(outboundCommands("echo \"build: $(date)\""), [], "a substitution that sends nothing is nothing");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("413 review: a covered push without the flags names the printed command; an old go says record it again; a $(...) refspec stays refused", () => {
  const d = project({ allow: ALLOW });
  try {
    const v = push(d, `git push origin HEAD:refs/shipyard-build/${SHA}`);
    assert.equal(v?.event, "push_refused");
    assert.match(v.context, /runner show/);
    assert.match(v.context, /--no-follow-tags --no-recurse-submodules/);
    const w = push(d, `git push ${NF} origin "$(git rev-parse HEAD):refs/shipyard-build/x"`);
    assert.equal(w?.event, "push_refused", "the source is not a plain sha");
    writeFileSync(join(d, "runner-push.json"), JSON.stringify({ ...ALLOW, answer: "yes", at: "2026-12-10T00:00:00Z" }));
    assert.match(cli(d, "runner", "show").stdout, /record it again/i);
    writeFileSync(join(d, "config.md"), "---\nexecution:\n  runner_command: ./tools/remote-build\n---\n");
    assert.match(cli(d, "check").stdout, /record it again with shipyard-data build-gate runner allow/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
