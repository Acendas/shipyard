/**
 * `shipyard-data wake` (4.0.8): a wake-up the waiting session owns.
 *
 * On a real sprint the build stood still for 93 minutes. Its helper had
 * started a job on another machine, left eight background waits on it and
 * handed back "still running"; the build session answered "waiting" and ended
 * its turn. The job ended nine seconds later. The waits reported to a helper
 * that had already handed back, and nothing woke the build. A goal was set and
 * did not help: it is judged when a session stops, it put the judgement off
 * because background work was running, and when that work ended there was no
 * stop to judge.
 *
 * A session is woken reliably by one thing: the end of a background command
 * it started itself. So a session that ends a turn to wait starts this first.
 *
 *   wake [--minutes <n>]                        the build's own timer: ends after n minutes
 *   wake --until-file <path> [--minutes <n>]    ends as soon as the file exists
 *   wake --until "<command>" [--minutes <n>]    ends as soon as the command succeeds
 *
 * Exit 0: time is up (plain form), or what was waited for has happened.
 * Exit 75: `--until…` was given and it has not happened yet; run it again.
 * A helper uses the `--until…` forms in the foreground (under ten minutes a
 * call), so that it hands back only when its command has ended.
 *
 * After 4.1 the plain form also names every agent older than
 * `execution.presumed_dead_minutes`, whatever its type or name, with what
 * waits on it (`oldAgents`): a review-fix agent of a project's own kind once
 * ran 68 minutes with everything behind it waiting, and the slow-worker watch
 * saw only claimed builders. A line, never a refusal.
 *
 * After 4.1.2, from two watched sprints: a session started a new timer at the
 * end of every turn, so five ended one after another, each a turn of its own,
 * and the last ones ended minutes after the sprint had, inside the review.
 * Now the build's timers end together (a new one takes the end time of the one
 * already running, recorded in `.wake.json`), and a timer started while the
 * build ran ends within seconds once the build is over or paused, saying that
 * there is nothing to do. A timer started outside a running build (a review's
 * wait) is left alone.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readWakeMinutes } from "./config-read.mjs";
import { oldAgents, oldAgentsLines } from "./agents.mjs";

export const WAKE_COMMAND = /shipyard-data(?:\.(?:cmd|mjs))?["']?\s+wake(?:\s|$)/;
export const STILL_RUNNING = 75;
const POLL_MS = 15000;

export function parse(args) {
  const o = { minutes: null, file: null, cmd: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--minutes") o.minutes = Number(args[++i]);
    else if (a === "--until-file") o.file = args[++i];
    else if (a === "--until") o.cmd = args[++i];
    else throw Object.assign(new Error(`unknown argument "${a}"; usage: wake [--minutes <n>] [--until-file <path> | --until "<command>"]`), { exitCode: 2 });
  }
  if (o.minutes !== null && !(o.minutes > 0 && o.minutes <= 120)) throw Object.assign(new Error("--minutes takes a number above 0, at most 120"), { exitCode: 2 });
  if (o.file && o.cmd) throw Object.assign(new Error("give --until-file or --until, not both"), { exitCode: 2 });
  if ((o.file !== null && !o.file) || (o.cmd !== null && !o.cmd)) throw Object.assign(new Error("--until-file and --until each take a value"), { exitCode: 2 });
  return o;
}

/**
 * Is this folder's build running: an execute cursor in progress and not terminal.
 * true or false for a cursor that was read; null when there is none or it could not be read
 * (a read during a rename can fail on Windows), which never ends a timer.
 */
export function buildRunning(dataDir) {
  try {
    const fm = (readFileSync(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"), "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/) ?? [])[1];
    if (fm === undefined) return null;
    return /^status:\s*"?in_progress"?\s*$/m.test(fm) && !/^terminal:\s*"?true"?\s*$/m.test(fm);
  } catch { return null; }
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; } };
const wakeFile = (dataDir) => join(dataDir, ".wake.json");
/** The end time to use: the running timer's when one is alive and ends sooner, else our own (then we are the one on record). */
function endWithOthers(dataDir, end, now, alive) {
  if (!dataDir) return end;
  try {
    const j = JSON.parse(readFileSync(wakeFile(dataDir), "utf8"));
    // a live timer stays the one on record: a shorter one ends alone and sooner, any other ends with it
    if (Number(j.pid) !== process.pid && alive(Number(j.pid)) && j.end > now()) return Math.min(j.end, end);
  } catch { /* none on record */ }
  try { writeFileSync(wakeFile(dataDir), JSON.stringify({ pid: process.pid, end })); } catch { /* a timer still runs without its record */ }
  return end;
}
function forget(dataDir) {
  try { if (dataDir && Number(JSON.parse(readFileSync(wakeFile(dataDir), "utf8")).pid) === process.pid) rmSync(wakeFile(dataDir), { force: true }); } catch { /* not ours, or gone */ }
}

const waited = (ms) => Math.round(ms / 6000) / 10;
const happened = (o) => (o.file ? existsSync(o.file) : spawnSync(o.cmd, { shell: true, stdio: "ignore", timeout: 60000 }).status === 0);

export async function main(dataDir, args, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), out = (s) => process.stdout.write(s), old = (d) => oldAgentsLines(oldAgents(d)), alive = pidAlive, building = buildRunning } = {}) {
  if (args.includes("--help") || args.includes("-h")) { out("shipyard-data wake — usage (nothing was run):\n  shipyard-data wake [--minutes <n>]\n  shipyard-data wake --until-file <path> [--minutes <n>]\n  shipyard-data wake --until \"<command>\" [--minutes <n>]\n"); return; }
  const o = parse(args);
  const waitsFor = Boolean(o.file || o.cmd);
  // a foreground call must end before the ten-minute limit of a tool call: 9 minutes unless told otherwise
  const minutes = o.minutes ?? (waitsFor ? 9 : readWakeMinutes(dataDir));
  // The build's own timer watches the build: started while it runs, it ends with it.
  const watches = !waitsFor && Boolean(dataDir) && building(dataDir) === true;
  const started = now();
  const end = waitsFor ? now() + minutes * 60000 : endWithOthers(dataDir, now() + minutes * 60000, now, alive);
  try {
    for (;;) {
      if (waitsFor && happened(o)) { out(`ENDED: ${o.file ? `${o.file} is there` : "the command succeeded"}. Read the result now.\n`); return; }
      if (watches && building(dataDir) === false) {
        out("NOTHING TO WAIT FOR: the build this wake-up was started for has ended or is paused. Do nothing for it: run no stage, ask nothing, start no new wake-up, and write no message about it.\n");
        return;
      }
      const left = end - now();
      if (left <= 0) break;
      await sleep(Math.min(waitsFor || watches ? POLL_MS : left, left));
    }
  } finally { if (!waitsFor) forget(dataDir); }
  if (waitsFor) {
    out(`STILL RUNNING after ${minutes} min: not ended yet. Run the same command again; do not hand back or end your turn while it runs.\n`);
    process.exitCode = STILL_RUNNING;
    return;
  }
  out(
    `WAKE after ${waited(end - started)} min. Look yourself at everything this build is waiting for: shipyard-data agents live, the queue, ` +
    "and any job that runs outside this session (ask the job, not the helper that started it). " +
    "Carry on with whatever has ended. If all of it is still running, run this again in the background and end the turn with no message.\n",
  );
  let lines = "";
  try { lines = dataDir ? old(dataDir) : ""; } catch { lines = ""; } // a read failure names nothing; the wake-up itself still ends
  if (lines) out(lines);
}
