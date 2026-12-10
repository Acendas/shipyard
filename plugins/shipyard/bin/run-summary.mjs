/**
 * run-summary: what happened in a captured test or build run (4.1).
 *
 * Why: `shipyard-logcap run` keeps the whole output, and agents then tailed and
 * grepped it, reading far more than the answer. This reads it once and returns
 * the counts, the failing tests and the first error.
 *
 * It is for reading only. Proof stays the exit code and the proof ledger, so a
 * line this misreads can never turn a red run green. Two rules follow: a number
 * is reported only when a runner printed it (or when each test it counts has a
 * line of its own), and anything not known is null, never zero.
 *
 * Every pattern is tried against one line at a time, so no pattern can run
 * across lines, and a line is cut before it is matched.
 */

import { closeSync, existsSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";

export const MAX_TAIL_BYTES = 5 * 1024 * 1024;
export const HEAD_LINES = 200;
const HEAD_BYTES = 256 * 1024;
const MAX_ERROR_LINES = 15;
const MAX_FAILING = 30;
const MAX_LINE = 4000;
const SHOWN_LINE = 300;
const MAX_ROTATIONS = 100;

export const UNRECOGNIZED = "the runner's format was not recognized: no counts";

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g;

/** One entry per output line, as a terminal would leave it. */
export function cleanLines(text) {
  const raw = String(text ?? "").split(/\r?\n/);
  if (raw.length && raw[raw.length - 1] === "") raw.pop();
  return raw.map((line) => {
    // A progress bar redraws its line with \r: only the last drawing is real.
    let end = line.length;
    while (end > 0 && line[end - 1] === "\r") end--;
    const from = line.lastIndexOf("\r", end - 1) + 1;
    return line.slice(from, Math.min(end, from + MAX_LINE)).replace(ANSI_RE, "");
  });
}

// ─── Reading the lines ──────────────────────────────────────────────────────

/**
 * node's TAP marks a suite or a parent test that failed only through its
 * children. The child is already listed; a suite with its own failure (a hook)
 * has another failureType and stays.
 */
function onlyChildrenFailed(lines, at) {
  for (let i = at + 1; i < lines.length && i <= at + 8; i++) {
    if (/^\s*failureType: 'subtestsFailed'/.test(lines[i])) return true;
    if (/^\s*(?:\.\.\.$|(?:not )?ok \d)/.test(lines[i])) break;
  }
  return false;
}

function scan(lines) {
  const seen = new Set();
  const counts = new Map(); // runner -> { passed, failed, skipped }
  const names = new Map(); // runner -> Set of failing test names
  const specific = []; // lines that name one failure or one compile error
  const general = []; // lines that only say that something failed

  const add = (runner, passed, failed, skipped) => {
    seen.add(runner);
    const c = counts.get(runner) ?? { passed: 0, failed: 0, skipped: 0 };
    c.passed += passed;
    c.failed += failed;
    c.skipped += skipped;
    counts.set(runner, c);
  };
  const name = (key, value) => {
    const v = String(value).trim().slice(0, SHOWN_LINE);
    if (!v) return;
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(v);
  };
  const word = (text, w) => {
    const m = new RegExp(`(\\d+) ${w}\\b`).exec(text);
    return m ? Number(m[1]) : 0;
  };

  const node = {};
  const go = { verbose: false, PASS: new Set(), FAIL: new Set(), SKIP: new Set(), ok: 0, broken: [] };
  let specSection = -1;
  let pytestHeader = -1;
  let pytestE = -1;
  let m;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];

    // node --test (both reporters) and TAP
    if ((m = /^(?:#|ℹ) (pass|fail|skipped|todo|cancelled) (\d+)\s*$/.exec(l))) {
      node[m[1]] = (node[m[1]] ?? 0) + Number(m[2]);
    } else if ((m = /^\s*not ok \d+(?: -)? (.*)$/.exec(l))) {
      if (!/# (?:TODO|SKIP)\b/i.test(m[1]) && !onlyChildrenFailed(lines, i)) {
        name("tap", m[1]);
        specific.push(i);
      }
    } else if (/^\s*✖ failing tests:\s*$/.test(l)) {
      specSection = i;
    } else if (/^\s*✖ /.test(l)) {
      const title = l.replace(/^\s*✖ /, "").replace(/ \(\d+(?:\.\d+)?ms\).*$/, "");
      // The same mark heads a linter's total ("✖ 5 problems").
      // After "failing tests:" only the tests are listed, not their suites.
      if (!/^\d+ problems?\b/.test(title)) name(specSection < 0 ? "spec" : "specEnd", title);
    }

    // pytest
    if ((m = /^(?:=+ )?(\d+ [a-z]+(?:, \d+ [a-z]+)*) in \d+(?:\.\d+)?s(?:econds)?(?: \([0-9:]+\))?(?: =+)?\s*$/.exec(l))) {
      const t = m[1];
      if (/\b(?:passed|failed|skipped|errors?)\b/.test(t)) {
        add("pytest", word(t, "passed"), word(t, "failed") + word(t, "errors?"), word(t, "skipped"));
      }
    } else if (/^(?:=+ )?no tests ran in /.test(l)) {
      seen.add("pytest");
    } else if ((m = /^(?:FAILED|ERROR) (\S+\.py(?:::.*?)?)(?: - .*)?$/.exec(l))) {
      name("pytest", m[1]);
    } else if (pytestHeader < 0 && /^_{3,} .+ _{3,}$/.test(l)) {
      pytestHeader = i;
    } else if (pytestE < 0 && /^E\s{2,}\S/.test(l)) {
      pytestE = i;
    }

    // jest and vitest
    if ((m = /^\s*Tests:\s+(.*\d+ total)\s*$/.exec(l))) {
      const t = m[1];
      add("jest", word(t, "passed"), word(t, "failed"), word(t, "skipped") + word(t, "todo") + word(t, "pending"));
    } else if (/^\s*Test Suites:\s+\d+ /.test(l)) {
      seen.add("jest");
    } else if ((m = /^\s*Tests\s+(\d+ (?:passed|failed|skipped|todo)\b.*)\(\d+\)\s*$/.exec(l))) {
      const t = m[1];
      add("vitest", word(t, "passed"), word(t, "failed"), word(t, "skipped") + word(t, "todo"));
    } else if (/^\s*Test Files\s+\d+ /.test(l)) {
      seen.add("vitest");
    } else if ((m = /^\s*● (.+)$/.exec(l))) {
      if (m[1] !== "Console") {
        name("jest", m[1]);
        specific.push(i);
      }
    } else if ((m = /^\s*FAIL\s+(\S.*)$/.exec(l)) && /\.[cm]?[jt]sx?\b/.test(m[1])) {
      if (m[1].includes(" > ")) {
        name("vitest", m[1]);
        specific.push(i);
      } else {
        name("suite", `FAIL ${m[1]}`);
      }
    } else if ((m = /^\s*[✕×] (.+?)(?: \(?\d+ ?ms\)?)?\s*$/.exec(l))) {
      name("cross", m[1]);
    }

    // go test
    if ((m = /^\s*--- (FAIL|PASS|SKIP): (\S+)/.exec(l))) {
      seen.add("go test");
      go[m[1]].add(m[2]);
      if (m[1] === "PASS") go.verbose = true;
      if (m[1] === "FAIL") specific.push(i);
    } else if (/^=== RUN\s/.test(l)) {
      go.verbose = true;
    } else if ((m = /^FAIL\t(\S+)(.*)$/.exec(l))) {
      seen.add("go test");
      if (/\[(?:build|setup) failed\]/.test(m[2])) go.broken.push(`package ${m[1]}${m[2]}`);
    } else if (/^ok\s+\S+\s+(?:\d+(?:\.\d+)?s\b|\(cached\))/.test(l)) {
      seen.add("go test");
      go.ok++;
    } else if (/^(?:\.[\\/])?[^\s:]+\.go:\d+:\d+: /.test(l)) {
      specific.push(i);
    }

    // cargo
    if ((m = /^test result: \S+\. (\d+) passed; (\d+) failed; (\d+) ignored/.exec(l))) {
      add("cargo", Number(m[1]), Number(m[2]), Number(m[3]));
    } else if ((m = /^test (\S.*?) \.\.\. FAILED\s*$/.exec(l))) {
      seen.add("cargo");
      name("cargo", m[1]);
    } else if (/^---- .+ stdout ----$/.test(l)) {
      specific.push(i);
    } else if (/^error: could not compile /.test(l)) {
      seen.add("cargo");
    }

    // Gradle
    if ((m = /^(\d+) tests? completed, (\d+) failed(?:, (\d+) skipped)?\s*$/.exec(l))) {
      const skipped = Number(m[3] ?? 0);
      add("Gradle", Number(m[1]) - Number(m[2]) - skipped, Number(m[2]), skipped);
    } else if ((m = /^> Task (:\S+)( FAILED)?/.exec(l))) {
      seen.add("Gradle");
      if (m[2]) {
        name("task", `task ${m[1]}`);
        general.push(i);
      }
    } else if (/^(?:BUILD (?:FAILED|SUCCESSFUL) in |FAILURE: Build )/.test(l)) {
      seen.add("Gradle");
      if (l.startsWith("FAILURE")) general.push(i);
    } else if (l.endsWith(" FAILED") && (m = /^\s*([^>\s].*? > .*?) FAILED$/.exec(l))) {
      name("gradle", m[1]);
      specific.push(i);
    } else if (/^e: /.test(l)) {
      specific.push(i);
    }

    // Maven surefire. A per-class line goes on with "Time elapsed"; only totals count.
    if ((m = /^(?:\[[A-Z]+\] )?Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)\s*$/.exec(l))) {
      const failed = Number(m[2]) + Number(m[3]);
      add("Maven", Number(m[1]) - failed - Number(m[4]), failed, Number(m[4]));
    } else if (/<<< (?:FAILURE|ERROR)!/.test(l)) {
      seen.add("Maven");
      specific.push(i);
      const title = l.replace(/^\[[A-Z]+\] +/, "").replace(/(?: -- | +Time elapsed:).*$/, "");
      if (!title.startsWith("Tests run:") && !title.includes("<<<")) name("Maven", title);
    } else if (/^\[(?:INFO|ERROR)\] BUILD (?:FAILURE|SUCCESS)\b/.test(l)) {
      seen.add("Maven");
    } else if (/^\[ERROR\] /.test(l)) {
      general.push(i);
    }

    // dotnet test
    if ((m = /^\s*(?:Passed|Failed)!\s+-\s+Failed:\s*(\d+), Passed:\s*(\d+), Skipped:\s*(\d+), Total:/.exec(l))) {
      add("dotnet test", Number(m[2]), Number(m[1]), Number(m[3]));
    } else if ((m = /^ +Failed (\S.*?) \[[^\]]*\]\s*$/.exec(l))) {
      name("dotnet", m[1]);
      specific.push(i);
    }

    // make and compilers
    if (/^(?:[A-Za-z]:)?[^:\s][^:]*:\d+(?::\d+)?: (?:fatal )?error: /.test(l)
      || /^.+?\(\d+,\d+\): (?:fatal )?error [A-Z]+\d+: /.test(l)
      || /^.+?:\d+:\d+ - error TS\d+: /.test(l)
      || /^error\[E\d+\]: /.test(l)) {
      seen.add("compiler");
      specific.push(i);
    } else if (/\bundefined reference to |^Undefined symbols for architecture /.test(l)) {
      seen.add("compiler");
      general.push(i);
    } else if (/^(?:g?make|mingw32-make)(?:\[\d+\])?: /.test(l)) {
      seen.add("make");
      if (l.includes(": *** ")) general.push(i);
    } else if (/^(?:error: |panic: |thread '.*' panicked )/.test(l)) {
      general.push(i);
    }
  }

  // node --test / TAP totals. A cancelled test did not pass, so it counts as failed.
  if ("pass" in node || "fail" in node) {
    seen.add("node --test");
    add("node --test", node.pass ?? 0, (node.fail ?? 0) + (node.cancelled ?? 0), (node.skipped ?? 0) + (node.todo ?? 0));
    if (specSection >= 0) specific.push(specSection);
    else if (names.has("spec")) specific.push(lines.findIndex((x) => /^\s*✖ /.test(x)));
  } else if (names.has("tap")) {
    seen.add("TAP");
  }

  const goBroken = go.broken;
  let goNote = null;
  if (seen.has("go test")) {
    // A parent of a failed or passed subtest is the same test again.
    const leaves = (set) => {
      const parents = new Set();
      for (const n of set) {
        for (let at = n.indexOf("/"); at > 0; at = n.indexOf("/", at + 1)) parents.add(n.slice(0, at));
      }
      return [...set].filter((n) => !parents.has(n));
    };
    const failed = leaves(go.FAIL);
    for (const n of failed) name("go", n);
    for (const n of goBroken) name("go", n);
    if (go.verbose) {
      counts.set("go test", { passed: leaves(go.PASS).length, failed: failed.length, skipped: leaves(go.SKIP).length });
    } else if (failed.length) {
      counts.set("go test", { passed: null, failed: failed.length, skipped: null });
      goNote = "go test prints passed and skipped tests only with -v";
    } else {
      goNote = goBroken.length
        ? `go test: ${goBroken.length} package(s) did not build, no test counts`
        : `go test prints no test counts without -v (${go.ok} package(s) ok)`;
    }
  }

  // pytest's own failure block: the header, then the lines around the first "E".
  let pytestExcerpt = null;
  if (seen.has("pytest") && (pytestHeader >= 0 || pytestE >= 0)) {
    const header = pytestHeader >= 0 ? pytestHeader : pytestE;
    specific.push(header);
    if (pytestE - header >= MAX_ERROR_LINES - 3) {
      pytestExcerpt = { at: header, lines: [lines[header], ...lines.slice(pytestE - 3, pytestE + MAX_ERROR_LINES - 4)] };
    }
  }

  return { seen, counts, names, specific, general, goNote, pytestExcerpt };
}

/** Test names from the runners that were really recognized, in a stable order. */
function failingNames(seen, names) {
  const take = (key) => [...(names.get(key) ?? [])];
  const out = new Set();
  const spec = seen.has("node --test") ? (names.has("specEnd") ? take("specEnd") : take("spec")) : [];
  for (const n of spec.length ? spec : take("tap")) out.add(n);
  if (seen.has("pytest")) take("pytest").forEach((n) => out.add(n));
  const js = [
    ...(seen.has("jest") ? take("jest") : []),
    ...(seen.has("vitest") ? take("vitest") : []),
  ];
  if (seen.has("jest") || seen.has("vitest")) {
    const found = js.length ? js : take("cross");
    (found.length ? found : take("suite")).forEach((n) => out.add(n));
  }
  for (const key of ["go", "cargo", "gradle", "Maven", "dotnet"]) take(key).forEach((n) => out.add(n));
  // A build that stopped before its tests has only the failed tasks to name.
  if (!out.size) take("task").forEach((n) => out.add(n));
  return [...out];
}

function excerpt(lines, at) {
  let from = at;
  // go prints a test's own messages above its "--- FAIL:" line.
  if (/^\s*--- FAIL:/.test(lines[at])) {
    while (from > 0 && at - from < 5 && /^\s+\S+_test\.go:\d+:/.test(lines[from - 1])) from--;
  }
  return lines.slice(from, from + MAX_ERROR_LINES);
}

/**
 * @param {string} text the run's output
 * @param {{exit?: number|null}} [opts] the exit code when it is known. With 0
 *   nothing is called an error: a passing suite prints "error" on purpose.
 */
export function summarize(text, { exit = null } = {}) {
  const lines = cleanLines(text);
  const found = scan(lines);

  const runners = [...found.seen];
  // "compiler" is only the name when no build or test tool was seen.
  const named = runners.length > 1 ? runners.filter((r) => r !== "compiler") : runners;
  const runner = named.length ? named.join(", ") : null;

  let counts = null;
  for (const c of found.counts.values()) {
    if (!counts) counts = { ...c };
    else {
      for (const k of ["passed", "failed", "skipped"]) {
        counts[k] = counts[k] === null || c[k] === null ? null : counts[k] + c[k];
      }
    }
  }

  const notes = [];
  if (!runner) notes.push(UNRECOGNIZED);
  if (found.goNote) notes.push(found.goNote);
  if (found.counts.has("Gradle")) notes.push("Gradle prints counts only for test tasks that had a failure");
  if (runner && !counts && !found.goNote) notes.push("no test counts were printed");

  const passedRun = exit === 0;
  let first = [];
  let failing = [];
  if (!passedRun) {
    failing = failingNames(found.seen, found.names);
    const pick = found.specific.length ? found.specific : found.general;
    if (pick.length) {
      const at = pick.reduce((a, b) => Math.min(a, b));
      first = found.pytestExcerpt?.at === at ? found.pytestExcerpt.lines : excerpt(lines, at);
    } else if (!(exit === null && counts && counts.failed === 0)) {
      const at = lines.findIndex((l) => /error|failed|exception/i.test(l));
      if (at >= 0) first = excerpt(lines, at);
    }
  }
  if (!passedRun && !first.length && lines.length && counts?.failed !== 0) notes.push("no line names an error: read the capture");
  first = first.map((l) => l.slice(0, SHOWN_LINE));
  while (first.length && !first[first.length - 1].trim()) first.pop();

  return {
    counts,
    runner,
    first_error: first,
    failing: failing.slice(0, MAX_FAILING),
    failing_more: Math.max(0, failing.length - MAX_FAILING),
    lines: lines.length,
    note: notes.length ? notes.join("; ") : null,
  };
}

// ─── What belongs to one run ────────────────────────────────────────────────

/**
 * A capture is appended to by every run of the same name in a session, so
 * `run` notes where each run started. Without that note a summary would report
 * an earlier run's errors as this one's.
 */
export function runMetaPath(logPath) {
  return `${logPath.replace(/\.log$/, "")}.run.json`;
}

export function readRunMeta(logPath) {
  try {
    const meta = JSON.parse(readFileSync(runMetaPath(logPath), "utf8"));
    return meta && typeof meta === "object" ? meta : null;
  } catch {
    return null;
  }
}

export function writeRunMeta(logPath, meta) {
  try {
    const path = runMetaPath(logPath);
    writeFileSync(`${path}.tmp`, JSON.stringify(meta) + "\n");
    renameSync(`${path}.tmp`, path);
  } catch { /* a summary then reads the whole capture; the run is not affected */ }
}

/** The pieces of the capture that hold the last run, oldest first. */
export function captureSegments(logPath, meta = null) {
  let rotated = 0;
  while (rotated + 1 < MAX_ROTATIONS && existsSync(`${logPath}.${rotated + 1}`)) rotated++;

  let oldest = rotated;
  let start = 0;
  const turns = meta?.rotations;
  // More turns than there are files: the oldest part of this run was deleted.
  const lost = Number.isInteger(turns) && turns > rotated;
  if (Number.isInteger(meta?.start) && Number.isInteger(turns) && turns >= 0 && turns <= rotated) {
    oldest = turns;
    start = meta.start;
  }

  const out = [];
  for (let i = oldest; i >= 0; i--) {
    const path = i === 0 ? logPath : `${logPath}.${i}`;
    if (!existsSync(path)) continue;
    const end = statSync(path).size;
    const from = i === oldest && start <= end ? start : 0;
    out.push({ path, start: from, end });
  }
  out.lost = lost;
  return out;
}

function readRange(path, start, length) {
  const buf = Buffer.alloc(length);
  const fd = openSync(path, "r");
  try {
    let got = 0;
    while (got < length) {
      const n = readSync(fd, buf, got, length - got, start + got);
      if (n <= 0) break;
      got += n;
    }
    return buf.subarray(0, got);
  } finally {
    closeSync(fd);
  }
}

/** Bytes [from, to) of the segments laid end to end. */
function readSpan(segments, from, to) {
  const parts = [];
  let at = 0;
  for (const s of segments) {
    const size = s.end - s.start;
    const lo = Math.max(from, at);
    const hi = Math.min(to, at + size);
    if (hi > lo) parts.push(readRange(s.path, s.start + lo - at, hi - lo));
    at += size;
  }
  return Buffer.concat(parts);
}

/**
 * The run's text, at most its first HEAD_LINES lines plus its last
 * MAX_TAIL_BYTES. `cut` says that something between them was left out.
 */
export function readBounded(segments, { maxBytes = MAX_TAIL_BYTES, headLines = HEAD_LINES } = {}) {
  const total = segments.reduce((n, s) => n + (s.end - s.start), 0);
  if (total <= maxBytes) return { text: readSpan(segments, 0, total).toString("utf8"), cut: false };

  const first = readSpan(segments, 0, Math.min(HEAD_BYTES, total));
  let headEnd = 0;
  for (let n = 0; n < headLines; n++) {
    const nl = first.indexOf(0x0a, headEnd);
    if (nl < 0) break;
    headEnd = nl + 1;
  }
  const tailStart = Math.max(headEnd, total - maxBytes);
  let tail = readSpan(segments, tailStart, total);
  if (tailStart > headEnd) {
    // Starting inside a line: drop the half line.
    const nl = tail.indexOf(0x0a);
    if (nl >= 0) tail = tail.subarray(nl + 1);
  }
  return {
    text: first.subarray(0, headEnd).toString("utf8") + tail.toString("utf8"),
    cut: tailStart > headEnd,
  };
}
