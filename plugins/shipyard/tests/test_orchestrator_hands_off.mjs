// The orchestrator-hands-off hook: while /ship-execute runs, only Shipyard's own agents
// change the repository. Found on sprints of one small step in solo mode: the orchestrator
// wrote the test and the fix itself (here-documents, `sed -i`, Python one-offs) and
// committed them, so no builder ever ran.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { decide, parseShell, pythonWriteTargets, repoFile, shellFinding } from "../bin/hooks/orchestrator-hands-off.mjs";
import { READINESS_COMMIT_BASENAME, writeReadinessCommit } from "../bin/readiness-commit.mjs";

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
      bash("git add -A && git commit -qm fix", at),
      bash("git apply /tmp/fix.diff", at),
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
      input: JSON.stringify(bash("git commit -qam fix", { cwd: p.repo })),
    });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /"permissionDecision":"deny"/);
    assert.match(readFileSync(join(p.data, ".shipyard-events.jsonl"), "utf8"), /"orchestrator_write_refused".*"what":"git commit"/);
  } finally { p.cleanup(); }
});

test("preflight's initial commit passes only while the repository has no commit", () => {
  const p = project({ empty: true });
  try {
    const at = { cwd: p.repo };
    const initial = bash('git add -A && git commit -m "chore: initial commit"', at);
    assert.equal(decide(initial, p.data), null);
    const chained = decide(bash('git add -A && git commit -m "chore: initial commit" && echo y > src/app.py', at), p.data);
    assert.equal(chained?.what, "shell redirection onto src/app.py");
    const agent = decide({ ...initial, agent_id: "a1", agent_type: "general-purpose" }, p.data);
    assert.equal(agent?.event, "foreign_agent_write_refused");
    p.git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    p.git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
    assert.equal(decide(initial, p.data)?.what, "git commit");
  } finally { p.cleanup(); }
});

test("the readiness residue commit passes only as the command readiness-check recorded since the lock", () => {
  const p = project();
  try {
    const at = { cwd: p.repo };
    const command = "git add -- 'CHANGELOG.md' && git commit -m 'chore(shipyard): pre-sprint residue'";
    p.lock({ skill: "ship-execute", session_id: "S1", cleared: null, started: new Date(Date.now() - 60000).toISOString() });
    assert.equal(decide(bash(command, at), p.data)?.what, "git commit", "no record");
    writeReadinessCommit(p.data, { command, paths: ["CHANGELOG.md"] });
    assert.equal(decide(bash(command, at), p.data), null);
    assert.equal(decide(bash("git commit -am 'chore(shipyard): pre-sprint residue'", at), p.data)?.what, "git commit");
    assert.equal(decide(bash(`${command} && echo y > src/app.py`, at), p.data)?.what, "git commit");
    const agent = decide({ ...bash(command, at), agent_id: "a1", agent_type: "general-purpose" }, p.data);
    assert.equal(agent?.event, "foreign_agent_write_refused");
    p.lock({ skill: "ship-execute", session_id: "S1", cleared: null, started: new Date(Date.now() + 60000).toISOString() });
    assert.equal(decide(bash(command, at), p.data)?.what, "git commit", "a record from before the lock");
    p.lock({ skill: "ship-execute", session_id: "S1", cleared: null });
    assert.equal(decide(bash(command, at), p.data)?.what, "git commit", "a lock with no start");
    writeFileSync(join(p.data, READINESS_COMMIT_BASENAME), "{not json");
    p.lock({ skill: "ship-execute", session_id: "S1", cleared: null, started: new Date(Date.now() - 60000).toISOString() });
    assert.equal(decide(bash(command, at), p.data)?.what, "git commit", "an unreadable record");
  } finally { p.cleanup(); }
});
