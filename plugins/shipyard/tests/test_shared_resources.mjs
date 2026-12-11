/**
 * After 4.1 (finding 59): parallel builders and a fixed port. Two test runs that
 * fit in memory ran together although both bound one port; a test could reach
 * another builder's server and pass (a false green). A run that uses a shared
 * resource now waits while another run holds it, whatever room there is.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { decide, resourcesFor, nameList, readGateConfig, stepResources, QUEUED_EXIT } from "../bin/build-gate.mjs";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin");
const M = { cores: 10, total: 64 * 2 ** 30, available: 60 * 2 ** 30, load1: 0.5 };
const CFG = { slots: 4 };
const st = (holders = [], queue = []) => ({ holders, queue, need: { cores: [], mem: [] }, shrink: null, runner: null });

test("decide: a run that uses a held resource waits and says which; a run with none goes past it", () => {
  const s = st([{ id: "h", lane: "local", name: "P001-tests", uses: ["port:3000"] }],
    [{ key: "a", lane: "local", at: 1, uses: ["port:3000"], name: "P002-tests" }, { key: "b", lane: "local", at: 2, name: "P003-build" }]);
  const a = decide(s, s.queue[0], CFG, M);
  assert.equal(a.go, false);
  assert.equal(a.resource, "port:3000");
  assert.match(a.why, /^waiting for port:3000: P001-tests uses it$/);
  const b = decide(s, s.queue[1], CFG, M);
  assert.equal(b.go, true, "a ticket waiting for a resource keeps no one else waiting");
  // the resource is held across lanes, and an unrelated resource is free
  const r = st([{ id: "h", lane: "runner", name: "R", uses: ["emulator"] }], [{ key: "c", lane: "local", at: 1, uses: ["emulator"] }, { key: "d", lane: "local", at: 2, uses: ["db"] }]);
  assert.equal(decide(r, r.queue[0], CFG, M).go, false);
  assert.equal(decide(r, r.queue[1], CFG, M).go, true);
});

test("decide: a run held only for a resource takes no build slot", () => {
  const s = st([{ id: "h", lane: "local", name: "server", uses: ["port:3000"], light: true }], [{ key: "b", lane: "local", at: 1 }]);
  const v = decide(s, s.queue[0], { slots: null }, M);
  assert.deepEqual([v.go, v.solo], [true, true], "the build runs as if alone");
});

test("resourcesFor: a configured tier holds its line, else every declared name; other commands only what they are given", () => {
  const cfg = { tiers: { unit: "npm test", e2e: "npm run e2e" }, exclusive: ["port:3000", "db"], tierUses: { e2e: ["emulator"] } };
  assert.deepEqual(resourcesFor(cfg, ["npm", "test", "--", "cart"]), ["db", "port:3000"]);
  assert.deepEqual(resourcesFor(cfg, ["npm", "run", "e2e"]), ["emulator"]);
  assert.deepEqual(resourcesFor(cfg, ["node", "probe.js"]), []);
  assert.deepEqual(resourcesFor(cfg, ["node", "probe.js"], ["port:3000"]), ["port:3000"]);
  assert.deepEqual(resourcesFor({ tiers: { unit: "npm test" }, exclusive: [], tierUses: {} }, ["npm", "test"]), [], "no configuration: nothing held");
  assert.deepEqual(nameList("[port:3000, emulator]"), ["port:3000", "emulator"]);
});

// ─── Through the real commands ─────────────────────────────────────────────

function project(execution = "") {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "shared-")));
  const repo = join(base, "repo"), pd = join(base, "pd");
  mkdirSync(repo); mkdirSync(pd);
  // A run writes when it started and ended (ms) to stamps/<name>.
  writeFileSync(join(repo, "stamp.mjs"), "import { writeFileSync, mkdirSync } from 'node:fs';\nconst [name, s] = process.argv.slice(2);\nconst a = Date.now();\nawait new Promise((r) => setTimeout(r, Number(s) * 1000));\nmkdirSync('stamps', { recursive: true });\nwriteFileSync('stamps/' + name, a + ' ' + Date.now());\n");
  spawnSync("git", ["init", "-q"], { cwd: repo });
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: pd, CLAUDE_PROJECT_DIR: repo, SHIPYARD_GATE_WAIT_MS: "1500", SHIPYARD_GATE_POLL_MS: "100" };
  delete env.SHIPYARD_DATA;
  const d = spawnSync("node", ["-e", `import(${JSON.stringify(join(BIN, "shipyard-resolver.mjs"))}).then(m=>console.log(m.getDataDir({silent:true})))`], { cwd: repo, env, encoding: "utf8" }).stdout.trim();
  mkdirSync(join(d, "spec", "steps"), { recursive: true });
  writeFileSync(join(d, ".project-root"), repo + "\n");
  writeFileSync(join(d, "config.md"), `---\ntest_commands:\n  unit: "node stamp.mjs"\nexecution:\n  build_slots: 4\n${execution}---\n`);
  // Run until it is not QUEUED (75): the caller's loop, as a builder does.
  const runToEnd = async (name, ...cmd) => {
    for (let i = 0; i < 40; i++) {
      const code = await new Promise((r) => spawn("node", [join(BIN, "shipyard-logcap.mjs"), "run", name, ...cmd], { cwd: repo, env, stdio: "ignore" }).on("exit", r));
      if (code !== QUEUED_EXIT) return code;
    }
    return QUEUED_EXIT;
  };
  const span = (name) => readFileSync(join(repo, "stamps", name), "utf8").trim().split(" ").map(Number);
  const logcap = (name, ...cmd) => { const r = spawnSync("node", [join(BIN, "shipyard-logcap.mjs"), "run", name, ...cmd], { cwd: repo, env, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  return { base, repo, d, env, runToEnd, span, logcap, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

const overlap = ([a1, a2], [b1, b2]) => a1 < b2 && b1 < a2;
const gateState = (d) => { try { return JSON.parse(readFileSync(join(d, ".build-gate.json"), "utf8")); } catch { return { holders: [], queue: [] }; } };
/** Wait until a run of that name holds its place (never a fixed sleep: the full suite runs under load). */
async function holding(d, name, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (gateState(d).holders.some((h) => h.name === name)) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`${name} never took its place`);
}

test("two test runs that use one port never overlap through the gate, though there is room for four", async () => {
  const p = project("  exclusive_resources: [port:3000]\n");
  try {
    const [x, y] = await Promise.all([p.runToEnd("P001-tests", "--", "node", "stamp.mjs", "a", "2"), p.runToEnd("P002-tests", "--", "node", "stamp.mjs", "b", "2")]);
    assert.deepEqual([x, y], [0, 0]);
    assert.equal(overlap(p.span("a"), p.span("b")), false, `a ${p.span("a")} b ${p.span("b")}`);
  } finally { p.cleanup(); }
});

test("with no resource declared, the same two runs run together (nothing changes)", async () => {
  const p = project();
  try {
    const [x, y] = await Promise.all([p.runToEnd("P001-tests", "--", "node", "stamp.mjs", "a", "3"), p.runToEnd("P002-tests", "--", "node", "stamp.mjs", "b", "3")]);
    assert.deepEqual([x, y], [0, 0]);
    assert.equal(overlap(p.span("a"), p.span("b")), true);
  } finally { p.cleanup(); }
});

test("a step's own command holds its step file's uses_resources; --uses names one; the wait line names the resource", async () => {
  const p = project();
  try {
    writeFileSync(join(p.d, "spec", "steps", "P007-server.md"), "---\nid: P007\nuses_resources: [emulator]\n---\n");
    const first = spawn("node", [join(BIN, "shipyard-logcap.mjs"), "run", "P007-probe", "--", "node", "stamp.mjs", "s", "4"], { cwd: p.repo, env: p.env, stdio: "ignore" });
    const done = new Promise((r) => first.on("exit", r));
    await holding(p.d, "P007-probe");
    const second = p.logcap("P008-probe", "--uses", "emulator", "--", "node", "stamp.mjs", "t", "1");
    assert.equal(second.code, QUEUED_EXIT, second.out + second.err);
    assert.match(second.err, /waiting for emulator \(place 1 of 1\): waiting for emulator: P007-probe uses it/);
    const free = p.logcap("P009-probe", "--uses", "db", "--", "node", "stamp.mjs", "u", "0");
    assert.equal(free.code, 0, "another resource is free");
    assert.equal(await done, 0);
    const last = p.logcap("P008-probe", "--uses", "emulator", "--", "node", "stamp.mjs", "t", "1");
    assert.equal(last.code, 0, last.out + last.err + readFileSync(join(p.d, ".build-gate.json"), "utf8"));
    assert.ok(existsSync(join(p.repo, "stamps", "t")));
  } finally { p.cleanup(); }
});

// ─── A port per builder ────────────────────────────────────────────────────

import { givePorts, releasePorts, listPorts, released } from "../bin/port.mjs";

function dataFolder(execution = "") {
  const base = mkdtempSync(join(tmpdir(), "ports-"));
  const d = join(base, "data");
  mkdirSync(join(d, "sprints", "current"), { recursive: true });
  writeFileSync(join(d, "config.md"), `---\nexecution:\n${execution}  isolation: worktree\n---\n`);
  const ev = (...e) => writeFileSync(join(d, ".shipyard-events.jsonl"), e.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const cli = (...a) => spawnSync("node", [join(BIN, "shipyard-data.mjs"), "port", ...a, "--data-dir", d], { encoding: "utf8" });
  return { base, d, ev, cli, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test("ports: 20 builders get 20 distinct ports from the range; the same builder asking again gets the same one", () => {
  const f = dataFolder("  port_range: 43000-43099\n");
  try {
    const got = Array.from({ length: 20 }, (_, i) => givePorts(f.d, `P${String(i + 1).padStart(3, "0")}`).ports[0]);
    assert.equal(new Set(got).size, 20);
    assert.ok(got.every((p) => p >= 43000 && p <= 43099));
    assert.equal(givePorts(f.d, "P001").ports[0], got[0]);
    assert.equal(listPorts(f.d).length, 20);
  } finally { f.cleanup(); }
});

test("ports: a released port is given again; a full range says how through", () => {
  const f = dataFolder("  port_range: 43000-43001\n");
  try {
    const [a] = givePorts(f.d, "P001").ports;
    const [b] = givePorts(f.d, "P002").ports;
    assert.notEqual(a, b);
    assert.match(givePorts(f.d, "P003").error, /no 1 free port\(s\) left in 43000-43001[\s\S]*port --release/);
    assert.equal(releasePorts(f.d, "P001"), 1);
    assert.equal(givePorts(f.d, "P003").ports[0], a, "the released port is reused");
  } finally { f.cleanup(); }
});

test("ports: a stopped builder and a passed wave gate give the port back; the claim's own end does not", () => {
  const rec = { for: "P004", ports: [42001], at: "2026-12-10T10:00:00Z", wave: 2 };
  const now = Date.parse("2026-12-10T11:00:00Z");
  assert.equal(released(rec, [{ ts: "2026-12-10T10:30:00Z", type: "worker_queue_completed", task: "P004" }], now), false, "kept for warm fixes");
  assert.equal(released(rec, [{ ts: "2026-12-10T10:30:00Z", type: "agent_stopped", agent: "builder-P004" }], now), true);
  assert.equal(released(rec, [{ ts: "2026-12-10T10:30:00Z", type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_1_gate" }], now), false, "another wave's gate");
  assert.equal(released(rec, [{ ts: "2026-12-10T10:30:00Z", type: "pipeline_tick_completed", pipeline: "ship-execute", stage: "wave_2_gate" }], now), true);
  assert.equal(released(rec, [{ ts: "2026-12-10T09:30:00Z", type: "agent_stopped", agent: "builder-P004" }], now), false, "an event before the port was given");
  assert.equal(released(rec, [], Date.parse("2026-12-11T11:00:00Z")), true, "a day old");
});

test("ports: the brief line only where the project asked for ports; port_env is named", () => {
  const none = dataFolder();
  try {
    const r = none.cli("--brief", "--for", "P001");
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", "no key, no line");
    assert.equal(listPorts(none.d).length, 0, "nothing given");
  } finally { none.cleanup(); }
  const f = dataFolder("  port_env: PORT\n");
  try {
    const r = f.cli("--brief", "--for", "P001");
    assert.match(r.stdout, /^Port: 42\d{3}\nPort env: PORT\n$/);
  } finally { f.cleanup(); }
});

// ─── infra check notes a fixed port ────────────────────────────────────────

import { infraReport, renderInfra, fixedPort } from "../bin/infra.mjs";

test("infra check: a test command on a fixed port with nothing declared is a note; the exit and the items do not change", () => {
  assert.equal(fixedPort("npm run e2e -- --port 3000"), "3000");
  assert.equal(fixedPort("BASE=http://localhost:5173/app npm test"), "5173");
  assert.equal(fixedPort("npm test"), null);
  const f = dataFolder();
  try {
    writeFileSync(join(f.d, "config.md"), "---\ntest_commands:\n  unit: \"npm test\"\n  e2e: \"npm run e2e -- --port 3000\"\nexecution:\n  isolation: worktree\nui:\n  base_url: http://localhost:3000\n---\n");
    const r = infraReport(f.d);
    assert.equal(r.notes.length, 2);
    assert.match(r.notes[0], /^e2e uses port 3000 and nothing is declared[\s\S]*port_env[\s\S]*exclusive_resources: \[port:3000\]/);
    assert.match(r.notes[1], /^ui\.base_url \(http:\/\/localhost:3000\) is one address for every isolated builder/);
    assert.match(renderInfra(r), /note: e2e uses port 3000/);
    assert.ok(!r.items.some((i) => /port/i.test(i.title)), "never an item, so apply files nothing for it");
    writeFileSync(join(f.d, "config.md"), "---\ntest_commands:\n  e2e: \"npm run e2e -- --port 3000\"\nexecution:\n  exclusive_resources: [port:3000]\n---\n");
    assert.deepEqual(infraReport(f.d).notes, [], "declared: no note");
  } finally { f.cleanup(); }
});


test("decide: a light run with a free resource goes past runs waiting for build room; a free resource goes to who asked first", () => {
  const s = st([{ id: "h", lane: "local", name: "B0" }], [
    { key: "heavy", lane: "local", at: 1, name: "B1" },
    { key: "light", lane: "local", at: 2, uses: ["port:3000"], light: true, name: "S1" },
  ]);
  assert.equal(decide(s, s.queue[1], { slots: 1 }, M).go, true, "it needs no build room");
  assert.equal(decide(s, s.queue[0], { slots: 1 }, M).go, false);
  assert.equal(decide(s, s.queue[0], { slots: 1 }, M).place, 1, "the light run is not ahead of it in the line for room");
  const t = st([], [{ key: "a", lane: "local", at: 1, uses: ["db"], name: "A" }, { key: "b", lane: "local", at: 2, uses: ["db"], light: true, name: "B" }]);
  const v = decide(t, t.queue[1], CFG, M);
  assert.equal(v.go, false);
  assert.match(v.why, /waiting for db: A asked for it first/);
  assert.equal(decide(t, t.queue[0], CFG, M).go, true);
});

test("config: the forms a project writes are read (spaces, a comment, a command_resources block, a step's list)", () => {
  const f = dataFolder();
  try {
    writeFileSync(join(f.d, "config.md"), "---\ntest_commands:\n  unit: \"npm test\"\n  e2e: \"npm run e2e\"\nexecution:\n  exclusive_resources: [port:3000, emulator]   # shared\ncommand_resources:\n  unit: []\n  e2e: [emulator]\n---\n");
    const cfg = readGateConfig(f.d);
    assert.deepEqual(cfg.exclusive, ["port:3000", "emulator"]);
    assert.deepEqual(cfg.tierUses, { unit: [], e2e: ["emulator"] });
    assert.deepEqual(resourcesFor(cfg, ["npm", "test"]), [], "a tier set to [] holds nothing");
    assert.deepEqual(resourcesFor(cfg, ["npm", "run", "e2e"]), ["emulator"]);
    mkdirSync(join(f.d, "spec", "steps"), { recursive: true });
    writeFileSync(join(f.d, "spec", "steps", "P003-cart.md"), "---\nid: P003\nuses_resources: [port:3000, \"db\"]\n---\n");
    assert.deepEqual(stepResources(f.d, "P003"), ["port:3000", "db"]);
    assert.deepEqual(stepResources(f.d, "P099"), []);
  } finally { f.cleanup(); }
});

test("a run held only for a resource: no tier matches, or no test command at all; it leaves no holder behind", async () => {
  for (const config of ["", "  build_gate: false\n"]) {
    const p = project(config);
    try {
      writeFileSync(join(p.d, "config.md"), `---\nexecution:\n${config}---\n`);
      const first = spawn("node", [join(BIN, "shipyard-logcap.mjs"), "run", "srv-a", "--uses", "port:3000", "--", "node", "stamp.mjs", "a", "3"], { cwd: p.repo, env: p.env, stdio: "ignore" });
      const done = new Promise((r) => first.on("exit", r));
      await holding(p.d, "srv-a");
      const second = p.logcap("srv-b", "--uses", "port:3000", "--", "node", "stamp.mjs", "b", "0");
      assert.equal(second.code, QUEUED_EXIT, `config ${JSON.stringify(config)}: ${second.out}${second.err}`);
      assert.match(second.err, /waiting for port:3000/);
      assert.equal(p.logcap("plain", "--", "node", "stamp.mjs", "c", "0").code, 0, "a run with no resource is not held");
      assert.equal(await done, 0);
      assert.deepEqual(gateState(p.d).holders, [], "the light holder is gone after its run");
      assert.equal(p.logcap("srv-b", "--uses", "port:3000", "--", "node", "stamp.mjs", "b", "0").code, 0);
    } finally { p.cleanup(); }
  }
});

test("ports: 20 builders asking at once (separate processes) get 20 distinct ports", async () => {
  const f = dataFolder("  port_range: 43000-43019\n");
  try {
    const one = (i) => new Promise((res) => {
      const c = spawn("node", [join(BIN, "shipyard-data.mjs"), "port", "--for", `P${String(i).padStart(3, "0")}`, "--data-dir", f.d]);
      let out = ""; c.stdout.on("data", (b) => { out += b; }); c.on("exit", (code) => res({ code, port: out.trim() }));
    });
    const got = await Promise.all(Array.from({ length: 20 }, (_, i) => one(i + 1)));
    assert.ok(got.every((g) => g.code === 0), JSON.stringify(got));
    assert.equal(new Set(got.map((g) => g.port)).size, 20, "the whole range, each port once");
  } finally { f.cleanup(); }
});

test("ports: the real stop of a builder gives its port back", () => {
  const f = dataFolder("  port_range: 43000-43000\n");
  try {
    assert.equal(f.cli("--for", "P001").status, 0);
    assert.equal(f.cli("--for", "P002").status, 3, "the range is full");
    const stop = spawnSync("node", [join(BIN, "shipyard-data.mjs"), "agents", "stopped", "builder-P001", "--data-dir", f.d], { encoding: "utf8" });
    assert.equal(stop.status, 0, stop.stderr);
    const r = f.cli("--for", "P002");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "43000");
  } finally { f.cleanup(); }
});

// Review 413 #9: the record lived in each project's own folder and the start place came from the
// step id alone, so two projects with the default range gave their P004 builders the same port.
test("413 #9: two projects of one install never get the same port; one shared record names each data folder", async () => {
  const { givePorts, pick } = await import("../bin/port.mjs");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ports-root-")));
  try {
    const mk = (h) => { const d = join(base, "projects", h); mkdirSync(join(d, "sprints", "current"), { recursive: true }); writeFileSync(join(d, "config.md"), "---\nexecution:\n  port_range: 43000-43001\n---\n"); return d; };
    const a = mk("aaaaaaaaaaaa"), b = mk("bbbbbbbbbbbb");
    const pa = givePorts(a, "P004").ports[0], pb = givePorts(b, "P004").ports[0];
    assert.notEqual(pa, pb, "the same step in two projects");
    const rec = JSON.parse(readFileSync(join(base, ".ports.json"), "utf8"));
    assert.deepEqual(rec.given.map((g) => g.data).sort(), [a, b].sort());
    assert.ok(!existsSync(join(a, ".ports.json")), "not in the project's own folder");
    assert.match(givePorts(a, "P005").error ?? "", /no 1 free port/, "the range is shared: full");
    // the start place differs by data folder
    const starts = new Set(["/x/projects/1", "/x/projects/2", "/x/projects/3", "/x/projects/4"].map((d) => pick("P004", 1, { lo: 1, hi: 1000 }, new Set(), d)[0]));
    assert.ok(starts.size > 1);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("413 #9: a shared record that cannot be read gives no port (exit 1), never a duplicate", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ports-root-")));
  try {
    const d = join(base, "projects", "cccccccccccc");
    mkdirSync(join(d, "sprints", "current"), { recursive: true });
    writeFileSync(join(base, ".ports.json"), "{broken");
    const r = spawnSync("node", [join(BIN, "shipyard-data.mjs"), "port", "--for", "P001", "--data-dir", d], { encoding: "utf8" });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.equal(r.stdout.trim(), "");
    assert.match(r.stderr, /nothing was given/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
