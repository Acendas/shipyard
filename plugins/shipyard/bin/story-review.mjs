/**
 * `shipyard-data story-review <record|disposition|check>` (F028 — per-story review inside execute).
 *
 * When a story's last step merges at a wave boundary, /ship-execute runs spec
 * review and gap analysis for THAT story and records the outcome here. The
 * sprint gates read these records, so the sprint-level review no longer repeats
 * per-story findings (it keeps the cross-story checks, the full build, the demo
 * and the retro).
 *
 *   record <S###> --verdict <approve|changes> [--spec <PASS|FINDINGS>] [--gaps <n>] [--head <sha>] [--sprint <id>] [--note "..."]
 *     → ledger entry in sprints/current/.story-reviews.json (CLI-owned) + event `story_reviewed`.
 *   disposition <S###> --via <patch_steps|bug_story|needs_attention|accepted> [--ids <id,id>] [--answer "<owner's words>"] [--sprint <id>]
 *     → event `story_review_dispositioned` (a `changes` verdict is settled only once dispositioned).
 *     `accepted`, and `bug_story` / `needs_attention` over defects the CLI counted, need the
 *     owner's words (`--answer`): a defect leaves the sprint only on the owner's word.
 *   disposition <S###> --via no_change --finding <id> --reason "<why>"
 *     → a finding a later approving round could not reproduce (its return said
 *       `NOT_REPRODUCED: <id>`) is closed with no change; logged as an
 *       `execute_decision` the review lists under decisions made for you.
 *   check [--sprint <id>] [--json]
 *     → one line per story in SPRINT.md: steps done/total, verdict, disposition, settled?;
 *       exit 3 naming stories that are COMPLETE (every step done or parked) but not settled;
 *       a story held until the next milestone is listed as held and does not fail the check.
 *
 * Review after green (4.1): a story whose steps were deferred (code only, the
 * test runs at a milestone) is not reviewed until a milestone test run that
 * held its code went green, on record, after its last deferred return
 * (milestoneGreenFor; the owner's `milestone_green_accepted` stands in for a
 * run that cannot be recorded). Until then `record` refuses and
 * `check` lists the story as held, not unsettled. The terminal rule is not
 * relaxed: a held story is still not settled there.
 *
 * Rounds (after 4.1.1): `record` appends a round, never overwrites one.
 *   record … [--returns <file>[,<file>…]]   the saved reviewer returns of this round:
 *       their READ / NOT_READ lines give the round's coverage of its sweep list,
 *       their findings are kept in one findings file per round, and a later
 *       round's findings are marked missed_earlier / in_fix from git.
 *   files <S###> [--head <sha>] [--json]     the next round's sweep list, prior findings, fix diff
 *                                            and the endings its steps say they reach
 *   rounds <S###> [--json]                   every round of a story
 *   fixes <S###> --probe "<cmd>" [--round <n>] [--out <fixes.json>]
 *       the round's findings as fix steps for `sprint fix-step add --input`,
 *       batched by shared files, at most execution.review_fix_batch (6) each.
 *
 * Settled = verdict approve, or verdict changes with a later disposition
 * (a disposition to fix steps also needs a confirming round: storySettled).
 *
 * A confirming round (after the review of round B) counts only when its head
 * is a real commit that descends from the awaited round's head, and every
 * defect of that round is held by a fix step that is `done` (or was closed
 * with `--via no_change`). `record` judges this from git and the step files
 * and stamps the result on its event; it never refuses. An approve over
 * defects the CLI itself counted (saved findings, a failed done rule, an
 * unresolved mutation survivor, a return whose findings did not parse) is
 * stored with `approve_overruled: true` and read as `changes`.
 * The terminal gate and sprint-complete invariant 9 use the same `storySettled`
 * so the three readers never disagree. `execution.story_review: false`
 * restores the pre-4.1 behavior (no per-story requirement).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, logEvent } from "./_hook_lib.mjs";
import { parseFrontmatter, parseWaves, readEvents, readSprintEvents, storySettled, sprintStoryIds } from "./terminal-gate.mjs";
export { storySettled };
import { eventMatches, inSprintWindow, isBuilderRecord, isStoryId, SHA_RE, WAVE_UNIT_ID_SRC } from "./vocab.mjs";
import { parseFlags } from "./cli-flags.mjs";
import { readEscalation, readExecuteCodeReview, readExecuteDesignReview, readMutantsPerStory, readQuickDecisions } from "./config-read.mjs";
import { readDesign } from "./design.mjs";
import { isMilestoneWave, milestoneGreenFor, GREEN_ACCEPTED_EVENT } from "./milestone.mjs";
import { repoFor } from "./branches.mjs";
import { batchFindings, classifyFindings, coverageOf, diffHunks, diffNames, findingClass, findingsHeld, isDefectClass, roundFindings, isCommit, parseReturn, pathContext, readBatchTidy, readFixBatch, roundsLine, samePath } from "./review-rounds.mjs";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { stepKind } from "./rubric.mjs";
import { isTestFile } from "./test-files.mjs";
import { doneCounts, doneRules, runDoneList } from "./done-list.mjs";
import { inDataFolder, outsideFixWork, outsideLine, touchesMapper } from "./fix-step.mjs";
import { mutationLine, mutationRunning, mutationShown, readMutation, readMutationState, survivorLine, unresolved, waitCode, waitLine } from "./mutation-record.mjs";

export const LEDGER_BASENAME = ".story-reviews.json";

/**
 * The repository the story's review reads: the breadcrumb's checkout, or,
 * when the project's folder sits below the repository root (no `.git` in it),
 * the repository that folder is in. Never the current directory. Paths from
 * git are then repository paths; the done list strips the project's prefix
 * for its globs (pathContext).
 */
export function reviewRepo(dataDir) {
  const r = repoFor(dataDir);
  if (r) return r;
  try { return pathContext(dataDir).root || null; } catch { return null; }
}
/** The tester's checklist lives in the spec reviewer's "Scope step" section; this file is its test-economy source. */
const TEST_ECONOMY = "skills/tdd-cycle/references/test-economy.md";
const VERDICTS = ["approve", "changes"];
const VIAS = ["patch_steps", "bug_story", "needs_attention", "accepted", "no_change"];
/** A fix step in one of these states no longer runs: a confirming round does not wait for it as open (it waits for it as not done). */
const STEP_CLOSED = ["done", "blocked", "needs-attention", "parked", "cancelled"];
const idsOf = (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);
/** An id list an older CLI wrote as one string and logEvent cut at 200 characters: its ids are unknown. */
const cutList = (v) => typeof v === "string" && v.endsWith("…");
const short = (sha) => String(sha ?? "").slice(0, 12);
const sameSha = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

function ledgerPath(dataDir) {
  return join(dataDir, "sprints", "current", LEDGER_BASENAME);
}
export function readLedger(dataDir) {
  const p = ledgerPath(dataDir);
  if (!existsSync(p)) return { version: 1, stories: {} };
  try {
    const j = JSON.parse(readFileSync(p, "utf8"));
    return j && typeof j === "object" && j.stories ? j : { version: 1, stories: {} };
  } catch {
    return { version: 1, stories: {} };
  }
}

/** The rounds of a ledger entry; an entry written before rounds existed is its own round 1. */
export function roundsOf(entry) {
  if (!entry) return [];
  if (Array.isArray(entry.rounds)) return entry.rounds;
  const { disposition, ...rest } = entry;
  return [{ ...rest, round: 1, coverage: "unknown", ...(disposition ? { disposition } : {}) }];
}

function headOf(repo, ref = "HEAD") {
  if (!repo) return null;
  const r = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repo, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Is `a` an ancestor of `b`? true, false, or null when git cannot say. */
function isAncestor(repo, a, b) {
  if (!repo || !a || !b) return null;
  const r = spawnSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: repo, encoding: "utf8", timeout: 15000 });
  return r.status === 0 ? true : r.status === 1 ? false : null;
}

/** Status of every step file (spec/steps, legacy spec/tasks): id -> status. */
function allStepStatus(dataDir) {
  const out = new Map();
  for (const sub of ["steps", "tasks"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    for (const n of names) {
      const id = (n.match(new RegExp(`^(${WAVE_UNIT_ID_SRC})(?=-|\\.md$)`)) || [])[1];
      if (!id || out.has(id) || !n.endsWith(".md")) continue;
      try { out.set(id, String(parseFrontmatter(readFileSync(join(dataDir, "spec", sub, n), "utf8")).status ?? "").trim()); } catch { /* unreadable: unknown */ }
    }
  }
  return out;
}

/** Defect finding ids of a stored round, or null when its findings are unknown. Stored classes are never re-judged. */
function roundDefectIds(story, r) {
  if (!r || r.findings === null || r.findings === undefined || !Array.isArray(r.findings_list)) return null;
  return roundFindings(story, r).filter(isDefectClass).map((f) => f.id);
}

/** Choices of the story's rounds that nobody decided yet: [{ id, round, summary }]. */
export function openChoices(story, rounds) {
  // What the owner settled by their own word (accepted, or sent out of the sprint) is not open again.
  let from = 0;
  (rounds ?? []).forEach((r, i) => { if (r?.disposition?.answer && ["accepted", "bug_story", "needs_attention"].includes(r.disposition.via)) from = i + 1; });
  return (rounds ?? []).slice(from).flatMap((r) => roundFindings(story, r).filter((f) => f.finding_class === "choice" && !f.decided).map((f) => ({ id: f.id, round: r.round, summary: String(f.summary ?? "") })));
}
const decideHow = (story) => `\`shipyard-data story-review decide ${story} --finding <id> --text "<the rule, one sentence a reviewer can check code against>" --source <story|quick|consult|owner>\``;

/**
 * What the story still owes (fixE, the team lead's decision a): the rounds
 * since the last settling point that the CLI itself counted defects in (saved
 * defect findings, failed done rules, survivors), or that were overruled, or
 * whose findings did not parse. A settling point is a disposition that took
 * the findings out of the sprint (bug_story, needs_attention, accepted) or an
 * approve that settled (not overruled, and confirmed when stamped). A round
 * with no counted findings (recorded without returns, or written by 4.1.1)
 * owes nothing. No-change closes recorded on any round excuse their finding.
 * { rounds: [n], ids (defect ids, or null when one round's findings are
 *   unknown), findings (every finding of those rounds), head (the last owing
 *   round's head), last (its number), unparsed, overruled }
 */
export function owedDefects(story, rounds, { matchesAt = null } = {}) {
  let owing = [];
  // A round owed only because its screen differed is cleared by a later comparison that says MATCHES (a run newer than
  // the round): the wrong scene was compared, or the owner approved a new design. No code change is needed for that.
  const screenOnly = (r) => r.design === "DIFFERS" && r.approve_overruled !== true && !Number(r.defects) && !Number(r.findings_unparsed);
  const lookedSince = (at) => { const t = Number(at); if (Number.isFinite(t) && t > 0) owing = owing.filter((r) => !(screenOnly(r) && Math.floor(Date.parse(r.at) / 1000) < Math.floor(t / 1000))); }; // whole seconds: a run of the round's own second is the round's own look
  for (const r of rounds ?? []) {
    if (r.design === "MATCHES" && r.design_run_at) lookedSince(Date.parse(r.design_run_at));
    const stampOk = r.confirm_head === undefined || r.confirm_head === "" || (r.confirm_head === "moved" && !String(r.confirm_waits ?? "").trim() && r.confirm_unknown !== true);
    if (r.verdict === "approve" && r.approve_overruled !== true && stampOk) { owing = []; continue; }
    // A screen that differs from its design is owed like a defect: an approve on the same code confirms nothing.
    if (r.approve_overruled === true || Number(r.defects) > 0 || Number(r.findings_unparsed) > 0 || r.design === "DIFFERS") owing.push(r);
    if (r.disposition && ["bug_story", "needs_attention", "accepted"].includes(r.disposition.via)) owing = [];
  }
  if (matchesAt) lookedSince(matchesAt);
  const excused = new Set((rounds ?? []).flatMap((r) => [...(r.no_change ?? []).map((x) => x.finding), ...(r.accepted ?? []).flatMap((x) => idsOf(x.ids))]));
  let ids = [];
  for (const r of owing) {
    const d = roundDefectIds(story, r);
    if (d === null || Number(r.findings_unparsed) > 0) { ids = null; break; }
    ids.push(...d.filter((id) => !excused.has(id)));
  }
  const last = owing[owing.length - 1] ?? null;
  return { differs: owing.filter((r) => r.design === "DIFFERS").map((r) => r.round), rounds: owing.map((r) => r.round), ids: ids === null ? null : [...new Set(ids)], findings: owing.flatMap((r) => roundFindings(story, r)), head: last?.head ?? null, last: last?.round ?? null, unparsed: owing.reduce((n, r) => n + (Number(r.findings_unparsed) || 0), 0), overruled: owing.filter((r) => r.approve_overruled === true).map((r) => r.round) };
}

/**
 * The round a story waits on: the last disposition to fix steps of this
 * sprint, with the head and the defect ids of the round it settled.
 * { round, head, defects (ids, or null when unknown), stepIds } or null.
 */
function awaitedRound(events, story, sprintId, rounds) {
  const d = [...events].reverse().find((e) => e?.type === "story_review_dispositioned" && (e.story || e.feature) === story && (!sprintId || !e.sprint || e.sprint === sprintId) && e.confirm === "round");
  if (!d) return null;
  const r = rounds.find((x) => x.round === Number(d.round)) ?? rounds[rounds.length - 1] ?? null;
  // A cut list is worked out again from the ledger, as the disposition worked it out: what the rounds up to its own owed.
  const owedThen = () => { const o = owedDefects(story, rounds.slice(0, Number(d.round) || rounds.length)); return o.rounds.length ? o.ids : roundDefectIds(story, r); };
  const all = d.defects === undefined ? roundDefectIds(story, r) : cutList(d.defects) ? owedThen() : idsOf(d.defects);
  // #22: a finding the owner accepted (or took out of the sprint) by id waits for no fix step.
  const taken = new Set(events.filter((e) => e?.type === "story_review_dispositioned" && (e.story || e.feature) === story && (!sprintId || !e.sprint || e.sprint === sprintId) && e.confirm !== "round" && e.via !== "no_change" && !cutList(e.ids)).flatMap((e) => idsOf(e.ids)));
  const defects = all === null ? null : all.filter((id) => !taken.has(id));
  const stepIds = idsOf(cutList(d.ids) ? r?.disposition?.ids : d.ids);
  return { round: r?.round ?? (Number(d.round) || 1), head: r?.head ?? null, findings: rounds.flatMap((x) => roundFindings(story, x)), defects, stepIds: stepIds.filter((x) => new RegExp(`^(?:${WAVE_UNIT_ID_SRC})$`).test(x) && !isStoryId(x)), outsideCheck: d.outside === "steps" };
}

/**
 * What a round recorded while the story waits confirms (stamped on its event,
 * read by storySettled): { confirm_head, confirm_waits, confirm_unknown, confirm_note, reason }.
 * The head: a real commit, not the awaited head, and descending from it (when
 * the awaited head is still a commit; a boundary rebase rewrites builder
 * commits, never the working branch, so a head that is not a descendant
 * reviewed some other line of work). The fix: every defect of the awaited
 * round held by a fix step that is `done`; with its findings unknown, every
 * step its disposition named is `done`.
 */
function confirmStamp(dataDir, { story, repo, head, events, aw, outside = null }) {
  const exists = (sha) => !!sha && isCommit(repo, sha);
  const state = !repo || !head ? "unknown" : !exists(head) ? "not_commit" : sameSha(head, aw.head) ? "same" : exists(aw.head) && isAncestor(repo, aw.head, head) !== true ? "not_descendant" : "moved";
  const reason = {
    unknown: `no repository to read this round's head from, so no round of this data folder can confirm a fix by its head: close each finding a later round could not reproduce with \`story-review disposition ${story} --via no_change --finding <id> --reason "<why>"\`, or take the owner's words (\`--via accepted --answer "<what the owner said>"\`)`,
    not_commit: `${head} is not a commit in the repository`,
    same: `no commit since round ${aw.round} (head ${short(aw.head)})`,
    not_descendant: `${short(head)} does not descend from round ${aw.round}'s head ${short(aw.head)}: review the branch that holds the fix. If the working branch was rebased, record this head as a changes round (\`story-review record ${story} --verdict changes …\`) and route it with \`--via patch_steps\`. That alone settles nothing: the next approve needs a commit after this head (a fix step's), or a round whose return says \`NOT_REPRODUCED: <id>\` and then \`story-review disposition ${story} --via no_change --finding <id> --reason "<why>"\` for each finding`,
    moved: "",
  }[state];
  const held = heldByMutant(findingsHeld(events, story, dataDir), aw.findings);
  // A survivor a recheck killed is held whether or not a fix step holds it (fixE N6).
  const killed = resolvedMutants(dataDir, story);
  for (const f of aw.findings ?? []) if (f.mutant && killed.has(f.mutant) && !held.has(f.id)) held.set(f.id, KILLED_BY_RECHECK);
  const status = allStepStatus(dataDir);
  const waits = [], notes = [];
  let known = true;
  const stepNote = (step) => `${step} (${status.get(step) || "no step file"})`;
  if (aw.defects === null && !aw.stepIds.length) {
    known = false;
    notes.push(`round ${aw.round} has no saved findings and its disposition names no fix step, so nothing says what was fixed: name the fix steps (\`shipyard-data story-review disposition ${story} --via patch_steps --ids <steps>\`)`);
  }
  for (const id of aw.defects ?? []) {
    const step = held.get(id);
    if (step === KILLED_BY_RECHECK) continue;
    if (!step) { waits.push(id); notes.push(`${id} has no fix step`); }
    else if (status.get(step) !== "done") { waits.push(id); notes.push(`${id} waits for ${stepNote(step)}`); }
  }
  // A tidy step changes no behaviour: one a builder tried and could not build (its return is on record as
  // blocked, and the step is closed) waits for nothing. It stays listed as not done in the review.
  const tidySteps = new Set(events.filter((e) => e?.type === "patch_step_created" && (e.tidy === true || e.tidy === "true")).map((e) => String(e.step ?? e.task_id ?? "")));
  const triedAndBlocked = (step) => tidySteps.has(step) && ["blocked", "needs-attention", "parked", "cancelled"].includes(status.get(step)) && events.some((e) => e?.type === "task_dispatch_returned" && String(e.task ?? e.step ?? "") === step && String(e.status ?? "").toLowerCase() === "blocked");
  // Only when the round's findings are known: with unknown findings the named steps are all that is known of the fix.
  for (const step of aw.stepIds) if (status.get(step) !== "done" && !waits.includes(step) && !(aw.defects !== null && triedAndBlocked(step))) { waits.push(step); notes.push(`waits for ${stepNote(step)}`); }
  // gapD D2: fix work no step made on the story's files waits until it is adopted (`sprint fix-step adopt`).
  if (outside?.commits?.length) {
    for (const c of outside.commits) waits.push(`outside:${c.sha}`);
    notes.push(`${outsideLine(outside)} (${outside.commits.map((c) => c.sha).join(", ")}): record it with \`shipyard-data sprint fix-step adopt --story ${story} --commits ${outside.commits.map((c) => c.sha).join(",")}\` (add \`--finding <id>\` only for a finding a commit after its round changed the file of; any other stays open)`);
  }
  return { confirm_head: state, confirm_waits: waits.join(","), confirm_unknown: known ? undefined : true, confirm_note: [reason, ...notes].filter(Boolean).join("; "), reason, notes };
}

/**
 * A finding of a survived mutant is held by the step that holds its mutant id
 * (`mutation fixes` writes `finding: M1,M2`; a review fix writes both ids).
 * Adds those finding ids to `held` (finding id -> step) and returns it.
 */
function heldByMutant(held, findings) {
  for (const f of findings ?? []) if (f.mutant && !held.has(f.id) && held.has(f.mutant)) held.set(f.id, held.get(f.mutant));
  return held;
}

/** Marks a survivor finding whose mutant a recheck killed (or that left the story's diff): it waits for nothing. */
const KILLED_BY_RECHECK = "\0resolved";

/** Ids of the story's mutants that were survivors and are resolved now (killed by a recheck, or gone). Empty when the record is missing or unreadable. */
function resolvedMutants(dataDir, story) {
  const { rec } = readMutationState(dataDir, story);
  if (!rec || !Array.isArray(rec.mutants)) return new Set();
  const open = new Set(unresolved(rec).map((m) => m.id));
  return new Set(rec.mutants.filter((m) => !open.has(m.id) && (m.rechecked || m.result === "gone" || m.result === "covered")).map((m) => m.id));
}

/**
 * rev-E F5: is mutation on? With `execution.mutants_per_story: 0` (the
 * default) a record left by an earlier run is display only: no finding, no
 * overrule, no wait (its way out, `mutation recheck`, would run nothing).
 */
function mutationOn(dataDir) {
  try { return readMutantsPerStory(dataDir) > 0; } catch { return false; }
}

/** Survived mutants of the story not yet killed by a recheck: a count, or "unreadable" when the record exists and cannot be read. 0 while mutation is off. */
function unresolvedSurvivors(dataDir, story) {
  if (!mutationOn(dataDir)) return 0;
  const { rec, unreadable } = readMutationState(dataDir, story);
  if (unreadable) return "unreadable";
  return rec ? unresolved(rec).length : 0;
}

/**
 * Round 1's sweep list: the files the story's own steps changed (storyOwnFiles,
 * the risk reader), else every file of the sprint range (attributed: false).
 * { files, attributed, base, head } or null when nothing can be read.
 */
async function storyFiles(dataDir, story, { head = null } = {}) {
  const repo = reviewRepo(dataDir);
  const base = String(sprintInfo(dataDir)?.fm?.base_sha ?? "").trim().replace(/^["']|["']$/g, "");
  if (!repo || !base) return null;
  const h = head || headOf(repo) || "HEAD";
  // A step anchor git cannot read drops that step's files from the story's own list: then the
  // list is not attributed, and the whole sprint range is swept instead (say how many).
  const anchors = new Map();
  for (const e of readEvents(dataDir, 20000)) if (e?.type === "task_commit_anchored" && SHA_RE.test(String(e.sha ?? ""))) anchors.set(String(e.task ?? e.step ?? ""), String(e.sha));
  const owners = stepOwners(dataDir, [...anchors.keys()]);
  const mine = [...anchors].filter(([id]) => owners.get(id)?.story === story);
  const unreadable = mine.filter(([, sha]) => !isCommit(repo, sha)).length;
  const { storyOwnFiles } = await import("./risk.mjs");
  let own = null;
  if (!unreadable) { try { own = storyOwnFiles(dataDir, story, { base, head: h, cwd: repo }); } catch { own = null; } }
  if (own) return { files: own, attributed: true, base, head: h };
  const all = diffNames(repo, `${base}..${h}`);
  return all ? { files: all, attributed: false, base, head: h, ...(unreadable ? { unreadable_anchors: unreadable, anchors: mine.length } : {}) } : null;
}

/**
 * The next round's brief: round 1 sweeps the story's own files; a later round
 * sweeps the fix diff (last round's head..head) plus the files no earlier
 * round read, and is told the prior findings file.
 */
async function nextRound(dataDir, story, { head = null } = {}) {
  const rounds = roundsOf(readLedger(dataDir).stories[story]);
  if (!rounds.length) {
    const sf = await storyFiles(dataDir, story, { head });
    return { story, round: 1, files: sf?.files ?? null, attributed: sf?.attributed ?? false, base: sf?.base ?? null, head: sf?.head ?? head, prior_findings: null, fix_diff: null, ...(sf?.unreadable_anchors ? { unreadable_anchors: sf.unreadable_anchors, anchors: sf.anchors } : {}) };
  }
  const repo = reviewRepo(dataDir);
  const last = rounds[rounds.length - 1];
  const h = head || "HEAD";
  const range = last.head ? `${last.head}..${h}` : null;
  const fix = repo && range && isCommit(repo, last.head) ? diffNames(repo, range) : null;
  const unread = [];
  const ctx = pathContext(dataDir);
  rounds.forEach((r, i) => {
    for (const f of r.unread ?? []) if (!rounds.slice(i + 1).some((x) => (x.read ?? []).some((y) => samePath(y, f, ctx))) && !unread.includes(f)) unread.push(f);
  });
  const files = fix === null ? null : [...new Set([...fix, ...unread])];
  const pf = [...rounds].reverse().find((r) => r.findings_file)?.findings_file ?? null;
  // The findings of the last round that has any, by id: a reviewer who cannot reproduce one writes NOT_REPRODUCED: <id>.
  const withFindings = [...rounds].reverse().find((r) => Array.isArray(r.findings_list) && r.findings_list.length);
  const prior_ids = withFindings ? roundFindings(story, withFindings).map((f) => ({ id: f.id, class: f.finding_class, file: f.file ?? null, line: f.line ?? null, summary: String(f.summary ?? "").slice(0, 160) })) : [];
  return { story, round: rounds.length + 1, prior_ids, files, attributed: true, base: last.head ?? null, head: h, prior_findings: pf ? join(dataDir, pf) : null, fix_diff: range, fix_files: fix ?? [], not_read_earlier: unread, fix_diff_unknown: fix === null };
}

/** The endings each step of the story says it reaches (its `endings:` field): [{ step, endings }]. */
function storyEndings(dataDir, story) {
  const info = sprintInfo(dataDir);
  const ids = (info?.waves ?? []).flatMap((w) => w.tasks);
  const owners = stepOwners(dataDir, ids);
  const out = [];
  for (const id of ids) {
    if (owners.get(id)?.story !== story) continue;
    let endings = [];
    try { endings = stepKind(dataDir, id).endings; } catch { endings = []; }
    if (endings.length) out.push({ step: id, endings });
  }
  return out;
}

function storyText(dataDir, story) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x === `${story}.md` || x.startsWith(`${story}-`));
    if (n) { try { return readFileSync(join(dataDir, "spec", sub, n), "utf8"); } catch { return ""; } }
  }
  return "";
}

/** The story's done list run on its own files: { rules, checked, pass, fail, by_eye, invalid } or null. */
async function storyDone(dataDir, story, { head = null } = {}) {
  let root = null;
  try { root = readFileSync(join(dataDir, ".project-root"), "utf8").trim() || null; } catch { root = null; }
  const rules = doneRules(dataDir, storyText(dataDir, story), root);
  if (!rules.length) return null;
  const sf = await storyFiles(dataDir, story, { head });
  const info = sprintInfo(dataDir);
  const rows = runDoneList({ dataDir, repo: reviewRepo(dataDir), base: sf?.base ?? null, head: sf?.head ?? head ?? "HEAD", files: sf?.files ?? [], rules, sprintId: info?.id ?? null, prefix: pathContext(dataDir).prefix ?? "", sprintText: info?.text ?? "" });
  return { rules: rows, ...doneCounts(rows) };
}

/** The approved (not waived) design of a `ui: true` story, or null. */
function designedUiStory(dataDir, story) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.startsWith(`${story}-`) && x.endsWith(".md"));
    if (!n) continue;
    const m = readFileSync(join(dataDir, "spec", sub, n), "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m || !/^ui:\s*true\b/m.test(m[1])) return null;
    const d = readDesign(m[1]);
    return d && !d.waived && d.path ? d : null;
  }
  return null;
}

function sprintInfo(dataDir) {
  const p = join(dataDir, "sprints", "current", "SPRINT.md");
  if (!existsSync(p)) return null;
  const text = readFileSync(p, "utf8");
  const fm = parseFrontmatter(text);
  return { id: String(fm.id || "").trim() || null, storyIds: sprintStoryIds(text), waves: parseWaves(text), text, fm };
}

/** Which story each sprint step belongs to, from spec/steps + legacy spec/tasks frontmatter. */
export function stepOwners(dataDir, stepIds) {
  const owners = new Map();
  for (const sub of ["steps", "tasks"]) {
    const dir = join(dataDir, "spec", sub);
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith(".md")) continue;
      // The same id shape parseWaves accepts (P###, T###, T-P###, T-HOT1): a story
      // whose remaining steps are patch tasks must still be able to complete.
      const id = (n.match(new RegExp(`^(${WAVE_UNIT_ID_SRC})(?=-|\\.md$)`)) || [])[1];
      if (!id || !stepIds.includes(id) || owners.has(id)) continue;
      try {
        const fm = parseFrontmatter(readFileSync(join(dir, n), "utf8"));
        if (sub === "tasks" && !isBuilderRecord(fm)) continue;
        owners.set(id, { story: String(fm.story || fm.feature || "").trim(), status: String(fm.status || "").trim() });
      } catch { /* unreadable: no owner */ }
    }
  }
  return owners;
}

/**
 * Has the story's code been built and tested at a milestone? A read failure
 * answers false: a review must never be recorded on code nobody tested.
 */
function greenFor(dataDir, story) {
  try { return milestoneGreenFor(dataDir, story) === true; } catch { return false; }
}

/**
 * Where the story's code is next built and tested, in words for a refusal.
 * The same rule milestoneGreenFor uses: a milestone wave at or after the last
 * wave holding one of the story's steps, else the sprint's full suite. An
 * earlier wave's run never held this story's code.
 */
function nextMilestone(dataDir, info, story) {
  const waves = info?.waves ?? [];
  const stepIds = waves.flatMap((w) => w.tasks);
  const owners = stepOwners(dataDir, stepIds);
  const mine = waves.filter((w) => w.tasks.some((t) => owners.get(t)?.story === story)).map((w) => w.wave);
  const last = mine.length ? Math.max(...mine) : null;
  if (last !== null) {
    for (const w of waves.map((x) => x.wave).filter((n) => n >= last).sort((a, b) => a - b)) {
      let milestone = false;
      try { milestone = isMilestoneWave(dataDir, w) === true; } catch { milestone = false; }
      if (milestone) return `the tests of wave ${w} (wave_${w}_tests), with a green test run on record`;
    }
  }
  return "the sprint's full suite (sprint_full_tests), with a green test run on record";
}

/**
 * Why the last green run released nothing (issue #39): the reason of the last
 * `verification_not_recorded` (logcap: a green run the proof ledger refused,
 * e.g. a tracked file changed) with no recorded green proof after it; else null.
 */
function unprovedGreen(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if ((e.type === "verification_recorded" && Number(e.exit) === 0) || e.type === "verification_reused") return null;
    if (e.type === "verification_not_recorded") return `${e.name ? `${e.name} ` : ""}passed but was not recorded as proof: ${e.reason ?? "refused by the proof ledger"}`;
  }
  return null;
}

/** Per-story status for the current sprint. Pure over inputs read from disk. */
export function computeStoryReviewStatus(dataDir, { sprint = null } = {}) {
  const info = sprintInfo(dataDir);
  if (!info) return { sprint: null, stories: [], unsettled: [], held: [] };
  const sprintId = sprint ?? info.id;
  const stepIds = info.waves.flatMap((w) => w.tasks);
  const owners = stepOwners(dataDir, stepIds);
  // The sprint's own window, never a fixed tail (fixE N3).
  const events = readSprintEvents(dataDir, sprintId);
  const ledger = readLedger(dataDir);
  const rows = info.storyIds.map((story) => {
    const mine = stepIds.filter((s) => owners.get(s)?.story === story);
    const done = mine.filter((s) => ["done", "blocked", "needs-attention"].includes(owners.get(s)?.status));
    const { verdict, settled, awaiting = false, waits = "", overruled = false, unconfirmed = false } = storySettled(events, story, sprintId);
    const complete = mine.length > 0 && done.length === mine.length;
    // Held: complete but its code waits for a milestone's tests, so it cannot
    // be reviewed yet. It is owed a review, not missing one.
    const held = complete && !settled && !greenFor(dataDir, story);
    const rounds = roundsOf(ledger.stories[story]);
    const heldWhy = held ? unprovedGreen(events) : null;
    return { story, steps: mine.length, done: done.length, complete, verdict, settled, held, ...(heldWhy ? { held_why: heldWhy } : {}), awaiting, ...(waits ? { waits } : {}), ...(overruled ? { overruled } : {}), ...(unconfirmed ? { unconfirmed } : {}), rounds: rounds.length, partial_sweep: rounds.filter((r) => r.coverage === "partial").map((r) => r.round), rounds_line: roundsLine(rounds) };
  });
  return {
    sprint: sprintId,
    stories: rows,
    unsettled: rows.filter((r) => r.complete && !r.settled && !r.held).map((r) => r.story),
    held: rows.filter((r) => r.held).map((r) => r.story),
  };
}

/**
 * One line for leaving the review stage (`cursor advance` out of
 * sprint_code_review or a wave boundary): each story with more than one
 * round, or a partial sweep, and its counts. A count, never a stop. "" when
 * there is nothing to say.
 */
export function reviewRoundsNote(dataDir) {
  let ledger;
  try { ledger = readLedger(dataDir); } catch { return ""; }
  const parts = [];
  for (const [story, entry] of Object.entries(ledger.stories ?? {})) {
    const rounds = roundsOf(entry);
    if (rounds.length > 1 || rounds.some((r) => r.coverage === "partial")) parts.push(`${story} ${roundsLine(rounds)}`);
  }
  return parts.length ? `review rounds: ${parts.join(" | ")}` : "";
}

function usage(msg) {
  process.stderr.write(
    `shipyard-data story-review: ${msg}\n` +
      "  Usage: story-review record <S###> --verdict <approve|changes> --code <CLEAN|FINDINGS> [--code-findings <n>] [--design <MATCHES|DIFFERS|UNVERIFIED> [--design-findings <n>]] [--spec <PASS|FINDINGS>] [--gaps <n>] [--head <sha>] [--sprint <id>] [--note \"...\"]\n" +
      "         story-review disposition <S###> --via <patch_steps|bug_story|needs_attention|accepted> [--ids <id,...>] [--answer \"<the owner's words>\"] [--sprint <id>]\n" +
      "         story-review disposition <S###> --via no_change --finding <id> --reason \"<why no change was needed>\"\n" +
      "         story-review check [--sprint <id>] [--json]\n" +
      "         story-review files <S###> [--head <sha>] [--json]\n" +
      "         story-review rounds <S###> [--json]\n" +
      "         story-review criteria [<S###>] [--json]\n" +
      "         story-review choices [<S###>] [--json]\n" +
      "         story-review decide <S###> --finding <id[,id]> --text \"<the rule>\" --source <story|quick|consult|owner> [--quote \"<story line>\"] [--answer \"<owner's words>\"] [--change] [--provisional]\n" +
      "         story-review fixes <S###> --probe \"<story tests by name>\" [--round <n>] [--out <fixes.json>]\n" +
      "         record also takes --returns <file>[,<file>...]: the saved reviewer returns of this round\n",
  );
  process.exit(2);
}

const flags = (args) => parseFlags(args, usage);

export async function main(dataDir, args = []) {
  const sub = args[0];
  // `--tidy` is the one flag of this verb with no value (parseFlags gives every other flag one).
  const rest = args.slice(1);
  const o = flags(rest.filter((a) => !["--tidy", "--tests", "--change", "--provisional"].includes(a)));
  if (rest.includes("--change")) o.change = true;
  if (rest.includes("--provisional")) o.provisional = true;
  if (rest.includes("--tidy")) o.tidy = true;
  if (rest.includes("--tests")) o.tests = true;
  const info = sprintInfo(dataDir);
  const sprintId = o.sprint ?? info?.id ?? "unknown";
  if (sub === "record") {
    const story = o._[0];
    if (!story || !isStoryId(story)) usage("record needs a story id (S###, or a legacy F###/B### alias)");
    if (!VERDICTS.includes(o.verdict ?? "")) usage(`--verdict must be one of ${VERDICTS.join("|")}`);
    if (o.spec !== undefined && !["PASS", "FINDINGS"].includes(o.spec)) usage("--spec must be PASS or FINDINGS");
    const gaps = o.gaps === undefined ? null : Number(o.gaps);
    if (gaps !== null && (!Number.isInteger(gaps) || gaps < 0)) usage("--gaps must be a non-negative integer");
    if (o.head !== undefined && !SHA_RE.test(o.head)) usage("--head must be a 7-64 hex sha");
    // 4.1: review after green. A deferred story's code was written without a
    // build or a test; reviewing it before a milestone ran its tests would
    // approve code nobody has seen work.
    if (!greenFor(dataDir, story)) {
      process.stderr.write(
        `shipyard-data story-review: ${story}'s code has not been built and tested yet — its review waits for the next milestone, ${nextMilestone(dataDir, info, story)}. ` +
          "Green means every configured test command (test_commands.*) run inside that stage ended green through `shipyard-logcap run`, in the project's own checkout with its changes committed (a run on a changed tree, or in a worktree, leaves no proof). Record the review after that run. " +
          `If this project's test runs cannot be recorded that way, the owner's word stands in for the record: \`shipyard-data milestone accept --answer "<the owner's words>"\` after the story's steps came back.\n`,
      );
      process.exit(3);
    }
    if (o.code !== undefined && !["CLEAN", "FINDINGS"].includes(o.code)) usage("--code must be CLEAN or FINDINGS");
    const codeFindings = o["code-findings"] === undefined ? null : Number(o["code-findings"]);
    if (codeFindings !== null && (!Number.isInteger(codeFindings) || codeFindings < 0)) usage("--code-findings must be a non-negative integer");
    // 4.6: the code review is part of the per-story review in /ship-execute.
    // A story cannot be recorded as reviewed without its code-review result
    // (execution.code_review: false restores the old sprint-end review).
    if (o.code === undefined && readExecuteCodeReview(dataDir)) {
      process.stderr.write(
        `shipyard-data story-review: ${story} has no code-review result — run the code review for this story (dispatching-code-review, scope: feature) and pass --code CLEAN|FINDINGS [--code-findings <n>]. ` +
          "Set execution.code_review: false to review code at /ship-review instead.\n",
      );
      process.exit(3);
    }
    if (o.code === "FINDINGS" && o.verdict === "approve") usage("--code FINDINGS cannot be recorded with --verdict approve; use changes and disposition the findings");
    // 4.8: a UI story with a signed-off design is not reviewed until the
    // delivered screen has been put beside that design. The owner's report:
    // "I gave the design; the delivered product looked nothing like it" — the
    // design was gated at approval and before the sprint, but nothing compared
    // what was built. The comparison itself is `ui verify --level screen`
    // (a pixel verdict for an exact snapshot; a side-by-side image for a
    // mockup); this records what it showed.
    const designed = readExecuteDesignReview(dataDir) ? designedUiStory(dataDir, story) : null;
    if (o.design !== undefined && !["MATCHES", "DIFFERS", "UNVERIFIED"].includes(o.design)) usage("--design must be MATCHES, DIFFERS or UNVERIFIED");
    const designFindings = o["design-findings"] === undefined ? null : Number(o["design-findings"]);
    if (designFindings !== null && (!Number.isInteger(designFindings) || designFindings < 0)) usage("--design-findings must be a non-negative integer");
    if (designed) {
      const refuse = (msg) => { process.stderr.write(`shipyard-data story-review: ${msg}\n`); process.exit(3); };
      const how = `shipyard-data ui verify --level screen --story ${story} ${designed.scene ? "" : "--scene <name> | --image <frame.png>"}`.trim();
      if (o.design === undefined) {
        refuse(`${story} is a UI story with an approved design (v${designed.version}) — compare the delivered screen with it (\`${how}\`), look at the result, and pass --design MATCHES|DIFFERS [--design-findings <n>]. If the screen cannot be rendered here, pass --design UNVERIFIED --note "<why>" (the sprint review lists it as not verified). Set execution.design_review: false to skip.`);
      }
      if (o.design === "UNVERIFIED") {
        if (!(o.note && o.note.trim())) refuse(`${story}: --design UNVERIFIED needs --note "<why the delivered screen could not be compared with the design>"`);
      } else {
        const events = readEvents(dataDir, 20000);
        const start = Math.min(...events.filter((e) => inSprintWindow(e, sprintId)).map((e) => Date.parse(e.ts)).filter(Number.isFinite));
        const runs = events.filter((e) => e.type === "ui_verified" && e.story === story && e.level === "screen" && (!Number.isFinite(start) || Date.parse(e.ts) >= start));
        const last = runs[runs.length - 1];
        if (!last) refuse(`${story}: no comparison of the delivered screen with the design is on record for this sprint — run \`${how}\` first`);
        const failed = last.result === "fail" || last.verdict === "FAIL";
        if (failed && o.design === "MATCHES") refuse(`${story}: the last comparison FAILED (the screen differs from the approved design) — record --design DIFFERS with --verdict changes, fix it in the sprint, and compare again`);
      }
      if (o.design === "DIFFERS" && o.verdict === "approve") usage("--design DIFFERS cannot be recorded with --verdict approve; use changes and disposition the findings (a patch step, or re-approve the design with the owner)");
    }
    const ledger = readLedger(dataDir);
    const prior = roundsOf(ledger.stories[story]);
    const repo = reviewRepo(dataDir);
    // A given head is stored as the full sha when git knows it, else as written (the stamp says it is not a commit).
    const head = o.head !== undefined ? (headOf(repo, o.head) ?? o.head) : headOf(repo);
    const warn = (m) => process.stderr.write(`shipyard-data story-review: ${m}\n`);
    const round = await recordRound(dataDir, { story, prior, repo, head, returns: o.returns, info, warn });
    // A round whose every finding is a criterion the story does not have holds nothing to fix: it reads
    // as approve, whatever was said, and the criteria go to the story's next discussion. Only when the
    // saved returns account for every finding the caller counted (a finding nobody saved is unknown).
    let saidChanges = false;
    let saidApprove = false;
    let choiceFlip = null;
    let notFlipped = "";
    const codeSaid = o.code;
    {
      const rf = round.fields;
      // A choice is open until it is decided: its round reads as changes whatever was said, and when it
      // holds nothing to fix, the last decision turns it into the approve it would have been (`decide`).
      if (Number(rf.choices) > 0) {
        if (o.verdict === "approve") { saidApprove = true; o.verdict = "changes"; }
        if (!rf.defects && !rf.tidy && !rf.findings_unparsed && o.design !== "DIFFERS") choiceFlip = (rf.coverage === "unknown" ? "no saved return says what it read" : criteriaOnlyGap({ acct: round.acct, spec: o.spec, gaps, codeFindings })) || "ok";
      }
      if (o.verdict === "changes" && Number(rf.criteria) > 0 && !rf.choices && !rf.defects && !rf.tidy && !rf.findings_unparsed && o.design !== "DIFFERS") {
        notFlipped = rf.coverage === "unknown" ? "no saved return says what it read" : criteriaOnlyGap({ acct: round.acct, spec: o.spec, gaps, codeFindings });
        if (!notFlipped) {
          saidChanges = true;
          o.verdict = "approve";
          if (o.code === "FINDINGS") o.code = "CLEAN";
        }
      }
    }
    const entry = { verdict: o.verdict, spec: o.spec ?? null, gaps, code: o.code ?? null, code_findings: codeFindings, design: o.design ?? null, design_findings: designFindings, head: head ?? null, sprint: sprintId, note: o.note ?? "", at: new Date().toISOString() };
    const thisRound = { ...entry, ...round.fields, ...(saidChanges ? { criteria_only: true, verdict_said: "changes", code_said: codeSaid ?? null } : {}), ...(notFlipped ? { criteria_unaccounted: notFlipped } : {}), ...(choiceFlip ? { choice_flip: choiceFlip } : {}), ...(saidApprove ? { verdict_said: "approve" } : {}) };
    // Approve over defects the CLI itself counted: stored as it was said, marked overruled, read as changes.
    const over = [];
    if (o.verdict === "approve") {
      // An approve cannot pass over a choice an earlier round left open: it is decided first.
      const openBefore = openChoices(story, prior);
      if (openBefore.length) {
        process.stderr.write(`shipyard-data story-review: ${story} has ${openBefore.length} choice${openBefore.length === 1 ? "" : "s"} an earlier round found and nobody decided (${openBefore.map((c) => c.id).join(", ")}), so an approve cannot be recorded over ${openBefore.length === 1 ? "it" : "them"}. Decide ${openBefore.length === 1 ? "it" : "each"} first: ${decideHow(story)}. A round that held nothing else then reads as approve by itself; record this round again only when the story is still open after that. Nothing was recorded.\n`);
        process.exit(3);
      }
      const mut = (thisRound.findings_list ?? []).filter((f) => f.concern === "mutation" && f.mutant);
      const redRecheck = mut.some((f) => /last recheck confirmed nothing/.test(f.summary ?? ""));
      if (thisRound.defects) over.push(`${thisRound.defects} defect finding${thisRound.defects === 1 ? "" : "s"}${thisRound.done?.fail ? " (failed done rules included)" : ""}${mut.length ? ` (${mut.length} unresolved mutation survivor${mut.length === 1 ? "" : "s"}: open until \`shipyard-data mutation recheck --story ${story}\` kills ${mut.length === 1 ? "it" : "them"}${redRecheck ? "; the last recheck ran on red tests and confirmed nothing" : ""})` : ""}`);
      if (thisRound.findings_unparsed) over.push(`${thisRound.findings_unparsed} finding${thisRound.findings_unparsed === 1 ? "" : "s"} a return says it holds and that did not parse`);
      const counted = (thisRound.findings_list ?? []).filter((f) => f.concern === "mutation").length;
      const open = unresolvedSurvivors(dataDir, story);
      if (open === "unreadable") over.push(`a mutation record that cannot be read (its survivors are unknown, never zero: \`shipyard-data mutation run --story ${story}\` plans the pass again)`);
      else if (open - counted > 0) over.push(`${open - counted} unresolved mutation survivor${open - counted === 1 ? "" : "s"}`);
    }
    if (over.length) { thisRound.approve_overruled = true; thisRound.overruled_by = over.join("; "); }
    // While the story waits for a confirming round: judge this round now, from git and the step files.
    const evs = readSprintEvents(dataDir, sprintId);
    let stamp = null;
    // What earlier rounds still owe (fixE N1/N2): counted over every round since the last settling point.
    // This round's own look at the screen: the newest screen comparison on record, when the round says MATCHES.
    let designRunAt = null;
    if (o.design === "MATCHES") { try { designRunAt = readEvents(dataDir, 20000).filter((e) => e.type === "ui_verified" && e.story === story && e.level === "screen").map((e) => Date.parse(e.ts)).filter(Number.isFinite).pop() ?? null; } catch { designRunAt = null; } }
    const owed = owedDefects(story, prior, { matchesAt: designRunAt });
    if (designRunAt) thisRound.design_run_at = new Date(designRunAt).toISOString();
    // A screen a round found to differ is closed by looking again, never by a round that did not look.
    if (o.verdict === "approve" && owed.differs.length && o.design !== "MATCHES") {
      process.stderr.write(`shipyard-data story-review: round ${owed.differs.join(", ")} of ${story} found the screen differs from its design, and this approve did not compare it again (--design ${o.design ?? "not given"}). Compare the screen again (\`shipyard-data ui verify --level screen --story ${story} …\`) and record --design MATCHES, or settle it on the owner's words (\`story-review disposition ${story} --via accepted --answer "…"\`). Nothing was recorded.\n`);
      process.exit(3);
    }
    if (storySettled(evs, story, sprintId).awaiting) {
      const aw = awaitedRound(evs, story, sprintId, prior);
      if (aw && owed.rounds.length) {
        if (owed.ids === null) aw.defects = null;
        else if (aw.defects !== null) aw.defects = [...new Set([...aw.defects, ...owed.ids])];
        else if (!aw.stepIds.length) aw.defects = owed.ids;
      }
      let outside = null;
      if (aw?.outsideCheck && aw.head && repo && head) {
        try { outside = await outsideFixWork(dataDir, story, { from: aw.head, head, repo }); } catch { outside = null; }
        if (outside?.commits?.length) { thisRound.outside_commits = outside.commits.length; thisRound.outside_files = outside.files.length; thisRound.outside = outside.commits.map((c) => c.sha); }
      }
      // In a wait, the head that must have moved is the last owing round's, not the awaited one's (a later round that differs or did not parse was settled on its own head).
      // Only a later round that found something of its own; an overruled approve is a second look at the same wait (a mutant killed by a recheck confirms on that head).
      const later = prior.filter((r) => r.round > aw.round && owed.rounds.includes(r.round) && r.approve_overruled !== true && r.head && (Number(r.defects) > 0 || Number(r.findings_unparsed) > 0 || r.design === "DIFFERS")).pop() ?? null;
      if (aw) stamp = confirmStamp(dataDir, { story, repo, head, events: evs, aw: later ? { ...aw, round: later.round, head: later.head } : aw, outside });
      if (stamp) for (const k of ["confirm_head", "confirm_waits", "confirm_unknown", "confirm_note"]) if (stamp[k] !== undefined) thisRound[k] = stamp[k];
    } else if (o.verdict === "approve" && !thisRound.approve_overruled && owed.rounds.length) {
      // The confirm rule is not opt-in: an approve after rounds that owe defects, with no disposition, is judged
      // like a confirming round. It confirms (stamped, settles), or it is stored overruled with the reason.
      const aw = { round: owed.last, head: owed.head, findings: owed.findings, defects: owed.ids, stepIds: [], outsideCheck: false };
      const st = confirmStamp(dataDir, { story, repo, head, events: evs, aw });
      const rs = owed.rounds.length === 1 ? `round ${owed.rounds[0]}` : `rounds ${owed.rounds.join(", ")}`;
      if (st.confirm_head === "moved" && !st.confirm_waits && !st.confirm_unknown) {
        stamp = st;
        for (const k of ["confirm_head", "confirm_waits", "confirm_note"]) thisRound[k] = st[k];
      } else {
        const why = owed.ids === null ? `the findings of ${rs} are unknown (they did not parse, or were not saved)` : st.confirm_note || "the fix is not confirmed";
        thisRound.approve_overruled = true;
        thisRound.overruled_by = `${rs} still owe${owed.rounds.length === 1 ? "s" : ""} ${owed.ids === null ? "findings" : `defect${owed.ids.length === 1 ? "" : "s"} ${owed.ids.join(", ")}`} with no settling disposition: ${why}`;
      }
    }
    ledger.stories[story] = { ...entry, round: thisRound.round, rounds: [...prior, thisRound] };
    atomicWrite(ledgerPath(dataDir), JSON.stringify(ledger, null, 2) + "\n");
    try { logEvent(dataDir, "story_reviewed", { story, sprint: sprintId, verdict: o.verdict, spec: entry.spec ?? "", gaps: gaps ?? "", code: entry.code ?? "", code_findings: codeFindings ?? "", design: entry.design ?? "", design_findings: designFindings ?? "", head: entry.head ?? "", round: thisRound.round, coverage: thisRound.coverage, unread: thisRound.unread.length, findings: thisRound.findings === null ? "" : thisRound.findings, ...(thisRound.findings_unparsed ? { findings_unparsed: thisRound.findings_unparsed } : {}), ...(thisRound.not_reproduced?.length ? { not_reproduced: thisRound.not_reproduced } : {}), ...(thisRound.approve_overruled ? { approve_overruled: true, overruled_by: thisRound.overruled_by } : {}), ...(stamp ? { confirm_head: stamp.confirm_head, confirm_waits: idsOf(stamp.confirm_waits), confirm_note: stamp.confirm_note, ...(stamp.confirm_unknown ? { confirm_unknown: true } : {}) } : {}), missed_earlier: thisRound.missed_earlier ?? "", in_fix: thisRound.in_fix ?? "", findings_file: thisRound.findings_file ?? "", defects: thisRound.defects ?? "", tidy: thisRound.tidy ?? "", ...(thisRound.criteria ? { criteria: thisRound.criteria } : {}), ...(thisRound.choices ? { choices: thisRound.choices } : {}), ...(saidChanges ? { criteria_only: true } : {}), ...(thisRound.done ? { done_failed: thisRound.done.fail, done_checked: thisRound.done.checked, done_by_eye: thisRound.done.by_eye } : {}), ...(thisRound.open_steps?.length ? { open_steps: thisRound.open_steps } : {}), ...(thisRound.outside_commits ? { outside_commits: thisRound.outside_commits, outside_files: thisRound.outside_files, outside: thisRound.outside } : {}) }); } catch { /* best-effort */ }
    process.stdout.write(`${story}: reviewed, round ${thisRound.round}: ${o.verdict}${round.summary ? `; ${round.summary}` : ""}${o.verdict === "changes" ? " (settle it with `story-review disposition` after the findings are routed)" : ""}\n`);
    // fixE N11: with mutation on, a story with no pass, or mutants not run, says "not done" on its round.
    let shown = null;
    try { shown = mutationShown(readMutation(dataDir, story), readMutantsPerStory(dataDir), story); } catch { shown = null; }
    if (shown && /^mutation: not done/.test(shown)) process.stdout.write(`${story}: ${shown}\n`);
    if (thisRound.choices) {
      const open = openChoices(story, [thisRound]);
      process.stdout.write(`${story}: round ${thisRound.round} holds ${thisRound.choices} choice${thisRound.choices === 1 ? "" : "s"} the story does not make (${open.map((c) => c.id).join(", ")}): a fix would be a pick, so none gets a fix step. Decide each once, by the ladder (the story's words, then \`shipyard-data decide --story ${story}\`, then the consult), and record it: ${decideHow(story)}. The decision is written into the story, where the next reviewer reads it. ${thisRound.choice_flip === "ok" ? "This round holds nothing else to fix: when the last one is decided as built, it reads as approve with no further round." : thisRound.choice_flip ? `It holds nothing else to fix, and it stays changes because ${thisRound.choice_flip}.` : "Its defects go to fix steps as usual, after the choices are decided."}${saidApprove ? " (Recorded as changes, not approve: a choice is open.)" : ""}\n`);
    }
    if (saidChanges) process.stdout.write(`${story}: round ${thisRound.round} was recorded as approve, not changes: its ${thisRound.criteria} finding${thisRound.criteria === 1 ? " asks" : "s ask"} for one more case to be proven on code that is already right. That is a criterion the story does not have, not a defect: no fix step, no further round. \`shipyard-data story-review criteria ${story}\` lists ${thisRound.criteria === 1 ? "it" : "them"} and the sprint review shows ${thisRound.criteria === 1 ? "it" : "them"}.\n`);
    else if (notFlipped) process.stdout.write(`${story}: round ${thisRound.round} holds only criteria the story does not have (no defect), and it is kept as changes because ${notFlipped}: a reviewer's findings may be missing. Record the round again with every reviewer's saved return (--returns <spec>,<code>,<gap>); a round whose returns are all there and hold only criteria is recorded as approve.\n`);
    else if (thisRound.criteria) process.stdout.write(`${story}: ${thisRound.criteria} of round ${thisRound.round}'s findings ask for one more case on code that is already right: no fix step for those (\`shipyard-data story-review criteria ${story}\`).\n`);
    if (thisRound.approve_overruled) process.stdout.write(`${story}: round ${thisRound.round}'s approve is recorded as overruled: the CLI counted ${thisRound.overruled_by}. It reads as changes: route the findings (\`shipyard-data story-review fixes ${story} --probe "<cmd>" --out <file>\`, then \`sprint fix-step add --input <file>\`) and \`story-review disposition ${story} --via patch_steps\`\n`);
    if (stamp && o.verdict === "approve" && !thisRound.approve_overruled) {
      const after = storySettled(readSprintEvents(dataDir, sprintId), story, sprintId);
      if (after.settled) process.stdout.write(`${story}: round ${thisRound.round} confirms the fix: settled\n`);
      else if (!thisRound.open_steps?.length) {
        process.stdout.write(`${story}: round ${thisRound.round} confirms nothing: ${stamp.confirm_note || "the fix is not confirmed"}.\n` +
          `  Ways forward: build each fix through its fix step (\`shipyard-data sprint fix-step add\`), let it reach done with its commit, and review the fixed head again. ` +
          `A finding a later round could not reproduce: that round's return says \`NOT_REPRODUCED: <id>\`, then \`shipyard-data story-review disposition ${story} --via no_change --finding <id> --reason "<why no change was needed>"\`.\n`);
      }
    }
    return;
  }
  if (sub === "decide") return decideChoice(dataDir, { o, sprintId });
  if (sub === "choices") {
    const ledger = readLedger(dataDir);
    const rows = Object.entries(ledger.stories ?? {}).filter(([s]) => !o._[0] || s === o._[0]).flatMap(([s, entry]) => roundsOf(entry).flatMap((r) => roundFindings(s, r).filter((f) => f.finding_class === "choice" || f.decided).map((f) => ({ story: s, id: f.id, summary: String(f.summary ?? ""), decided: f.decided ?? null }))));
    if (o.json) { process.stdout.write(JSON.stringify({ choices: rows }) + "\n"); return; }
    if (!rows.length) { process.stdout.write(`${o._[0] ?? "the sprint"}: no review finding was a choice the story does not make\n`); return; }
    for (const x of rows) process.stdout.write(`${x.id}  ${x.decided ? `decided (${x.decided.source}${x.decided.provisional ? ", provisional: the owner's to change" : ""}${x.decided.code_differs ? ", not built yet: new work" : x.decided.change ? ", code changes" : ", as built"}): ${x.decided.text}` : `OPEN: ${x.summary.slice(0, 160)}`}\n`);
    return;
  }
  if (sub === "disposition") {
    const story = o._[0];
    if (!story || !isStoryId(story)) usage("disposition needs a story id");
    if (!VIAS.includes(o.via ?? "")) usage(`--via must be one of ${VIAS.join("|")}`);
    const ledger = readLedger(dataDir);
    const prior = ledger.stories[story];
    if (!prior) {
      process.stderr.write(`shipyard-data story-review: ${story} has no review record yet — run \`story-review record\` first\n`);
      process.exit(3);
    }
    const rounds = roundsOf(prior);
    const last = rounds[rounds.length - 1];
    const answer = typeof o.answer === "string" ? o.answer.trim() : "";
    if (o.via === "no_change") return noChange(dataDir, { story, o, ledger, rounds, sprintId });
    // A choice is decided before anything is routed: a fix step built on an undecided choice is a pick the next round reverses.
    const undecided = openChoices(story, rounds);
    if (undecided.length && !(["accepted", "bug_story", "needs_attention"].includes(o.via) && answer)) {
      process.stderr.write(`shipyard-data story-review: ${story} has ${undecided.length} choice${undecided.length === 1 ? "" : "s"} the story does not make and nobody decided (${undecided.map((c) => c.id).join(", ")}). Decide ${undecided.length === 1 ? "it" : "each"} first: ${decideHow(story)} (add --change when the code must change; with a low-confidence consult, --provisional keeps what is built and shows it to the owner at the review). Nothing was recorded.\n`);
      process.exit(3);
    }
    // A defect leaves the sprint, or is accepted, only on the owner's word (after the review of round B).
    const owedNow = owedDefects(story, rounds);
    const openDefects = owedNow.rounds.length > 0;
    if (!answer && (o.via === "accepted" || (openDefects && ["bug_story", "needs_attention"].includes(o.via)))) {
      process.stderr.write(`shipyard-data story-review: --via ${o.via} ${o.via === "accepted" ? "accepts the findings as they are" : `takes ${story}'s defects out of the sprint`}, so it needs the owner's words: --answer "<what the owner said>". ` +
        `Without them, fix in the sprint (\`--via patch_steps\`), or close a finding a later round could not reproduce with \`--via no_change --finding <id> --reason "<why>"\`. Nothing was recorded.\n`);
      process.exit(2);
    }
    // A fix made in the sprint is confirmed on its own diff: the story then
    // waits for a later round (storySettled reads the marker).
    // A round that holds only criteria has nothing to send to fix steps: sending it there would let any later commit "confirm" it.
    // The same when the story already waits on an earlier round's fixes: that wait is enough, and a second one on this round could never be confirmed.
    let waitsAlready = false;
    try {
      const evs0 = readSprintEvents(dataDir, sprintId);
      const aw0 = storySettled(evs0, story, sprintId).awaiting ? awaitedRound(evs0, story, sprintId, rounds) : null;
      waitsAlready = !!aw0 && Array.isArray(aw0.defects) && Array.isArray(owedNow.ids) && owedNow.ids.every((id) => aw0.defects.includes(id));
    } catch { waitsAlready = false; }
    // A screen that differs from its design is something to fix, whatever else the round holds.
    if (o.via === "patch_steps" && last && (Number(last.criteria) > 0 || Number(last.choices) > 0) && !Number(last.defects) && !Number(last.tidy) && !Number(last.findings_unparsed) && last.design !== "DIFFERS" && !last.approve_overruled && (!owedNow.rounds.length || waitsAlready)) {
      const kept = last.criteria_unaccounted || (last.choice_flip && last.choice_flip !== "ok" ? last.choice_flip : "");
      process.stderr.write(`shipyard-data story-review: round ${last.round} of ${story} holds only ${Number(last.choices) > 0 ? (Number(last.criteria) > 0 ? "decided choices and criteria the story does not have" : "choices that are decided as built") : "criteria the story does not have"}: there is nothing to fix${kept ? `, and it was kept as changes because ${kept}` : ""}. Record the round again with every reviewer's saved return (--returns); a reviewer finding that is a real defect is written with kind: defect. Nothing was recorded.\n`);
      process.exit(3);
    }
    const confirm = o.via === "patch_steps" ? "round" : null;
    let defects = confirm ? (owedNow.rounds.length ? owedNow.ids : roundDefectIds(story, last)) : null;
    // A story already waiting on an earlier round still owes that round's defects too.
    if (confirm) {
      const evs = readSprintEvents(dataDir, sprintId);
      if (storySettled(evs, story, sprintId).awaiting) {
        const aw = awaitedRound(evs, story, sprintId, rounds);
        if (aw?.defects && aw.round !== last?.round) defects = defects === null ? null : [...new Set([...aw.defects, ...defects])];
      }
    }
    const disposition = { via: o.via, ids: o.ids ?? "", at: new Date().toISOString(), ...(confirm ? { confirm } : {}), ...(answer ? { answer: answer.slice(0, 500) } : {}) };
    // #22: the owner's word on some findings while the others wait for their fix steps' confirming
    // round. The round keeps its disposition to fix steps; the named findings are noted beside it.
    let part = null;
    if (!confirm && idsOf(o.ids).length && rounds.length) {
      const evs = readSprintEvents(dataDir, sprintId);
      const aw = storySettled(evs, story, sprintId).awaiting ? awaitedRound(evs, story, sprintId, rounds) : null;
      const named = idsOf(o.ids);
      // The owner's word on the findings it names says nothing about the others: a defect no fix step's wait covers is routed first, or named too.
      const awaited = Array.isArray(aw?.defects) ? aw.defects : [];
      // A screen that differs has no finding id: it is named as <story>-r<round>-design, or covered by a word with no --ids.
      const screens = owedNow.differs.map((n) => `${story}-r${n}-design`).filter((id) => !named.includes(id));
      const rest = owedNow.ids === null ? null : [...owedNow.ids.filter((id) => !named.includes(id) && !awaited.includes(id)), ...screens];
      // A round whose defects are unknown (its findings did not parse) keeps waiting: the named ids may not be all of it.
      if (aw && !Array.isArray(aw.defects)) part = { aw, left: ["the round's other findings, not known"] };
      else if (aw?.defects?.some((id) => !named.includes(id))) part = { aw, left: aw.defects.filter((id) => !named.includes(id)) };
      // What no wait covers is still owed: the round is not closed by a word about its other findings (it settled with the rest unbuilt).
      if (owedNow.rounds.length && (rest === null || rest.length)) part = { aw, left: part?.left ?? [], owed: rest === null ? ["findings that did not parse, not known"] : rest, owedIds: rest };
    }
    // Findings named by the owner's word stay named on their round, so a later disposition to fix
    // steps (which replaces the round's disposition) does not owe them again.
    if (!confirm && idsOf(o.ids).length && rounds.length) {
      const r = rounds[rounds.length - 1];
      rounds[rounds.length - 1] = { ...r, accepted: [...(r.accepted ?? []), { via: o.via, ids: idsOf(o.ids).join(","), at: disposition.at, ...(answer ? { answer: answer.slice(0, 500) } : {}) }] };
    }
    if (part) ledger.stories[story] = { ...prior, rounds };
    else {
      if (rounds.length) rounds[rounds.length - 1] = { ...rounds[rounds.length - 1], disposition };
      ledger.stories[story] = { ...prior, disposition, rounds };
    }
    atomicWrite(ledgerPath(dataDir), JSON.stringify(ledger, null, 2) + "\n");
    try { logEvent(dataDir, "story_review_dispositioned", { story, sprint: sprintId, via: o.via, ids: idsOf(o.ids), round: rounds.length || 1, ...(confirm ? { confirm, outside: "steps" } : {}), ...(defects !== null && confirm ? { defects } : {}), ...(part?.owed?.length ? (part.owedIds === null ? { owed_unknown: true } : { owed: part.owedIds }) : {}), ...(answer ? { answer: answer.slice(0, 500) } : {}) }); } catch { /* best-effort */ }
    process.stdout.write(`${story}: findings dispositioned via ${o.via}${confirm ? `. When the fix steps are done, review the fix diff as round ${rounds.length + 1} (\`shipyard-data story-review files ${story}\` prints its brief lines); the story is settled by that round` : ""}\n`);
    if (part?.left?.length) process.stdout.write(`${story}: ${idsOf(o.ids).join(", ")} no longer wait${idsOf(o.ids).length === 1 ? "s" : ""}; the story still waits for the confirming round of its fix steps (${part.left.join(", ")})\n`);
    if (part?.owed?.length) process.stdout.write(`${story}: still owed and not named: ${part.owed.join(", ")}. The round stays open until ${part.owed.length === 1 ? "it is" : "they are"} routed to fix steps (\`story-review disposition ${story} --via patch_steps\`) or the owner's words cover ${part.owed.length === 1 ? "it" : "them"} too.\n`);
    if (confirm && rounds.length) {
      const loose = uncoveredFindings(dataDir, story, last);
      if (loose.length) process.stdout.write(`${story}: ${loose.length} finding${loose.length === 1 ? "" : "s"} of round ${last.round} ha${loose.length === 1 ? "s" : "ve"} no fix step yet: ${loose.join(", ")} (tidy ones: \`shipyard-data story-review fixes ${story} --tidy --probe "<cmd>" --out <file>\`, then \`sprint fix-step add --input <file>\`)\n`);
    }
    return;
  }
  if (sub === "check") {
    const r = computeStoryReviewStatus(dataDir, { sprint: o.sprint ?? null });
    if (o.json) process.stdout.write(JSON.stringify(r) + "\n");
    else {
      if (!r.sprint) process.stdout.write("no current sprint\n");
      for (const s of r.stories) {
        const state = s.settled ? " (settled)" : s.held ? ` (held until the next milestone${s.held_why ? `; ${s.held_why}` : ""})` : s.unconfirmed ? ` (the last approve confirmed nothing: ${s.waits ?? ""})` : s.awaiting ? ` (fixed by fix steps: waits for a confirming round on the fixed head${s.waits ? `: ${s.waits}` : ""})` : s.overruled ? " (approve overruled: the CLI counted defects; route them and disposition)" : s.verdict ? " (unsettled)" : "";
        process.stdout.write(`${s.story}: steps ${s.done}/${s.steps}${s.complete ? " complete" : ""}; review ${s.verdict ?? "none"}${state}${s.rounds_line ? `; ${s.rounds_line}` : ""}\n`);
      }
    }
    if (r.unsettled.length) {
      process.stderr.write(`shipyard-data story-review check: ${r.unsettled.length} complete stor${r.unsettled.length === 1 ? "y" : "ies"} without a settled review: ${r.unsettled.join(", ")} — run spec review + gap analysis for each and record the verdict\n`);
      process.exit(3);
    }
    return;
  }
  if (sub === "files") {
    const story = o._[0];
    if (!story || !isStoryId(story)) usage("files needs a story id");
    // The brief is for a reviewer who reads the checkout: never while a mutant may be in a file.
    const running = mutationRunning(dataDir);
    if (running) { process.stderr.write(`shipyard-data story-review: ${waitLine(running)}\n`); process.exit(waitCode(running)); }
    const n = await nextRound(dataDir, story, { head: o.head ?? null });
    n.endings = storyEndings(dataDir, story);
    let budget = 0;
    try { budget = readMutantsPerStory(dataDir); } catch { budget = 0; }
    n.mutation = mutationShown(readMutation(dataDir, story), budget, story);
    n.tests = (n.files ?? []).filter(isTestFile);
    if (n.round > 1) n.fix_tests = (n.fix_files ?? []).filter(isTestFile);
    if (o.tests) { n.files = n.files === null ? null : n.tests; n.perspective = "tester"; }
    if (o.json) { process.stdout.write(JSON.stringify(n) + "\n"); return n; }
    const L = [];
    if (o.tests) L.push("Perspective: tester", `Test economy: ${TEST_ECONOMY}`, "Run nothing: no build and no test");
    if (n.files === null) L.push(`Files to sweep: unknown (${n.round === 1 ? "no repository or no base_sha for the sprint" : `round ${n.round - 1}'s head is not in the repository any more`}); sweep the whole diff and say so`);
    else { L.push(`Files to sweep: ${n.files.length}${n.attributed ? "" : ` (not attributed to the story's steps: the whole sprint range${n.unreadable_anchors ? `; ${n.unreadable_anchors} of ${n.anchors} step anchor${n.anchors === 1 ? "" : "s"} cannot be read in the repository` : ""})`}`); for (const f of n.files) L.push(`  ${f}`); }
    if (n.round > 1) {
      L.push(`Prior findings: ${n.prior_findings ?? `none saved (round ${n.round - 1} was recorded without --returns)`}`);
      L.push(`Fix diff: ${n.fix_diff ?? "unknown"}`);
      if (n.prior_ids?.length) {
        L.push("Prior findings by id (one you cannot reproduce on this head: write NOT_REPRODUCED: <id> in your return, never leave it out silently):");
        for (const f of n.prior_ids) L.push(`  ${f.id} [${f.class}] ${f.file ? `${f.file}${f.line ? `:${f.line}` : ""}: ` : ""}${f.summary}`);
      }
      if (n.not_read_earlier.length) L.push(`Not read by an earlier round: ${n.not_read_earlier.join(", ")}`);
      L.push("Fix diff check: for each fix, what it changed beyond its finding (a fix's regressions sit in code no test reaches; only reading finds them)");
      if (n.fix_tests?.length) L.push(`Tests the fix added or changed (tester view): ${n.fix_tests.join(", ")}`);
    }
    if (n.endings.length) { L.push("Endings to check:"); for (const e of n.endings) L.push(`  ${e.step}: ${e.endings.join(" ; ")}`); }
    // The story's mutation pass (run before round 1): each unresolved survivor is a defect in its tests, open in every round.
    const mut = readMutation(dataDir, story);
    if (!mut && n.mutation) L.push(`Mutation: ${n.mutation.replace(/^mutation: /, "")}`);
    if (mut) {
      L.push(`Mutation: ${n.mutation ?? mutationLine(mut)}`);
      for (const m of unresolved(mut)) L.push(`  ${m.result === "survived" ? "survived" : "unresolved"} ${survivorLine(m)}: the story's tests stay green; an open test finding of every round until \`mutation recheck\` kills it`);
    }
    let done = null;
    try { done = await storyDone(dataDir, story, { head: o.head ?? null }); } catch { done = null; }
    for (const r of done?.rules ?? []) if (r.state === "by eye") L.push(`Done by eye: ${r.text}${r.detail ? ` (${r.detail})` : ""}`);
    // gapD D2: fix work no step made since the awaited round, said before the round is spent.
    try {
      const evs = readSprintEvents(dataDir, sprintInfo(dataDir)?.id ?? null);
      const info = sprintInfo(dataDir);
      if (storySettled(evs, story, info?.id ?? null).awaiting) {
        const aw = awaitedRound(evs, story, info?.id ?? null, roundsOf(readLedger(dataDir).stories[story]));
        const repo = reviewRepo(dataDir);
        if (aw?.outsideCheck && aw.head && repo) {
          const ow = await outsideFixWork(dataDir, story, { from: aw.head, head: o.head ?? "HEAD", repo });
          if (ow?.commits?.length) L.push(`${outsideLine(ow)}: ${ow.commits.map((c) => `${c.sha} ${c.subject.slice(0, 60)}`).join("; ")}. The story is not settled until they are recorded: shipyard-data sprint fix-step adopt --story ${story} --commits ${ow.commits.map((c) => c.sha).join(",")} --finding <the finding ids they fixed>`);
        }
      }
    } catch { /* a note only */ }
    process.stdout.write(L.join("\n") + "\n");
    return n;
  }
  if (sub === "done-list") {
    const story = o._[0];
    if (!story || !isStoryId(story)) usage("done-list needs a story id");
    let d = null;
    try { d = await storyDone(dataDir, story, { head: o.head ?? null }); } catch (e) { process.stderr.write(`shipyard-data story-review: the done list could not be read (${String(e?.message ?? e).slice(0, 200)})\n`); }
    if (o.json) { process.stdout.write(JSON.stringify({ story, ...(d ?? { rules: [] }) }) + "\n"); return; }
    if (!d) { process.stdout.write(`${story}: no done rules (Definition of Done lines, <data>/done.md, execution.done_rules)\n`); return; }
    for (const r of d.rules) process.stdout.write(`${r.state === "pass" ? "pass   " : r.state === "fail" ? "FAIL   " : r.state === "by eye" ? "by eye " : "invalid"} ${r.text}${r.check ? ` \`${r.check}\`` : ""}${r.detail ? `: ${r.detail}` : ""}\n`);
    process.stdout.write(`${story}: ${d.fail} of ${d.checked} checked rule${d.checked === 1 ? "" : "s"} failed; ${d.by_eye} by eye${d.invalid ? `; ${d.invalid} could not run` : ""}\n`);
    return;
  }
  if (sub === "rounds") {
    const story = o._[0];
    if (!story || !isStoryId(story)) usage("rounds needs a story id");
    const rounds = roundsOf(readLedger(dataDir).stories[story]);
    if (o.json) { process.stdout.write(JSON.stringify({ story, rounds, line: roundsLine(rounds) }) + "\n"); return; }
    if (!rounds.length) { process.stdout.write(`${story}: no review round recorded\n`); return; }
    for (const r of rounds) process.stdout.write(`round ${r.round}: ${r.verdict}, findings ${r.findings ?? "?"}, coverage ${r.coverage ?? "unknown"}${r.unread?.length ? ` (not read: ${r.unread.join(", ")})` : ""}${r.missed_earlier ? `, ${r.missed_earlier} missed earlier` : ""}${r.in_fix ? `, ${r.in_fix} inside the fix diff` : ""}${r.disposition ? `; dispositioned via ${r.disposition.via}` : ""}\n`);
    process.stdout.write(`${story}: ${roundsLine(rounds)}\n`);
    return;
  }
  if (sub === "criteria") {
    // Findings where the code is right and one more case could be proven: no fix step, a line for the next discussion.
    const ledger = readLedger(dataDir);
    const want = o._[0];
    if (want && !isStoryId(want)) usage("criteria takes a story id, or none for every story of the sprint");
    const rows = [];
    for (const [story, entry] of Object.entries(ledger.stories ?? {})) {
      if (want && story !== want) continue;
      for (const r of roundsOf(entry)) for (const f of roundFindings(story, r)) if (f.finding_class === "criterion") rows.push({ story, id: f.id, summary: String(f.summary ?? ""), file: f.file ?? null, line: f.line ?? null });
    }
    if (o.json) { process.stdout.write(JSON.stringify({ criteria: rows }) + "\n"); return; }
    if (!rows.length) { process.stdout.write(`${want ?? "the sprint"}: no review finding asked for a criterion the story does not have\n`); return; }
    process.stdout.write(`Cases a review asked to prove where the code is already right (${rows.length}). None got a fix step. Each is a criterion to add or drop in a discussion of its story (\`/ship-discuss <story>\`):\n`);
    for (const x of rows) process.stdout.write(`  ${x.id}  ${x.summary.slice(0, 160)}${x.file ? `  (${x.file}${x.line ? `:${x.line}` : ""})` : ""}\n`);
    return;
  }
  if (sub === "fixes") {
    const story = o._[0];
    if (!story || !isStoryId(story)) usage("fixes needs a story id");
    if (!(o.probe && o.probe.trim())) usage("fixes needs --probe \"<the story's tests, run by name>\": a fix step proves itself");
    const rounds = roundsOf(readLedger(dataDir).stories[story]);
    const want = o.round === undefined ? rounds.length : Number(o.round);
    const r = rounds.find((x) => x.round === want);
    if (!r) { process.stderr.write(`shipyard-data story-review: ${story} has no round ${want}\n`); process.exit(3); }
    const found = roundFindings(story, r);
    if (!found.length && Number(r.findings_unparsed) > 0) { process.stderr.write(`shipyard-data story-review: round ${r.round} of ${story}: its returns say they hold ${r.findings_unparsed} finding${r.findings_unparsed === 1 ? "" : "s"}, and they were not parsed (none is in the block shape \`[concern] summary\` then \`  file: path:line\`). Have the reviewer write them in that shape and record the round again with --returns\n`); process.exit(3); }
    if (!found.length) { process.stderr.write(`shipyard-data story-review: round ${r.round} of ${story} has no saved findings (record it with --returns)\n`); process.exit(3); }
    const batchTidy = readBatchTidy(dataDir);
    const rel = touchesMapper(dataDir);
    // #21: a fix step returns a commit, and a file of Shipyard's data folder (a step file, a spec) is
    // in no repository. A finding on one gets no fix step. It stays a finding, owed like any other:
    // only a later round or the owner's words settle it, so nothing real can turn green here.
    const noStep = found.filter((f) => inDataFolder(dataDir, f.file, rel));
    const stepable = found.filter((f) => !noStep.includes(f));
    const noStepNote = noStep.length ? `${noStep.length} finding${noStep.length === 1 ? "" : "s"} left out, no fix step (${noStep.map((f) => f.id).join(", ")}): ${noStep.length === 1 ? "it names a file" : "they name files"} in Shipyard's data folder (${[...new Set(noStep.map((f) => String(f.file).replace(/:\d+$/, "")))].slice(0, 3).join(", ")}), which is in no repository, so a step could not return a commit for it. A step not started yet is changed with \`shipyard-data sprint revise-steps\`. Each stays owed until it is decided (after \`story-review disposition ${story} --via patch_steps\`, as for any round): when the next round's reviewer writes \`NOT_REPRODUCED: <id>\`, close it with \`shipyard-data story-review disposition ${story} --via no_change --finding <id> --reason "<why>"\`; when it is a real gap in the story, it needs code: add a fix step that names the code files (\`shipyard-data sprint fix-step add --finding <id> --touches <code files>\`); or the owner accepts it (\`--via accepted --answer "<their words>"\`)\n` : "";
    // A criterion the story does not have gets no fix step: it is a line for the story's next discussion.
    const criteria = found.filter((f) => f.finding_class === "criterion");
    if (criteria.length) process.stdout.write(`${story}: round ${r.round}: ${criteria.length} finding${criteria.length === 1 ? " is a criterion" : "s are criteria"} the story does not have (${criteria.map((f) => f.id).join(", ")}): the code is right, so no fix step. ${criteria.length === 1 ? "It is" : "They are"} listed in the sprint review for the story's next discussion.\n`);
    if (criteria.length === found.length) { process.stdout.write(`${story}: round ${r.round} holds no defect: nothing to fix\n`); return; }
    const choices = found.filter((f) => f.finding_class === "choice");
    if (choices.length) process.stdout.write(`${story}: round ${r.round}: ${choices.length} finding${choices.length === 1 ? " is a choice" : "s are choices"} the story does not make (${choices.map((f) => `${f.id}${f.decided ? " decided" : ""}`).join(", ")}): no fix step. ${choices.some((f) => !f.decided) ? `Decide each open one once: ${decideHow(story)}` : "All are decided."}\n`);
    if (criteria.length + choices.length === found.length) { process.stdout.write(`${story}: round ${r.round} holds no defect: nothing to fix\n`); return; }
    const notCrit = stepable.filter((f) => f.finding_class !== "criterion" && f.finding_class !== "choice");
    const defects = batchTidy ? notCrit.filter((f) => f.finding_class !== "tidy") : notCrit;
    const tidy = batchTidy ? stepable.filter((f) => f.finding_class === "tidy") : [];
    const write = (fixes, tail = "") => {
      for (const x of fixes) x.touches = [...new Set(x.touches.map((t) => rel(t).entry))];
      const text = JSON.stringify({ fixes }, null, 2) + "\n";
      tail += noStepNote;
      if (o.out) { atomicWrite(o.out, text); process.stdout.write(`${fixes.length} fix step${fixes.length === 1 ? "" : "s"} for ${fixes.reduce((n, x) => n + x.finding.split(",").length, 0)} finding${found.length === 1 ? "" : "s"} written to ${o.out}; next: shipyard-data sprint fix-step add --input ${o.out}\n${tail}`); }
      else process.stdout.write(text + tail);
    };
    const tidyFix = (depends) => ({
      story, from: "review", tidy: true, probe: o.probe.trim(), touches: [...new Set(tidy.map((f) => f.file).filter(Boolean))], depends,
      finding: tidy.map((f) => f.id).join(","),
      title: `tidy, review round ${r.round}: ${tidy.length} finding${tidy.length === 1 ? "" : "s"}`,
      what: [`Tidy these review findings in one step (round ${r.round}; the round's returns: ${r.findings_file ?? "not saved"}). Behaviour does not change: structure, placement, names, comments and wording only:`, ...tidy.map(findingLine)].join("\n"),
    });
    if (o.tidy) {
      if (!tidy.length) { process.stdout.write(`${story}: round ${r.round} has no tidy finding${batchTidy ? "" : " held back (execution.batch_tidy: false batches them with the defects)"}\n`); return; }
      const held = stepsHolding(dataDir, story, found);
      const already = tidy.filter((f) => held.has(f.id));
      if (already.length === tidy.length) { process.stdout.write(`${story}: the tidy findings of round ${r.round} are in step ${[...new Set(already.map((f) => held.get(f.id)))].join(", ")} already\n`); return; }
      const missing = defects.filter((f) => !held.has(f.id)).map((f) => f.id);
      if (missing.length) {
        process.stderr.write(`shipyard-data story-review: the tidy step runs after ${story}'s defect steps, and ${missing.join(", ")} ha${missing.length === 1 ? "s" : "ve"} no step yet: add them first (\`shipyard-data story-review fixes ${story} --probe "<cmd>" --out <file>\`, then \`shipyard-data sprint fix-step add --input <file>\`); nothing was written\n`);
        process.exit(3);
      }
      write([tidyFix([...new Set(defects.map((f) => held.get(f.id)))])]);
      return;
    }
    // Never twice: a finding a live fix step holds is not written again (that step is named).
    const live = liveHeld(dataDir, story, info, found);
    const already = found.filter((f) => live.has(f.id));
    const note = already.length ? `${already.length} finding${already.length === 1 ? " is" : "s are"} already held, not written again: ${already.map((f) => `${f.id} (${live.get(f.id)})`).join(", ")}\n` : "";
    const defectsNew = defects.filter((f) => !live.has(f.id));
    const tidyLeft = tidy.filter((f) => !live.has(f.id));
    const heldSteps = [...new Set(defects.filter((f) => live.has(f.id)).map((f) => live.get(f.id)))];
    const tidyStep = (depends) => { const t = tidyFix(depends); t.touches = [...new Set(tidyLeft.map((f) => f.file).filter(Boolean))]; t.finding = tidyLeft.map((f) => f.id).join(","); t.title = `tidy, review round ${r.round}: ${tidyLeft.length} finding${tidyLeft.length === 1 ? "" : "s"}`; t.what = [t.what.split("\n")[0], ...tidyLeft.map(findingLine)].join("\n"); return t; };
    if (!defectsNew.length && !tidyLeft.length && !already.length) { process.stdout.write(`${story}: round ${r.round}: nothing written\n${noStepNote}`); return; }
    if (!defectsNew.length && !tidyLeft.length) { process.stdout.write(`${story}: round ${r.round}: every finding is already held: ${already.map((f) => `${f.id} (${live.get(f.id)})`).join(", ")}; nothing written\n${noStepNote}`); return; }
    if (!defectsNew.length) { write([tidyStep(heldSteps)], note); return; }
    const n = o.batch !== undefined ? Number(o.batch) : readFixBatch(dataDir);
    const groups = batchFindings(defectsNew, Number.isInteger(n) && n > 0 ? n : readFixBatch(dataDir));
    const fixes = groups.map((g) => ({
      story, from: "review", probe: o.probe.trim(), touches: [...new Set([...g.files, ...g.findings.flatMap((f) => f.touches ?? [])])],
      finding: g.findings.flatMap((f) => (f.mutant ? [f.id, f.mutant] : [f.id])).join(","),
      title: `review round ${r.round}: ${g.findings[0].summary || "finding"}${g.findings.length > 1 ? ` (+${g.findings.length - 1} more)` : ""}`.slice(0, 120),
      what: [`Fix these review findings (round ${r.round}; the round's returns: ${r.findings_file ?? "not saved"}):`, ...g.findings.map(findingLine)].join("\n"),
    }));
    // One file, one call: the defect steps, then ONE tidy step that depends on them (`#n`: the n-th fix of this file)
    // and on any live step that already holds one of the round's defects.
    if (tidyLeft.length) {
      write([...fixes, tidyStep([...fixes.map((_, i) => `#${i + 1}`), ...heldSteps])], `${note}the last step is the story's one tidy step: it depends on the ${fixes.length} defect step${fixes.length === 1 ? "" : "s"} above (\`#n\`), so \`fix-step add --input\` places it after them\n`);
    } else write(fixes, note);
    return;
  }
  usage(`unknown subcommand "${sub ?? ""}"`);
}

/**
 * `disposition --via no_change --finding <id> --reason "<why>"`: a finding of
 * the awaited round that a later approving round could not reproduce (its
 * return said `NOT_REPRODUCED: <id>`) is closed with no change. A decision
 * the CLI makes for the person, so it is an `execute_decision` the review
 * lists. Refused (exit 3) without that round: this is a decision verb, and the
 * reviewer's word is its evidence.
 */
function noChange(dataDir, { story, o, ledger, rounds, sprintId }) {
  const fail = (code, msg) => { process.stderr.write(`shipyard-data story-review: ${msg}\n`); process.exit(code); };
  const id = String(o.finding ?? "").trim();
  const reason = String(o.reason ?? "").replace(/\s+/g, " ").trim();
  if (!id) fail(2, "--via no_change needs --finding <id> (one finding id, as `story-review rounds` and the round's brief print it)");
  if (reason.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 3) fail(2, `--via no_change needs --reason "<why no change was needed>" (three or more words)`);
  // A survivor is closed by a recheck that kills it, never by a reviewer's word.
  const surv = rounds.flatMap((r) => roundFindings(story, r)).find((f) => f.id === id && f.mutant);
  const evs = readSprintEvents(dataDir, sprintId);
  const st = storySettled(evs, story, sprintId);
  if (surv && resolvedMutants(dataDir, story).has(surv.mutant)) { process.stdout.write(`${story}: ${id} is mutation survivor ${surv.mutant}, which is resolved already (a recheck killed it, or its line left the story): no round waits for it; nothing recorded\n`); return; }
  if (!st.awaiting && !surv) fail(3, `${story} does not wait for a confirming round (${st.settled ? "it is settled" : `its review is ${st.verdict ?? "not recorded"}`}); no_change closes a finding of a round whose findings went to fix steps`);
  if (surv) fail(3, `${id} is mutation survivor ${surv.mutant}: the record says the story's tests stayed green with it, so a reviewer cannot "not reproduce" it. It closes when \`shipyard-data mutation recheck --story ${story}\` kills it, or on the owner's words (\`story-review disposition ${story} --via accepted --answer "<what the owner said>"\`)`);
  const aw = awaitedRound(evs, story, sprintId, rounds);
  if (aw?.defects && !aw.defects.includes(id)) fail(3, `${id} is not a defect finding of round ${aw.round} (${aw.defects.join(", ") || "none"})`);
  const later = rounds.filter((r) => r.round > (aw?.round ?? 0) && r.verdict === "approve" && r.approve_overruled !== true && (r.not_reproduced ?? []).includes(id));
  if (!later.length) fail(3, `no approving round after round ${aw?.round ?? "?"} names ${id} as not reproduced. The next reviewer re-reads the finding on the current head and, when it cannot reproduce it, writes \`NOT_REPRODUCED: ${id}\` in its return; record that round (\`story-review record ${story} --verdict approve … --returns <file>\`), then run this again`);
  const at = new Date().toISOString();
  const r = later[later.length - 1];
  r.no_change = [...(r.no_change ?? []).filter((x) => x.finding !== id), { finding: id, reason: reason.slice(0, 500), at }];
  ledger.stories[story] = { ...ledger.stories[story], rounds };
  atomicWrite(ledgerPath(dataDir), JSON.stringify(ledger, null, 2) + "\n");
  try {
    logEvent(dataDir, "story_review_dispositioned", { story, sprint: sprintId, via: "no_change", finding: id, reason: reason.slice(0, 500), round: r.round });
    logEvent(dataDir, "execute_decision", { sprint: sprintId, stage: "story_review", subject: "story_review_no_change", source: "rule", decision: `${story}: finding ${id} closed with no change (round ${r.round} could not reproduce it)`, rationale: reason.slice(0, 500) });
  } catch { /* best-effort */ }
  const after = storySettled(readSprintEvents(dataDir, sprintId), story, sprintId);
  process.stdout.write(`${story}: ${id} closed with no change (round ${r.round} could not reproduce it); ${after.settled ? "settled" : `still waits${after.waits ? `: ${after.waits}` : " for a confirming round"}`}\n`);
}

/** The story's file path, or null. */
function storyPath(dataDir, story) {
  for (const sub of ["stories", "features", "bugs"]) {
    let names = [];
    try { names = readdirSync(join(dataDir, "spec", sub)); } catch { continue; }
    const n = names.find((x) => x.endsWith(".md") && (x === `${story}.md` || x.startsWith(`${story}-`)));
    if (n) return join(dataDir, "spec", sub, n);
  }
  return null;
}

/** The owner changed a provisional line: the build's line for these ids goes (or is marked, when it also holds others). */
function supersedeDecision(dataDir, story, ids) {
  const p = storyPath(dataDir, story);
  if (!p) return;
  const text = readFileSync(p, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const out = [];
  for (const l of text.split(/\r?\n/)) {
    const m = l.trim().match(/^DECIDED \(build\b[^)]*\)/);
    if (!m || !/provisional/.test(m[0])) { out.push(l); continue; }
    const named = m[0].match(/S\d+-r\d+-\d+|[A-Z]+\d+-r\d+-\d+/g) ?? [];
    if (!named.some((x) => ids.includes(x))) { out.push(l); continue; }
    if (named.every((x) => ids.includes(x))) continue;
    out.push(`${l} [changed by the owner for ${named.filter((x) => ids.includes(x)).join(", ")}: see the DECIDED line below]`);
  }
  atomicWrite(p, out.join(eol));
}

/** Adds one line to the story's Decision Log (made when missing). Returns the text written. */
export function appendDecision(dataDir, story, line) {
  const p = storyPath(dataDir, story);
  if (!p) return null;
  const text = readFileSync(p, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const L = text.split(/\r?\n/);
  let body0 = 0;
  if (/^---\s*$/.test(L[0] ?? "")) { const c = L.findIndex((l, i) => i > 0 && /^---\s*$/.test(l)); if (c > 0) body0 = c + 1; }
  const h = L.findIndex((l, i) => i >= body0 && /^#{1,6}\s+Decision Log\b[^\n]*$/i.test(l));
  if (h < 0) { atomicWrite(p, `${text.replace(/\s*$/, "")}${eol}${eol}## Decision Log${eol}${line}${eol}`); return line; }
  let end = L.length;
  for (let i = h + 1; i < L.length; i++) if (/^#{1,6}\s/.test(L[i])) { end = i; break; }
  let at = end;
  while (at > h + 1 && !L[at - 1].trim()) at -= 1;
  // Under a table a bare line would render as one more row.
  if (/^\s*\|/.test(L[at - 1] ?? "")) L.splice(at, 0, "", line); else L.splice(at, 0, line);
  atomicWrite(p, L.join(eol));
  return line;
}

/**
 * `decide <S###> --finding <id[,id]> --text "<the rule>" --source <story|quick|consult|owner>
 *   [--quote "<the story's line>"] [--answer "<the owner's words>"] [--change] [--provisional]`
 *
 * A choice the story does not make is decided once and written into the story's Decision Log,
 * where every later reviewer and builder reads it. The source is checked, so a pick cannot be
 * recorded as a decision:
 *   story    the story does decide it after all: --quote must be text of the story;
 *   quick    a `quick_decision` that decided, on record since the round;
 *   consult  a consult that was dispatched and came back since the round. Low confidence
 *            cannot change the code: it is recorded with --provisional (what is built stays,
 *            and the owner sees it at the review as theirs to change);
 *   owner    --answer holds their words.
 * --provisional with no consult possible (off, or the sprint's cap is used) needs a quick
 * decision that ran and could not decide (or quick decisions off).
 * Without --change the code already follows the rule and the finding is closed. With --change
 * it becomes a defect that carries the rule: a fix step builds it, a round confirms it.
 */
function decideChoice(dataDir, { o, sprintId }) {
  const fail = (code, msg) => { process.stderr.write(`shipyard-data story-review: ${msg}\n`); process.exit(code); };
  const story = o._[0];
  if (!story || !isStoryId(story)) usage("decide needs a story id");
  const ids = [...new Set(idsOf(o.finding))];
  if (!ids.length) fail(2, "decide needs --finding <id[,id]> (the choice ids `story-review choices` lists)");
  const text = String(o.text ?? "").replace(/\s+/g, " ").trim();
  if (text.split(" ").filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 5) fail(2, `decide needs --text "<the rule>": one sentence, five words or more, that a reviewer can check code against`);
  if (text.length > 600) fail(2, "--text is one rule, 600 characters at most");
  const SOURCES = ["story", "quick", "consult", "owner"];
  if (!SOURCES.includes(o.source ?? "")) fail(2, `--source must be one of ${SOURCES.join("|")}`);
  const change = o.change === true, provisional = o.provisional === true;
  if (change && provisional) fail(2, "--provisional keeps what is built; it cannot go with --change");
  const ledger = readLedger(dataDir);
  const rounds = roundsOf(ledger.stories[story]);
  if (!rounds.length) fail(3, `${story} has no review round`);
  const picked = [];
  for (const id of ids) {
    const m = id.match(/-r(\d+)-(\d+)$/);
    const r = m && id.startsWith(`${story}-`) ? rounds.find((x) => x.round === Number(m[1])) : null;
    const f = r ? roundFindings(story, r)[Number(m[2]) - 1] : null;
    if (!f) fail(3, `${id} is not a finding of ${story}`);
    // A provisional line is the owner's to change: their word replaces it. Nothing else is decided twice.
    const replaces = !!f.decided && f.decided.provisional === true && o.source === "owner";
    if (f.decided && !replaces) fail(3, `${id} is decided already: ${f.decided.text}${f.decided.provisional ? " (provisional: only the owner's word changes it, --source owner --answer)" : ""}`);
    if (f.finding_class !== "choice") fail(3, `${id} is a ${f.finding_class}, not a choice: ${f.finding_class === "defect" ? "it gets a fix step" : "nothing is decided for it"}`);
    picked.push({ id, r, i: Number(m[2]) - 1, replaces });
  }
  // The event log writes whole seconds, a round has milliseconds: an event of the round's own second is after it.
  const roundAt = (r) => Math.floor(Date.parse(r.at) / 1000) * 1000;
  const since = Math.max(...picked.map((p) => roundAt(p.r)).filter(Number.isFinite));
  let evs = [];
  try { evs = readSprintEvents(dataDir, sprintId); } catch { evs = []; }
  const after = evs.filter((e) => !Number.isFinite(since) || Date.parse(e.ts) >= since);
  const about = (e) => [e.story, e.subject, e.feature].flatMap((v) => (Array.isArray(v) ? v : String(v ?? "").split(","))).map((x) => String(x).trim()).some((x) => x === story || ids.includes(x));
  const quick = after.filter((e) => e.type === "quick_decision" && about(e));
  const names = (e, id) => [e.subject, e.finding].flatMap((v) => (Array.isArray(v) ? v : String(v ?? "").split(","))).some((x) => String(x).trim() === id);
  const tsOf = (e) => Date.parse(e.ts);
  // A settled story's code is reviewed and done: a change to it is new work, never a defect slipped under a settled round.
  // --change makes a defect only while the story is open and the choice was never decided. On a settled story, or when
  // the owner replaces a provisional line, the rule is recorded with "the code does not do this yet": new work, shown
  // in the review as not done. Nothing settled is reopened (two reopen paths were built and each made a false green).
  // Each finding is judged by itself: one command over a decided and an undecided choice must not lose the undecided one's fix.
  const settledNow = storySettled(evs, story, sprintId).settled;
  // The owner's word over a line that was already decided is new work whatever the story's state: its round was routed
  // (or read as approve) without it, and a defect added under a wait is one the wait does not know (a false green, found in review).
  for (const p of picked) { p.differs = change && (settledNow || p.replaces || p.r.choices_decided === true); p.makeDefect = change && !p.differs; }
  const differs = picked.some((p) => p.differs), makeDefect = picked.some((p) => p.makeDefect);
  const differIds = picked.filter((p) => p.differs).map((p) => p.id), defectIds = picked.filter((p) => p.makeDefect).map((p) => p.id);
  if (differs && makeDefect) fail(3, `${differIds.join(", ")} ${differIds.length === 1 ? "was" : "were"} decided already (the change is new work) and ${defectIds.join(", ")} ${defectIds.length === 1 ? "was" : "were"} never decided (the change is a fix of this sprint): record them in two commands, so each line of the story says which it is. Nothing was recorded.`);
  const exactly = (e, id) => String(e.subject ?? "").trim() === id;
  let answer = "";
  let source = o.source;
  if (o.source === "owner") {
    answer = String(o.answer ?? "").replace(/\s+/g, " ").trim();
    if (!answer) fail(2, `--source owner needs --answer "<what the owner said>"`);
    if (provisional) fail(2, "the owner's word is not provisional");
  } else if (o.source === "story") {
    const quote = String(o.quote ?? "").replace(/\s+/g, " ").trim();
    // The story's own words: not its frontmatter, and not a line an earlier decide of the build wrote.
    const body = storyText(dataDir, story).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").split(/\r?\n/).filter((l) => !/^DECIDED \(build\b/.test(l.trim())).join("\n").replace(/\s+/g, " ");
    if (quote.length < 12 || !body.includes(quote)) fail(3, `--source story needs --quote "<the line of ${story} that decides it>", word for word (12 characters or more). A line that is not in the story decides nothing: use the quick decision or the consult`);
    if (provisional) fail(2, "a line of the story is not provisional");
  } else if (o.source === "quick") {
    // One decision per choice: it names the finding, and it is newer than that finding's round.
    const lacking = picked.filter((p) => !quick.some((e) => (e.decided === true || e.decided === "true") && exactly(e, p.id) && !(tsOf(e) < roundAt(p.r))));
    if (lacking.length) fail(3, `no quick decision that decided names ${lacking.map((p) => p.id).join(", ")} since its round; one decision settles one choice (\`shipyard-data decide --story ${story} --subject ${ids[0]} --question "…" --option "…" --option "…"\`). When it could not decide, go on to the consult`);
    if (provisional) fail(2, "a quick decision that decided is not provisional");
  } else {
    // The consult is this choice's: its events name the story or the finding (subject=<finding id>).
    // One consult may take several choices of a story at once, when its events name each (subject=<id>,<id>); naming the story alone is not naming the choice.
    const consultOf = (p) => {
      const d = after.map((e, i) => (e.type === "escalation_consult_dispatched" && names(e, p.id) && !(tsOf(e) < roundAt(p.r)) ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
      return { d, back: d >= 0 ? after.slice(d + 1).filter((e) => e.type === "escalation_consult_returned" && names(e, p.id)).pop() ?? null : null };
    };
    const cs = picked.map(consultOf);
    const di = cs.every((c) => c.d >= 0) ? 0 : cs.some((c) => c.d >= 0) ? 0 : -1;
    const back = cs.every((c) => c.back) ? (cs.map((c) => c.back).find((b) => String(b.confidence ?? "").trim().toLowerCase() === "low") ?? cs[0].back) : null;
    let esc = { enabled: true, cap: 6 };
    try { esc = readEscalation(dataDir); } catch { /* defaults */ }
    const used = evs.filter((e) => e.type === "escalation_consult_dispatched").length;
    const none = !esc.enabled || used >= esc.cap;
    if (provisional && picked.length > 1) {
      const sureFirst = picked.filter((p, i) => cs[i].back && String(cs[i].back.confidence ?? "").trim().toLowerCase() !== "low").map((p) => p.id);
      if (sureFirst.length) fail(3, `${sureFirst.join(", ")} ${sureFirst.length === 1 ? "has" : "have"} a consult that came back sure: record ${sureFirst.length === 1 ? "it" : "each"} by itself with that rule (no --provisional), and the others in their own command`);
    }
    if (!back) {
      let quickOn = true;
      try { quickOn = readQuickDecisions(dataDir); } catch { quickOn = true; }
      // Tried means tried on this choice: the latest quick decision that names the finding, since its round. One that decided is the decision.
      const lastQuick = (p) => quick.filter((e) => exactly(e, p.id) && !(tsOf(e) < roundAt(p.r))).pop() ?? null;
      const quickDecided = picked.filter((p) => { const q = lastQuick(p); return q && (q.decided === true || q.decided === "true"); }).map((p) => p.id);
      if (quickOn && quickDecided.length) fail(3, `a quick decision decided ${quickDecided.join(", ")}: that is the decision (record it with --source quick, no --provisional)`);
      const tried = !quickOn || picked.every((p) => lastQuick(p));
      // A consult that was sent and died (logged `escalation_consult_failed` for the finding) is no consult: with none left to run, the choice is kept as built.
      // Judged per finding: a sure answer is never thrown away with the others, and a finding whose consult never ran still owes it while one can run.
      const sureOnes = picked.filter((p, i) => cs[i].back && String(cs[i].back.confidence ?? "").trim().toLowerCase() !== "low").map((p) => p.id);
      if (sureOnes.length) fail(3, `${sureOnes.join(", ")} ${sureOnes.length === 1 ? "has" : "have"} a consult that came back sure: record ${sureOnes.length === 1 ? "it" : "each"} by itself with that rule (no --provisional), and the others in their own command`);
      const diedOf = (c, i) => c.d >= 0 && !c.back && after.slice(c.d + 1).some((e) => e.type === "escalation_consult_failed" && names(e, picked[i].id));
      const noneLeft = cs.every((c, i) => c.back || diedOf(c, i) || (c.d < 0 && none));
      if (!(noneLeft && tried)) fail(3, `no consult came back since round ${picked[0].r.round}${noneLeft ? ` and nothing is left to decide it with (no consult can run, or the one that was sent died): try the quick decision first, on this choice (\`shipyard-data decide --story ${story} --subject ${ids[0]} --question "…" --option "…" --option "…"\`); when it cannot decide, record this with --provisional` : cs.some((c) => c.d >= 0 && !c.back) ? `, and the one that was sent has no return: when its agent died, record that (\`shipyard-data events emit escalation_consult_failed pipeline=ship-execute subject=${ids[0]} reason=agent_died\`), try the quick decision, and when it cannot decide, record this with --provisional` : `: run the think-tier consult on the choice (the story's text, the readings, what the code does) with subject=${ids[0]} on its events, then record its rule here`}`);
      if (!provisional) fail(3, "no consult can run and the quick decision could not decide: record what is built with --provisional (the owner sees it at the review)");
      source = "none";
    } else {
      const low = String(back.confidence ?? "").trim().toLowerCase() === "low";
      if (low && !provisional) fail(3, `the consult came back with low confidence, so it cannot ${change ? "change the code" : "close this"}: record what is built as the rule with --provisional (no --change); the owner sees it at the review as theirs to change`);
      if (!low && provisional) fail(2, "the consult did not say low confidence: its rule is the decision (drop --provisional)");
    }
  }
  const sprint = sprintId ?? "";
  const line = source === "owner"
    ? `DECIDED: ${text} (owner, ${sprint} review finding ${ids.join(", ")}: "${answer.slice(0, 300)}")`
    : `DECIDED (build, ${source === "none" ? "no decider could settle it" : source}${provisional ? ", provisional: the owner's to change at the review" : ""}, ${sprint}, ${ids.join(", ")}): ${text}`;
  // A rule the code does not follow yet says so where every reviewer reads it, or the next round reports the code against it.
  const lineOut = differs ? `${line} (not built yet: new work, not a defect of this story)` : line;
  if (picked.some((p) => p.replaces)) supersedeDecision(dataDir, story, picked.filter((p) => p.replaces).map((p) => p.id));
  if (!appendDecision(dataDir, story, lineOut)) fail(3, `${story} has no story file to write the decision into`);
  const at = new Date().toISOString();
  for (const p of picked) {
    const list = [...(p.r.findings_list ?? [])];
    list[p.i] = { ...list[p.i], finding_class: p.makeDefect ? "defect" : "choice", decided: { text, source, at, ...(provisional ? { provisional: true } : {}), ...(p.makeDefect ? { change: true } : {}), ...(p.differs ? { code_differs: true } : {}), ...(answer ? { answer: answer.slice(0, 500) } : {}) } };
    p.r.findings_list = list;
    if (p.makeDefect) { p.r.defects = (Number(p.r.defects) || 0) + 1; p.r.choices = Math.max(0, (Number(p.r.choices) || 0) - 1); if (p.r.choice_flip) delete p.r.choice_flip; }
  }
  // The round that held nothing but choices (and criteria) reads as the approve it would have been, once the last is decided as built.
  const last = rounds[rounds.length - 1];
  let flipped = false, why = "";
  if (last.verdict === "changes" && last.choice_flip && !last.disposition && !openChoices(story, rounds).length && !Number(last.defects) && !Number(last.tidy) && !Number(last.findings_unparsed)) {
    const st = storySettled(evs, story, sprintId);
    // What the round's stamp could not know: a finding of an earlier round that became a defect after it was recorded.
    const lateDefects = rounds.slice(0, -1).flatMap((r) => roundFindings(story, r)).filter((f) => f.decided?.change && !(Date.parse(f.decided.at) < Date.parse(last.at))).map((f) => f.id);
    let survivors = 0;
    try { survivors = unresolvedSurvivors(dataDir, story); } catch { survivors = "unreadable"; }
    if (last.choice_flip !== "ok") why = last.choice_flip;
    else if (lateDefects.length) why = `${lateDefects.join(", ")} became ${lateDefects.length === 1 ? "a defect" : "defects"} after this round was recorded: ${lateDefects.length === 1 ? "it needs its" : "they need their"} fix step and a round after it`;
    else if (survivors === "unreadable" || survivors > 0) why = survivors === "unreadable" ? "the mutation record cannot be read" : `${survivors} unresolved mutation survivor${survivors === 1 ? "" : "s"}`;
    else if (!st.awaiting && owedDefects(story, rounds.slice(0, -1)).rounds.length) why = "earlier rounds still owe defects with no disposition";
    else {
      flipped = true;
      last.verdict_said = last.verdict_said ?? "changes";
      last.verdict = "approve";
      last.choices_decided = true;
      if (last.code === "FINDINGS") last.code = "CLEAN";
      ledger.stories[story] = { ...ledger.stories[story], verdict: "approve", code: last.code ?? ledger.stories[story].code };
    }
  }
  ledger.stories[story] = { ...ledger.stories[story], rounds };
  atomicWrite(ledgerPath(dataDir), JSON.stringify(ledger, null, 2) + "\n");
  try {
    logEvent(dataDir, "story_decided", { story, sprint, findings: ids, source, text: text.slice(0, 500), ...(provisional ? { provisional: true } : {}), ...(makeDefect ? { change: true } : {}), ...(differs ? { code_differs: true } : {}), ...(answer ? { answer: answer.slice(0, 300) } : {}) });
    // The quick decision logged its own decision when it ran: one line per choice under "Decisions made for you".
    if (o.source !== "quick") logEvent(dataDir, "execute_decision", { sprint, stage: "story_review", subject: story, source: source === "story" ? "rule" : source === "none" ? "parked" : source, decision: `${story}: ${provisional ? "kept as built, yours to change: " : ""}${text}`.slice(0, 500), rationale: `review finding ${ids.join(", ")}: a choice the story did not make${makeDefect ? "; the code changes to follow it" : differs ? "; the code does not do this yet: the change is new work" : "; the code already does this"}` });
    if (flipped) logEvent(dataDir, "story_reviewed", { story, sprint, verdict: "approve", spec: last.spec ?? "", gaps: last.gaps ?? "", code: last.code ?? "", code_findings: last.code_findings ?? "", design: last.design ?? "", design_findings: last.design_findings ?? "", head: last.head ?? "", round: last.round, coverage: last.coverage, unread: (last.unread ?? []).length, findings: last.findings ?? "", ...(last.not_reproduced?.length ? { not_reproduced: last.not_reproduced } : {}), ...(last.confirm_head !== undefined && last.confirm_head !== "" ? { confirm_head: last.confirm_head, confirm_waits: idsOf(last.confirm_waits), confirm_note: last.confirm_note ?? "", ...(last.confirm_unknown ? { confirm_unknown: true } : {}) } : {}), findings_file: last.findings_file ?? "", defects: 0, tidy: 0, ...(last.criteria ? { criteria: last.criteria } : {}), choices: last.choices ?? 0, choices_decided: true, ...(last.open_steps?.length ? { open_steps: last.open_steps } : {}) });
  } catch { /* best-effort */ }
  process.stdout.write(`${story}: ${ids.join(", ")} decided${provisional ? " (provisional: kept as built, the owner's to change at the review)" : ""}; written into the story's Decision Log\n`);
  if (differs) process.stdout.write(`${story}: ${differIds.join(", ")}: the code does not do this yet, and ${settledNow ? "a settled story" : "a line that was already decided"} is not reopened: file the change as new work (a task or a bug story through /ship-discuss). The review lists it as not done.\n`);
  if (makeDefect) process.stdout.write(`${story}: the code must change to follow it: ${defectIds.join(", ")} ${defectIds.length === 1 ? "is" : "are"} now a defect that carries the rule (\`shipyard-data story-review fixes ${story} --round ${picked[0].r.round} --probe "<cmd>" --out <file>\`, then \`sprint fix-step add --input <file>\` and \`story-review disposition ${story} --via patch_steps\`)\n`);
  const left = openChoices(story, rounds);
  if (left.length) process.stdout.write(`${story}: still open: ${left.map((c) => c.id).join(", ")}\n`);
  else if (flipped) { const after2 = storySettled(readSprintEvents(dataDir, sprintId), story, sprintId); process.stdout.write(`${story}: round ${last.round} held nothing to fix: it reads as approve${after2.settled ? "; settled" : after2.waits ? `; still waits: ${after2.waits}` : ""}\n`); }
  else if (why) process.stdout.write(`${story}: round ${last.round} stays changes: ${why}. Nothing in it is left to fix: record the round again with every reviewer's saved return (\`story-review record ${story} … --returns\`); do not send it to fix steps.\n`);
}

/** One finding as a line of a fix step; a classed one is fixed everywhere in the story's files. */
function findingLine(f) {
  return `- ${f.file ? `${f.file}${f.line ? `:${f.line}` : ""}: ` : ""}${f.summary || "(no summary)"}${f.decided?.text ? ` DECIDED, build exactly this: ${f.decided.text}` : ""}${f.class ? ` (class ${f.class}: fix every instance in the story's files, not only this line)` : ""}`;
}

/** finding id -> the live fix step that holds it: in the plan's waves and not blocked, parked, needing attention or cancelled. */
function liveHeld(dataDir, story, info, findings = []) {
  const held = stepsHolding(dataDir, story, findings);
  const inPlan = new Set((info?.waves ?? []).flatMap((w) => w.tasks));
  const status = allStepStatus(dataDir);
  const out = new Map();
  for (const [id, step] of held) if (inPlan.has(step) && !["blocked", "parked", "needs-attention", "cancelled"].includes(status.get(step))) out.set(id, step);
  return out;
}

/** finding id -> the fix step that holds it, from `patch_step_created` events of the story. */
function stepsHolding(dataDir, story, findings = []) {
  let evs = [];
  try { evs = readSprintEvents(dataDir, sprintInfo(dataDir)?.id ?? null); } catch { evs = []; }
  return heldByMutant(findingsHeld(evs, story, dataDir), findings);
}

/** Findings of a round that no fix step holds yet: their ids. */
function uncoveredFindings(dataDir, story, round) {
  const found = roundFindings(story, round);
  const held = stepsHolding(dataDir, story, found);
  return found.filter((f) => f.finding_class !== "criterion" && f.finding_class !== "choice").map((f) => f.id).filter((id) => !held.has(id));
}

/**
 * The story's unresolved mutants as findings of every round: class defect, on
 * the story's test file (the fix changes a test, never the code), with every
 * test file of the story as the fix step's files. A survivor stays open until
 * a recheck kills it: a fix step that holds it does not close it (the next
 * round still lists it, and a confirming round waits on it), and a recheck
 * that ran on red tests confirmed nothing.
 */
function survivorFindings(dataDir, story) {
  if (!mutationOn(dataDir)) return [];
  const { rec } = readMutationState(dataDir, story);
  const open = unresolved(rec);
  if (!open.length) return [];
  const tests = (rec.test_files ?? []).filter(Boolean);
  const red = rec.recheck?.baseline === "red" ? `; the last recheck confirmed nothing: the story's tests failed without a mutant (exit ${rec.recheck.exit ?? "?"}), make them green and recheck again` : "";
  return open.map((m) => ({
    file: tests[0] ?? null, line: null, concern: "mutation", kind: "defect", class: "mutation-survivor", finding_class: "defect", mutant: m.id,
    touches: tests,
    summary: `mutation survivor ${survivorLine(m)}${m.result === "survived" ? "" : ` (rechecked, not killed: ${m.result === "stale" ? "its line changed" : m.result})`}: the story's tests stay green when this line changes; make a test fail for it (never change the code to suit the test), then \`shipyard-data mutation recheck --story ${story}\`${red}`,
  }));
}

/** The story's parked steps of the running sprint (named in the round's warning). */
function parkedSteps(dataDir, info, story) {
  const ids = (info?.waves ?? []).flatMap((w) => w.tasks);
  const owners = stepOwners(dataDir, ids);
  return ids.filter((id) => owners.get(id)?.story === story && owners.get(id)?.status === "parked");
}

/** The story's steps of the running sprint that are not done (a confirming round waits for them). */
function openSteps(dataDir, info, story) {
  const ids = (info?.waves ?? []).flatMap((w) => w.tasks);
  const owners = stepOwners(dataDir, ids);
  return ids.filter((id) => owners.get(id)?.story === story && !STEP_CLOSED.includes(owners.get(id)?.status));
}

/**
 * Work out one round from the saved returns: coverage of its sweep list, its
 * findings (kept in one file), and for a later round which findings were
 * missed earlier or written by the fix. Never refuses: anything it cannot
 * read is recorded as unknown and warned.
 */
async function recordRound(dataDir, { story, prior, repo, head, returns, info, warn }) {
  const roundNo = prior.length + 1;
  const parsed = [];
  const texts = [];
  let unreadable = 0;
  for (const p of String(returns ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    let t = null;
    try { t = readFileSync(p, "utf8"); } catch { unreadable += 1; warn(`--returns ${p} cannot be read; this round's coverage leaves it out`); continue; }
    texts.push(`<!-- return: ${p} -->\n${t.trimEnd()}\n`);
    const pr = parseReturn(t);
    pr.path = p;
    parsed.push(pr);
  }
  // A return that says it holds findings and has none in the block shape: unknown, never 0.
  let unparsed = 0;
  for (const pr of parsed) {
    if (!pr.says_findings || pr.findings.length) continue;
    const n = Number(pr.claimed) > 0 ? Number(pr.claimed) : 1;
    unparsed += n;
    warn(`${pr.path}: the return says it holds ${pr.claimed ? `${pr.claimed} findings` : "findings"}, and they are not in the block shape (\`[concern] summary\` then \`  file: path:line\`), so none was read; this round's findings are recorded as unknown`);
  }
  const n = await nextRound(dataDir, story, { head });
  const sweep = n.files;
  const ctx = pathContext(dataDir);
  const cov = coverageOf({ sweep, returns: parsed, ctx });
  const findings = parsed.flatMap((r) => r.findings).map((f) => ({ ...f, finding_class: findingClass(f) }));
  // The done list runs on the story's own files; a failing rule is a finding (class by rule). Never refuses.
  let done = null;
  try { done = await storyDone(dataDir, story, { head }); } catch (e) { warn(`the done list could not be run (${String(e?.message ?? e).slice(0, 200)}); recorded without it`); }
  // Every round holds the story's unresolved mutation survivors: a defect in the TEST, on its test file,
  // open until a recheck kills it (a fix step that holds it does not close it).
  for (const f of survivorFindings(dataDir, story)) findings.push(f);
  for (const r of done?.rules ?? []) if (r.state === "fail") findings.push({ file: r.at?.file ?? null, line: r.at?.line ?? null, summary: `done rule: ${r.text} (${r.check})${r.detail ? `: ${r.detail}` : ""}`, concern: "done", source: "done-rule", kind: r.class, class: null, finding_class: r.class });
  const notReproduced = [...new Set(parsed.flatMap((r) => r.notReproduced ?? []))];
  const fields = { round: roundNo, sweep: sweep ?? null, read: cov.read, unread: cov.unread, coverage: cov.coverage, not_read: parsed.flatMap((r) => r.notRead), findings: unparsed ? null : parsed.length || done?.fail ? findings.length : null, findings_list: findings, missed_earlier: null, in_fix: null, findings_file: null, ...(unparsed ? { findings_unparsed: unparsed } : {}), ...(notReproduced.length ? { not_reproduced: notReproduced } : {}), ...(done ? { done } : {}) };
  const notes = [];
  if (unparsed) notes.push(`findings not parsed (${unparsed} said)`);
  if (findings.length) {
    fields.defects = findings.filter((f) => f.finding_class === "defect").length;
    fields.criteria = findings.filter((f) => f.finding_class === "criterion").length;
    fields.choices = findings.filter((f) => f.finding_class === "choice").length;
    fields.tidy = findings.length - fields.defects - fields.criteria - fields.choices;
    if (!fields.choices) delete fields.choices;
    notes.push(`${fields.defects} defect, ${fields.tidy} tidy${fields.criteria ? `, ${fields.criteria} criteri${fields.criteria === 1 ? "on" : "a"} the story does not have` : ""}${fields.choices ? `, ${fields.choices} choice${fields.choices === 1 ? "" : "s"} the story does not make` : ""}`);
  }
  // A confirming round is meant for the fixed head: steps of the story still open make it confirm nothing.
  if (roundNo > 1) {
    const open = openSteps(dataDir, info, story);
    if (open.length) { fields.open_steps = open; warn(`steps of ${story} still open: ${open.join(", ")}; this round is kept, and it confirms the fix only once they are done (review again then)`); }
    const parkedNow = parkedSteps(dataDir, info, story);
    if (parkedNow.length) warn(`fix step${parkedNow.length === 1 ? "" : "s"} of ${story} parked: ${parkedNow.join(", ")}. A parked step is not done, so a finding it holds still waits: add a new fix step for it (\`shipyard-data sprint fix-step add\`), or close it with \`story-review disposition ${story} --via no_change\` when a round could not reproduce it`);
  }
  if (texts.length) {
    const rel = join("sprints", "current", "story-reviews", `${story}-round-${roundNo}.md`);
    try {
      mkdirSync(join(dataDir, "sprints", "current", "story-reviews"), { recursive: true });
      atomicWrite(join(dataDir, rel), `# ${story} review round ${roundNo}\n\n${texts.join("\n")}`);
      fields.findings_file = rel;
    } catch { warn(`the findings file of round ${roundNo} could not be written`); }
  }
  if (cov.coverage === "unknown") warn(`round ${roundNo} of ${story}: coverage unknown: no reviewer return said what it READ (pass the saved returns with --returns; each reviewer ends with READ: and NOT_READ: lines)`);
  else if (cov.coverage === "partial") notes.push(`partial sweep: not read by any reviewer of this round: ${cov.unread.join(", ")}`);
  else notes.push("full sweep");
  if (roundNo > 1) {
    const last = prior[prior.length - 1];
    const earlierRead = prior.flatMap((r) => r.read ?? []);
    const hunks = repo && last.head && isCommit(repo, last.head) && head ? diffHunks(repo, `${last.head}..${head}`) : null;
    const marked = classifyFindings(findings, { earlierRead, hunks, ctx });
    fields.findings_list = marked;
    if (!hunks) {
      const whose = !repo ? "no repository is known" : head && !isCommit(repo, head) ? `this round's head ${head} is not a commit in the repository` : `round ${roundNo - 1}'s head ${last.head ?? "(none recorded)"} cannot be read in the repository`;
      warn(`round ${roundNo} of ${story}: missed earlier: unknown (${whose}, so the fix diff is unknown)`);
    }
    else {
      fields.missed_earlier = marked.filter((f) => f.missed_earlier).length;
      fields.in_fix = marked.filter((f) => f.in_fix).length;
      notes.push(`${fields.findings ?? 0} finding${fields.findings === 1 ? "" : "s"}, ${fields.missed_earlier} missed earlier, ${fields.in_fix} inside the fix diff`);
    }
    // Fix work stays in the step list: commits since the last round that name no step.
    if (repo && last.head && isCommit(repo, last.head)) {
      try {
        const { unledgeredCommits } = await import("./fix-step.mjs");
        const u = unledgeredCommits(dataDir, { base: last.head, head: head ?? "HEAD" });
        if (!u.unknown && u.count > 0) warn(`${u.count} commit${u.count === 1 ? "" : "s"} since round ${roundNo - 1} name${u.count === 1 ? "s" : ""} no step: review fixes belong in fix steps (\`shipyard-data sprint fix-step add\`), built by a Shipyard builder. \`shipyard-data sprint fix-step outside --base ${String(last.head).slice(0, 12)}\` lists them`);
      } catch { /* a count, never a refusal */ }
    }
  }
  // What the saved returns account for: read by the criteria-only rule, which must know that no reviewer's findings are missing.
  const acct = { unreadable, returns: parsed.map((pr) => ({ gap: pr.gap === true, tester: pr.perspective === "tester", claimed: pr.claimed, n: pr.findings.length })) };
  return { fields, summary: notes.join("; "), acct };
}

/**
 * Why a round whose saved findings are all criteria cannot be read as approve: "" when the saved
 * returns account for every reviewer the caller says ran. A missing return is an unknown, never a
 * zero (an independent review settled a story this way with the code reviewer's two bugs unsaved).
 */
function criteriaOnlyGap({ acct, spec, gaps, codeFindings }) {
  if (!acct) return "no saved return was read";
  if (acct.unreadable) return `${acct.unreadable} of the --returns files could not be read`;
  const short = acct.returns.find((r) => r.claimed === null || r.claimed > r.n);
  if (short) return short.claimed === null ? "a saved return does not say how many findings it holds (its FINDINGS: or GAP_COUNT: line)" : `a saved return says it holds ${short.claimed} findings and ${short.n} could be read`;
  const review = acct.returns.filter((r) => !r.gap && !r.tester);
  const gap = acct.returns.filter((r) => r.gap);
  const need = (spec !== undefined ? 1 : 0) + 1;
  if (review.length < need) return `${need} reviewer returns were expected (${spec !== undefined ? "spec review and " : ""}code review) and ${review.length} ${review.length === 1 ? "was" : "were"} saved`;
  if (gaps !== null && !gap.length) return "the gap analysis was counted (--gaps) and its return was not saved";
  if (gaps !== null && gaps > gap.reduce((n, r) => n + r.n, 0)) return `--gaps ${gaps} is more than the gap return holds`;
  if (codeFindings !== null && codeFindings > review.reduce((n, r) => n + r.n, 0)) return `--code-findings ${codeFindings} is more than the saved reviewer returns hold`;
  return "";
}
