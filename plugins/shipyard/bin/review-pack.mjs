/**
 * `shipyard-data review-pack [--sprint <id>] [--base <sha> --head <sha>] [--json]` (v4.6)
 *
 * The facts half of the sprint review. /ship-review is a review for the owner
 * (evidence, numbers, decisions, what was not done and why, what to improve),
 * and every number in it comes from here — the event log, the spec files and
 * git — never from the model's recollection of the sprint ("planner numbers
 * are CLI output" applied to the review). The skill adds the narrative: what a
 * user can do now, before/after, the proposed action items.
 *
 * Pure over what it reads; writes nothing.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { parseFrontmatter, parseWaves, sprintStoryIds } from "./terminal-gate.mjs";
import { readEvents as readEventsWithArchive, activeTime } from "./event-report.mjs";
import { eventMatches, inSprintWindow, isStepSpawn, SHA_RE } from "./vocab.mjs";
import { atomicWrite } from "./_hook_lib.mjs";
import { getProjectRoot } from "./shipyard-resolver.mjs";
import { readDesign } from "./design.mjs";
import { fullSuiteFreshness, FULL_SUITE_KEY } from "./verify-ledger.mjs";
import { hasConfiguredCommand, readMutantsPerStory } from "./config-read.mjs";
import { displayIds, showId } from "./display-id.mjs";
import { findShortcuts, projectFolder } from "./shortcuts.mjs";
import { patchBudget, budgetLine } from "./patch-budget.mjs";
import { unledgeredCommits } from "./fix-step.mjs";
import { planNumbers } from "./plan-numbers.mjs";
import { roundsLine, roundFindings } from "./review-rounds.mjs";
import { TEST_RE } from "./test-files.mjs";
import { fixesOfFindings, proposalDecisions, proposalLine, proposeRules, PROPOSE_AT, readReturn, storyClaims } from "./rubric.mjs";
import { doneLine } from "./done-list.mjs";
import { mutationShown, readMutation } from "./mutation-record.mjs";
import { stepOwners, readLedger, roundsOf } from "./story-review.mjs";


function readIf(p) { try { return readFileSync(p, "utf8"); } catch { return null; } }
function findRecord(dataDir, dirs, id) {
  for (const sub of dirs) {
    const dir = join(dataDir, "spec", sub);
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    const n = names.find((x) => x === `${id}.md` || x.startsWith(`${id}-`));
    if (n) return join(dir, n);
  }
  return null;
}
function git(args, cwd) {
  try { return execFileSync("git", args, { maxBuffer: 256 * 1024 * 1024, cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }).trim(); } catch { return null; }
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * The sprint's quality gates as the planner wrote them (QUALITY-GATE.md): every
 * table row whose first cell is a number, with the section it sits under.
 * The planner writes this file for every sprint, but since 4.6 the default
 * review path never read it, so a gate could be planned and never checked.
 */
export function readQualityGates(dataDir, sprintDir = "current") {
  const text = readIf(join(dataDir, "sprints", sprintDir, "QUALITY-GATE.md"));
  if (!text) return [];
  const out = [];
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) { section = h[1].trim(); continue; }
    if (!/^\|\s*\d+\s*\|/.test(line)) continue;
    const c = line.split("|").slice(1, -1).map((x) => x.trim());
    out.push({ section, n: c[0], gate: c[1] ?? "", source: c[2] ?? "", type: (c[3] ?? "").toLowerCase(), command: c[4] ?? "" });
  }
  return out;
}

// `ticket` rides beside `id` only when the record has one, so a project with no
// tracker keeps the exact objects it had before.
const withTicket = (map, o) => (map.get(o.id) ? { ...o, ticket: map.get(o.id) } : o);
// The renderers get a finished pack, so they rebuild id -> ticket from its items.
function ticketMap(p) {
  const m = new Map();
  for (const o of [...(p.stories ?? []), ...(p.not_done?.stories ?? []), ...(p.not_done?.ideas_captured ?? [])]) if (o?.ticket) m.set(o.id, o.ticket);
  return m;
}

/** Build the facts object. `events` is the full ordered log (archives included). */
/**
 * A story's review rounds from its `story_reviewed` events (after 4.1.1):
 * { count, findings: [per round], missed_earlier, in_fix, partial: [round numbers] }, or null.
 * An event written before rounds existed counts as a round with its declared findings.
 */
function reviewRounds(evs, adopted = []) {
  if (!evs.length) return null;
  const rounds = evs.map((e, i) => ({
    round: Number(e.round) || i + 1,
    // A round whose returns held findings that did not parse is "not parsed", never a count (after the review of round B).
    findings: Number(e.findings_unparsed) > 0 ? null : e.findings !== undefined && e.findings !== "" ? num(e.findings) : num(e.code_findings) + num(e.gaps),
    findings_unparsed: Number(e.findings_unparsed) > 0 ? Number(e.findings_unparsed) : undefined,
    missed_earlier: num(e.missed_earlier), in_fix: num(e.in_fix), coverage: e.coverage || null,
    ...(e.defects !== undefined && e.defects !== "" ? { defects: num(e.defects), tidy: num(e.tidy), ...(num(e.criteria) ? { criteria: num(e.criteria) } : {}) } : {}),
  }));
  // gapD D2: fix work no step made, as the latest round that counted it saw it.
  const last = [...evs].reverse().find((e) => Number(e.outside_commits) > 0);
  // Adopted since (`sprint fix-step adopt`): said as adopted, so the line stays true at review time.
  const shas = last ? String(last.outside ?? "").split(",").map((x) => x.trim()).filter(Boolean) : [];
  const isAdopted = (sha) => adopted.some((a) => a.startsWith(sha) || sha.startsWith(a));
  const done = shas.length > 0 && shas.every(isAdopted);
  const outside = last ? { commits: num(last.outside_commits), files: num(last.outside_files), round: Number(last.round) || null, ...(done ? { adopted: true } : {}) } : null;
  const oLine = outside ? `; fix work outside steps: ${outside.commits} commit${outside.commits === 1 ? "" : "s"}, ${outside.files} file${outside.files === 1 ? "" : "s"} (round ${outside.round ?? "?"}${done ? ", adopted since" : ""})` : "";
  return { count: rounds.length, findings: rounds.map((r) => r.findings), missed_earlier: rounds.reduce((n, r) => n + r.missed_earlier, 0), in_fix: rounds.reduce((n, r) => n + r.in_fix, 0), partial: rounds.filter((r) => r.coverage === "partial").map((r) => r.round), line: roundsLine(rounds) + oLine, ...(outside ? { outside } : {}) };
}

function roundLines(p, tix) {
  const L = [];
  for (const s of p.stories) if (s.rounds) L.push(`- ${showId(tix, s.id)}: ${s.rounds.line}`);
  return L;
}

/**
 * Per story, what its builders claimed (rubric and endings of each return)
 * beside what its review rounds found: storyClaims, or null when no step
 * left a return. `sprintDir` holds the returns and the review ledger.
 */
function claimsByStory(dataDir, sprintDir, sprintText) {
  const out = new Map();
  try {
    const ids = parseWaves(sprintText).flatMap((w) => w.tasks);
    const owners = stepOwners(dataDir, ids);
    let ledger = { stories: {} };
    try { ledger = sprintDir === join(dataDir, "sprints", "current") ? readLedger(dataDir) : JSON.parse(readFileSync(join(sprintDir, ".story-reviews.json"), "utf8")); } catch { /* no ledger: no findings */ }
    for (const story of new Set([...owners.values()].map((o) => o.story).filter(Boolean))) {
      const returns = ids.filter((id) => owners.get(id)?.story === story).map((id) => readReturn(dataDir, id, sprintDir)).filter(Boolean);
      if (!returns.length) continue;
      const findings = roundsOf(ledger.stories?.[story]).flatMap((r) => r.findings_list ?? []);
      const c = storyClaims({ returns, findings });
      if (c.line) out.set(story, c);
    }
  } catch { /* the claims are a reading aid: never fail the pack */ }
  return out;
}

/** The sprint's review ledger (current or archived), or { stories: {} }. */
function ledgerFor(dataDir, sprintDir) {
  try { return sprintDir === join(dataDir, "sprints", "current") ? readLedger(dataDir) : JSON.parse(readFileSync(join(sprintDir, ".story-reviews.json"), "utf8")); } catch { return { stories: {} }; }
}

/** Cases a review found that the story did not decide, with how each was decided (or that it was not). */
function choicesFound(dataDir, sprintDir) {
  const out = [];
  try {
    for (const [story, entry] of Object.entries(ledgerFor(dataDir, sprintDir).stories ?? {})) {
      for (const r of roundsOf(entry)) for (const f of roundFindings(story, r)) {
        if (f.finding_class !== "choice" && !f.decided) continue;
        out.push({ story, id: f.id, summary: String(f.summary ?? "").slice(0, 200), decided: f.decided ? { text: String(f.decided.text ?? "").slice(0, 400), source: f.decided.source ?? null, provisional: f.decided.provisional === true, change: f.decided.change === true, differs: f.decided.code_differs === true } : null });
      }
    }
  } catch { /* no ledger: none */ }
  return out;
}

/**
 * Criteria the stories do not have: review findings where the code is right and one more case could be
 * proven. No fix step was made for them; they are listed for the story's next discussion.
 */
function criteriaFound(dataDir, sprintDir) {
  const out = [];
  try {
    for (const [story, entry] of Object.entries(ledgerFor(dataDir, sprintDir).stories ?? {})) {
      const seen = new Set();
      for (const r of roundsOf(entry)) for (const f of roundFindings(story, r)) {
        if (f.finding_class !== "criterion") continue;
        const key = String(f.summary ?? "").toLowerCase().replace(/\s+/g, " ").slice(0, 80);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ story, id: f.id, summary: String(f.summary ?? "").slice(0, 200), file: f.file ?? null, line: f.line ?? null });
      }
    }
  } catch { /* no ledger: none */ }
  return out;
}

/** Per story, the done list of its latest round that ran one: the line, or nothing. */
function doneByStory(dataDir, sprintDir) {
  const out = new Map();
  try {
    for (const [story, entry] of Object.entries(ledgerFor(dataDir, sprintDir).stories ?? {})) {
      const r = [...roundsOf(entry)].reverse().find((x) => x.done);
      const line = r ? doneLine(r.done) : "";
      if (line) out.set(story, line);
    }
  } catch { /* a reading aid: never fail the pack */ }
  return out;
}

function doneLines(p, tix) {
  return p.stories.filter((s) => s.done_list).map((s) => `- ${showId(tix, s.id)}: ${s.done_list}`);
}

/** Findings closed with no change: a later round could not reproduce them and no fix was made (fixE N12). */
function noChangeLines(p, tix) {
  const xs = p.no_change ?? [];
  if (!xs.length) return [];
  return ["", "Closed with no change (a later round could not reproduce them; no fix was made):", ...xs.map((x) => `- ${showId(tix, x.story)} ${x.finding}: ${x.reason}`)];
}

/** Findings closed by adopting fix work done outside the steps (rev-E F1): step, commits, findings. */
function adoptedLines(p, tix) {
  const xs = p.adopted ?? [];
  if (!xs.length) return [];
  return ["", "Closed by adoption (fix work done outside the steps, adopted as a done fix step):", ...xs.map((x) => `- ${showId(tix, x.story)} ${x.step}: commits ${x.commits}; findings ${x.findings}${x.answer ? `; on the owner's words: "${x.answer}"` : ""}`)];
}

function mutationLines(p, tix) {
  return p.stories.filter((s) => s.mutation).map((s) => `- ${showId(tix, s.id)}: ${s.mutation}`);
}

function proposalLines(p) {
  const ps = p.rule_proposals ?? [];
  if (!ps.length) return [];
  return [`Rule proposals (a finding class seen in ${PROPOSE_AT} or more review rounds; added only on the owner's word: \`shipyard-data rubric accept <id> --answer "<their words>" [--done-rule]\`; their no: \`shipyard-data rubric reject <id> --answer "<their words>"\`):`, ...ps.map((x) => `- ${proposalLine(x)}`)];
}

function claimLines(p, tix) {
  return p.stories.filter((s) => s.claims).map((s) => `- ${showId(tix, s.id)}: ${s.claims.line}`);
}

export function buildReviewPack(dataDir, { sprint = null, base = null, head = null, events = null, cwd = null } = {}) {
  const currentPath = join(dataDir, "sprints", "current", "SPRINT.md");
  const currentText = readIf(currentPath);
  const currentId = currentText ? String(parseFrontmatter(currentText).id ?? "").trim() : "";
  const sprintId = sprint ?? currentId;
  const sprintText = sprintId && sprintId !== currentId ? readIf(join(dataDir, "sprints", sprintId, "SPRINT.md")) : currentText;
  if (!sprintText) return { error: sprintId ? `no SPRINT.md for ${sprintId}` : "no current sprint (pass --sprint <id> for an archived one)" };
  const fm = parseFrontmatter(sprintText);
  const all = events ?? readEventsWithArchive(dataDir).events;
  const tagged = all.filter((e) => inSprintWindow(e, sprintId)).map((e) => Date.parse(e.ts)).filter(Number.isFinite);
  const lo = tagged.length ? Math.min(...tagged) : null;
  const hi = tagged.length ? Math.max(...tagged) : null;
  const win = lo === null ? [] : all.filter((e) => { const t = Date.parse(e.ts); return Number.isFinite(t) && t >= lo && t <= hi; });
  const of = (...names) => win.filter((e) => eventMatches(e, ...names));

  // ---- stories
  const tix = displayIds(dataDir);
  const storyIds = sprintStoryIds(sprintText);
  const sprintDirOf = sprintId && sprintId !== currentId ? join(dataDir, "sprints", sprintId) : join(dataDir, "sprints", "current");
  let mutantsBudget = 0;
  try { mutantsBudget = readMutantsPerStory(dataDir); } catch { mutantsBudget = 0; }
  const doneLists = doneByStory(dataDir, sprintDirOf);
  // A finding class seen PROPOSE_AT or more times: a rule proposal for the owner (never a gate).
  let proposals = [];
  try { const d = proposalDecisions(dataDir); proposals = proposeRules({ ledger: ledgerFor(dataDir, sprintDirOf), accepted: d.accepted, rejected: d.rejected, fixes: fixesOfFindings(dataDir) }); } catch { proposals = []; }
  const builderClaims = claimsByStory(dataDir, sprintId && sprintId !== currentId ? join(dataDir, "sprints", sprintId) : join(dataDir, "sprints", "current"), sprintText);
  const stories = storyIds.map((id) => {
    const f = findRecord(dataDir, ["stories", "features", "bugs"], id);
    const text = f ? readIf(f) : null;
    const sfm = text ? parseFrontmatter(text) : {};
    const reviewed = of("story_reviewed").filter((e) => (e.story || e.feature) === id).pop() ?? null;
    const dispo = of("story_review_dispositioned").filter((e) => (e.story || e.feature) === id).pop() ?? null;
    const probe = of("acceptance_probe_completed").filter((e) => (e.feature || e.story) === id).pop() ?? null;
    const lastProof = of("user_flow_probe_confirmed", "user_flow_probe_retracted").filter((e) => (e.feature || e.story) === id).pop() ?? null;
    const confirmed = lastProof && eventMatches(lastProof, "user_flow_probe_confirmed") ? lastProof : null;
    const ui = of("ui_verified").filter((e) => e.story === id);
    const scored = of("risk_scored").filter((e) => e.story === id && e.level);
    const risk = scored.map((e) => String(e.level));
    const order = ["low", "medium", "high", "critical"];
    // finding 46: the latest critical score says whether size alone set it; an older event without the field says nothing.
    const sizeAlone = [...scored].reverse().find((e) => e.level === "critical")?.size_alone === true;
    return withTicket(tix, {
      id,
      title: String(sfm.title ?? "").replace(/^"|"$/g, ""),
      status: String(sfm.status ?? ""),
      points: num(sfm.story_points),
      type: String(sfm.type ?? ""),
      scenarios: criteriaCount(text),
      ui: /^ui:\s*true\b/m.test(text ?? ""),
      design: (() => { const d = readDesign(text ?? ""); return !d ? null : d.waived && !d.hash ? "waived" : d.version ? `v${d.version}` : null; })(),
      review: reviewed ? { verdict: reviewed.verdict ?? "", spec: reviewed.spec ?? "", gaps: num(reviewed.gaps), code: reviewed.code ?? "", code_findings: num(reviewed.code_findings), design: reviewed.design ?? "", design_findings: num(reviewed.design_findings), disposition: dispo ? dispo.via : null } : null,
      user_flow: confirmed ? `confirmed by a person (${confirmed.verdict ?? "pass"})` : probe ? String(probe.verdict ?? (num(probe.exit_code) === 0 ? "PASS" : "FAIL")) : "not run",
      ui_verify: ui.length ? { runs: ui.length, failed: ui.filter((e) => /FAIL/i.test(String(e.verdict ?? e.result ?? ""))).length, side_by_side: [...ui].reverse().find((e) => e.side_by_side)?.side_by_side ?? null } : null,
      risk: risk.length ? risk.sort((a, b) => order.indexOf(b) - order.indexOf(a))[0] : null,
      risk_size_alone: risk.includes("critical") && sizeAlone,
      rounds: reviewRounds(of("story_reviewed").filter((e) => (e.story || e.feature) === id), of("fix_outside_adopted").filter((e) => e.story === id).flatMap((e) => String(e.commits ?? "").split(",").map((x) => x.trim()).filter(Boolean))),
      claims: builderClaims.get(id) ?? null,
      done_list: doneLists.get(id) ?? null,
      mutation: mutationShown(readMutation(dataDir, id, sprintDirOf), mutantsBudget, id),
    });
  });
  const delivered = stories.filter((s) => ["done", "deployed", "released"].includes(s.status));
  // Built and reviewed (4.13.2): at review time every story is still
  // `in-progress` (acceptance marks it done), so "delivered 0" was the first
  // line the owner read for a sprint that had built all five.
  const ready = stories.filter((s) => ["done", "deployed", "released"].includes(s.status) || (s.review && (s.review.verdict === "approve" || s.review.disposition)));

  // ---- steps
  const waves = parseWaves(sprintText);
  const planned = waves.flatMap((w) => w.tasks);
  const stepInfo = (id) => {
    const f = findRecord(dataDir, ["steps", "tasks", join("archive", "steps"), join("archive", "tasks")], id);
    const sfm = f ? parseFrontmatter(readIf(f) ?? "") : {};
    return { id, status: String(sfm.status ?? "unknown"), title: String(sfm.title ?? "").replace(/^"|"$/g, ""), reason: String(sfm.blocked_reason ?? sfm.attention_reason ?? sfm.needs_attention_reason ?? sfm.reason ?? "").replace(/^"|"$/g, "") };
  };
  const added = [...new Map(of("patch_step_created").map((e) => [String(e.step ?? e.task_id ?? e.task ?? ""), e])).entries()]
    .filter(([id]) => id).map(([id, e]) => ({ id, source: String(e.source ?? e.reason ?? ""), story: String(e.feature ?? e.story ?? "") }));
  const allSteps = [...new Set([...planned, ...added.map((a) => a.id)])].map(stepInfo);
  const parked = allSteps.filter((s) => ["blocked", "needs-attention"].includes(s.status));

  // ---- quality work done in execute
  const verify = of("wave_verify_findings");
  const sum = (k) => verify.reduce((n, e) => n + num(e[k] ?? e[k.toLowerCase()] ?? (e.classes && e.classes[k])), 0);
  const quality = {
    wave_spec_verify: { runs: verify.length, met: sum("MET"), partial: sum("PARTIAL"), missing: sum("MISSING"), over_built: sum("OVER-BUILT") },
    story_reviews: stories.filter((s) => s.review).length,
    spec_findings_stories: stories.filter((s) => s.review?.spec === "FINDINGS").length,
    gaps_found: stories.reduce((n, s) => n + (s.review?.gaps ?? 0), 0),
    code_findings: stories.reduce((n, s) => n + (s.review?.code_findings ?? 0), 0),
    // every round, not the last one: a story fixed and reviewed again ends on 0, and "0 findings" then hid the work
    // What is known, no more: how many times a finding was reported over the rounds of the stories reviewed more
    // than once (a finding left open is reported again), and whether a round's count could not be read.
    findings_reported: stories.reduce((n, s) => n + (s.rounds && s.rounds.count > 1 ? s.rounds.findings.reduce((a, x) => a + (x === null ? 0 : num(x)), 0) : 0), 0),
    rounds_of_those: stories.reduce((n, s) => n + (s.rounds && s.rounds.count > 1 ? s.rounds.count : 0), 0),
    rounds_not_parsed: stories.some((s) => s.rounds && s.rounds.count > 1 && s.rounds.findings.some((x) => x === null)),
    stories_many_rounds: stories.filter((s) => s.rounds && s.rounds.count > 1).length,
    patch_steps: added.length,
    dispositions: stories.reduce((m, s) => { if (s.review?.disposition) m[s.review.disposition] = (m[s.review.disposition] ?? 0) + 1; return m; }, {}),
    outside_touches: of("step_outside_touches").filter((e) => num(e.v) >= 3).map((e) => ({ step: String(e.step ?? ""), count: num(e.count), collides: String(e.collides ?? "") })),
    cross_story_code_review: of("pipeline_tick_completed").some((e) => e.pipeline === "ship-execute" && e.stage === "sprint_code_review"),
    // A test step's tests checked against its scenarios when they were written (after 4.1.1).
    test_checks: (() => { const t = of("test_check_reviewed"); return { steps: new Set(t.map((e) => String(e.step ?? ""))).size, findings: t.reduce((n, e) => n + num(e.findings), 0) }; })(),
  };

  // ---- decisions made without asking
  const decisions = of("execute_decision").map((e) => ({ stage: String(e.stage ?? ""), subject: String(e.subject ?? ""), source: String(e.source ?? ""), decision: String(e.decision ?? ""), rationale: String(e.rationale ?? "") }));
  const bySource = decisions.reduce((m, d) => { m[d.source || "unspecified"] = (m[d.source || "unspecified"] ?? 0) + 1; return m; }, {});

  // ---- effort
  const claims = of("worker_queue_claimed").filter((e) => e.pipeline === "ship-execute");
  // A sprint built in place (solo) spawns its builders without the queue: count
  // those runs too, or the review says "0 builder runs" (seen in sprint-012).
  const stepSpawns = win.filter(isStepSpawn);
  const attempts = of("dispatch_attempt");
  const at = lo === null ? { activeMs: 0, spanMs: 0 } : activeTime(win);
  const waveTimes = waves.map((w) => {
    const start = win.find((e) => eventMatches(e, "pipeline_tick_started") && e.stage === `wave_${w.wave}_dispatch`);
    const end = [...win].reverse().find((e) => eventMatches(e, "pipeline_tick_completed") && e.stage === `wave_${w.wave}_gate`);
    const ms = start && end ? Date.parse(end.ts) - Date.parse(start.ts) : null;
    return { wave: w.wave, steps: w.tasks.length, minutes: ms !== null && Number.isFinite(ms) ? Math.round(ms / 60000) : null };
  });
  const effort = {
    active_minutes: Math.round(at.activeMs / 60000),
    span_minutes: Math.round((at.spanMs ?? 0) / 60000),
    builder_dispatches: Math.max(claims.length, stepSpawns.length),
    distinct_agents: new Set([...claims.map((e) => e.worker), ...of("agent_spawned").map((e) => e.agent)].filter(Boolean)).size,
    redispatches: attempts.length,
    warm_fixes: attempts.filter((e) => e.mode === "warm").length,
    consults: of("escalation_consult_dispatched").length,
    full_suite_runs: of("verification_recorded").length,
    suite_proof: (() => { try { const r = fullSuiteFreshness(dataDir); return r.fresh ? { key: FULL_SUITE_KEY, fresh: true, recorded_at: String(r.entry.recordedAt ?? ""), command: r.via === "tiers" ? r.commands.join("`, `") : String(r.entry.command ?? ""), ...(r.via === "tiers" ? { via: "tiers", tiers: r.tiers } : {}) } : { key: FULL_SUITE_KEY, fresh: false, reason: r.reason }; } catch { return { key: FULL_SUITE_KEY, fresh: false, reason: "unevaluable" }; } })(),
    suite_reuses: of("verification_reused").length,
    // 4.0: every captured build and test run, with its time. The largest
    // single cost of a real sprint was invisible in its review.
    command_runs: (() => {
      const runs = of("command_run").map((e) => ({ name: String(e.name ?? ""), seconds: num(e.seconds), exit: num(e.exit), end: Date.parse(e.ts) }));
      const total = runs.reduce((n, r) => n + r.seconds, 0);
      // Builders run side by side, so the sum of run times is more than the
      // time on the clock. `wall_minutes` is the time during which at least
      // one run was going: the first live sprint printed "178 min, 50% of
      // active time" from the sum, which no clock ever showed.
      let wall = 0, hi = -Infinity;
      for (const r of runs.filter((x) => Number.isFinite(x.end)).map((x) => [x.end - x.seconds * 1000, x.end]).sort((a, b) => a[0] - b[0])) {
        if (r[1] <= hi) continue;
        wall += r[1] - Math.max(r[0], hi);
        hi = r[1];
      }
      return {
        count: runs.length,
        minutes: Math.round(total / 60),
        wall_minutes: Math.round(wall / 60000),
        failed: runs.filter((r) => r.exit !== 0).length,
        longest: [...runs].sort((a, b) => b.seconds - a.seconds).slice(0, 3).map((r) => ({ name: r.name, minutes: Math.round(r.seconds / 6) / 10 })),
        scoped_set: hasConfiguredCommand(dataDir, "test_commands", "scoped"),
        rerun_failed_set: hasConfiguredCommand(dataDir, "test_commands", "rerun_failed"),
      };
    })(),
    waves: waveTimes,
    interface_relays: of("interface_change_relayed").length,
    // v4.10: which model finished each step, and how many steps had to climb a rung.
    by_model: (() => {
      const last = new Map();
      for (const e of of("task_dispatch_returned")) { const id = String(e.task ?? e.task_id ?? ""); if (id && e.status === "complete") last.set(id, { model: String(e.model || "session"), attempt: Number(e.attempt) || 1 }); }
      const out = {};
      for (const { model, attempt } of last.values()) { out[model] ??= { steps: 0, climbed: 0 }; out[model].steps++; if (attempt > 1) out[model].climbed++; }
      return out;
    })(),
    // After 4.1.2: the model the platform really started each builder on, from the hook's `agent_model`
    // events: one count per start, so a step that climbed a rung shows on both models. Only the build's own
    // step builders (the name ends in a step id); the review's fixers and other commands' helpers are not
    // builders. `by_model` above is what the session wrote down about finished steps; this is what was started.
    ran_on: (() => {
      const out = {};
      for (const e of of("agent_model")) {
        const a = String(e.agent ?? "");
        if (e.skill !== "ship-execute" || !/^(builder|fix)-(?:.*-)?[PT]\d{3,}$/.test(a) || !e.model) continue;
        const m = String(e.model).replace(/\[[^\]]*\]$/, "");
        out[m] = (out[m] ?? 0) + 1;
      }
      return out;
    })(),
  };

  // ---- discovered, not done
  const ideasDir = join(dataDir, "spec", "ideas");
  let ideas = [];
  try {
    const since = lo === null ? null : new Date(lo).toISOString().slice(0, 10);
    ideas = readdirSync(ideasDir).filter((n) => n.endsWith(".md")).map((n) => {
      const ifm = parseFrontmatter(readIf(join(ideasDir, n)) ?? "");
      const q = (v) => String(v ?? "").replace(/^"|"$/g, "");
      return withTicket(tix, { id: String(ifm.id ?? n.split("-").slice(0, 2).join("-")), title: q(ifm.title), status: String(ifm.status ?? ""), created: String(ifm.created ?? ifm.captured ?? ""), kind: q(ifm.kind), severity: q(ifm.severity), fixed_by: q(ifm.fixed_by), reason: q(ifm.triage_reason) });
    }).filter((i) => since && i.created >= since && !["promoted", "graduated", "rejected", "landed"].includes(i.status));
  } catch { ideas = []; }
  const pendingHuman = stories.filter((s) => /PENDING_HUMAN/.test(s.user_flow)).map((s) => s.id);

  // ---- code delta
  let code = null;
  if (base && head) {
    const root = cwd ?? (() => { try { return getProjectRoot(); } catch { return process.cwd(); } })();
    const numstat = git(["diff", "--numstat", `${base}..${head}`], root);
    if (numstat !== null) {
      let files = 0, added2 = 0, deleted = 0, testFiles = 0, testAdded = 0;
      for (const line of numstat.split("\n")) {
        if (!line.trim()) continue;
        const [a, d, ...rest] = line.split("\t");
        const f = rest.join("\t");
        files++; added2 += num(a); deleted += num(d);
        if (TEST_RE.test(f)) { testFiles++; testAdded += num(a); }
      }
      code = { base, head, commits: num(git(["rev-list", "--count", `${base}..${head}`], root)), files, added: added2, deleted, test_files: testFiles, test_lines_added: testAdded };
    }
  }

  // ---- debt the sprint took on knowingly (4.1)
  // Shortcuts are read from git on the lines added since the sprint's start,
  // inside the data folder's own project folder (a project in a subfolder of a
  // repository does not list its siblings'), never the working directory.
  // A new shortcut is listed for the owner; it is not a finding to triage.
  const shortcuts = (() => {
    const baseSha = String(fm.base_sha ?? "").replace(/^["']|["']$/g, "").trim();
    if (!SHA_RE.test(baseSha)) return { counted: false, reason: "the sprint has no recorded start", rows: [] };
    let r;
    try { r = findShortcuts(cwd ?? projectFolder(dataDir), { base: baseSha, head: head ?? "HEAD" }); } catch (err) { r = { rows: [], error: String(err?.message ?? err).slice(0, 120) }; }
    return r.error ? { counted: false, reason: r.error, rows: [] } : { counted: true, base: baseSha, rows: r.rows };
  })();
  // What each builder said it did not check, from its last return. A step that
  // said nothing (or "none") is counted, not listed: forty "none" lines would
  // bury the three that matter.
  // The builder agents write "none"; nothing, n/a and a bare dash mean the same.
  const NAMED_NOTHING = /^(?:none|nothing|n\/?a|-)\.?$/i;
  const notChecked = (() => {
    const last = new Map();
    for (const e of of("task_return_recorded")) { const id = String(e.task ?? e.task_id ?? ""); if (id) last.set(id, e); }
    const steps = [];
    let silent = 0;
    for (const [id, e] of last) {
      const t = String(e.not_checked ?? "").trim();
      if (t && !NAMED_NOTHING.test(t)) steps.push({ step: id, text: t }); else silent++;
    }
    return { steps, silent };
  })();

  // ---- trend
  let velocity = null;
  try {
    const m = JSON.parse(readFileSync(join(dataDir, "memory", "metrics.json"), "utf8"));
    const recs = Array.isArray(m?.velocity?.recent) ? m.velocity.recent : Array.isArray(m?.sprints) ? m.sprints : null;
    if (recs) velocity = recs.slice(-5).map((r) => ({ sprint: r.sprint ?? r.id ?? "", points: num(r.velocity ?? r.points) }));
  } catch { velocity = null; }

  return {
    rule_proposals: proposals,
    sprint: { id: sprintId, goal: String(fm.goal ?? "").replace(/^"|"$/g, ""), status: String(fm.status ?? ""), capacity: String(fm.capacity ?? ""), mode: String(fm.execution_mode ?? ""), started: lo === null ? null : new Date(lo).toISOString(), ended: hi === null ? null : new Date(hi).toISOString() },
    outcome: { stories_planned: stories.length, stories_delivered: delivered.length, stories_ready: ready.length, points_ready: ready.reduce((n, s) => n + s.points, 0), points_planned: stories.reduce((n, s) => n + s.points, 0), points_delivered: delivered.reduce((n, s) => n + s.points, 0), steps_planned: planned.length, steps_added: added.length, steps_parked: parked.length, steps_done: allSteps.filter((x) => x.status === "done").length, steps_total: allSteps.length },
    stories, steps_added: added, steps_parked: parked, quality, decisions, decisions_by_source: bySource, effort,
    // fixE N12: findings closed with no change are shown beside the stories, not only among the decisions.
    no_change: of("story_review_dispositioned").filter((e) => e.via === "no_change" && e.finding).map((e) => ({ story: String(e.story ?? e.feature ?? ""), finding: String(e.finding), reason: String(e.reason ?? "") })),
    // rev-E F1: findings an adoption closed (fix work done outside the steps), with the owner's words when they were the reason.
    adopted: of("fix_outside_adopted").filter((e) => String(e.findings ?? "").trim()).map((e) => ({ story: String(e.story ?? ""), step: String(e.step ?? ""), commits: String(e.commits ?? ""), findings: String(e.findings), answer: String(e.answer ?? "") })),
    quality_gates: readQualityGates(dataDir, sprintId === currentId ? "current" : sprintId),
    not_done: { stories: stories.filter((s) => !["done", "deployed", "released"].includes(s.status)).map((s) => withTicket(tix, { id: s.id, status: s.status, title: s.title })), parked_steps: parked, ideas_captured: ideas, pending_human_probes: pendingHuman },
    criteria_found: criteriaFound(dataDir, sprintDirOf),
    choices_found: choicesFound(dataDir, sprintDirOf),
    code, velocity, shortcuts, not_checked: notChecked,
    counts: sprintId === currentId ? sprintCounts(dataDir) : null,
  };
}

/** The fix budget past its plan, commits that name no step, and the plan's numbers: CLI facts, each "" when absent or unreadable. */
function sprintCounts(dataDir) {
  let budget = "", outside = "", numbers = null;
  try { const b = patchBudget(dataDir); if (b && b.cap !== Infinity && b.used > b.cap) budget = budgetLine(b); } catch { budget = ""; }
  try { const u = unledgeredCommits(dataDir); if (u?.warn) outside = u.line; } catch { outside = ""; }
  try { const n = planNumbers(dataDir); if (n && !n.error) numbers = `${n.waves} waves, ${n.steps.total} steps (${n.steps.planned} planned + ${n.steps.fix} fix), ${n.points.total} points`; } catch { numbers = null; }
  return { budget, outside, numbers };
}

/**
 * A story's criteria: the `@AC-<n>` ids on tag lines (a line that starts with `@`), each once. A tag named in
 * a table or in a note ("replaces @AC-9 of S003") is a mention, not a criterion. A story that tags its
 * criteria some other way (no tag line at all) is counted by its distinct ids, as before.
 */
export function criteriaCount(text) {
  if (!text) return 0;
  const onTagLines = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim().startsWith("@")) continue;
    for (const m of line.matchAll(/@AC-(\d+)\b/g)) onTagLines.add(m[1]);
  }
  return onTagLines.size || new Set(String(text).match(/@AC-\d+/g) || []).size;
}

/** The counts on the line are each story's last round; when a story was reviewed more than once the line says so, with how often findings were reported over those rounds. "" for an older pack. */
const lastRoundNote = (q) => (q.stories_many_rounds > 0 ? ` (each story's last round; over the ${q.rounds_of_those} rounds of the ${q.stories_many_rounds} stor${q.stories_many_rounds === 1 ? "y" : "ies"} reviewed more than once, findings were reported ${q.findings_reported} time${q.findings_reported === 1 ? "" : "s"}${q.rounds_not_parsed ? ", and a round's findings could not be read" : ""})` : "");
const proofLine = (e) => !e.suite_proof ? "not evaluated" : e.suite_proof.fresh
  ? `fresh for this tree${e.suite_proof.command ? `: \`${e.suite_proof.command}\`` : ""}${e.suite_proof.via === "tiers" ? ` (every configured test tier passed on this code: ${e.suite_proof.tiers.join(", ")})` : ""}, recorded ${e.suite_proof.recorded_at} — reuse it, do not re-run`
  : `stale (${e.suite_proof.reason}) — re-run and record under ${e.suite_proof.key}`;

export function renderReviewPack(p) {
  const tix = ticketMap(p);
  const L = [];
  const row = (...c) => L.push(`| ${c.join(" | ")} |`);
  L.push(`# Sprint review facts — ${p.sprint.id}`, "", `Goal: ${p.sprint.goal || "(none recorded)"}`, "");
  L.push("## Outcome", "");
  row("Measure", "Planned", "Built and reviewed", "Accepted (done)"); row("---", "---", "---", "---");
  row("Stories", p.outcome.stories_planned, p.outcome.stories_ready, p.outcome.stories_delivered);
  row("Points", p.outcome.points_planned, p.outcome.points_ready, p.outcome.points_delivered);
  row("Steps", p.outcome.steps_planned, "", `${p.outcome.steps_done} of ${p.outcome.steps_total} done (${p.outcome.steps_added} added in sprint, ${p.outcome.steps_parked} parked)`);
  L.push("", "## Stories and their evidence", "");
  row("Story", "Pts", "Status", "Scenarios", "Spec", "Gaps", "Code review", "User flow", "Design / UI verify", "Risk"); row("---", "---", "---", "---", "---", "---", "---", "---", "---", "---");
  for (const s of p.stories) row(`${showId(tix, s.id)} ${s.title}`.trim().slice(0, 60), s.points, s.status, s.scenarios, s.review?.spec || "—", s.review ? s.review.gaps : "—", s.review?.code ? `${s.review.code}${s.review.code_findings ? ` (${s.review.code_findings})` : ""}` : "—", s.user_flow, `${s.design ?? (s.ui ? "none" : "n/a")}${s.review?.design ? ` · ${s.review.design === "MATCHES" ? "matches the design" : s.review.design === "DIFFERS" ? `differs from the design${s.review.design_findings ? ` (${s.review.design_findings})` : ""}` : "NOT compared with the design"}` : s.ui_verify ? ` · ${s.ui_verify.runs - s.ui_verify.failed}/${s.ui_verify.runs} verify` : ""}`, s.risk ? `${s.risk}${s.risk_size_alone ? " (critical from size alone)" : ""}` : "—");
  L.push(...noChangeLines(p, tix));
  L.push(...adoptedLines(p, tix));
  const looks = p.stories.filter((x) => x.ui_verify?.side_by_side);
  if (looks.length) {
    L.push("", "Design beside delivered (open each image: design left, delivered right):", "");
    for (const x of looks) L.push(`- ${showId(tix, x.id)}: ${x.ui_verify.side_by_side}`);
  }
  L.push("", "## Quality work done during the sprint", "");
  const q = p.quality;
  L.push(`- Wave spec verification: ${q.wave_spec_verify.runs} runs — ${q.wave_spec_verify.met} met, ${q.wave_spec_verify.partial} partial, ${q.wave_spec_verify.missing} missing, ${q.wave_spec_verify.over_built} over-built`);
  L.push(`- Story reviews: ${q.story_reviews} — ${q.spec_findings_stories} with spec findings, ${q.gaps_found} gaps, ${q.code_findings} code-review findings${lastRoundNote(q)}`);
  L.push(`- Fixed in the sprint: ${q.patch_steps} patch step(s)${Object.keys(q.dispositions).length ? `; dispositions: ${Object.entries(q.dispositions).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}`);
  L.push(`- Cross-story code review: ${q.cross_story_code_review ? "ran" : p.stories.length <= 1 ? "not needed (one story)" : "not run"}`);
  if (q.test_checks?.steps) L.push(`- Test checks when tests were written: ${q.test_checks.steps} step${q.test_checks.steps === 1 ? "" : "s"}, ${q.test_checks.findings} finding${q.test_checks.findings === 1 ? "" : "s"} sent back to the builder`);
  const rl = roundLines(p, tix);
  if (rl.length) L.push("- Review rounds per story (missed earlier: a later round found it in a file an earlier round read, on a line no fix touched; caused by a fix: on a line the fix diff changed):", ...rl.map((x) => `  ${x}`));
  const cl = claimLines(p, tix);
  if (cl.length) L.push("- What the builders said per story (rules stated, items left open, review findings on a rule a builder ticked ok):", ...cl.map((x) => `  ${x}`));
  const dl = doneLines(p, tix);
  if (dl.length) L.push("- Done list per story (rules the CLI checked on the story's own files; by eye: left to the reviewer):", ...dl.map((x) => `  ${x}`));
  const ml = mutationLines(p, tix);
  if (ml.length) L.push("- Mutation per story (line mutants on the story's own changed lines, run with its own tests; a survivor is a defect in the tests):", ...ml.map((x) => `  ${x}`));
  if (p.counts?.budget) L.push(`- Over the fix budget: ${p.counts.budget}`);
  if (p.counts?.outside) L.push(`- ${p.counts.outside} (\`shipyard-data sprint fix-step outside\` lists them)`);
  if (q.outside_touches?.length) L.push(`- Steps that changed files their plan did not list: ${q.outside_touches.map((o) => `${o.step} (${o.count})`).join(", ")}${q.outside_touches.some((o) => o.collides) ? `; a file another step of the same wave declared: ${q.outside_touches.filter((o) => o.collides).map((o) => o.collides).join("; ")}` : ""}`);
  const pl = proposalLines(p);
  if (pl.length) L.push("", "## What to change next", "", ...pl);
  L.push("", "## Decisions made without asking", "");
  if (!p.decisions.length) L.push("None recorded.");
  else { row("Stage", "Subject", "Source", "Decision", "Why"); row("---", "---", "---", "---", "---"); for (const d of p.decisions) row(d.stage, d.subject, d.source, d.decision, d.rationale); L.push("", `By source: ${Object.entries(p.decisions_by_source).map(([k, v]) => `${k} ${v}`).join(", ")}`); }
  L.push("", "## Effort", "");
  const e = p.effort;
  L.push(`- Active time ${e.active_minutes} min over a ${e.span_minutes} min span`);
  L.push(`- ${e.builder_dispatches} builder dispatches by ${e.distinct_agents} agents; ${e.redispatches} retries (${e.warm_fixes} warm); ${e.consults} think-tier consults; ${e.interface_relays} interface relays`);
  const bm = Object.entries(e.by_model ?? {});
  if (bm.length) L.push(`- Steps finished by model: ${bm.map(([m, v]) => `${m} ${v.steps}${v.climbed ? ` (${v.climbed} after climbing a rung)` : ""}`).join(", ")}`);
  if (Object.keys(e.ran_on ?? {}).length) L.push(`- Builder starts by the model that ran: ${ranOnLine(e)} (each start counted, finished or not)`);
  L.push(`- Full verification runs: ${e.full_suite_runs} recorded, ${e.suite_reuses} reused`);
  if (commandRunsLine(e)) L.push(`- Build and test runs: ${commandRunsLine(e)}`);
  L.push(`- Full suite proof: ${proofLine(e)}`);
  if (e.waves.length) L.push(`- Waves: ${e.waves.map((w) => `W${w.wave} ${w.steps} steps${w.minutes !== null ? ` ${w.minutes} min` : ""}`).join(" · ")}`);
  if (p.code) L.push(`- Code: ${p.code.commits} commits, ${p.code.files} files, +${p.code.added}/−${p.code.deleted}; tests: ${p.code.test_files} files, +${p.code.test_lines_added} lines`);
  if (p.velocity?.length) L.push(`- Velocity trend: ${p.velocity.map((v) => `${v.sprint} ${v.points}`).join(" → ")}`);
  L.push("", "## Not done, and found but not done", "");
  const nd = p.not_done;
  if (!nd.stories.length && !nd.parked_steps.length && !nd.ideas_captured.length && !nd.pending_human_probes.length) L.push("Nothing outstanding.");
  for (const s of nd.stories) L.push(`- Story ${showId(tix, s.id)} is ${s.status}: ${s.title}`);
  for (const s of nd.parked_steps) L.push(`- Step ${s.id} parked (${s.status})${s.reason ? `: ${s.reason}` : ""} — ${s.title}`);
  for (const i of nd.ideas_captured) {
    const decision = !i.kind ? "not triaged" : i.kind === "defect" ? (i.fixed_by ? `defect, ${i.severity} — fixed in the sprint by ${i.fixed_by}` : `defect, ${i.severity} — left for the backlog${i.reason ? `: ${i.reason}` : ""}`) : `${i.kind}${i.reason ? ` — ${i.reason}` : ""}`;
    L.push(`- Found, captured as ${showId(tix, i.id)}: ${i.title} (${decision})`);
  }
  for (const id of nd.pending_human_probes) L.push(`- ${showId(tix, id)}: waiting for a person to confirm the user flow`);
  return L.join("\n") + "\n";
}

/** The twelve sections of the sprint review, in the order they are shown. */
export const REVIEW_SECTIONS = Object.freeze([
  "Goal and outcome", "What you can do now", "Evidence, before and after", "Quality work during the sprint",
  "Decisions made without asking", "Numbers", "Not done", "Found but not done",
  "Not verified, risks and debt", "What went well, what did not", "What to improve: proposed actions", "Next",
]);
const FILL = (what) => `<!-- FILL: ${what} -->`;
/** The basis of a number in section 6, one word each. */
const BASIS = Object.freeze({ measured: "measured", estimated: "estimated", reported: "reported" });
const BASIS_LEGEND = "Basis: measured = Shipyard counted it from its own records (stage ticks, captured runs, the proof ledger, git); estimated = worked out from an assumption (story points are a guess); reported = a session or an agent said it (an event a skill emitted, a builder's return).";
// A sprint with many shortcuts still fits on a screen; the rest are one command away.
const SHORTCUTS_SHOWN = 50;
// A limit is code-comment text: a "<!--" in it would open an HTML comment and
// hide the rest of section 9 when the review is rendered.
const noHtml = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
const SHORTCUT_RULE = 'A shortcut is a comment at the start of a line or after code and a space: `shortcut: <the limit>, <when to revisit>`; the limit ends at the first ", " followed by a word.';
/** "claude-haiku-5-5 12, claude-sonnet-5-6 4": most builders first. */
const ranOnLine = (e) => Object.entries(e.ran_on ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([m, n]) => `${m} ${n}`).join(", ");
/** "Build and test runs: 9 runs, 44 min (31% of active time), 3 red; longest ...". Empty when nothing was captured. */
function commandRunsLine(e) {
  const c = e.command_runs;
  if (!c || !c.count) return "";
  const wall = c.wall_minutes ?? c.minutes;
  const share = e.active_minutes > 0 ? ` (${Math.round((wall / e.active_minutes) * 100)}% of active time)` : "";
  const longest = c.longest.length ? `; longest: ${c.longest.map((r) => `${r.name} ${r.minutes} min`).join(", ")}` : "";
  const hint = !c.scoped_set && e.active_minutes > 0 && wall / e.active_minutes >= 0.2
    ? ". No affected-tests command is set (`test_commands.scoped`), so every wave ran the whole suite"
    : "";
  const sum = c.minutes > wall ? `; ${c.minutes} run-minutes in all, because builders run side by side` : "";
  return `${c.count} runs, a run was going for ${wall} min${share}${sum}, ${c.failed} red${longest}${hint}`;
}

const settled = (s) => s.review && (s.review.verdict === "approve" || s.review.disposition);

/**
 * The sprint review as ONE document (v4.12): every fact the CLI knows is
 * already in it, and each part only a reviewer can write is a FILL marker.
 * The first real review printed a good status report and left the
 * retrospective half (what went badly, the actions, what is next) in a file
 * nobody saw, because the screen text was written freehand. Now the review on
 * screen is this file, and `review-pack check` refuses one with a section
 * missing or a marker left.
 */
export function renderReviewDocument(p) {
  const tix = ticketMap(p);
  const L = [];
  const row = (...c) => L.push(`| ${c.map((x) => String(x ?? "").replace(/\|/g, "/").replace(/\n/g, " ")).join(" | ")} |`);
  const h = (n) => L.push("", `## ${n}. ${REVIEW_SECTIONS[n - 1]}`, "");
  const e = p.effort, q = p.quality, nd = p.not_done;
  const ready = p.stories.filter((s) => settled(s) || ["done", "deployed", "released"].includes(s.status));
  const pts = ready.reduce((n, s) => n + s.points, 0);
  const hours = e.active_minutes / 60;
  L.push(`# Sprint review — ${p.sprint.id}`);

  h(1);
  L.push(`Goal: ${p.sprint.goal || "(none recorded)"}`, "", FILL("one line: goal met / partly met / not met, and why"), "");
  row("Measure", "Planned", "Built and reviewed"); row("---", "---", "---");
  row("Stories", p.outcome.stories_planned, ready.length);
  row("Points", p.outcome.points_planned, pts);
  row("Steps", p.outcome.steps_planned, `${p.outcome.steps_done} of ${p.outcome.steps_total} done (${p.outcome.steps_added} added as fixes, ${p.outcome.steps_parked} parked)`);
  // Said once, as a fact: two reviews in a row reported "stories still
  // in-progress after their reviews settled" as a Shipyard bug.
  if (ready.some((s) => s.status === "in-progress")) L.push("", "A built and reviewed story stays `in-progress` until you accept the sprint; accepting marks it done. That is how it works, not a finding.");

  h(2);
  L.push(FILL("per story, one line a user would recognise, and how to see it yourself (a command, a scenario, device steps)"));

  h(3);
  row("Story", "Pts", "Scenarios", "Spec review", "Gaps", "Code review", "User flow", "Design"); row("---", "---", "---", "---", "---", "---", "---", "---");
  for (const s of p.stories) row(`${showId(tix, s.id)} ${s.title}`.trim().slice(0, 60), s.points, s.scenarios, s.review?.spec || "—", s.review ? s.review.gaps : "—", s.review?.code ? `${s.review.code}${s.review.code_findings ? ` (${s.review.code_findings})` : ""}` : "—", s.user_flow, !s.ui ? "n/a" : s.review?.design === "MATCHES" ? "matches" : s.review?.design === "DIFFERS" ? "DIFFERS" : s.review?.design === "UNVERIFIED" ? "not compared" : s.design ?? "none");
  L.push(...noChangeLines(p, tix));
  L.push(...adoptedLines(p, tix));
  const looks = p.stories.filter((x) => x.ui_verify?.side_by_side);
  if (looks.length) { L.push("", "Design beside delivered (design left, delivered right):"); for (const x of looks) L.push(`- ${showId(tix, x.id)}: ${x.ui_verify.side_by_side}`); }
  L.push("", FILL("before and after for each story: the frame or output before the sprint beside the one now, with paths; for a fix, the failing case before and the passing case now"));
  if ((p.quality_gates ?? []).length) {
    L.push("", "Quality gates planned for this sprint:", "");
    row("#", "Gate", "Checked by", "How"); row("---", "---", "---", "---");
    for (const g of p.quality_gates) row(g.n, g.gate.slice(0, 110), g.type === "manual" ? "a person" : "a command", (g.command || "—").replace(/\|/g, "/").slice(0, 80));
    L.push("", FILL("for each quality gate above: pass or fail, with its proof (a fresh `shipyard-data verify list` entry for the same command, the story's recorded user-flow check, or the command run now and recorded). A gate a person checks is listed in section 9 and asked in the one sitting"));
  }

  h(4);
  L.push(`- Wave spec checks: ${q.wave_spec_verify.runs} runs — ${q.wave_spec_verify.met} met, ${q.wave_spec_verify.partial} partial, ${q.wave_spec_verify.missing} missing, ${q.wave_spec_verify.over_built} over-built`);
  L.push(`- Story reviews: ${q.story_reviews} — ${q.gaps_found} gaps, ${q.code_findings} code-review findings${lastRoundNote(q)}`);
  L.push(`- Fixed inside the sprint: ${q.patch_steps} fix step(s)${Object.keys(q.dispositions).length ? ` (${Object.entries(q.dispositions).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}`);
  L.push(`- Cross-story code review: ${q.cross_story_code_review ? "ran" : p.stories.length <= 1 ? "not needed (one story)" : "not run"}`);
  if (q.test_checks?.steps) L.push(`- Test checks when tests were written: ${q.test_checks.steps} step${q.test_checks.steps === 1 ? "" : "s"}, ${q.test_checks.findings} finding${q.test_checks.findings === 1 ? "" : "s"} sent back to the builder`);
  const rl = roundLines(p, tix);
  if (rl.length) L.push("- Review rounds per story (missed earlier: a later round found it in a file an earlier round read, on a line no fix touched; caused by a fix: on a line the fix diff changed):", ...rl.map((x) => `  ${x}`));
  const cl = claimLines(p, tix);
  if (cl.length) L.push("- What the builders said per story (rules stated, items left open, review findings on a rule a builder ticked ok):", ...cl.map((x) => `  ${x}`));
  const dl = doneLines(p, tix);
  if (dl.length) L.push("- Done list per story (rules the CLI checked on the story's own files; by eye: left to the reviewer):", ...dl.map((x) => `  ${x}`));
  const ml = mutationLines(p, tix);
  if (ml.length) L.push("- Mutation per story (line mutants on the story's own changed lines, run with its own tests; a survivor is a defect in the tests):", ...ml.map((x) => `  ${x}`));
  if (p.counts?.budget) L.push(`- Over the fix budget: ${p.counts.budget}`);
  if (p.counts?.outside) L.push(`- ${p.counts.outside} (\`shipyard-data sprint fix-step outside\` lists them)`);
  if (q.outside_touches?.length) L.push(`- Steps that changed files their plan did not list: ${q.outside_touches.map((o) => `${o.step} (${o.count})`).join(", ")}${q.outside_touches.some((o) => o.collides) ? `; a file another step of the same wave declared: ${q.outside_touches.filter((o) => o.collides).map((o) => o.collides).join("; ")}` : ""}`);

  h(5);
  if (!p.decisions.length) L.push("None recorded.");
  else {
    L.push(`${p.decisions.length} decision(s): ${Object.entries(p.decisions_by_source).map(([k, v]) => `${v} by ${k}`).join(", ")}.`, "");
    row("Subject", "Basis", "Decision", "Why"); row("---", "---", "---", "---");
    const cut = (t, n = 150) => (String(t ?? "").length > n ? `${String(t).slice(0, n - 1)}…` : String(t ?? ""));
    for (const d of p.decisions) row(d.subject || d.stage, d.source, cut(d.decision), cut(d.rationale));
    L.push("", "Full text of each: `execute_decision` events in the sprint's event log.", "", FILL("which of these are easy to reverse, and which the owner should look at first"));
  }

  h(6);
  // Every number says where it came from (4.1), decided by who wrote the
  // record: the CLI's own ticks, runs, ledger and git are measured; a number
  // worked out from an assumption (story points are a guess) is estimated; an
  // event a skill emits or a builder's return is reported. A row mixing two
  // writers is split so each number has one basis.
  row("Measure", "Value", "Basis"); row("---", "---", "---");
  row("Active time", `${e.active_minutes} min (over a ${e.span_minutes} min span)`, BASIS.measured);
  row("Points per hour", hours > 0 ? `${(pts / hours).toFixed(2)} (${pts} pts in ${hours.toFixed(1)} h)` : "n/a", BASIS.estimated);
  // A sum of story points is still a sum of guesses: same basis as points per hour.
  if (p.velocity?.length) row("Points per sprint, recent", p.velocity.map((v) => `${v.sprint} ${v.points}`).join(" → "), BASIS.estimated);
  if (p.counts?.numbers) row("Plan", p.counts.numbers, BASIS.measured);
  row("Builder runs", e.builder_dispatches, BASIS.measured);
  row("Retries", `${e.redispatches} (${e.warm_fixes} warm fixes)`, BASIS.reported);
  const bm = Object.entries(e.by_model ?? {});
  row("Steps finished by model", bm.length ? bm.map(([m, v]) => `${m} ${v.steps}${v.climbed ? ` (${v.climbed} after a failed first try)` : ""}`).join(", ") : "not recorded", BASIS.reported);
  if (Object.keys(e.ran_on ?? {}).length) row("Builder starts by the model that ran", `${ranOnLine(e)} (each start counted, finished or not)`, BASIS.measured);
  row("Think-tier consults", e.consults, BASIS.reported);
  row("Full test runs", `${e.full_suite_runs} recorded, ${e.suite_reuses} reused`, BASIS.measured);
  if (commandRunsLine(e)) row("Build and test runs", commandRunsLine(e), BASIS.measured);
  row("Full suite proof", proofLine(e), BASIS.measured);
  if (e.waves.length) row("Waves", e.waves.map((w) => `W${w.wave}: ${w.steps} steps${w.minutes !== null ? `, ${w.minutes} min` : ""}`).join(" · "), BASIS.measured);
  if (p.code) row("Code", `${p.code.commits} commits, ${p.code.files} files, +${p.code.added}/−${p.code.deleted}; tests ${p.code.test_files} files, +${p.code.test_lines_added} lines`, BASIS.measured);
  L.push("", BASIS_LEGEND);

  h(7);
  const undone = nd.stories.filter((s) => !ready.some((r) => r.id === s.id));
  if (!undone.length && !nd.parked_steps.length && !nd.pending_human_probes.length) L.push("Every planned story is built and reviewed; no step is parked.");
  for (const s of undone) L.push(`- Story ${showId(tix, s.id)} is ${s.status}: ${s.title}`);
  for (const s of nd.parked_steps) L.push(`- Step ${s.id} parked${s.reason ? `: ${s.reason}` : ""} — ${s.title}`);
  for (const id of nd.pending_human_probes) L.push(`- ${showId(tix, id)}: waiting for a person to confirm the user flow`);
  if (undone.length || nd.parked_steps.length) L.push("", FILL("for each item above: why, and where it goes next"));

  h(8);
  if (!nd.ideas_captured.length) L.push("No idea was captured during the sprint.");
  const cf = p.criteria_found ?? [];
  if (cf.length) {
    L.push("", `Cases a reviewer marked as one more case to prove, with no defect in the code (${cf.length}). No fix step was made: each is a criterion the story does not have, to add or drop when the story is next discussed:`, "");
    for (const c of cf) L.push(`- ${showId(tix, c.story)} ${c.id}: ${noHtml(c.summary)}${c.file ? ` (\`${c.file}${c.line ? `:${c.line}` : ""}\`)` : ""}`);
  }
  const ch = p.choices_found ?? [];
  if (ch.length) {
    const prov = ch.filter((c) => c.decided?.provisional), open = ch.filter((c) => !c.decided);
    L.push("", `Cases the stories did not decide, found by a review (${ch.length}). A decided one is written into its story's Decision Log${prov.length ? `; ${prov.length} ${prov.length === 1 ? "is" : "are"} yours to change (kept as built, because no decider was sure)` : ""}${open.length ? `; ${open.length} ${open.length === 1 ? "is" : "are"} not decided` : ""}:`, "");
    for (const c of ch) L.push(`- ${showId(tix, c.story)} ${c.id}: ${noHtml(c.summary)} — ${!c.decided ? "NOT DECIDED" : `${c.decided.provisional ? "kept as built, yours to change" : c.decided.source === "owner" ? "you decided" : `decided by the build (${c.decided.source === "story" ? "the story's own line" : c.decided.source})`}${c.decided.change ? ", code changed to follow it" : c.decided.differs ? ", NOT BUILT: the code does not do this yet (new work)" : ""}: ${noHtml(c.decided.text)}`}`);
  }
  for (const i of nd.ideas_captured) {
    const decision = !i.kind ? "not triaged" : i.kind === "defect" ? (i.fixed_by ? `defect, ${i.severity}: fixed in the sprint by ${i.fixed_by}` : `defect, ${i.severity}: left for the backlog${i.reason ? ` because ${i.reason}` : ""}`) : `${i.kind}${i.reason ? `: ${i.reason}` : ""}`;
    L.push(`- ${showId(tix, i.id)} ${i.title} — ${decision}`);
  }

  h(9);
  // finding 46: a level set by size alone is said, never lowered.
  for (const s of p.stories.filter((x) => x.risk_size_alone)) L.push(`- Risk: ${showId(tix, s.id)} is critical from size alone: no other signal (no sensitive path, no named harm) set the level.`, "");
  L.push(`Shortcuts added in this sprint. ${SHORTCUT_RULE} Listed for you, not triaged as findings; a security or bug finding on the same line is still triaged:`, "");
  const sc = p.shortcuts ?? { counted: false, reason: "not read", rows: [] };
  if (!sc.counted) L.push(`- not counted: ${sc.reason}`);
  else if (!sc.rows.length) L.push("- none added");
  else {
    for (const r of sc.rows.slice(0, SHORTCUTS_SHOWN)) L.push(`- \`${r.file}:${r.line}\` ${noHtml(r.limit)}; ${r.when ? `revisit: ${noHtml(r.when)}` : "no revisit point written (no-trigger)"}`);
    if (sc.rows.length > SHORTCUTS_SHOWN) L.push(`- and ${sc.rows.length - SHORTCUTS_SHOWN} more: \`shipyard-data shortcuts --base ${sc.base}\``);
  }
  const nc = p.not_checked ?? { steps: [], silent: 0 };
  L.push("", "What the builders said they did not check:", "");
  if (!nc.steps.length && !nc.silent) L.push("- no builder return is recorded for this sprint");
  for (const x of nc.steps) L.push(`- ${x.step}: ${x.text}`);
  if (nc.silent) L.push(`- ${nc.silent} ${nc.steps.length ? "other " : ""}step(s) named nothing they left unchecked`);
  L.push("", FILL("what was not checked on real hardware or by a person, assumptions still open, known limits shipped, what the next sprint inherits"));
  h(10); L.push(FILL("two short lists from the data above: went well / did not. Name tooling (Shipyard) problems separately from project problems"));
  h(11); { const pl = proposalLines(p); if (pl.length) L.push(...pl, ""); } L.push(FILL("each action with an owner (project, plugin, owner), where it lands (idea, config, rule, plugin issue) and the evidence behind it"));
  h(12); L.push(FILL("the recommended next sprint goal with the top backlog items, release readiness, and the decisions only the owner can make"));
  return L.join("\n") + "\n";
}

/** What is missing from a written review: [] when it can be shown. */
export function checkReviewDocument(text) {
  const problems = [];
  for (let n = 1; n <= REVIEW_SECTIONS.length; n++) {
    const m = text.match(new RegExp(`^## ${n}\\. .*$`, "m"));
    if (!m) { problems.push(`section ${n} (${REVIEW_SECTIONS[n - 1]}) is missing`); continue; }
    const after = text.slice(m.index + m[0].length);
    const next = after.search(/^## \d+\. /m);
    const body = (next === -1 ? after : after.slice(0, next)).trim();
    if (!body) problems.push(`section ${n} (${REVIEW_SECTIONS[n - 1]}) is empty`);
    else if (/<!-- FILL:/.test(body)) problems.push(`section ${n} (${REVIEW_SECTIONS[n - 1]}) still has a FILL marker: ${(body.match(/<!-- FILL: ([^>]*?) -->/) || [])[1] ?? ""}`);
  }
  return problems;
}

function packPath(dataDir) { return join(dataDir, "sprints", "current", "REVIEW-PACK.md"); }

export function main(dataDir, args = []) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") o.json = true;
    else if (a === "check" || a === "--write" || a === "--force") o[a.replace(/^--/, "")] = true;
    else if (["--sprint", "--base", "--head"].includes(a)) { o[a.slice(2)] = args[++i]; if (o[a.slice(2)] === undefined) { process.stderr.write(`shipyard-data review-pack: ${a} needs a value\n`); process.exit(2); } }
    else { process.stderr.write(`shipyard-data review-pack: unknown argument "${a}"\n  Usage: review-pack [--sprint <id>] [--base <sha> --head <sha>] [--json]\n         review-pack --write [--base <sha> --head <sha>] [--force]   (writes sprints/current/REVIEW-PACK.md: the facts filled in, FILL markers for the rest)\n         review-pack check                                          (exit 3 while a section is missing or a FILL marker remains)\n`); process.exit(2); }
  }
  if (o.check) {
    const text = readIf(packPath(dataDir));
    if (text === null) { process.stderr.write(`shipyard-data review-pack: no ${packPath(dataDir)} — run \`shipyard-data review-pack --write\` first\n`); process.exit(3); }
    const problems = checkReviewDocument(text);
    if (problems.length) { process.stderr.write(`shipyard-data review-pack: the review is not ready to show (${problems.length}):\n${problems.map((x) => `  - ${x}`).join("\n")}\n`); process.exit(3); }
    process.stdout.write(`review-pack: all ${REVIEW_SECTIONS.length} sections are written — show ${packPath(dataDir)} as the review, whole and in order\n`);
    return;
  }
  const pack = buildReviewPack(dataDir, o);
  if (pack.error) { process.stderr.write(`shipyard-data review-pack: ${pack.error}\n`); process.exit(3); }
  if (o.write) {
    const path = packPath(dataDir);
    const existing = readIf(path);
    if (existing !== null && !o.force && !/<!-- FILL:/.test(existing) && checkReviewDocument(existing).length === 0) { process.stderr.write(`shipyard-data review-pack: ${path} is already complete — pass --force to start it again\n`); process.exit(3); }
    atomicWrite(path, renderReviewDocument(pack));
    process.stdout.write(`${path}\nreview-pack: facts written; fill each <!-- FILL: ... --> marker, then \`shipyard-data review-pack check\`\n`);
    return;
  }
  process.stdout.write(o.json ? JSON.stringify(pack) + "\n" : renderReviewPack(pack));
}
