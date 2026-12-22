// The orchestrator-hands-off hook: while /ship-execute runs, only Shipyard's own agents
// change the repository. Found on sprints of one small step in solo mode: the orchestrator
// wrote the test and the fix itself (here-documents, `sed -i`, Python one-offs) and
// committed them, so no builder ever ran. The session may commit (work a builder left
// uncommitted, a merge, a state update): the edits the hook can see are refused, so a commit should land no
// change of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { decide, parseShell, pythonWriteTargets, repoFile, shellFinding } from "../bin/hooks/orchestrator-hands-off.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function project({ empty = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "hands-off-")));
  const repo = join(base, "repo");
  const data = join(base, "data");
  mkdirSync(join(repo, "src"), { recursive: true });
  mkdirSync(join(repo, ".claude", "worktrees", "agent-1"), { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(repo, "src", "app.py"), "x = 1\n");
  const git = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  if (!empty) {
    git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  }
  const lock = (o) => writeFileSync(join(data, ".active-execution.json"), JSON.stringify(o));
  lock({ skill: "ship-execute", session_id: "S1", cleared: null });
  return { base, repo, data, lock, git, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

const bash = (command, extra = {}) => ({ tool_name: "Bash", session_id: "S1", tool_input: { command }, ...extra });

test("the orchestrator's own repository writes are refused while ship-execute holds the lock", () => {
  const p = project();
  try {
    const at = { cwd: p.repo };
    const refused = [
      bash("cat > src/test_app.py <<'EOF'\ndef test_x():\n    assert True\nEOF", at),
      bash("cat >> src/app.py <<'EOF'\ny = 2\nEOF", at),
      bash("python3 - <<'EOF'\np='src/app.py'\ns=open(p).read()\nopen(p,'w').write(s.replace('1','2'))\nEOF", at),
      bash("python -c \"from pathlib import Path; Path('src/app.py').write_text('x = 2')\"", at),
      bash("sed -i 's/1/2/' src/app.py", at),
      bash("for f in src/app.py; do sed -i 's/1/2/' $f; done", at),
      bash("echo 'y = 2' | tee -a src/app.py", at),
      bash("git apply /tmp/fix.diff", at),
      bash("git am /tmp/fix.patch", at),
      bash("patch -p1 < /tmp/fix.diff", at),
      bash("cp /tmp/app.py src/app.py", at),
      { tool_name: "Edit", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.repo, "src", "app.py") } },
      { tool_name: "Write", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.repo, ".claude", "worktrees", "agent-1", "a.py") } },
    ];
    for (const input of refused) {
      const v = decide(input, p.data);
      assert.ok(v, `expected a refusal for ${JSON.stringify(input.tool_input)}`);
      assert.equal(v.event, "orchestrator_write_refused");
      assert.match(v.reason, /shipyard-disciplined-builder/);
      assert.match(v.reason, /shipyard-unit-writer/);
      assert.match(v.reason, /sprint fix-step add/);
    }
  } finally { p.cleanup(); }
});

test("orchestration, integration and writes outside the repository are allowed", () => {
  const p = project();
  try {
    const at = { cwd: p.repo };
    const allowed = [
      bash("shipyard-data cursor advance execute wave_1_dispatch --note \"a -> b > c\" 2>&1 | tail -3", at),
      bash("git rebase shipyard-eval && git checkout shipyard-eval && git merge --ff-only shipyard/wt-agent-1", at),
      bash("git stash push -m residue && git worktree remove --force .claude/worktrees/agent-1", at),
      bash("git add -A && git commit -qm 'feat(P001): what the builder left uncommitted'", at),
      bash("python -m pytest -q src > /tmp/out.log 2>&1; tail -3 /tmp/out.log", at),
      bash("python3 - <<'EOF'\nimport json\nopen('/tmp/items.json','w').write(json.dumps([]))\nEOF", at),
      bash(`D=${p.data}; sed -i 's/a/b/' $D/spec/steps/P001.md`, at),
      bash("git diff > /dev/null; git log --oneline -3", at),
      { tool_name: "Write", session_id: "S1", cwd: p.repo, tool_input: { file_path: "/tmp/brief.md" } },
      { tool_name: "Write", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.data, "spec", "steps", "P002-fix.md") } },
      { tool_name: "Write", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.repo, ".claude", "settings.json") } },
      { tool_name: "Write", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.repo, ".shipyard", "notes.md") } },
    ];
    for (const input of allowed) assert.equal(decide(input, p.data), null, JSON.stringify(input.tool_input));
  } finally { p.cleanup(); }
});

test("Shipyard agents, other sessions, other commands and a released lock are never refused", () => {
  const p = project();
  try {
    const write = (extra) => decide(bash("sed -i 's/1/2/' src/app.py", { cwd: p.repo, ...extra }), p.data);
    assert.equal(write({ agent_id: "a1", agent_type: "shipyard:shipyard-disciplined-builder" }), null);
    assert.equal(write({ agent_id: "a1", agent_type: "shipyard:shipyard-operational-task" }), null);
    assert.equal(write({ session_id: "S2" }), null);
    const foreign = write({ agent_id: "a2", agent_type: "general-purpose" });
    assert.equal(foreign.event, "foreign_agent_write_refused");
    p.lock({ skill: "ship-review", session_id: "S1", cleared: null });
    assert.equal(write({}), null);
    p.lock({ skill: null, cleared: "2026-01-01T00:00:00Z" });
    assert.equal(write({}), null);
  } finally { p.cleanup(); }
});

test("an agent not defined in Shipyard may write while the cursor stands at a refactor stage", () => {
  const p = project();
  try {
    const cursor = (stage) => {
      mkdirSync(join(p.data, "sprints", "current"), { recursive: true });
      writeFileSync(join(p.data, "sprints", "current", "EXECUTE-CURSOR.md"),
        `---\npipeline: ship-execute\nsprint: sprint-001\nstage: ${stage}\nterminal: false\n---\n`);
    };
    const write = (extra) => decide(bash("sed -i 's/1/2/' src/app.py", { cwd: p.repo, ...extra }), p.data);
    const foreign = { agent_id: "a2", agent_type: "general-purpose" };
    for (const stage of ["sprint_refactor", "wave_2_refactor"]) {
      cursor(stage);
      assert.equal(write(foreign), null, stage);
      assert.equal(write({}).event, "orchestrator_write_refused", stage);
    }
    for (const stage of ["wave_1_dispatch", "sprint_full_build", "sprint_refactor_x"]) {
      cursor(stage);
      assert.equal(write(foreign).event, "foreign_agent_write_refused", stage);
    }
  } finally { p.cleanup(); }
});

test("the shell reader follows quotes, here-documents and descriptors", () => {
  const cmds = parseShell("cat > out.txt <<'EOF'\na > b\nEOF\necho \"x > y\" 2>&1 | tail -1");
  assert.deepEqual(cmds[0].redirs, [{ op: ">", target: "out.txt" }]);
  assert.deepEqual(cmds[0].heredocs, ["a > b"]);
  assert.equal(cmds.slice(1).some((c) => c.redirs.length), false);
  assert.deepEqual(pythonWriteTargets("p='a/b.py'\ns=open(p).read()\nopen(p, 'w').write(s)").targets, [["a/b.py"]]);
  assert.deepEqual(pythonWriteTargets("open('a/b.py').read()").targets, []);
  assert.equal(repoFile('s#"a/b"#c/d#', "/r", "/r"), false);
  assert.equal(repoFile("src/a.py", "/r", "/r"), true);
  assert.equal(shellFinding("sed -i '' 's#a/b#c#' /tmp/x", { cwd: "/r", root: "/r" }), null);
});

test("the hook is registered for file tools and Bash and prints a deny decision", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8"));
  for (const matcher of ["Edit|Write|NotebookEdit|MultiEdit", "Bash"]) {
    assert.ok(hooks.hooks.PreToolUse.some((h) => h.matcher === matcher && h.hooks.some((x) => /orchestrator-hands-off/.test(x.command))), matcher);
  }
  const p = project();
  try {
    const r = spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "orchestrator-hands-off"], {
      cwd: p.repo, encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.data },
      input: JSON.stringify(bash("sed -i 's/1/2/' src/app.py && git commit -qam fix", { cwd: p.repo })),
    });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /"permissionDecision":"deny"/);
    assert.match(readFileSync(join(p.data, ".shipyard-events.jsonl"), "utf8"), /"orchestrator_write_refused".*"what":"sed -i on src\/app\.py"/);
  } finally { p.cleanup(); }
});

const FOREIGN = { agent_id: "a2", agent_type: "general-purpose" };

test("the session's own commit passes: work a builder left, a merge, a commit after a conflict", () => {
  const p = project();
  try {
    const at = { cwd: p.repo };
    const passes = [
      "git commit -m x",
      "git add -A && git commit -m x",
      "git add -- src/app.py && git commit -qm 'feat(P001): what builder-P001 left uncommitted'",
      "git merge --squash shipyard/wt-agent-1 && git commit -m x",
      "git add src/app.py && git commit --no-edit",
      "git commit -m \"$(cat <<'EOF'\nfix: a > b\n\nbody >> here\nEOF\n)\"",
      `cd ${p.repo} && git add -A && git commit -m x 2>&1 | tail -3`,
      "git commit --amend --no-edit",
    ];
    for (const command of passes) assert.equal(decide(bash(command, at), p.data), null, command);
  } finally { p.cleanup(); }
});

test("a commit in an empty repository passes too (preflight's initial commit)", () => {
  const p = project({ empty: true });
  try {
    assert.equal(decide(bash('git add -A && git commit -m "chore: initial commit"', { cwd: p.repo }), p.data), null);
  } finally { p.cleanup(); }
});

test("a commit does not carry a write of the session's own: the write in the same command is refused", () => {
  const p = project();
  try {
    const at = { cwd: p.repo };
    const what = (command) => decide(bash(command, at), p.data)?.what;
    assert.equal(what("echo y > src/app.py && git commit -am x"), "shell redirection onto src/app.py");
    assert.equal(what("git add -A && git commit -m x && echo y > src/app.py"), "shell redirection onto src/app.py");
    assert.equal(what("sed -i 's/1/2/' src/app.py && git commit -am x"), "sed -i on src/app.py");
    assert.equal(what("git apply /tmp/fix.diff && git commit -am x"), "git apply");
    assert.equal(what("git apply /tmp/fix.diff"), "git apply");
    assert.equal(what("git am /tmp/fix.patch"), "git am");
    assert.equal(what("patch -p1 < /tmp/fix.diff"), "patch");
    const v = decide(bash("echo y > src/app.py && git commit -am x", at), p.data);
    assert.equal(v.event, "orchestrator_write_refused");
    assert.match(v.reason, /never edits or writes a repository file/);
    assert.match(v.reason, /It may commit \(work a builder left uncommitted, a merge, a state update\)/);
    assert.doesNotMatch(v.reason, /edits or commits/);
  } finally { p.cleanup(); }
});

test("a commit by an agent that is not one of Shipyard's is refused; a Shipyard agent's passes", () => {
  const p = project();
  try {
    const commit = (extra) => decide(bash("git add -A && git commit -m x", { cwd: p.repo, ...extra }), p.data);
    const v = commit(FOREIGN);
    assert.equal(v?.event, "foreign_agent_write_refused");
    assert.equal(v?.what, "git commit");
    assert.equal(commit({ agent_id: "a1", agent_type: "shipyard:shipyard-disciplined-builder" }), null);
    assert.equal(commit({ agent_id: "a1", agent_type: "shipyard:shipyard-unit-writer" }), null);
    assert.equal(commit({}), null, "the session itself");
  } finally { p.cleanup(); }
});

test("shellFinding names a commit only when the call is not the session's own", () => {
  const ctx = { cwd: "/r", root: "/r" };
  assert.equal(shellFinding("git commit -m x", ctx), "git commit");
  assert.equal(shellFinding("git commit -m x", { ...ctx, sessionCommit: true }), null);
  assert.equal(shellFinding("bash -c 'git commit -m x'", { ...ctx, sessionCommit: true }), null);
  assert.equal(shellFinding("bash -c 'git commit -m x'", ctx), "git commit");
  assert.equal(shellFinding("git apply fix.diff", { ...ctx, sessionCommit: true }), "git apply");
});
