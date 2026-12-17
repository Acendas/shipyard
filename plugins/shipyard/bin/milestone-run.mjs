/**
 * `shipyard-data milestone run` (4.1.1): a milestone's build and suite, as one
 * verb the orchestrator starts itself.
 *
 * Why: on a real sprint (code first, tests at milestones) the build and the
 * whole-suite run at each milestone had no verb. The orchestrator handed them
 * to the operational-task agent, whose contract needs a step file; a milestone
 * is not a step. The fourth time the agent returned BLOCKED and the
 * orchestrator ran the build tool raw in its own foreground: outside the
 * capture, the build gate and the proof ledger, a 60-minute command in the
 * main session. The run that decides "green" was the least recorded one.
 *
 *   milestone run (--wave <n> | --sprint-end) [--only build|tests] [--failed-only]
 *                 [--base <ref>] [--head <ref>] [--json]
 *
 * Journeys (gapD D3): a `--wave` run also runs `test_commands.e2e`, after the
 * unit tier, when it is set and `execution.milestone_journeys` is not false.
 * In a real sprint the only defect a test run would have caught early sat in
 * a journey suite that first ran at the sprint's end. The whole tier runs (its
 * proof skips it on unchanged code); a journey command that cannot run here
 * (a placeholder, shell syntax on Windows) is skipped with a note, never a
 * config stop. The event says `journeys: ran|same|off|none|skipped` (`same`: the e2e command is another tier's).
 *
 * Every command runs through `shipyard-logcap run` (spawned: the capture, the
 * build gate, `command_run` and the proof ledger stay in one place). A command
 * with shell syntax (a chain, `cd sub && …`, a quoted filter) runs through the
 * platform shell; any other is the config's text split on spaces. Either way
 * logcap knows the run by the config's own text (`--as`), so the proof key and
 * the tier match the config (`commandKey`, `testTiers`). Never an added flag.
 *
 * Exit: 0 green, 1 red (mapped to steps), 75 queued or still running (run the
 * printed command again), 69 the project's runner could not run it, 3 a
 * config problem (the key is named), 2 a usage error.
 *
 * Safe in the background: the exit file's path is printed first and the file
 * is written once on every exit after that, so the orchestrator starts
 * `shipyard-data wake --until-file <it>` and ends its turn.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, isAbsolute } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { logEvent } from "./_hook_lib.mjs";
import { readBlockScalar, readMilestoneJourneys } from "./config-read.mjs";
import { readEvents } from "./event-report.mjs";
import { captureSegments, readBounded, readRunMeta } from "./run-summary.mjs";
import { getDataDir } from "./shipyard-resolver.mjs";
import { mapFailures, renderMap, RUN_EVENT, currentSprintId as sprintId } from "./milestone.mjs";
import { argvOf, SHELL_SYNTAX } from "./command-argv.mjs";

const QUEUED = 75;
const RUNNER_DOWN = 69;
const LOGCAP = join(dirname(fileURLToPath(import.meta.url)), "shipyard-logcap.mjs");
const TIERS = ["unit", "integration", "e2e"];
/** Results that are not a finished run: they keep their number and never show as the last run. */
export const NOT_A_RUN = new Set(["queued", "runner_down"]);

/**
 * The argv logcap runs (command-argv.mjs, shared with logcap's `--as` check).
 * A build with shell syntax (a `make && make test` chain is common) runs
 * through the platform shell; logcap then records each part of a plain `&&`
 * chain as its own proof. Anything else is the config's text split on spaces.
 */
export { argvOf };

const USAGE =
  "  Usage: milestone run (--wave <n> | --sprint-end) [--only build|tests] [--failed-only] [--base <ref>] [--head <ref>] [--json]\n";

export class Stop extends Error {
  constructor(code, msg) { super(msg); this.code = code; }
}

function parse(args) {
  const o = { wave: null, sprintEnd: false, only: null, failedOnly: false, json: false, base: null, head: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const val = () => {
      const v = args[++i];
      if (v === undefined || v.startsWith("--")) throw new Stop(2, `${a} needs a value`);
      return v;
    };
    if (a === "--wave") {
      const v = val();
      if (!/^\d+$/.test(v) || Number(v) < 1) throw new Stop(2, `--wave takes a wave number, not "${v}"`);
      o.wave = Number(v);
    } else if (a === "--sprint-end") o.sprintEnd = true;
    else if (a === "--only") {
      o.only = val();
      if (o.only !== "build" && o.only !== "tests") throw new Stop(2, `--only takes build or tests, not "${o.only}"`);
    } else if (a === "--failed-only") o.failedOnly = true;
    else if (a === "--json") o.json = true;
    else if (a === "--base") o.base = val();
    else if (a === "--head") o.head = val();
    else throw new Stop(2, `unknown argument "${a}"`);
  }
  if ((o.wave === null) === !o.sprintEnd) throw new Stop(2, "give one of --wave <n> or --sprint-end");
  if (o.failedOnly && o.only === "build") throw new Stop(2, "--failed-only reruns tests; it does not go with --only build");
  return o;
}

const cfg = (dataDir, block, key) => {
  try { return String(readBlockScalar(dataDir, block, key) ?? "").trim(); } catch { return ""; }
};

/** What runs, from config.md. A missing command that the run needs is a Stop(3) naming its key. */
export function plan(dataDir, o, platform = process.platform) {
  const build = cfg(dataDir, "build_commands", "full");
  const steps = [];
  const wantBuild = !o.failedOnly && o.only !== "tests";
  const wantTests = o.only !== "build";
  if (wantBuild) {
    if (build) steps.push({ kind: "build", tier: "full", command: build, reuse: false });
    else if (o.only === "build") throw new Stop(3, "no build command is configured: set build_commands.full (shipyard-data config set build-commands-full \"<command>\")");
  }
  // gapD D3: a wave's milestone also runs the journey tier (test_commands.e2e), unless the owner turned it off.
  let journeys = "none";
  let journeyWhy = "";
  const e2e = cfg(dataDir, "test_commands", "e2e");
  if (wantTests && e2e) {
    // the sprint's end runs every tier, the journeys included, whatever the setting (as before)
    if (!o.sprintEnd && !readMilestoneJourneys(dataDir)) journeys = "off";
    else if (/[{}]/.test(e2e)) { journeys = "skipped"; journeyWhy = "test_commands.e2e has a {placeholder}; a milestone runs the whole command"; }
    else if (platform === "win32" && SHELL_SYNTAX.test(e2e)) { journeys = "skipped"; journeyWhy = "test_commands.e2e has shell syntax, which cmd.exe on Windows reads differently; put it in a script the project owns"; }
    else journeys = "ran";
    // The journeys are the same command as another tier: that tier's run is their run, nothing to require apart.
    if (journeys === "ran" && ["unit", "integration"].some((t) => cfg(dataDir, "test_commands", t) === e2e)) journeys = "same";
  }
  const journeyStep = { kind: "tests", tier: "e2e", command: e2e, reuse: true, journey: true };
  if (wantTests) {
    if (o.failedOnly) {
      const rerun = cfg(dataDir, "test_commands", "rerun_failed");
      if (!rerun) throw new Stop(3, "--failed-only needs test_commands.rerun_failed (shipyard-data config set test-commands-rerun-failed \"<command>\"); without it, run the failed tests by name or the whole suite");
      steps.push({ kind: "tests", tier: "rerun_failed", command: rerun, reuse: true });
      // a red journey is cleared only by a green journey run: run it again (its proof skips it when unchanged and green)
      if (journeys === "ran" && e2e !== rerun) steps.push(journeyStep);
    } else {
      // A wave's milestone runs the unit tier; the sprint end runs every tier once, identical commands once.
      const tiers = o.sprintEnd ? TIERS : ["unit"];
      const seen = new Set();
      for (const t of tiers) {
        const c = cfg(dataDir, "test_commands", t);
        if (!c || seen.has(c)) continue;
        seen.add(c);
        steps.push({ kind: "tests", tier: t, command: c, reuse: true });
      }
      if (!steps.some((s) => s.kind === "tests")) throw new Stop(3, "no test command is configured: set test_commands.unit (shipyard-data config set test-commands-unit \"<command>\")");
      if (journeys === "ran" && !o.sprintEnd && !seen.has(e2e)) steps.push(journeyStep);
    }
  }
  for (const s of steps) {
    if (s.journey) continue; // judged above: a journey command that cannot run is skipped, never a config stop
    const key = s.kind === "build" ? "build_commands.full" : `test_commands.${s.tier}`;
    if (/[{}]/.test(s.command)) throw new Stop(3, `${key} has a {placeholder}; a milestone runs the whole command, so give it one without`);
    // On Windows cmd.exe reads the quotes of a filter differently (review 412 #2): a tier with shell syntax
    // could match no test and pass. Refused there, as before 4.1.1; the build keeps running through the shell.
    if (platform === "win32" && s.kind === "tests" && SHELL_SYNTAX.test(s.command)) {
      throw new Stop(3, `${key} has shell syntax (quotes, &&, a pipe or a variable), which cmd.exe on Windows reads differently, so its tests could pass without running. Put the command in a script the project owns (for example scripts/test-unit.cmd) and set that as the command, or set a plain command: shipyard-data config set ${key.replace(/_/g, "-").replace(".", "-")} "<command>"`);
    }
  }
  return { steps, noBuild: wantBuild && !build, journeys: wantTests ? journeys : "none", journeyWhy };
}

/** Finished runs of this label so far: a queued call keeps its number, so a runner job is picked up by its name. */
function runNumber(dataDir, label) {
  let n = 0;
  try {
    for (const e of readEvents(dataDir).events) if (e.type === RUN_EVENT && e.label === label && !NOT_A_RUN.has(e.result)) n++;
  } catch { /* unreadable log: numbering starts again, names stay valid */ }
  return n + 1;
}

const realOr = (p) => { try { return realpathSync(p); } catch { return null; } };
const inside = (child, parent) => { const r = relative(parent, child); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); };

/**
 * logcap finds its data folder from where it runs, never from --data-dir. A
 * run whose events and proofs would land in another folder is refused.
 */
export function where(dataDir) {
  let root = "";
  try { root = readFileSync(join(dataDir, ".project-root"), "utf8").trim(); } catch { /* checked below */ }
  const realRoot = root ? realOr(root) : null;
  if (!realRoot) throw new Stop(3, `no project root is recorded in ${join(dataDir, ".project-root")}: run shipyard-data milestone run from the project, without --data-dir`);
  const here = realOr(process.cwd());
  const cwd = here && inside(here, realRoot) ? process.cwd() : root;
  let resolved = null;
  try {
    const before = process.cwd();
    process.chdir(cwd);
    try { resolved = getDataDir({ silent: true }); } finally { process.chdir(before); }
  } catch { resolved = null; }
  if (!resolved || realOr(resolved) !== realOr(dataDir)) {
    throw new Stop(3, `shipyard-logcap would record this run in ${resolved ?? "no data folder"}, not in ${dataDir}. Run shipyard-data milestone run from the project without --data-dir.`);
  }
  return cwd;
}

const logcapSync = (cwd, args) => spawnSync(process.execPath, [LOGCAP, ...args], { cwd, encoding: "utf8" });

function runOne(cwd, name, step, quiet) {
  // --as: the run, its proof and its reuse are known by the config's text, also when a shell runs it.
  const args = ["run", name, "--gate", ...(step.reuse ? ["--reuse"] : []), "--as", step.command, "--", ...argvOf(step.command)];
  const started = Date.now();
  return new Promise((resolve) => {
    // Inherited output: a build can run an hour and must never sit in a buffer.
    const child = spawn(process.execPath, [LOGCAP, ...args], { cwd, stdio: ["ignore", quiet ? 2 : "inherit", "inherit"] });
    child.on("error", () => resolve({ code: 1, seconds: 0 }));
    child.on("exit", (code, signal) => resolve({ code: code ?? (signal ? 128 : 1), seconds: Math.round((Date.now() - started) / 1000) }));
  });
}

export async function main(dataDir, args) {
  let o;
  try { o = parse(args); } catch (e) {
    process.stderr.write(`shipyard-data milestone run: ${e.message}\n${USAGE}`);
    process.exit(e.code);
  }
  const say = (s) => process.stdout.write(o.json ? "" : s);
  let cwd, p;
  try {
    p = plan(dataDir, o);
    cwd = where(dataDir);
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    if (o.json) process.stdout.write(JSON.stringify({ result: "config", exit: e.code, why: e.message }) + "\n");
    else process.stderr.write(`shipyard-data milestone run: ${e.message}\n`);
    process.exit(e.code);
  }

  const label = o.wave !== null ? `W${o.wave}` : "SPRINT";
  const n = runNumber(dataDir, label);
  const nameOf = (s) => (s.kind === "build" ? `${label}-build-${n}` : s.tier === "rerun_failed" ? `${label}-rerun-${n}` : s.tier === "unit" ? `${label}-tests-${n}` : `${label}-tests-${s.tier}-${n}`);
  const pathOf = (name) => { const r = logcapSync(cwd, ["path", name]); return r.status === 0 ? r.stdout.trim() : null; };

  // The exit file first: a waiter can be started before anything runs.
  const firstPath = pathOf(nameOf(p.steps[0]));
  const exitFile = firstPath ? join(dirname(firstPath), `${label}-milestone-${n}.exit`) : null;
  if (exitFile) { try { rmSync(exitFile, { force: true }); } catch { /* written at the end, or reported then */ } }
  // First line, also under --json (to stderr then, so stdout stays one JSON object).
  (o.json ? process.stderr : process.stdout).write(`milestone run ${label} · exit file: ${exitFile ?? "(none: logcap could not name its capture folder)"}\n`);
  if (p.noBuild) say("milestone run: no build_commands.full is configured, so the build is skipped\n");
  if (p.journeys === "skipped") say(`milestone run: journeys skipped: ${p.journeyWhy}. They run at the sprint's end\n`);

  const sprint = sprintId(dataDir);
  const results = { build: null, tests: [] };
  let outcome = "green";
  let redStep = null;
  for (const s of p.steps) {
    const name = nameOf(s);
    const logPath = pathOf(name);
    say(`milestone run: ${s.kind === "build" ? "build" : `tests (${s.tier})`} → shipyard-logcap run ${name}\n`);
    const r = await runOne(cwd, name, s, o.json);
    const meta = logPath ? readRunMeta(logPath) : null;
    const rec = { name, tier: s.tier, command: s.command, exit: r.code, seconds: r.seconds, capture: logPath, reused: meta?.reused === true, ...(meta?.not_proved ? { not_proved: meta.not_proved } : {}) };
    if (s.kind === "build") results.build = rec; else results.tests.push(rec);
    // 75 is "queued / still running" only when logcap says the command did not finish; a test tool that itself
    // exits 75 (EX_TEMPFAIL) ran and failed, and "run again" would loop on it forever.
    if (r.code === QUEUED && (meta?.not_run || meta?.still_running)) { outcome = "queued"; redStep = rec; break; }
    if (r.code === RUNNER_DOWN && meta?.not_run) { outcome = "runner_down"; redStep = rec; break; }
    if (r.code !== 0) {
      // Only a command that really ran is red; logcap failing before it started has nothing to map.
      rec.ran = Boolean(meta) && meta.not_run !== true && meta.exit !== null && meta.exit !== undefined;
      if (outcome === "green") { outcome = "red"; redStep = rec; }
      if (s.kind === "build") break; // the tests cannot run on code that does not build
    }
  }

  // On red: the same mapping `milestone map` does, read from the red run's capture.
  let map = null;
  if (outcome === "red" && redStep.ran && redStep.capture) {
    let text = "";
    try { text = readBounded(captureSegments(redStep.capture, readRunMeta(redStep.capture))).text; } catch { text = ""; }
    map = mapFailures(dataDir, { text, base: o.base, head: o.head });
    logEvent(dataDir, "milestone_failures_mapped", { stories: map.mapped.length, steps: new Set(map.mapped.flatMap((g) => g.steps)).size, unmapped: map.unmapped.length, capture: redStep.name });
  }

  const exit = { green: 0, red: 1, queued: QUEUED, runner_down: RUNNER_DOWN }[outcome];
  const testsExit = results.tests.length ? (results.tests.find((t) => t.exit !== 0)?.exit ?? 0) : null;
  const reused = results.tests.length > 0 && results.tests.every((t) => t.reused);
  // A green run the proof ledger refused (a tracked file changed) is green here but releases no story
  // held for its milestone, which reads only the ledger's events (issue #39): say so and why.
  const notProved = outcome === "green" ? results.tests.find((t) => t.not_proved) : null;
  logEvent(dataDir, RUN_EVENT, {
    sprint, label, wave: o.wave, sprint_end: o.sprintEnd, only: o.only, failed_only: o.failedOnly || undefined,
    result: outcome, exit,
    build_exit: results.build?.exit, build_seconds: results.build?.seconds, build_capture: results.build?.name, build_capture_path: results.build?.capture,
    tests_exit: testsExit ?? undefined, tests_seconds: results.tests.length ? results.tests.reduce((a, t) => a + t.seconds, 0) : undefined,
    tests_capture: results.tests.map((t) => t.name).join(",") || undefined, tests_capture_path: results.tests[0]?.capture,
    reused, exit_file: exitFile, journeys: p.journeys, ...(notProved ? { not_proved: notProved.not_proved } : {}),
  });

  // Run again: the same verb; after a green build only the tests are left.
  const buildDone = results.build?.exit === 0 && redStep !== results.build;
  const again = ["shipyard-data milestone run", o.wave !== null ? `--wave ${o.wave}` : "--sprint-end",
    o.failedOnly ? "--failed-only" : buildDone ? "--only tests" : o.only ? `--only ${o.only}` : "",
  ].filter(Boolean).join(" ");
  if (o.json) {
    process.stdout.write(JSON.stringify({ result: outcome, exit, label, exit_file: exitFile, build: results.build, tests: results.tests.length ? results.tests : null, reused, map, again: exit === QUEUED || exit === RUNNER_DOWN ? again : null }) + "\n");
  } else if (outcome === "green") {
    say(`MILESTONE GREEN · ${label}${results.build ? ` · build ${results.build.seconds} s` : ""}${results.tests.length ? ` · tests ${reused ? "proven earlier, not run again" : `${results.tests.reduce((a, t) => a + t.seconds, 0)} s`}` : ""}\n`);
    if (notProved) say(`  NOT RECORDED AS PROOF: ${notProved.name}: ${notProved.not_proved}\n  A story held for this milestone stays held (story-review check) until a green run is recorded: commit or restore the changed files, then run again: shipyard-data milestone run ${o.wave !== null ? `--wave ${o.wave}` : "--sprint-end"} --only tests\n`);
  } else if (outcome === "queued") {
    say(`MILESTONE NOT FINISHED · ${redStep.name} is queued at the build gate or still running on the runner. This is not a failure. Run again: ${again}\n`);
  } else if (outcome === "runner_down") {
    say(`MILESTONE NOT RUN · the project's runner could not run ${redStep.name}. Not a test result. Run again: ${again}\n`);
  } else {
    say(`MILESTONE RED · ${redStep.name} exit ${redStep.exit} · for what failed: shipyard-logcap summary ${redStep.name}\n`);
    if (!redStep.ran) say("  logcap did not run the command (see its message above): nothing to map. Fix that, then run again.\n");
    else if (map) say(renderMap(map, true).split("\n").map((l) => (l ? `  ${l}` : l)).join("\n"));
    say("  Next: one fix per mapped story (the fix-iteration loop), then: shipyard-data milestone run " + (o.wave !== null ? `--wave ${o.wave}` : "--sprint-end") + " --failed-only (or the whole run again)\n");
  }
  if (exitFile) {
    try { mkdirSync(dirname(exitFile), { recursive: true }); writeFileSync(exitFile, `${exit}\n`); } catch (e) {
      process.stderr.write(`milestone run: cannot write the exit file ${exitFile} (${e.message})\n`);
    }
  }
  process.exit(exit);
}
