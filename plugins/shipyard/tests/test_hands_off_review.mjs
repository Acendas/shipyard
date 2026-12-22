// orchestrator-hands-off after its review: ordinary shell shapes are not refused, the lock is
// matched by session id only, and a land-now task (`/ship-execute --task T###`) is built in the session.
// The session's own commit always passes; a commit is judged only for an agent that is not one of Shipyard's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import * as HO from "../bin/hooks/orchestrator-hands-off.mjs";
const { decide, pythonWriteTargets } = HO;
const landNowRun = (d) => HO.landNowRun(d);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ID = ["-c", "user.email=t@t", "-c", "user.name=t"];

function project() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "hands-off-review-")));
  const repo = join(base, "repo");
  const other = join(base, "other");
  const data = join(base, "data");
  for (const d of [join(repo, "src"), join(repo, "build"), join(repo, ".claude", "worktrees", "wt-1"), other, data]) mkdirSync(d, { recursive: true });
  writeFileSync(join(repo, "src", "app.py"), "x = 1\n");
  writeFileSync(join(repo, "README.md"), "readme\n");
  writeFileSync(join(repo, ".gitignore"), "build/\n.claude/\n");
  const git = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8" });
  for (const d of [repo, other]) {
    git(d, "init", "-q");
    writeFileSync(join(d, "seed.txt"), "seed\n");
    git(d, ...ID, "add", "-A");
    git(d, ...ID, "commit", "-qm", "init");
  }
  const lock = (o) => writeFileSync(join(data, ".active-execution.json"), JSON.stringify(o));
  lock({ skill: "ship-execute", session_id: "S1", cleared: null, started: new Date(Date.now() - 60000).toISOString() });
  return { base, repo, other, data, lock, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

function withProject(fn) {
  const p = project();
  try { return fn(p); } finally { p.cleanup(); }
}

const bash = (p, command, extra = {}) => decide({ tool_name: "Bash", session_id: "S1", cwd: p.repo, tool_input: { command }, ...extra }, p.data);
const FOREIGN = { agent_id: "a2", agent_type: "general-purpose" };
const foreign = (p, command) => bash(p, command, FOREIGN);

test("rows 1-2: a comparison inside (( )) or [[ ]] is not a redirection", () => withProject((p) => {
  assert.equal(bash(p, "if (( n > 0 )); then echo y; fi"), null);
  assert.equal(bash(p, "[[ abc > abd ]] && echo y"), null);
  assert.equal(bash(p, 'if [[ "$a" > "$b" && -n $c ]]; then echo y; fi'), null);
  assert.equal(bash(p, "for (( i = 0; i < 3; i++ )); do echo $i; done"), null);
  assert.equal(bash(p, "[[ -f src/app.py ]] && echo y > src/app.py")?.what, "shell redirection onto src/app.py", "a write after the test is still seen");
}));

test("row 3: perl edits in place only with a real -i", () => withProject((p) => {
  assert.equal(bash(p, "perl -Ilib -ne 'print' README.md"), null);
  assert.equal(bash(p, "perl -line 'print' README.md"), null);
  for (const flag of ["-i", "-pi", "-i.bak", "-pi.bak"]) {
    assert.equal(bash(p, `perl ${flag} -e 's/1/2/' src/app.py`)?.what, "perl -i on src/app.py", flag);
  }
}));

test("rows 4-5: node and python code is refused for its write target, not for a path it reads", () => withProject((p) => {
  assert.equal(bash(p, `node -e "const fs=require('fs');const t=fs.readFileSync('README.md','utf8');fs.writeFileSync('/tmp/o.json',t)"`), null);
  assert.equal(bash(p, `python3 -c "import sys;d=open('README.md').read();open(sys.argv[1],'w').write(d)" /tmp/o`), null);
  assert.equal(bash(p, `node -e "require('fs').writeFileSync(process.argv[1], 'x')" src/app.py`), null, "a target that is not a literal passes");
  assert.match(bash(p, `node -e "require('fs').writeFileSync('src/app.py', 'x = 2')"`)?.what ?? "", /^node code writes src\/app\.py/);
  assert.match(bash(p, `node -e "const f='src/app.py'; require('fs').appendFileSync(f, 'y')"`)?.what ?? "", /^node code writes src\/app\.py/);
  assert.match(bash(p, "python3 - <<'EOF'\np='src/app.py'\ns=open(p).read()\nopen(p,'w').write(s)\nEOF")?.what ?? "", /writes src\/app\.py/);
  assert.match(bash(p, `python3 -c "from pathlib import Path; Path('src/app.py').write_text('x')"`)?.what ?? "", /writes src\/app\.py/);
}));

test("rows 6-7: a target git ignores is not refused; a builder worktree and a second write still are", () => withProject((p) => {
  assert.equal(bash(p, "make > build/out.log 2>&1"), null);
  assert.equal(bash(p, "npm test 2>&1 | tee build/test.log"), null);
  assert.equal(decide({ tool_name: "Write", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.repo, "build", "notes.txt") } }, p.data), null);
  assert.equal(bash(p, "make > build/out.log; echo y > src/app.py")?.what, "shell redirection onto src/app.py");
  assert.equal(bash(p, "sed -i 's/1/2/' src/app.py > build/sed.log")?.what, "sed -i on src/app.py");
  assert.equal(bash(p, "cp .env .claude/worktrees/wt-1/.env")?.what, "cp onto .claude/worktrees/wt-1/.env", "ignored, but a builder's worktree");
}));

test("row 8: an agent's commit in another repository is not refused; one in this repository is", () => withProject((p) => {
  assert.equal(foreign(p, `git -C ${p.other} commit -m x`), null);
  assert.equal(foreign(p, `cd ${p.other} && git add -A && git commit -m x`), null);
  assert.equal(foreign(p, `cd ${p.other} && git apply /tmp/fix.diff`), null);
  assert.equal(bash(p, `cd ${p.other} && git apply /tmp/fix.diff`), null);
  for (const command of ["git commit -m x", `git -C ${p.repo} commit -m x`, "cd src && git commit -m x", `cd ${p.other} && git status; cd ${p.repo} && git commit -m x`]) {
    const v = foreign(p, command);
    assert.equal(v?.what, "git commit", command);
    assert.equal(v?.event, "foreign_agent_write_refused", command);
    assert.equal(bash(p, command), null, `the session's own: ${command}`);
  }
  assert.equal(bash(p, `git -C ${p.repo} apply /tmp/fix.diff`)?.what, "git apply", "the session's git apply here is still refused");
}));

test("row 9: after a cd that cannot be followed a relative target is unknown; a cd in a subshell stays there", () => withProject((p) => {
  assert.equal(bash(p, 'cd "$(mktemp -d)" && echo x > y.txt'), null);
  assert.equal(bash(p, "cd $SOMEWHERE && echo x > y.txt"), null);
  assert.equal(foreign(p, "cd $SOMEWHERE && git commit -m x")?.what, "git commit", "an agent's commit is refused unless it is known to be elsewhere");
  assert.equal(bash(p, "cd $SOMEWHERE && git commit -m x"), null, "the session's own commit passes wherever it stands");
  assert.equal(bash(p, 'cd "$(git rev-parse --show-toplevel)" && echo y > src/app.py')?.what, "shell redirection onto src/app.py", "the way to the root is followed");
  assert.equal(foreign(p, 'cd "$(git rev-parse --show-toplevel)" && git add -A && git commit -m fix')?.what, "git commit");
  assert.equal(bash(p, 'cd "$(git rev-parse --show-toplevel)" && git add -A && git commit -m fix'), null);
  assert.equal(bash(p, `cd "$(mktemp -d)" && echo x > ${p.repo}/src/app.py`)?.what, `shell redirection onto ${p.repo}/src/app.py`, "an absolute target is still judged");
  assert.equal(bash(p, "(cd /tmp && echo x > y.txt); echo hi > z.txt")?.what, "shell redirection onto z.txt");
  assert.equal(bash(p, "(cd /tmp && echo x > y.txt)"), null);
}));

test("row 10: the session's commit passes behind a cd, with 2>&1, in either quote style, and with a here-document message", () => withProject((p) => {
  const command = "git add -- 'CHANGELOG.md' && git commit -m 'chore(shipyard): pre-sprint residue'";
  assert.equal(bash(p, command), null);
  assert.equal(bash(p, `cd ${p.repo} && ${command}`), null);
  assert.equal(bash(p, `${command} 2>&1`), null);
  assert.equal(bash(p, command.replace(/'/g, '"')), null);
  assert.equal(bash(p, "git add -A && git commit -m more && git commit --allow-empty -m again"), null);
  assert.equal(bash(p, "git merge --squash shipyard/wt-1 && git commit -m 'feat(P001): merge the step'"), null);
  assert.equal(bash(p, "git add src/app.py && git commit --no-edit"), null, "a commit after a conflict");
  assert.equal(bash(p, "git commit -F - <<'EOF'\nfix: a > b\nEOF"), null);
  assert.equal(bash(p, "git commit -m \"$(cat <<'EOF'\nfix: a > b\nEOF\n)\""), null);
}));

test("row 10: a write of the session's own beside the commit is refused for the write", () => withProject((p) => {
  const command = "git add -- 'CHANGELOG.md' && git commit -m 'chore(shipyard): pre-sprint residue'";
  assert.equal(bash(p, `${command} && echo y > src/app.py`)?.what, "shell redirection onto src/app.py");
  assert.equal(bash(p, `echo y > src/app.py && ${command}`)?.what, "shell redirection onto src/app.py");
  assert.equal(bash(p, "git apply /tmp/fix.diff && git commit -am x")?.what, "git apply");
  assert.equal(bash(p, "patch -p1 < /tmp/fix.diff && git commit -am x")?.what, "patch");
  assert.equal(bash(p, `python3 -c "open('src/app.py','w').write('x = 2')" && git commit -am x`)?.what?.includes("writes src/app.py"), true);
  assert.equal(foreign(p, command)?.event, "foreign_agent_write_refused");
  assert.equal(bash(p, command, { agent_id: "a1", agent_type: "shipyard:shipyard-disciplined-builder" }), null);
}));

test("the lock is matched by session id only", () => withProject((p) => {
  const edit = (session) => decide({ tool_name: "Edit", ...(session ? { session_id: session } : {}), cwd: p.repo, tool_input: { file_path: join(p.repo, "src", "app.py") } }, p.data);
  assert.ok(edit("S1"));
  assert.equal(edit(undefined), null, "a hook input with no session id");
  assert.equal(edit("S2"), null);
  p.lock({ skill: "ship-execute", session_id: null, cleared: null });
  assert.equal(edit("S2"), null, "a lock with no session id");
  assert.equal(edit(undefined), null);
}));

function landNow(p, { stage = "single_task", task = "T042", kind = "chore", record = true } = {}) {
  mkdirSync(join(p.data, "sprints", "current"), { recursive: true });
  mkdirSync(join(p.data, "spec", "tasks"), { recursive: true });
  writeFileSync(join(p.data, "sprints", "current", "EXECUTE-CURSOR.md"),
    `---\npipeline: ship-execute\nstage: ${stage}\nstatus: in_progress\nterminal: false\n${task ? `task: ${task}\n` : ""}---\n`);
  if (record) writeFileSync(join(p.data, "spec", "tasks", "T042-tidy-the-log.md"), `---\nid: T042\ntitle: "Tidy the log"\ntype: task\nkind: ${kind}\nstatus: open\n---\n`);
}

test("M3: a land-now task recorded on the cursor is built in this session", () => withProject((p) => {
  const edit = (extra = {}) => decide({ tool_name: "Edit", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.repo, "src", "app.py") }, ...extra }, p.data);
  landNow(p);
  assert.equal(landNowRun(p.data), true);
  assert.equal(edit(), null);
  assert.equal(bash(p, "git add -A && git commit -m 'chore(T042): tidy the log'"), null);
  assert.equal(edit({ agent_id: "a1", agent_type: "general-purpose" })?.event, "foreign_agent_write_refused", "only the session itself");
}));

test("M3: every other single-task shape stays refused", () => withProject((p) => {
  const edit = () => decide({ tool_name: "Edit", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(p.repo, "src", "app.py") } }, p.data);
  landNow(p, { task: "" });
  assert.match(edit()?.reason ?? "", /single_task task=<ID>/, "no task on the cursor: refused, and told how to record it");
  landNow(p, { task: "P007" });
  assert.ok(edit(), "a sprint step run alone goes to a builder");
  landNow(p, { kind: "feature" });
  assert.ok(edit(), "a pre-v4 builder record goes to a builder");
  landNow(p, { record: false });
  rmSync(join(p.data, "spec", "tasks"), { recursive: true, force: true });
  assert.ok(edit(), "no record of the task");
  landNow(p, { stage: "wave_1_dispatch" });
  assert.ok(edit(), "a task id left on a sprint's cursor exempts nothing");
  assert.doesNotMatch(edit().reason, /single_task task=<ID>/);
  landNow(p, { stage: "terminal_single_task" });
  assert.ok(edit());
}));

const CLI = join(ROOT, "bin", "shipyard-data.mjs");

// The cursor CLI finds its data folder from the project it runs in: a project of its own, set up by `init`.
function cliProject(fn) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "hands-off-cli-")));
  try {
    const repo = join(base, "repo");
    mkdirSync(join(repo, "src"), { recursive: true });
    mkdirSync(join(base, "data"), { recursive: true });
    writeFileSync(join(repo, "src", "app.py"), "x = 1\n");
    spawnSync("git", ["init", "-q"], { cwd: repo });
    spawnSync("git", [...ID, "add", "-A"], { cwd: repo });
    spawnSync("git", [...ID, "commit", "-qm", "init"], { cwd: repo });
    const env = { ...process.env, CLAUDE_PLUGIN_DATA: join(base, "data"), CLAUDE_CODE_SESSION_ID: "S1" };
    delete env.SHIPYARD_DATA;
    delete env.CLAUDE_PROJECT_DIR;
    const cli = (...args) => spawnSync("node", [CLI, ...args], { cwd: repo, env, encoding: "utf8" });
    const data = cli("init").stdout.trim();
    assert.ok(data.startsWith(base), `init: ${data}`);
    mkdirSync(join(data, "spec", "tasks"), { recursive: true });
    writeFileSync(join(data, "spec", "tasks", "T042-tidy-the-log.md"), "---\nid: T042\ntitle: \"Tidy the log\"\ntype: task\nkind: chore\nparent: \"\"\nstatus: open\n---\n");
    const lock = () => writeFileSync(join(data, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: "S1", cleared: null, started: new Date().toISOString() }));
    const edit = () => decide({ tool_name: "Edit", session_id: "S1", cwd: repo, tool_input: { file_path: join(repo, "src", "app.py") } }, data);
    const cursor = () => readFileSync(join(data, "sprints", "current", "EXECUTE-CURSOR.md"), "utf8");
    return fn({ cli, data, lock, edit, cursor });
  } finally { rmSync(base, { recursive: true, force: true }); }
}

test("M3: the cursor records the task only at single_task, and the hook reads what the CLI wrote", () => cliProject(({ cli, data, lock, edit, cursor }) => {
  let r = cli("cursor", "advance", "execute", "preflight", "task=T042");
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /single_task/);
  r = cli("cursor", "advance", "execute", "single_task", "task=../x");
  assert.equal(r.status, 2, r.stderr);
  r = cli("cursor", "advance", "execute", "single_task", "task=T042");
  assert.equal(r.status, 0, r.stderr);
  assert.match(cursor(), /^task: T042$/m);
  lock();
  assert.equal(landNowRun(data), true);
  assert.equal(edit(), null);
  // The run ends: the task does not ride along on the cursor.
  r = cli("task", "set-status", "T042", "done");
  assert.equal(r.status, 0, r.stderr);
  r = cli("cursor", "advance", "execute", "terminal_single_task", "status=complete", "outcome=success", "reason=task_complete");
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(cursor(), /^task:/m);
  lock();
  assert.ok(edit(), "after the run nothing is exempt");
}));

test("M3: a single_task cursor entered without the task takes it by cursor set, at that stage only", () => cliProject(({ cli, lock, edit, cursor }) => {
  let r = cli("cursor", "advance", "execute", "single_task");
  assert.equal(r.status, 0, r.stderr);
  lock();
  assert.ok(edit(), "no task recorded: refused");
  r = cli("cursor", "set", "execute", "task=T042");
  assert.equal(r.status, 0, r.stderr);
  assert.match(cursor(), /^task: T042$/m);
  assert.equal(edit(), null);
}));

test("M3: the next land-now run starts over a finished one", () => cliProject(({ cli, data, lock, edit, cursor }) => {
  assert.equal(cli("cursor", "advance", "execute", "single_task", "task=T042").status, 0);
  assert.equal(cli("task", "set-status", "T042", "done").status, 0);
  assert.equal(cli("cursor", "advance", "execute", "terminal_single_task", "status=complete", "outcome=success", "reason=task_complete").status, 0);
  writeFileSync(join(data, "spec", "tasks", "T043-next.md"), "---\nid: T043\ntitle: \"Next\"\ntype: task\nkind: chore\nparent: \"\"\nstatus: open\n---\n");
  const r = cli("cursor", "advance", "execute", "single_task", "task=T043");
  assert.equal(r.status, 0, r.stderr);
  assert.match(cursor(), /^task: T043$/m);
  assert.match(cursor(), /^terminal: false$/m);
  lock();
  assert.equal(edit(), null);
}));

test("M3: cursor set refuses a task away from single_task", () => cliProject(({ cli, data }) => {
  mkdirSync(join(data, "sprints", "current"), { recursive: true });
  writeFileSync(join(data, "sprints", "current", "EXECUTE-CURSOR.md"), "---\npipeline: ship-execute\nsprint: sprint-001\nstage: wave_1_dispatch\nstatus: in_progress\nterminal: false\n---\n");
  const r = cli("cursor", "set", "execute", "task=T042");
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /single_task/);
}));

test("a repository file named through a link is judged where it really is", () => withProject((p) => {
  const link = join(p.base, "link");
  symlinkSync(p.repo, link);
  const at = (tool_name, tool_input) => decide({ tool_name, session_id: "S1", cwd: link, tool_input }, p.data);
  assert.equal(at("Edit", { file_path: join(link, "src", "app.py") })?.what, `Edit on ${join(link, "src", "app.py")}`);
  assert.equal(at("Write", { file_path: join(link, "src", "new.py") })?.what, `Write on ${join(link, "src", "new.py")}`, "a file that does not exist yet");
  assert.match(at("Bash", { command: "echo y > src/app.py" })?.what ?? "", /^shell redirection onto /);
  assert.equal(at("Bash", { command: "git add -A && git commit -m x" }), null);
  assert.equal(at("Edit", { file_path: join(link, ".git", "info", "exclude") }), null, "inside .git stays writable");
  assert.equal(at("Bash", { command: "npm test > build/out.txt 2>&1" }), null, "a target git ignores, through the link");
  assert.equal(at("Write", { file_path: join(link, "build", "x.txt") }), null, "the same for a file tool");
  assert.equal(decide({ tool_name: "Write", session_id: "S1", cwd: p.repo, tool_input: { file_path: join(link, "build", "x.txt") } }, p.data), null, "the link in the file's path only");
  assert.match(at("Bash", { command: "echo y > .claude/worktrees/wt-1/a.py" })?.what ?? "", /^shell redirection onto /, "a builder's worktree is still refused");
  const dataLink = join(p.base, "data-link");
  symlinkSync(p.data, dataLink);
  assert.equal(at("Write", { file_path: join(dataLink, "notes.md") }), null, "the data folder through a link");
  symlinkSync(p.data, join(p.repo, ".shipyard"));
  assert.equal(at("Bash", { command: "echo y > .shipyard/notes.md" }), null, "the project's own link to the data folder");
  const inner = join(p.repo, "records");
  mkdirSync(inner);
  writeFileSync(join(inner, ".active-execution.json"), JSON.stringify({ skill: "ship-execute", session_id: "S1", started: new Date().toISOString() }));
  assert.equal(decide({ tool_name: "Write", session_id: "S1", cwd: link, tool_input: { file_path: join(link, "records", "notes.md") } }, inner), null, "a data folder inside the checkout, through the link");
}));

test("code whose names point at each other, and nested loops, are given up on quickly", () => withProject((p) => {
  const cycle = Array.from({ length: 300 }, () => "p = q\nq = p").join("\n") + "\n" + Array.from({ length: 20 }, () => "open(p, 'w').write('x')").join("\n");
  let t0 = Date.now();
  assert.equal(bash(p, `python3 - <<'PY'\n${cycle}\nPY`), null);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  const loops = ["a", "b", "c", "e", "f", "h"].map((v) => `for ${v} in 1 2 3 4 5 6 7 8 9 0; do`).join(" ") + " echo y > /tmp/$a$b$c$e$f$h;" + " done;".repeat(6);
  t0 = Date.now();
  assert.equal(bash(p, loops), null);
  assert.ok(Date.now() - t0 < 300, `${Date.now() - t0} ms`);
  t0 = Date.now();
  assert.match(bash(p, loops.replace("/tmp/", "src/"))?.what ?? "", /^shell redirection onto src\//, "the first names of a huge loop are still judged");
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
  assert.equal(bash(p, "for f in src/app.py README.md; do echo y > $f; done")?.what, "shell redirection onto src/app.py", "a small loop is still followed");
  assert.equal(bash(p, "python3 -c \"p = 'src/app.py'; open(p, 'w').write('x')\"")?.what?.startsWith("python -c"), true, "a plain name is still followed");
}));

test("the string reader takes a long run of backslashes in well under a second", () => {
  const t = Date.now();
  pythonWriteTargets("open('" + "\\\\".repeat(40) + "' + x, 'w')");
  pythonWriteTargets("open(\"" + "\\\\".repeat(40) + "\" + x, 'w')");
  assert.ok(Date.now() - t < 500, `${Date.now() - t} ms`);
  assert.deepEqual(pythonWriteTargets("open('a\\\\b.py', 'w')").targets, [["a\\\\b.py"]]);
  assert.deepEqual(pythonWriteTargets("open('it\\'s.py', 'w')").targets, [["it\\'s.py"]]);
});

test("the runner leaves at once when no ship-execute lock is held", () => withProject((p) => {
  const run = () => spawnSync("node", [join(ROOT, "bin", "hook-runner.mjs"), "orchestrator-hands-off"], {
    cwd: p.repo, encoding: "utf8", env: { ...process.env, SHIPYARD_DATA: p.data },
    input: JSON.stringify({ tool_name: "Bash", session_id: "S1", cwd: p.repo, tool_input: { command: "sed -i 's/1/2/' src/app.py" } }),
  });
  assert.match(run().stdout, /"permissionDecision":"deny"/);
  p.lock({ skill: "ship-review", session_id: "S1", cleared: null });
  assert.equal(run().stdout, "");
  rmSync(join(p.data, ".active-execution.json"));
  const r = run();
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  const runner = readFileSync(join(ROOT, "bin", "hook-runner.mjs"), "utf8");
  assert.ok(runner.indexOf('scriptName === "orchestrator-hands-off"') < runner.indexOf("await import(url)"), "the lock test comes before the hook module is loaded");
  assert.match(readFileSync(join(ROOT, "bin", "hooks", "orchestrator-hands-off.mjs"), "utf8"), /backslash[^.]*not judged[^.]*Windows/s);
}));
