---
name: escalating-to-thinker
description: "Dispatch a think-tier consult when the pipeline is stuck."
disable-model-invocation: true
---

# Capability: Escalating To Thinker

**Render before asking.** Render the decision context as chat text before any AskUserQuestion (rules printed at startup under SHIPYARD_STARTUP_RULES).

Dispatch a one-shot consult subagent on the project's **think tier** (`models.think` from config) when the orchestrating pipeline is stuck in a way the documented recovery paths don't cover. The consult returns a structured recommendation; the orchestrator executes it. The consult never mutates anything — it reads, reasons, and recommends.

**The last decision before parking.** This consult is the last rung of the decision ladder that can decide. When it declines, returns low confidence, has hit `escalation.max_consults_per_sprint`, or its recommendation fails, the caller parks the question; say in your return what you could not settle, so the sprint review can show it.

## When to invoke (the eight triggers — do NOT invoke outside these)

1. **Repeated fix failure** — the same task or gate has failed 2 consecutive fix iterations (`*_fix_iter` / redispatch exhausted, or two `code_review_iter` passes with an unchanged must-fix set).
2. **Integration-gate hard stop** — `shipyard-data verify-wave-integrated` exit 3 whose named branches/tasks don't match the documented remediation (rebase + ff-merge, anchor-commit) after one attempt.
3. **Uncovered blocked task** — a `BLOCKED` return whose `escalation_code` has no matching entry in the deviation rules / blocked-handling table.
4. **Critic deadlock** — review Stages 4.6/4.7 produce contradictory verdicts that a second pass does not reconcile.
5. **Recovery-path ambiguity** — the situation matches more than one documented recovery path, or matches one only partially, and picking between them (or adapting one to fit) requires judgment the shell isn't positioned to exercise.
6. **Uninterpreted gate failure** — any CLI call exits 3 with a reason string that names a condition but no covered remediation exists for it in the skill body or references (distinct from trigger 2, which is specifically the integration gate; this covers any other gate — terminal-evidence, stale-cycle, task-state CLI refusals, etc.).
7. **Deviation classification** — a discrepancy between expected and actual state (a task's diff doesn't match its spec, a probe passes but the implementation looks wrong, a wave's evidence is technically complete but suspicious) needs a bug-vs-structural-deviation call: is this a defect to fix, or a legitimate divergence from the plan that the Deviation Rules should log and proceed past? The shell does not make this call itself.
8. **Review choice** — a per-story review found a behaviour the story does not pick (`kind: choice`), the story's own words do not decide it, and the quick decision could not. Brief it with the story's text, the input, what the code does now and each reading; one consult may take several choices of one story. Its events carry `subject=<finding id>` (several: `<id>,<id>`), because `shipyard-data story-review decide --source consult` looks the consult up by that id. A sure answer is the rule (`--change` when the code must change); a low one is recorded as built with `--provisional`. Never park for it.

If the situation matches a documented recovery path, follow that path — do not escalate. If it needs the *user* (scope change, destructive action, product decision), use AskUserQuestion — escalation is for reasoning gaps, not authority gaps. **Inside an unattended `/ship-execute`** a product decision is first read off the story (its criteria and `DECIDED` lines), then put to `shipyard-data decide --story <S###>`, then to this consult with the story's text in the brief; a card is held by the hook until one of those is on record and could not decide.

## Preconditions

Read from `<SHIPYARD_DATA>/config.md`:

- `escalation.enabled` — if `false`, skip escalation entirely and fall back to AskUserQuestion (in an unattended `/ship-execute`: after `shipyard-data decide` was tried and could not decide; the card is held until then) — first render the trigger, the subject, and the attempt history (commands, exit codes, error tails) as chat text; that context lives only in the orchestrator's tool results and does not count as shown.
- `escalation.max_consults_per_sprint` (default 6) — count prior `escalation_consult_dispatched` events for this sprint via `shipyard-context scan-events --tail 200 escalation_consult_dispatched`. If the cap is reached, do NOT dispatch; render the consult history (each trigger, subject, and outcome) as chat text, then AskUserQuestion (in an unattended `/ship-execute`: after `shipyard-data decide` was tried and could not decide). A summary packed into the question string is not chat text.
- Model/effort come from `shipyard-data resolve-model think` (prints `model=<m> effort=<e>`; empty means omit the field and inherit the session model — still worth it, the value is the fresh, focused context). Do not parse config.md by hand for either.

## Protocol

1. **Emit the dispatch event first** (auditability — a consult that leaves no trace can't be capped):

   ```
   shipyard-data events emit escalation_consult_dispatched pipeline=<ship-execute|ship-review> sprint=<id> trigger=<repeated_fix_failure|integration_gate|uncovered_blocked|critic_deadlock|recovery_path_ambiguity|uninterpreted_gate_failure|deviation_classification|review_choice> subject=<task-or-stage-id, or the finding id for a review choice>
   ```

2. **Dispatch the consult** — run `shipyard-data resolve-model think`, emit `shipyard-data events emit dispatch_model_resolved role=think model=<m or inherit> effort=<e or inherit> skill=escalating-to-thinker` (the wrapper logs; the resolver stays silent; a logging failure never blocks the dispatch), then call `Agent(subagent_type: "general-purpose", model: <model= from resolve-model — omit if empty>, effort: <effort= from resolve-model — omit if empty>)` with this prompt template, fully substituted (no placeholders left):

   ```
   You are a one-shot escalation consultant for a stuck Shipyard pipeline. You are
   READ-ONLY: read code, state files, and logs; run read-only git commands; do NOT
   edit files, commit, or mutate any state.

   STUCK SITUATION
   - Pipeline: {{pipeline}} at stage {{stage}}, sprint {{sprint}}
   - Trigger: {{trigger}}
   - Subject: {{task_or_gate_id}}
   - What was attempted, in order, and how each attempt failed:
   {{attempt_history — concrete: commands, exit codes, error tails, diffs tried}}
   - Relevant state: {{paths — step file, failing test output capture, event-log tail,
     verify-wave-integrated stderr, code-review findings}}

   YOUR JOB
   Diagnose WHY the attempts failed (not just that they failed), then recommend ONE
   primary course of action the orchestrator can execute, plus at most one fallback.
   Prefer recommendations that use existing Shipyard paths (redispatch with a changed
   task brief, a targeted manual fix task, anchor-commit + manual integration, spec
   correction, or "surface to user with this specific question").

   RETURN (this exact structure, nothing after it):
   DIAGNOSIS: <2-4 sentences — the root cause, with the evidence that supports it>
   RECOMMENDATION: <the single action to take, concrete enough to execute verbatim>
   FALLBACK: <one alternative if the recommendation fails, or "none">
   CONFIDENCE: <high|medium|low>
   ```

3. **Emit the return event**:

   ```
   shipyard-data events emit escalation_consult_returned pipeline=<p> sprint=<id> subject=<id> confidence=<high|medium|low>
   ```

4. **Execute the recommendation** through normal Shipyard paths (redispatch via `dispatching-task-loop`, a fix step through `shipyard-data sprint fix-step add`, `cursor escalate`, AskUserQuestion — whatever it names). Do not treat the consult as authority to bypass gates: if the recommendation conflicts with a structural gate (terminal evidence, integration gate, stale-cycle guard), the gate wins and the conflict itself goes to the user; record it first (`shipyard-data events emit escalation_consult_failed pipeline=<p> sprint=<id> subject=<id> reason=gate_conflict`: an unattended build's card passes on that record). When surfacing that conflict, render the consult's RECOMMENDATION and the gate's refusal reason side by side as chat text before the ask.

5. **Low confidence, second failure or a consult that never came back** — when the consult agent dies or returns nothing, record it (`shipyard-data events emit escalation_consult_failed pipeline=<p> sprint=<id> subject=<id> reason=agent_died`) and go on as for low confidence (for a review choice: try the quick decision, and when it cannot decide, `story-review decide … --source consult --provisional` keeps what is built). If the consult returns `CONFIDENCE: low`, or its recommendation also fails (record that: `shipyard-data events emit escalation_consult_failed pipeline=<p> sprint=<id> subject=<id> reason=recommendation_failed`), stop consuming consults: render the DIAGNOSIS, RECOMMENDATION, and FALLBACK verbatim as chat text (the consult return exists only in this context; question/option strings don't count as rendering), then AskUserQuestion.

## Rules

- One consult per trigger occurrence. Never dispatch two consults for the same subject back-to-back — execute or escalate to the user first.
- The consult is read-only by contract; if its return claims to have made changes, distrust it, verify git status, and surface to the user.
- Never inline the consult's reasoning burden into the orchestrating session — the whole point is a fresh, focused context on the think tier.
