/** 4.1.1 (finding 46): `risk score` shows what set the level, one line per signal, repeats grouped. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { groupReasons } from "../bin/risk.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test("groupReasons: one entry per signal, highest first, repeats counted, the deciding signals marked", () => {
  const g = groupReasons([
    { signal: "floor:payments", level: "high", detail: "src/pay/a.ts" },
    { signal: "diff_size", level: "critical", detail: "1200 lines" },
    { signal: "floor:payments", level: "high", detail: "src/pay/b.ts" },
    { signal: "floor:payments", level: "high", detail: "src/pay/c.ts" },
    { signal: "floor:payments", level: "high", detail: "src/pay/d.ts" },
    { signal: "churn", level: "high", detail: "60 commits" },
  ]);
  assert.deepEqual(g.map((x) => [x.signal, x.level, x.count, x.sets_level]), [
    ["diff_size", "critical", 1, true], ["floor:payments", "high", 4, false], ["churn", "high", 1, false]]);
  assert.equal(g[1].details.length, 3);
});

test("risk score prints the breakdown and logs grouped reasons", () => {
  const base = mkdtempSync(join(tmpdir(), "riskbd-"));
  const d = join(base, "projects", "abc123abc123");
  mkdirSync(d, { recursive: true });
  try {
    const paths = ["src/payment/a.ts", "src/payment/b.ts", "src/payment/c.ts", "src/auth/login.ts"].join(",");
    const r = spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "risk", "score", "--paths", paths, "--data-dir", d], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /▶ high +floor:payments ×3: src\/payment\/a\.ts; src\/payment\/b\.ts; src\/payment\/c\.ts/);
    assert.match(r.stdout, /▶ high +floor:auth: src\/auth\/login\.ts/);
    assert.equal((r.stdout.match(/floor:payments/g) || []).length, 1, "one line per signal");
    const ev = readFileSync(join(d, ".shipyard-events.jsonl"), "utf8");
    assert.match(ev, /floor:payments=highx3/);
    const j = JSON.parse(spawnSync("node", [join(ROOT, "bin", "shipyard-data.mjs"), "risk", "score", "--paths", paths, "--json", "--data-dir", d], { encoding: "utf8" }).stdout);
    assert.ok(Array.isArray(j.breakdown) && j.breakdown.length === 3 && j.reasons.length === 5, "reasons stay whole; the breakdown groups them");
  } finally { rmSync(base, { recursive: true, force: true }); }
});
