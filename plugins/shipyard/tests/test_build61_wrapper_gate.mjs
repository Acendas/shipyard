/**
 * A wrapper that runs the project's build tool is judged by what it runs
 * (after 4.1.1). On a real sprint the fix builds went around the build gate
 * through a slot script that took the tool as its arguments. The 4.0.6 rule
 * still holds: text in quotes or a here-document is not a command.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heavySignatures, ungatedHeavy, isHeavyArgv } from "../bin/build-gate.mjs";

const sigs = heavySignatures(["./gradlew test", "./gradlew assemble"]);

function project() {
  const d = mkdtempSync(join(tmpdir(), "wrap-"));
  mkdirSync(join(d, "tools"));
  const w = (p, text, exec = true) => { writeFileSync(join(d, p), text); if (exec) chmodSync(join(d, p), 0o755); };
  w("slot.sh", '#!/usr/bin/env zsh\n# one build at a time\n./gradlew -Pdaemon=small "$@"\n');
  w("held.sh", "#!/usr/bin/env zsh\n# one run at a time across this session's builders\nL=/tmp/slot.lock\nwhile ! mkdir $L 2>/dev/null; do sleep 15; done\n./gradlew -Pdaemon=small \"$@\"\n");
  w("pass.sh", '#!/bin/sh\nmkdir /tmp/lock 2>/dev/null\nexec "$@"\n');
  w("tools/run", "#!/bin/sh\n./gradlew test\n");
  w("tools/plain", "#!/bin/sh\necho hello\n");
  w("tools/run_tests.py", 'import subprocess\nsubprocess.run(["./gradlew", "test"], check=True)\n', false);
  w("tools/notes.py", '# this used to call gradlew by hand\nprint("done")\n', false);
  w("tools/run.mjs", 'import { execFileSync } from "node:child_process";\nexecFileSync("./gradlew", ["test"], { stdio: "inherit" });\n', false);
  return d;
}

const HEAVY = [
  "zsh slot.sh :app:test",
  "./slot.sh :app:test",
  "nice zsh slot.sh :app:test",
  "nice -n 15 ./slot.sh :app:test",
  "timeout 600 ./slot.sh :app:test",
  "./pass.sh ./gradlew test",
  "zsh pass.sh ./gradlew --offline :app:test",
  "FOO=1 ./pass.sh ./gradlew test",
  "./tools/run",
  "./held.sh --console=plain :app:test",
  "python3 tools/run_tests.py",
  "node tools/run.mjs",
  "cd sub && ./pass.sh ./gradlew test",
];
const NOT_HEAVY = [
  "echo 'run ./gradlew test'",
  'git commit -m "./gradlew test now passes"',
  "cat > brief.md <<'EOF'\n./gradlew test\nEOF",
  "./pass.sh ls -la",
  "./tools/plain",
  "python3 tools/notes.py",
  "ls tools/run",
  "cat slot.sh",
  "bash -n slot.sh && echo OK",
  "zsh -n slot.sh",
  "node --check tools/run.mjs",
  "shipyard-logcap run P001-probe-1 --wait 8m -- ./pass.sh ./gradlew test",
];

test("a wrapper gets the same answer as the tool itself", () => {
  const d = project();
  for (const c of HEAVY) assert.ok(ungatedHeavy(c, sigs, d), `should be judged a build: ${c}`);
});

test("text, a mention and a wrapper of something else are not a build", () => {
  const d = project();
  for (const c of NOT_HEAVY) assert.equal(ungatedHeavy(c, sigs, d), null, `should pass: ${JSON.stringify(c)}`);
});

test("through shipyard-logcap the wrapped build is still known as a build (the gate sees it)", () => {
  const d = project();
  assert.equal(isHeavyArgv(["./pass.sh", "./gradlew", "test"], sigs, d), true);
  assert.equal(isHeavyArgv(["nice", "zsh", "slot.sh", ":app:test"], sigs, d), true);
  assert.equal(isHeavyArgv(["./pass.sh", "ls"], sigs, d), false);
});

test("a script that cannot be read is judged by its own name only", () => {
  const d = project();
  assert.equal(ungatedHeavy("./gone.sh :app:test", sigs, d), null);
  assert.equal(ungatedHeavy("python3 tools/gone.py", sigs, d), null);
});
