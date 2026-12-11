/**
 * fixM: the build gate reads a script named on a command line to see whether
 * it runs the build tool. The reader runs in the builder hook, so it must be
 * bounded: a FIFO blocked the hook, a 300 MB binary took 4 s, and a `\s*`
 * under a `m` flag took 17 s on a script of blank lines. On Windows the
 * folder check never matched, so no script was read there.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync, ftruncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import * as gate from "../bin/build-gate.mjs";

const { heavySignatures, isHeavyArgv, ungatedHeavy } = gate;
const GATE = join(dirname(dirname(fileURLToPath(import.meta.url))), "bin", "build-gate.mjs");
const sigs = heavySignatures(["./gradlew test", "npm test"]);
const words = (s) => s.split(/\s+/);
const withDir = (fn) => { const d = realpathSync(mkdtempSync(join(tmpdir(), "fixM-gate-"))); try { return fn(d); } finally { rmSync(d, { recursive: true, force: true }); } };

/** One decision in a child process, so a read that blocks cannot hang the test. */
function decideInChild(cwd, command, timeout = 10000) {
  const code = `import(${JSON.stringify(GATE)}).then((g) => { const s = g.heavySignatures(["./gradlew test", "npm test"]); const a = Date.now(); const r = g.ungatedHeavy(${JSON.stringify(command)}, s, ${JSON.stringify(cwd)}); console.log(JSON.stringify({ r: r ?? null, ms: Date.now() - a })); });`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd, encoding: "utf8", timeout });
  return { timedOut: r.error?.code === "ETIMEDOUT", out: r.stdout, err: r.stderr };
}

test("#10 a FIFO named as a script is never read (the hook does not block)", { skip: process.platform === "win32" }, () => withDir((d) => {
  assert.equal(spawnSync("mkfifo", [join(d, "pipe")]).status, 0);
  spawnSync("mkfifo", [join(d, "pipe.sh")]);
  for (const c of ["./pipe", "sh pipe.sh", "python3 pipe"]) {
    const r = decideInChild(d, c);
    assert.equal(r.timedOut, false, `${c} blocked`);
  }
}));

test("#10 a huge file is read only up to 64 KB", () => withDir((d) => {
  const big = join(d, "bigbin");
  const fd = openSync(big, "w"); ftruncateSync(fd, 300 * 1024 * 1024); closeSync(fd);
  chmodSync(big, 0o755);
  assert.equal(typeof gate.readScriptHead, "function");
  assert.equal(gate.readScriptHead(big).length, 64 * 1024, "at most 64 KB is read");
  assert.equal(gate.readScriptHead(d), null, "a folder is not read");
  const best = Math.min(...[0, 1, 2].map(() => { const a = Date.now(); isHeavyArgv(words("./bigbin --version"), sigs, d); return Date.now() - a; }));
  assert.ok(best < 200, `took ${best} ms`);
}));

test("#11 one decision on a hostile 64 KB script stays under 50 ms", () => withDir((d) => {
  const K = 64 * 1024;
  const scripts = {
    "blank.py": "\n".repeat(K),
    "spaces.py": " ".repeat(K),
    "spnl.py": " \n".repeat(K / 2),
    "dots.py": "a.".repeat(K / 2),
    "calls.py": "from subprocess import run\n" + "run(".repeat((K - 30) / 4),
    "calls2.py": "import subprocess as sp\n" + "sp.run(['x'])\n".repeat(Math.floor((K - 30) / 14)),
  };
  for (const [name, text] of Object.entries(scripts)) {
    writeFileSync(join(d, name), text);
    const best = Math.min(...[0, 1, 2, 3, 4].map(() => { const a = process.hrtime.bigint(); ungatedHeavy(`python3 ${name}`, sigs, d); return Number(process.hrtime.bigint() - a) / 1e6; }));
    assert.ok(best < 50, `${name}: ${best.toFixed(1)} ms`);
  }
}));

test("#10 Windows: a script inside the project is readable; another drive or a sibling folder is not", () => {
  assert.equal(typeof gate.readableHere, "function");
  assert.equal(gate.readableHere("C:\\proj\\tools\\run.py", "C:\\proj", win32), true);
  assert.equal(gate.readableHere("tools\\run.py", "C:\\proj", win32), true);
  assert.equal(gate.readableHere("D:\\x\\run.py", "C:\\proj", win32), false);
  assert.equal(gate.readableHere("C:\\projX\\run.py", "C:\\proj", win32), false);
});

test("#13 a shell with flags runs its script (bash -e, -o pipefail); -n is a syntax check; python3.N is a run", () => withDir((d) => {
  writeFileSync(join(d, "wrap"), "#!/bin/sh\n./gradlew test\n");
  chmodSync(join(d, "wrap"), 0o755);
  writeFileSync(join(d, "gen.py"), "import subprocess\nsubprocess.run(['./gradlew', 'test'])\n");
  assert.equal(isHeavyArgv(words("bash -e ./wrap"), sigs, d), true);
  assert.equal(isHeavyArgv(words("bash -eu -o pipefail ./wrap"), sigs, d), true);
  assert.equal(isHeavyArgv(words("bash -n ./wrap"), sigs, d), false);
  assert.equal(isHeavyArgv(words("python3.12 gen.py"), sigs, d), true);
  assert.equal(isHeavyArgv(words("python3.12 -c print(1)"), sigs, d), false);
}));
