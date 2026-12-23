/**
 * Stop hook: the explanation is in the chat, now the card.
 *
 * The owner's rule: a 15-second summary and a picture in the chat, then the
 * question card. The card hook (`unattended-ask`) can only see text that is
 * in an EARLIER message than the card. Two ways of getting it there were
 * tried live and both failed often:
 *
 *   - "write the text, run a small command, then ask": the session wrote the
 *     explanation in its reasoning (the person sees one grey summary line of
 *     it), or sent text, command and card as one message; either way the
 *     card was refused, twice in a row, and the session gave up and asked in
 *     plain text.
 *   - a command that hands the text back "to be written as it is": the tool
 *     result was taken for the chat.
 *
 * What a session does reliably is write its last message as text. So the
 * route is: end the turn on the explanation, with `Question follows.` as its
 * last line. This hook sees that line, refuses the stop, and the session
 * asks the card in its next message.
 *
 * Probed (CLI 2.1.325): the Stop input carries `last_assistant_message`
 * (that message is not in the transcript file yet). `decision: "block"`
 * continues the turn but the person sees "Stop hook error: …" and
 * `suppressOutput` does not hide it; `hookSpecificOutput.additionalContext`
 * continues it too, shows "Stop hook feedback: …" and is recorded as an
 * attachment (`hook_additional_context`), not as a user entry. So that is
 * what this hook returns, and the text is one short line.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transcriptTail, textOf, blocksOf, commandStart, explainProblems, lastPersonTurn, cardAbove, SHIPYARD_COMMAND, QUESTION_FOLLOWS, endsWithMarker, heldAskPending, personSince } from "./unattended-ask.mjs";
import { readState, sourcesOwed } from "../discuss-questions.mjs";
import { readEvents } from "../terminal-gate.mjs";
import { logEvent } from "../_hook_lib.mjs";
import { noteAvailable } from "./source-ledger.mjs";
import { stageOf } from "../quick.mjs";
import { parseFrontmatter } from "../terminal-gate.mjs";
import { WAKE_COMMAND } from "../wake.mjs";
import { oldAgents, oldAgentsLines } from "../agents.mjs";
import { noteAgentTokens } from "../agent-tokens.mjs";

export const HANDED_BACK = "Shipyard: the explanation is shown. Ask the question card now, with nothing written first.";
const handBack = (e) => (e?.type === "attachment" && e.attachment?.type === "hook_additional_context" && /Stop$/.test(String(e.attachment?.hookEvent ?? "")) && (e.attachment.content ?? []).some((c) => /^Shipyard:/.test(String(c))))
  || (e?.type === "user" && /^Stop hook feedback:\s*Shipyard:/.test(textOf(e).trim()));
const MAX_HAND_BACKS = 2; // per question: never a loop

export function decideStop(hookInput) {
  if (!hookInput) return null;
  const last = String(hookInput.last_assistant_message ?? "").trim();
  if (!endsWithMarker(last)) return null;
  const entries = transcriptTail(hookInput) ?? [];
  const cmd = commandStart(entries, hookInput);
  if (!cmd || !SHIPYARD_COMMAND.test(cmd.name)) return null;
  // hand-backs since the last card (or since the command began)
  let from = cmd.start;
  for (let i = entries.length - 1; i > cmd.start; i--) { if (blocksOf(entries[i]).some((b) => b.type === "tool_use" && b.name === "AskUserQuestion")) { from = i; break; } }
  const handed = entries.slice(from + 1).filter(handBack).length;
  if (handed >= MAX_HAND_BACKS) return null;
  const problems = explainProblems(last);
  // The marker alone, after a held card: "my explanation is already above that card". By now the file holds what
  // was written in the held card's own message, so this hook can tell. It was there as text: the card is handed
  // back and nothing is written twice. It was not (it was reasoning): say so here, as feedback, not as a second
  // red error on the card.
  if (problems.length && !last.split("\n").some((l) => l.trim() && !endsWithMarker(l))) {
    const above = cardAbove(entries, lastPersonTurn(entries, cmd.start));
    if (above && above.text.trim() && !explainProblems(above.text).length) return { kind: "ask", reason: HANDED_BACK, same_message: true };
    if (above) return { kind: "rewrite", problems, reason: `Shipyard: the explanation of this question is not on screen yet: no message above the card holds it, and the person sees only messages. Write it now as your message (a summary of 40 words or fewer first, then a table, a diagram or an example), ending with the line "${QUESTION_FOLLOWS}".` };
  }
  if (problems.length) {
    return { kind: "rewrite", problems, reason: `Shipyard: not ready for the question card: ${problems.join("; and ")}. Write it again as your message (summary of 40 words or fewer first, then a table, diagram or example), ending with the line "${QUESTION_FOLLOWS}".` };
  }
  return { kind: "ask", reason: HANDED_BACK };
}

/**
 * A discussion does not stop halfway (4.0.1).
 *
 * The owner, on a real discussion: "ship-discuss stopped halfway". One story
 * was waiting on a fact only they had; the session ended its turn on a plain
 * "Want that?" with the critic not run, no approval card shown and nothing
 * finalized, though none of that depended on the open point. Asked why, it
 * answered "the remaining steps don't depend on S002" and carried on.
 *
 * So: while this session holds the discuss lock, a turn that ends without a
 * question card on its way is handed back once. The lock is the state: a
 * finished or paused discussion has released it. Not handed back: research or
 * a critic still running in the background (the session is woken when it
 * returns), another command typed since, and a second time in a row (the
 * session has been told; it may have a reason this hook cannot see).
 */
export const UNFINISHED = "Shipyard: this discussion is not finished.";
const STOP_PLAIN = "To stop here on purpose, pause it: shipyard-data discuss-questions pause, then shipyard-data lock release discuss --skill ship-discuss.";
// What `lock release discuss` asks for before it lets go, keyed by `sourcesOwed(...).missing`.
const STOP_OWED = Object.freeze({
  registry: "To stop here on purpose, first ask the owner once where this project's knowledge lives (shipyard-data sources suggest prints the question) and record the answer, then shipyard-data lock release discuss --skill ship-discuss.",
  sources: "To stop here on purpose, first record where the research looked, one line per source this project names (shipyard-data discuss-questions sources --looked|--skipped|--unreachable \"<name>: …\"), then shipyard-data lock release discuss --skill ship-discuss.",
  person: "To stop here on purpose, first ask the person whether a document exists that this session cannot reach and record the answer (shipyard-data discuss-questions sources --person-said \"<their answer>\"), then shipyard-data lock release discuss --skill ship-discuss.",
});
export function decideUnfinished(dataDir, hookInput) {
  if (!dataDir || !hookInput) return null;
  const session = String(hookInput.session_id ?? "").trim();
  if (!session) return null;
  let lock = null;
  try { lock = JSON.parse(readFileSync(join(dataDir, ".active-discuss.json"), "utf8")); } catch { return null; }
  if (!lock || !lock.skill || lock.cleared || String(lock.session_id ?? "") !== session) return null;
  if (endsWithMarker(String(hookInput.last_assistant_message ?? "").trim())) return null; // the card is on its way
  const entries = transcriptTail(hookInput) ?? [];
  const cmd = commandStart(entries, hookInput);
  if (cmd && !/(^|:)ship-(discuss|quick)$/.test(cmd.name)) return null; // the person ran something else in this session (a quick run's discussion is typed as /ship-quick)
  const state = readState(dataDir);
  const topic = state.current ? state.topics[state.current] : null;
  if (topic?.research?.state === "running") return null; // waiting for a background agent, not for nothing
  const since = lastPersonTurn(entries, cmd ? cmd.start : -1);
  // A helper started in the background in this stretch (a critic, a deep-dive) will wake the session when it
  // returns: ending the turn to wait for it is not stopping halfway. Seen live: the hand-back fired while the
  // session waited for the critic it had just dispatched.
  if (entries.slice(since + 1).some((e) => blocksOf(e).some((b) => b.type === "tool_use" && b.name === "Agent" && (b.input?.run_in_background === true || b.input?.run_in_background === "true")))) return null;
  if (entries.slice(since + 1).some((e) => handBack(e) && JSON.stringify(e).includes(UNFINISHED))) return null;
  const asked = topic?.questions?.find((q) => q.status === "asked");
  let owed = null;
  try { owed = sourcesOwed(dataDir, lock.owed_since ?? lock.started ?? null, readEvents(dataDir, 5000), { began: lock.started ?? lock.owed_since ?? null }); } catch { owed = null; }
  return {
    kind: "unfinished",
    reason:
      `${UNFINISHED} ${asked ? `${asked.id} is handed out and not asked yet: ask it. ` : ""}` +
      "Do every remaining step that does not depend on the person now (when one story is waiting on them, carry on with the others: critic, approval, finalize). " +
      "Ask what only they can decide as a question card, never as a plain-text question at the end of a turn. " +
      (STOP_OWED[owed?.missing] ?? STOP_PLAIN),
  };
}

/**
 * A quick run does not stop between its stages (after 4.0.6).
 *
 * `/ship-quick` runs four commands in a row on one item. Each of them was
 * written to end by naming the next command and stopping; in a quick run the
 * next one starts by itself. So: a turn that ends while this session's run is
 * BETWEEN commands (no lock of the run is held) and has a next stage that
 * needs no answer from the person is handed back once, with that stage.
 *
 * Inside a command nothing changes: its own rules decide when it may stop.
 * Not handed back: the discussion stage with no discussion running (it was
 * paused, or it waits on a fact only the person has), a paused or escalated
 * build, another command typed since, and a second time in a row.
 */
export const QUICK_GOES_ON = "Shipyard: this quick run is not finished.";
const lockHeld = (dataDir, name) => { try { const o = JSON.parse(readFileSync(join(dataDir, name), "utf8")); return Boolean(o && o.skill && !o.cleared); } catch { return false; } };
export function decideQuick(dataDir, hookInput) {
  if (!dataDir || !hookInput) return null;
  const session = String(hookInput.session_id ?? "").trim();
  if (!session) return null;
  const s = stageOf(dataDir);
  if (!s || s.info.state !== "active" || String(s.info.session ?? "") !== session) return null;
  if (!["plan", "build", "task", "review", "finish"].includes(s.stage)) return null;
  if ([".active-discuss.json", ".active-session.json", ".active-execution.json"].some((f) => lockHeld(dataDir, f))) return null; // a command is running: its rules
  if (endsWithMarker(String(hookInput.last_assistant_message ?? "").trim())) return null; // a card is on its way
  if (s.stage === "build") {
    let st = "";
    try { st = String(parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"), "utf8")).status ?? "").trim(); } catch { st = ""; }
    if (st === "paused" || st === "escalated") return null; // it stopped to ask: the person's turn
  }
  const entries = transcriptTail(hookInput) ?? [];
  const cmd = commandStart(entries, hookInput);
  if (cmd && !/(^|:)ship-quick$/.test(cmd.name)) return null; // the person ran something else in this session
  const since = lastPersonTurn(entries, cmd ? cmd.start : -1);
  if (entries.slice(since + 1).some((e) => handBack(e) && JSON.stringify(e).includes(QUICK_GOES_ON))) return null;
  return { kind: "quick", stage: s.stage, reason: `${QUICK_GOES_ON} It is at "${s.stage}" and nothing is running. Run shipyard-data quick next and do what it says, now. To stop here on purpose, tell the person in one line that the run stays open on branch ${s.info.branch} and that /ship-quick carries on with it.` };
}

/**
 * A build does not end a turn mid-sprint without a wake-up of its own (4.0.8).
 *
 * On a real sprint the build session ended its turn on "I'm waiting for it to
 * finish" and stood still for 93 minutes: what it waited for had been started
 * by a helper that had already handed back, so its end was reported to nobody.
 * A goal was set and did not help (it is judged only when the session stops,
 * and it had put the judgement off because background work was running).
 *
 * Probed on CLI 2.1.327: the Stop input carries `background_tasks`, each with
 * `type` (`shell`, `subagent`, `teammate`, `monitor`), `status` and, for a
 * shell, its `command`. A named agent stays listed as running after it has
 * handed back, so the list cannot say whether anything will still report.
 * The end of a background command the session started itself does wake it.
 *
 * So: while this session's build is in progress past readiness, a turn that
 * ends with no `shipyard-data wake` running in the background is handed back.
 * The session does what is ready, or starts the wake-up and ends the turn; when
 * the wake-up ends it looks at the work itself. Not handed back: a helper's own
 * stop, a card on its way, a paused or escalated build, a session of a CLI that
 * does not send the list, and a third time in a row. A turn the person started
 * is no exception: the first turn of every build is one (they typed the
 * command), and the first live run of this rule ended exactly there with
 * nothing to wake it. A person who wants the build to stop pauses it.
 */
export const BUILD_GOES_ON = "Shipyard: this sprint's build is not finished.";
const BEFORE_BUILDERS = /^(preflight|salvage|load|readiness|terminal_)/;
const startsTurn = (e) => e?.type === "user" && !blocksOf(e).some((b) => b.type === "tool_result") && textOf(e).trim() && !/^Stop hook feedback:/.test(textOf(e).trim());
export function decideExecute(dataDir, hookInput) {
  if (!dataDir || !hookInput || hookInput.agent_type || hookInput.agent_id) return null; // a helper's stop is not the build's
  const session = String(hookInput.session_id ?? "").trim();
  if (!session) return null;
  let fm;
  try { fm = parseFrontmatter(readFileSync(join(dataDir, "sprints", "current", "EXECUTE-CURSOR.md"), "utf8")); } catch { return null; }
  const status = String(fm.status ?? "").trim();
  if ((status !== "in_progress" && status !== "paused") || String(fm.terminal ?? "").trim() === "true") return null;
  if (String(fm.session_id ?? "").trim() !== session) return null; // another session runs this sprint
  const stage = String(fm.stage ?? "").trim();
  if (!stage || BEFORE_BUILDERS.test(stage)) return null;
  if (status === "paused") {
    // A pause the build made only to ask, whose card was held: nothing would wake it, so the turn is handed back once or twice.
    let held = null;
    try { held = heldAskPending(dataDir, session); } catch { held = null; }
    if (held === null) return null;
    const tail = transcriptTail(hookInput) ?? [];
    if (!tail.length || personSince(tail, held)) return null; // nothing to judge by, or the person spoke since the hold: the pause is theirs now
    let from = -1;
    for (let i = tail.length - 1; i >= 0; i--) if (startsTurn(tail[i])) { from = i; break; }
    if (tail.slice(from + 1).filter((e) => handBack(e) && JSON.stringify(e).includes(BUILD_GOES_ON)).length >= 2) return null;
    return { kind: "build", stage, reason: `${BUILD_GOES_ON} It paused itself at "${stage}" to ask a question, and the question was held: the build decides it. Use the decision ladder the hold named (the story's own words, then shipyard-data decide --story, then the consult), log the decision, then take the pause back (shipyard-data cursor resume execute) and go on.` };
  }
  const tasks = hookInput.background_tasks;
  if (!Array.isArray(tasks)) return null; // an older CLI: nothing to judge by
  if (tasks.some((t) => t?.type === "shell" && t?.status === "running" && WAKE_COMMAND.test(String(t?.command ?? "")))) return null;
  if (endsWithMarker(String(hookInput.last_assistant_message ?? "").trim())) return null; // a card is on its way
  const entries = transcriptTail(hookInput) ?? [];
  const cmd = commandStart(entries, hookInput);
  if (cmd && cmd.start >= 0 && /--single-tick\b/.test(textOf(entries[cmd.start]))) return null; // one stage was asked for, for debugging
  let turn = -1;
  for (let i = entries.length - 1; i >= 0; i--) if (startsTurn(entries[i])) { turn = i; break; }
  if (entries.slice(turn + 1).filter((e) => handBack(e) && JSON.stringify(e).includes(BUILD_GOES_ON)).length >= 2) return null;
  return {
    kind: "build", stage,
    reason:
      `${BUILD_GOES_ON} It is at "${stage}". Do the next thing that is ready, now. ` +
      "When all that is left is waiting (builders, a review, a job on another machine), start your own wake-up before you end the turn: " +
      "one Bash call, `shipyard-data wake`, with run_in_background: true; then end the turn with no message. One is enough: while it runs, later turns end without starting another. " +
      "When it ends you are woken: look at what you waited for yourself, a helper that has handed back will not tell you. " +
      "To stop on purpose: shipyard-data cursor pause execute --note \"<why>\"." + oldAgentsNote(dataDir),
  };
}

/** Agents running past the limit, as a note for the hand-back ("" when none or unreadable). */
function oldAgentsNote(dataDir) {
  try { const lines = oldAgentsLines(oldAgents(dataDir)).trim(); return lines ? ` ${lines}` : ""; } catch { return ""; }
}

/**
 * A helper hands back when its command has ended, not before (4.0.8).
 *
 * The other half of the same morning: the helper started a job, armed eight
 * background waits and watchers on it, and handed back "still running". Each
 * of its foreground waits had run into the ten-minute limit of a tool call and
 * been moved to the background, where it reported to nobody.
 *
 * Probed on CLI 2.1.327: a named agent's stop arrives here as `Stop` with
 * `agent_type` and its own `background_tasks`; an unnamed one as
 * `SubagentStop` with `agent_id`, `agent_transcript_path` and the whole
 * session's list, so only what its own transcript started is counted.
 * `TeammateIdle` cannot hold an agent (its text is not acted on).
 */
export const HELPER_WAITS = "Shipyard: a command you started is still running";
// The last form is a script's shell call (Code Mode, probed on CLI 2.1.355): "… It went on as task <id>".
const STARTED_ID = /(?:running in background with ID: |moved to the background \(ID: |Monitor started \(task |It went on as task )([A-Za-z0-9_-]+)/g;
export function decideHelper(hookInput) {
  if (!hookInput || !/(^|:)shipyard-[a-z-]+$/.test(String(hookInput.agent_type ?? ""))) return null;
  const tasks = hookInput.background_tasks;
  if (!Array.isArray(tasks)) return null;
  let mine = tasks.filter((t) => t?.status === "running" && (t.type === "shell" || t.type === "monitor"));
  if (!mine.length) return null;
  const own = hookInput.agent_transcript_path ? { ...hookInput, transcript_path: hookInput.agent_transcript_path } : hookInput;
  const entries = transcriptTail(own) ?? [];
  if (hookInput.agent_id) { // the session's whole list: keep what this agent started
    const ids = new Set();
    for (const e of entries) for (const b of blocksOf(e)) if (b.type === "tool_result") for (const m of JSON.stringify(b.content ?? "").matchAll(STARTED_ID)) ids.add(m[1]);
    // A call made from a script has an empty result text; the id is on the line's own record of the call.
    for (const e of entries) { const id = e?.toolUseResult?.backgroundTaskId; if (typeof id === "string" && id) ids.add(id); }
    mine = mine.filter((t) => ids.has(String(t.id)));
    if (!mine.length) return null;
  }
  if (entries.filter((e) => handBack(e) && JSON.stringify(e).includes(HELPER_WAITS)).length >= 3) return null; // it was told; it may know why it cannot wait
  const what = mine.slice(0, 3).map((t) => String(t.description || t.command || t.id).replace(/\s+/g, " ").slice(0, 60)).join("; ");
  return {
    kind: "helper", count: mine.length,
    reason:
      `${HELPER_WAITS} (${what}${mine.length > 3 ? `; and ${mine.length - 3} more` : ""}). Do not hand back yet: once you have, nobody is told how it ends, and the build waits for nothing. ` +
      "Wait for it in the foreground, now: `shipyard-data wake --until-file <the file it writes when it ends>` or `shipyard-data wake --until \"<a command that succeeds once it has ended>\"`, as one Bash call with a timeout of 600000 ms. " +
      "Exit 75 means not yet: run the same call again, as often as it takes, and start no further background commands or watchers. Your next words to the build are the result. " +
      "If it can never end, stop it and say so in your return.",
  };
}

export function run(hookInput, env) {
  const dataDir = (env && env.SHIPYARD_DATA) || process.env.SHIPYARD_DATA;
  try { noteAvailable(dataDir, hookInput); } catch { /* best-effort: which sources this session can search */ }
  if (hookInput?.agent_type) { try { noteAgentTokens(dataDir, hookInput); } catch { /* best-effort: the cost estimate's history */ } }
  let v = null;
  try { v = decideHelper(hookInput); } catch { v = null; }
  if (!v && (hookInput?.agent_type || hookInput?.agent_id)) return 0; // a helper's stop: the rules below are the main session's
  if (!v) { try { v = decideStop(hookInput); } catch { v = null; } }
  if (!v) { try { v = decideUnfinished(dataDir, hookInput); } catch { v = null; } }
  if (!v) { try { v = decideQuick(dataDir, hookInput); } catch { v = null; } }
  if (!v) { try { v = decideExecute(dataDir, hookInput); } catch { v = null; } }
  if (!v) return 0;
  try { if (dataDir) logEvent(dataDir, v.kind === "build" ? "execute_stop_handed_back" : v.kind === "helper" ? "helper_stop_handed_back" : v.kind === "quick" ? "quick_stop_handed_back" : v.kind === "ask" ? "ask_handed_back" : v.kind === "unfinished" ? "discuss_stop_handed_back" : "explanation_sent_back", v.problems ? { problems: v.problems.length } : {}); } catch { /* best-effort */ }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: hookInput?.hook_event_name === "SubagentStop" ? "SubagentStop" : "Stop", additionalContext: v.reason } }));
  return 0;
}
