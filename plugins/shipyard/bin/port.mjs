/**
 * port: a distinct port per isolated builder (after 4.1, finding 59).
 *
 * Parallel builders each start the project's server for their tests. With one
 * fixed port they collide, and a test can reach another builder's server and
 * pass (a false green). This hands each builder its own port from
 * `execution.port_range` (default 42000-42999).
 *
 *   shipyard-data port --for <step or name> [--count <n>] [--json]
 *   shipyard-data port --brief --for <step>     the brief lines, or nothing when the project set neither key
 *   shipyard-data port --release <step or name>
 *   shipyard-data port list [--json]
 *
 * Uniqueness is by record, never by probing the network: the CLI does not open
 * a socket, so a port another program on the machine uses is not seen. A
 * project that needs that picks a range nothing else uses.
 *
 * A port stays given while its owner is live, and is given back when:
 *   - `--release` names it;
 *   - its builder was stopped (`agent_stopped`, the name or `builder-<step>`), or its claim failed;
 *   - the gate of the wave its step was in passed (`wave_<n>_gate` completed), or the sprint ended;
 *   - it is older than a day (a record left by a session that died).
 * The claim's own end (`task-return`) is NOT a release: a builder is kept for
 * warm fixes after it returns and runs its tests again on the same port.
 *
 * The same owner asking again gets the same port while it is live, and a fresh
 * owner starts from a place derived from its data folder and its name, so a
 * step keeps "its" port across runs when the port is free.
 *
 * State (review 413 #9): ONE record for every project of this install, in the
 * plugin data root (`<root>/.ports.json`, beside `projects/`; each entry names
 * its data folder), so two projects with the same range never give one port
 * twice. A data folder outside `<root>/projects/` keeps its own record. A
 * record that exists but cannot be read gives no port (exit 1), never a
 * duplicate. CLI-owned.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { withLockfile } from "./_hook_lib.mjs";
import { homeOf } from "./shipyard-resolver.mjs";
import { readEvents, parseWaves } from "./terminal-gate.mjs";
import { readPortRange, readPortEnv } from "./config-read.mjs";

export const PORTS_NAME = ".ports.json";
const DAY_MS = 24 * 60 * 60_000;

/** Where the record lives: the plugin data root when the data folder is `<root>/projects/<hash>`, else the folder itself. */
export function portsHome(dataDir) {
  const home = homeOf(dataDir);
  const parent = dirname(home);
  return basename(parent) === "projects" ? dirname(parent) : home;
}

/** The record. Missing: empty. Present but unreadable or malformed: throws, so no port is given twice. */
function readState(root) {
  const p = join(root, PORTS_NAME);
  if (!existsSync(p)) return { v: 1, given: [] };
  let s;
  try { s = JSON.parse(readFileSync(p, "utf8")); } catch (e) { throw Object.assign(new Error(`${p} cannot be read (${e.code ?? "not JSON"})`), { code: "PORTS_UNREADABLE" }); }
  if (!s || !Array.isArray(s.given)) throw Object.assign(new Error(`${p} has no given list`), { code: "PORTS_UNREADABLE" });
  return s;
}

/** The data folder's identity, mixed into the start place so two projects do not start at one port. */
const identity = (dataDir) => { const h = homeOf(dataDir); try { return realpathSync.native(h); } catch { return h; } };

/** The wave of a step in the current plan, or null. */
function waveOf(dataDir, step) {
  try { return parseWaves(readFileSync(join(dataDir, "sprints", "current", "SPRINT.md"), "utf8")).find((w) => w.tasks.includes(step))?.wave ?? null; } catch { return null; }
}

/** Is this record given back by what happened since? Pure: record and events in. */
export function released(rec, events, now = Date.now()) {
  const at = Date.parse(rec.at ?? "");
  if (!Number.isFinite(at) || now - at > DAY_MS) return true;
  const since = Math.floor(at / 1000) * 1000; // the event log stamps whole seconds
  const names = new Set([rec.for, `builder-${rec.for}`]);
  for (const e of events) {
    if (!(Date.parse(e?.ts ?? "") >= since)) continue;
    if (e.type === "agent_stopped" && names.has(String(e.agent ?? ""))) return true;
    if (e.type === "worker_queue_failed" && String(e.task ?? "") === rec.for) return true;
    if (e.type === "pipeline_terminal" && e.pipeline === "ship-execute" && !["escalated", "noop"].includes(String(e.outcome ?? ""))) return true;
    if (rec.wave != null && e.type === "pipeline_tick_completed" && e.pipeline === "ship-execute" && e.stage === `wave_${rec.wave}_gate`) return true;
  }
  return false;
}

/** Ports in `range` free of `taken`, starting from a place derived from the data folder and `name`. */
export function pick(name, count, range, taken, data = "") {
  const size = range.hi - range.lo + 1;
  const start = parseInt(createHash("sha256").update(`${data}\0${name}`).digest("hex").slice(0, 8), 16) % size;
  const out = [];
  for (let i = 0; i < size && out.length < count; i++) {
    const p = range.lo + ((start + i) % size);
    if (!taken.has(p)) out.push(p);
  }
  return out.length === count ? out : null;
}

/** Give `owner` `count` ports (the same ones while it holds them). { ports } or { error }. */
export function givePorts(dataDir, owner, { count = 1, now = Date.now() } = {}) {
  const home = portsHome(dataDir);
  const range = readPortRange(dataDir);
  let out;
  withLockfile(join(home, PORTS_NAME + ".lock"), () => {
    const state = live(home, dataDir, now);
    const mine = state.given.find((g) => g.for === owner && g.data === dataDir);
    if (mine && mine.ports.length >= count) { out = { ports: mine.ports.slice(0, count), range }; return save(home, state); }
    const taken = new Set(state.given.filter((g) => g !== mine).flatMap((g) => g.ports));
    for (const p of mine?.ports ?? []) taken.delete(p);
    const ports = pick(owner, count, range, taken, identity(dataDir));
    if (!ports) { out = { error: `no ${count} free port(s) left in ${range.lo}-${range.hi}: ${taken.size} are given to live builders. Widen execution.port_range, or release one: shipyard-data port --release <name>` }; return save(home, state); }
    state.given = state.given.filter((g) => g !== mine);
    state.given.push({ for: owner, ports, at: new Date(now).toISOString(), data: dataDir, wave: waveOf(dataDir, owner) });
    out = { ports, range };
    save(home, state);
  }, { ttlMs: 10_000, retryMs: 50, maxRetries: 400 });
  return out;
}

export function releasePorts(dataDir, owner) {
  const home = portsHome(dataDir);
  let n = 0;
  withLockfile(join(home, PORTS_NAME + ".lock"), () => {
    const state = live(home, dataDir);
    const before = state.given.length;
    state.given = state.given.filter((g) => !(g.for === owner && g.data === dataDir));
    n = before - state.given.length;
    save(home, state);
  }, { ttlMs: 10_000, retryMs: 50, maxRetries: 400 });
  return n;
}

/** The records still live; an unreadable event log keeps every record (the safe side: no port is given twice). */
function live(home, dataDir, now = Date.now()) {
  const state = readState(home);
  const logs = new Map();
  const eventsOf = (d) => { if (!logs.has(d)) { try { logs.set(d, readEvents(d, 20000)); } catch { logs.set(d, null); } } return logs.get(d); };
  state.given = state.given.filter((g) => { const ev = eventsOf(g.data ?? dataDir); return ev === null ? true : !released(g, ev, now); });
  return state;
}
function save(home, state) { writeFileSync(join(home, PORTS_NAME), JSON.stringify(state, null, 1) + "\n"); }

/** This data folder's live records (the shared record holds other projects' too). */
export function listPorts(dataDir) { return live(portsHome(dataDir), dataDir).given.filter((g) => (g.data ?? dataDir) === dataDir); }

export function main(dataDir, args = []) {
  const opt = (k) => { const i = args.indexOf(k); return i === -1 ? undefined : args[i + 1]; };
  const json = args.includes("--json");
  const say = (s) => process.stdout.write(s + "\n");
  const fail = (code, msg) => { process.stderr.write(`shipyard-data port: ${msg}\n`); process.exit(code); };
  if (args[0] === "list") {
    let g;
    try { g = listPorts(dataDir); } catch (e) { fail(1, `${e.message}: fix or remove it (the ports it lists are then free again)`); }
    if (json) return say(JSON.stringify(g));
    if (!g.length) return say("PORTS · none given");
    say(`PORTS · ${g.length} given (by record; the network is never probed)`);
    for (const x of g) say(`  ${x.for}  ${x.ports.join(", ")}${x.wave != null ? `  wave ${x.wave}` : ""}  since ${x.at}`);
    return;
  }
  if (opt("--release") !== undefined) {
    const who = opt("--release");
    if (!who) fail(2, "--release needs the step or name");
    let n;
    try { n = releasePorts(dataDir, who); } catch (e) { fail(1, `${e.message}: nothing was released`); }
    return say(n ? `released the port(s) of ${who}` : `${who} holds no port`);
  }
  const owner = opt("--for");
  if (!owner) fail(2, "usage: port --for <step or name> [--count <n>] [--json] | port --brief --for <step> | port --release <name> | port list [--json]");
  const count = opt("--count") === undefined ? 1 : Number(opt("--count"));
  if (!Number.isInteger(count) || count < 1 || count > 20) fail(2, "--count is a whole number from 1 to 20");
  const env = readPortEnv(dataDir);
  // The brief line only where the project asked for ports: no key, no line, nothing given.
  if (args.includes("--brief") && !readPortRange(dataDir).configured && !env) return;
  let r;
  try { r = givePorts(dataDir, owner, { count }); } catch (e) { fail(1, e.code === "PORTS_UNREADABLE" ? `${e.message}: nothing was given, so no port goes out twice. Fix or remove the file, then run this again` : `could not take the ports record (${e.code ?? e.message}): nothing was given; run it again`); }
  if (r.error) fail(3, r.error);
  if (json) return say(JSON.stringify({ for: owner, ports: r.ports, env: env || null }));
  if (args.includes("--brief")) {
    say(`Port: ${r.ports.join(", ")}`);
    if (env) say(`Port env: ${env}`);
    return;
  }
  say(r.ports.join("\n"));
}
