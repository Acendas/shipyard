/**
 * `shipyard-data sprint contract-review record|resolve|check` (planB C1)
 *
 * Why: of 32 plan-gap fixes in one real sprint, 4 were checkable by machine
 * from the path map, 13 more needed a careful read of the ticket and the spec,
 * and 12 were wiring (which entry builds the screen, which caller passes what),
 * shipped config and spec rows. So at planning the future reviewer reads the
 * units' contracts against the ticket, before anything is built. A reviewer's
 * reading is not a record; this is the record.
 *
 *   <plan folder>/contract-review/<story>.json   (beside SPRINT.md or the draft)
 *     { story, sprint, rounds: [{ at, gaps, none, unread }], gaps: [{ id, kind, text, round, plan?, reason? }] }
 *
 * The return (text the reviewer wrote, saved as it is):
 *   STORY: S012
 *   GAP ending|wiring|staging|done: <one line>
 *   NONE
 * Lines with no STORY header belong to the story named on the command line.
 * A section with neither a GAP line nor NONE, a `STATUS: BLOCKED` return and
 * an empty one are a round that read nothing (`unread`), never a clean round.
 * `record` always writes: an unreadable line is kept raw, a return with no
 * section for the story is a round marked unread. Rounds append; a gap stays
 * open until `resolve` gives it a plan change (naming a step of the story in
 * the plan) or a reason (three or more words). A plan change is read again at
 * every check: when none of the steps it named is in the plan any more, the
 * gap is open again (a re-plan must not keep a resolution it took away).
 *
 * Plan check (registered with the plan gate through coverage.mjs):
 *   - fresh plan, story with 2+ steps, no record: a note;
 *   - an open gap: problem `contract` (acceptable per story with
 *     `sprint plan-score --accept contract --story <id> --answer`);
 *   - a started sprint: notes only; every reason prints as a note.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { isStoryId } from "./vocab.mjs";
import { parseFrontmatter, parseWaves } from "./terminal-gate.mjs";
import { planFile, stepRecords, registerPlanProblems, registerPlanNotes, sprintStarted, planException } from "./plan-score.mjs";

const readIf = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const words = (s) => String(s ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const norm = (s) => String(s ?? "").toLowerCase().replace(/[*_`]+/g, "").replace(/\s+/g, " ").replace(/[\s.;:,!?]+$/, "").trim();
export const GAP_KINDS = ["ending", "wiring", "staging", "done"];

/** The reviewer's return, by story: { stories: { <id or "">: { gaps: [{kind, text}], none } }, unparsed: [] }. */
export function parseContractReturn(text) {
  const stories = {};
  const unparsed = [];
  let cur = "", status = null;
  const at = (id) => (stories[id] ??= { gaps: [], none: false });
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const l = raw.trim().replace(/^[-*]\s+/, "");
    if (!l) continue;
    let m;
    if ((m = /^STORY:\s*(\S+)/i.exec(l))) { cur = m[1].toUpperCase(); at(cur); continue; }
    if ((m = /^GAP\s+([a-z-]+)\s*:\s*(.+)$/i.exec(l))) { at(cur).gaps.push({ kind: m[1].toLowerCase(), text: m[2].trim() }); continue; }
    if (/^NONE\b/i.test(l)) { at(cur).none = true; continue; }
    if ((m = /^STATUS:\s*(\S+)/i.exec(l))) { status = m[1].toUpperCase(); continue; }
    if (/^(READ|NOT_READ|SCOPE|TARGETS|STORIES|REASON|PERSPECTIVE):/i.test(l)) continue;
    unparsed.push(l);
  }
  return { stories, unparsed, status };
}

/** Where the record of a story lives: beside the plan file it was read for. */
export function recordPath(dataDir, opts, story) {
  return join(dirname(planFile(dataDir, opts)), "contract-review", `${story}.json`);
}

function planInfo(dataDir, opts) {
  const text = readIf(planFile(dataDir, opts));
  if (!text) return null;
  const ids = new Set(parseWaves(text).flatMap((w) => w.tasks));
  return { sprint: String(parseFrontmatter(text).id ?? "").trim(), ids, recs: stepRecords(dataDir, ids) };
}

/** The record, or null when none (or it is another sprint's). */
export function readRecord(dataDir, opts, story) {
  let rec = null;
  try { rec = JSON.parse(readIf(recordPath(dataDir, opts, story)) ?? "null"); } catch { rec = null; }
  if (!rec) return null;
  const info = planInfo(dataDir, opts);
  if (info?.sprint && rec.sprint && rec.sprint !== info.sprint) return null;
  return rec;
}

/** Open: no reason and no plan change, or a plan change none of whose steps is in the plan any more. */
const openIn = (info) => (g) => !g.reason && (!g.plan || (info ? !(g.steps ?? []).some((x) => info.ids.has(x)) : false));

/** The plan check: { problems, notes }. */
export function contractCheck(dataDir, opts = {}) {
  const out = { problems: [], notes: [] };
  const info = planInfo(dataDir, opts);
  if (!info) return out;
  const started = sprintStarted(dataDir, opts);
  const steps = [...info.recs.values()];
  for (const story of [...new Set(steps.map((r) => r.story).filter(Boolean))].sort()) {
    const rec = readRecord(dataDir, opts, story);
    if (!rec) {
      if (!started && steps.filter((r) => r.story === story).length >= 2) out.notes.push(`contract: ${story}: no contract review on record: one think-tier reviewer per story group reads the ticket, scenarios, path map and the units' contracts before the build (\`shipyard-data sprint contract-review record --story ${story} --returns <file>\`)`);
      continue;
    }
    const last = rec.rounds?.[rec.rounds.length - 1];
    if (last?.unread) out.notes.push(`contract: ${story}: the contract review's return had no section for it, so this round read nothing for ${story}: dispatch the review again for it`);
    for (const g of rec.gaps ?? []) if (g.reason) out.notes.push(`contract: ${story}: ${g.id} not planned: ${g.reason}`);
    const gaps = (rec.gaps ?? []).filter(openIn(info));
    if (!gaps.length) continue;
    const accepted = planException(dataDir, info.sprint, "contract", story);
    const gone = (g) => (g.plan ? ` [its plan change named ${(g.steps ?? []).join(", ") || "no step"}: ${(g.steps ?? []).length === 1 ? `${g.steps[0]} is` : "they are"} no longer in the plan]` : "");
    const p = `contract: ${story}: ${gaps.length} gap${gaps.length === 1 ? "" : "s"} the contract review found ${gaps.length === 1 ? "has" : "have"} no plan change and no reason: ${gaps.slice(0, 5).map((g) => `${g.id} (${g.kind}) ${g.text}${gone(g)}`).join("; ")}${gaps.length > 5 ? "; ..." : ""}. Change the plan, then \`shipyard-data sprint contract-review resolve --story ${story} --gap <G#> --plan "<step ids: what changed>"\`, or \`--reason "<why not>"\`; or record the owner's word: \`shipyard-data sprint plan-score --accept contract --story ${story} --answer "<the owner's words>"\``;
    if (started || accepted) out.notes.push(accepted ? `${p} (accepted by the owner)` : p);
    else out.problems.push(p);
  }
  return out;
}

registerPlanProblems((dataDir, opts) => contractCheck(dataDir, opts).problems);
registerPlanNotes((dataDir, opts) => contractCheck(dataDir, opts).notes);

// ---------------------------------------------------------------- CLI

const USAGE = `  Usage: sprint contract-review record --story <id> --returns <file> [--draft|--next]
         sprint contract-review resolve --story <id> --gap <G#> (--plan "<step ids: what changed>" | --reason "<why not>") [--draft|--next]
         sprint contract-review check [--draft|--next] [--json]
`;
function fail(code, msg) { process.stderr.write(`shipyard-data sprint contract-review: ${msg}\n`); process.exit(code); }

export function main(dataDir, args = []) {
  const sub = args[0];
  const rest = args.slice(1);
  const valued = new Set(["--story", "--returns", "--gap", "--plan", "--reason"]);
  const flags = new Set(["--draft", "--next", "--json"]);
  const bad = rest.find((a, i) => (a.startsWith("--") ? !valued.has(a) && !flags.has(a) : !valued.has(rest[i - 1])));
  if (!["record", "resolve", "check"].includes(sub)) fail(2, `unknown subcommand "${sub ?? ""}"\n${USAGE}`);
  if (bad) fail(2, `unknown argument "${bad}"\n${USAGE}`);
  const flag = (n) => { const i = rest.indexOf(n); return i === -1 ? undefined : rest[i + 1]; };
  const opts = { draft: rest.includes("--draft"), next: rest.includes("--next") };
  const info = planInfo(dataDir, opts);
  if (!info) fail(3, `no plan at ${planFile(dataDir, opts)}`);

  if (sub === "check") {
    const r = contractCheck(dataDir, opts);
    if (rest.includes("--json")) process.stdout.write(JSON.stringify(r) + "\n");
    else for (const l of [...r.problems, ...r.notes]) process.stdout.write(`${l}\n`);
    if (r.problems.length) process.exit(3);
    if (!rest.includes("--json")) process.stdout.write("contract review: no open gap\n");
    return;
  }
  const story = String(flag("--story") ?? "").trim().toUpperCase();
  if (!isStoryId(story)) fail(2, `--story needs a story id such as S012\n${USAGE}`);
  const path = recordPath(dataDir, opts, story);
  const rec = readRecord(dataDir, opts, story) ?? { story, sprint: info.sprint, rounds: [], gaps: [] };

  if (sub === "record") {
    const file = flag("--returns");
    if (!file) fail(2, `record needs --returns <file>\n${USAGE}`);
    const text = readIf(file);
    if (text === null) fail(2, `cannot read ${file}`);
    const parsed = parseContractReturn(text);
    const headed = Object.keys(parsed.stories).some((k) => k !== "");
    // A section counts only when it says something: a gap or NONE. A BLOCKED, empty or shapeless return read nothing.
    const said = (x) => (x && (x.gaps.length || x.none) ? x : null);
    const mine = parsed.status === "BLOCKED" ? null : said(parsed.stories[story]) ?? (headed ? null : said(parsed.stories[""]));
    const round = rec.rounds.length + 1;
    let added = 0;
    for (const g of mine?.gaps ?? []) {
      if (rec.gaps.some((x) => x.kind === g.kind && norm(x.text) === norm(g.text))) continue;
      rec.gaps.push({ id: `G${rec.gaps.length + 1}`, kind: g.kind, text: g.text.slice(0, 400), round });
      added++;
    }
    rec.rounds.push({ at: new Date().toISOString(), gaps: (mine?.gaps ?? []).length, new: added, none: Boolean(mine?.none), unread: !mine, unparsed: parsed.unparsed.slice(0, 20).map((l) => l.slice(0, 200)) });
    if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
    atomicWrite(path, JSON.stringify(rec, null, 2) + "\n");
    try { logEvent(dataDir, "contract_review_recorded", { story, sprint: info.sprint, round, gaps: (mine?.gaps ?? []).length, new: added, open: rec.gaps.filter(openIn(info)).length }); } catch { /* best effort */ }
    process.stdout.write(`contract review recorded for ${story} (round ${round}): ${(mine?.gaps ?? []).length} gap${(mine?.gaps ?? []).length === 1 ? "" : "s"} returned, ${added} new, ${rec.gaps.filter(openIn(info)).length} open\n`);
    if (!mine) process.stdout.write(`  note: the return has no section for ${story}; recorded as a round that read nothing\n`);
    for (const k of new Set((mine?.gaps ?? []).map((g) => g.kind).filter((k) => !GAP_KINDS.includes(k)))) process.stdout.write(`  note: gap kind "${k}" is none of ${GAP_KINDS.join(", ")}; kept as written\n`);
    if (parsed.unparsed.length) process.stdout.write(`  note: ${parsed.unparsed.length} line${parsed.unparsed.length === 1 ? "" : "s"} not read as a gap (kept in the record)\n`);
    for (const g of rec.gaps.filter(openIn(info))) process.stdout.write(`  ${g.id} (${g.kind}) ${g.text}\n`);
    return;
  }
  // resolve
  const id = String(flag("--gap") ?? "").trim().toUpperCase();
  const g = rec.gaps.find((x) => x.id === id);
  if (!g) fail(3, `${story} has no gap ${id || "(none given)"} on record${rec.gaps.length ? `: ${rec.gaps.map((x) => x.id).join(", ")}` : ""}`);
  const plan = flag("--plan"), reason = flag("--reason");
  if (Boolean(plan) === Boolean(reason)) fail(2, `give one of --plan or --reason\n${USAGE}`);
  if (plan) {
    const named = [...new Set(String(plan).toUpperCase().match(/\b[A-Z]+-?\d+\b/g) ?? [])].filter((x) => !isStoryId(x) || info.ids.has(x));
    const inPlan = named.filter((x) => info.ids.has(x));
    const ownerOf = (x) => String(info.recs.get(x)?.story ?? "").trim();
    const mine = inPlan.filter((x) => ownerOf(x) === story);
    if (!inPlan.length) fail(3, `--plan must name the step of this plan that now carries it (a new unit, or the step whose field changed)${named.length ? `; ${named.join(", ")} ${named.length === 1 ? "is" : "are"} not in the plan` : ""}`);
    if (!mine.length) fail(3, `--plan must name a step of ${story} (the gap is ${story}'s): ${inPlan.map((x) => `${x} belongs to ${ownerOf(x) || "no story"}`).join(", ")}`);
    g.plan = String(plan).trim().slice(0, 300); g.steps = mine; delete g.reason;
  } else {
    if (words(reason) < 3) fail(2, "--reason needs three or more words: why the plan does not change for this gap");
    g.reason = String(reason).trim().slice(0, 300); delete g.plan; delete g.steps;
  }
  g.resolved_at = new Date().toISOString();
  atomicWrite(path, JSON.stringify(rec, null, 2) + "\n");
  try { logEvent(dataDir, "contract_gap_resolved", { story, gap: id, by: plan ? "plan" : "reason" }); } catch { /* best effort */ }
  process.stdout.write(`${story} ${id}: ${plan ? `planned (${g.steps.join(", ")})` : "not planned, reason recorded"}; ${rec.gaps.filter(openIn(info)).length} open\n`);
}
