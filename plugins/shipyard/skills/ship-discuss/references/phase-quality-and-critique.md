# Phase 4.9 Quality Gate + Phase 4.95 Adversarial Critique — Detail

This is the full protocol for Phase 4.9 and Phase 4.95 in `/ship-discuss`. The SKILL body summarizes; this file holds the how.

## Phase 4.9: Quality Gate (self-review loop)

Before presenting to the user, review your own output. Re-read each story file you wrote and check against this checklist:

| # | Check | Fail criteria |
|---|---|---|
| 1 | **Every acceptance scenario is Given/When/Then** | Vague prose like "user can do X" without structured scenario |
| 2 | **Happy path + at least 1 edge case per feature** | Only happy path covered |
| 3 | **No ambiguous words** | "appropriate", "properly", "as needed", "etc.", "various" in acceptance criteria |
| 4 | **No TBDs or placeholders** | Any "TBD", "TODO", "to be decided", "[fill in]" left in the spec |
| 5 | **User story has clear actor, action, and value** | "As a... I want... so that..." missing any part |
| 6 | **RICE fields all populated** | Any RICE field still at 0 without a reason in the decision log |
| 7 | **Dependencies identified** | Feature touches other features but `dependencies: []` is empty |
| 8 | **Research findings are prescriptive** | "Consider X or Y" instead of "Use X" |
| 9 | **How others do it section populated** | No real-world product references found |
| 10 | **Feature is one feature, not multiple** | Acceptance scenarios describe unrelated behaviors |
| 11 | **NFRs considered** | Feature handles sensitive data or has scale concerns but no NFR notes |
| 12 | **Edge cases covered** | No boundary values, state transitions, or concurrency scenarios |
| 13 | **Failure modes analyzed** | Write operations exist but no failure mode table |
| 14 | **EARS syntax used** | Acceptance criteria use vague language instead of WHEN/WHILE/IF patterns |
| 15 | **All states covered** | Missing empty state, error state, loading state, or offline state |
| 16 | **Right diagram present when a significance trigger fired (type-aware)** | A Phase 1.5 Step 4 significance trigger applied (new boundary/service/component, non-obvious 2+-component interaction, ≥3-state or branching lifecycle/UI graph, 2+ related entities, new runtime unit/trust boundary, data crossing a trust boundary, or multi-step user journey) but the `## Flows` (or `## Data Model` for an ER diagram) section lacks the *matching* Mermaid type. Type-aware: a fired lifecycle trigger needs a `stateDiagram`; a fired data-model trigger needs an `erDiagram`; a fired deployment trigger needs a `C4Deployment`/topology graph — a single unrelated diagram does NOT satisfy a different trigger. Conversely, do NOT flag a simple feature that correctly skipped: when no Step 4 trigger fired, an empty Flows section is a PASS, not a gap. |

Iterate the checklist on each story file, fixing failures (when a fix needs user input, render the failing check and the current spec text in question as chat text, then AskUserQuestion — the story file is a Read result the user hasn't seen) and re-running. Max 3 iterations. **Hold the table in mind across iterations — emit only per-iteration deltas (which checks fixed, which remain). Do not re-print the table on each pass.** Flag remaining gaps as "Unresolved — needs follow-up in /ship-discuss [ID]". Then proceed to Phase 4.95.

## Phase 4.95: Adversarial Critique

After the self-review quality gate passes, spawn the critic agent to challenge the spec from angles the self-review doesn't cover — implicit assumptions, feasibility risks, and design decision quality.

**Determine stakes level:**
- `high` if: feature is part of an epic, story_points >= 8, touches auth/payments/data, or has 6+ acceptance scenarios
- `standard` otherwise

**Spawn the critic:** dispatch a `general-purpose` subagent with the inline critic prompt below. The critic role is reused across ship-review, ship-sprint, and ship-discuss with mode-specific framing; per S-1's granularity criterion, the prompt stays inline.

Substitute the literal SHIPYARD_DATA path before spawning. **Model + effort (think):** Run `shipyard-data resolve-model think [--override <think_override>]` — one line `model=<m> effort=<e>`; pass each value as a string on the Agent call and OMIT any empty field (inherit). Never hardcode a literal. Log it once: `shipyard-data events emit dispatch_model_resolved role=<role> model=<model or inherit> effort=<effort>` (a logging failure never blocks the dispatch). If a `--think` override is active, add `--override <think_override>`. **Spawn-failure fallback:** if the dispatch errors at spawn because the requested model is unavailable, print one line and re-run `resolve-model think` WITHOUT `--override`, then re-dispatch.

```
Agent(subagent_type: "general-purpose", model: <model= from resolve-model think; omit if empty>, effort: <effort= from resolve-model think; omit if empty>, prompt: |

You are an adversarial critic of a feature spec. Your job is to find what
the spec misses: implicit assumptions, feasibility risks, ambiguous
acceptance criteria, design decisions that locked in a constraint without
acknowledging it, and missing error states.

Apply anti-sycophancy: do not agree with the spec just because it sounds
reasonable. Pre-mortem the feature: imagine it shipped and broke in
production — what was the failure mode the spec didn't catch?

If (and only if) the feature persists or models data (it has a `## Data
Model`, or the Constitution-Gap pass flagged a new data category), also
challenge its data-modeling decisions: an unnormalized schema or duplicated
facts, missing constraints (FK / NOT NULL / UNIQUE / CHECK), a mutable
business value used as the primary key, schema-shape anti-patterns (EAV,
OTLT, god table), FLOAT money / timezone-less timestamps, and any
over- or under-engineering of the model (see the right-sizing routine in
${CLAUDE_PLUGIN_ROOT}/project-files/references/data-modeling-guide.md).
Surface these under FEASIBILITY_RISKS / IMPLICIT_ASSUMPTIONS. Skip entirely
for features with no persistence concern.

Check the criteria against the code (4.0). For every acceptance criterion
that states a number, a threshold, a size, or what the system does today:
open the code, data or design record it refers to and work out whether it
can be met as written. Two rules that cannot both hold, a floor that today's
values are already under, a check that can never pass on the real assets, a
criterion that contradicts the project's design record: report each under
UNMEETABLE_CRITERIA with the file and line and the value you measured. A
planner found four of these in one sprint after the stories were approved;
they belong here, before approval.

Check each Then against its level (4.1.1). A scenario's test is written at one
level, so every Then must be something that level can see. A journey (`@e2e`)
scenario whose Then also states a size, a position or another rendered-layout
fact cannot be proven by one test: report it under UNMEETABLE_CRITERIA with
the split that fixes it (the journey part, and a `@component` scenario for
the measured part). A planner found four of these after approval and had to
ask the owner.

Check the edges of each criterion (after 4.1.2). Tests are the acceptance
criteria, so a case nobody wrote down here is a case nobody proves. For each
criterion list the inputs at its edges: the value on either side of every
boundary it names (the month before and the month after, the same month a
year earlier), the empty and the largest input, each way an input can be
malformed, and what must not change. Each one no scenario states: report it
under UNSTATED_CASES with the criterion id and the one-line case. A sprint's
review asked for sixteen such cases after the code was built and right; each
cost a fix step and a review round. They belong here.

Look for the input two lines answer differently. Take the criteria and the
`DECIDED` lines in pairs and find an input where following one breaks the
other, or where a builder must pick a behaviour the story does not pick and
the pick changes what the user gets (kept, lost, shown as wrong). For each:
a small concrete example, the two outcomes, the line on each side, and one
question with the answer you recommend. At most six, the likeliest
disagreement first: report them under UNPICKED_BEHAVIOUR. A sprint spent five
review rounds on one of these (a file with a broken quote: "one error per
record" against "good rows are still returned"); a critic asked this question
found it before any code was written.

Check the story against the request. Read the person's own words (the
request, the answers on the question list) beside every scenario and every
ASSUMED line. One that takes back something those words promise: report it
under REQUEST_CONTRADICTED with both lines quoted.

Mode: feature-critique
Stakes: [standard | high]   (high if part of an epic, ≥8 story points,
                             touches auth/payments/data, or 6+ acceptance
                             scenarios)

Read these files:
  - All story files written in Phase 3 (full paths inlined here)
  - Codebase context: <SHIPYARD_DATA>/codebase-context.md
  - Project rules: .claude/rules/project-*.md
  - The source files, data files and design record each criterion names
    (find them with Grep; read only what a criterion depends on)

Return:
  STATUS: CHALLENGES
  PRIORITY_ACTIONS: <ordered list — mandatory fixes>
  IMPLICIT_ASSUMPTIONS: <baked-in assumptions the spec didn't surface>
  FEASIBILITY_RISKS: <design choices that may not survive contact with reality>
  AMBIGUITIES: <ACs that are too vague to test against>
  UNMEETABLE_CRITERIA: <AC id — why it cannot be met as written — file:line — measured value — the smallest rewording that can>
  MISSING_ERROR_STATES: <happy-path-only paths that should specify failure>
  UNSTATED_CASES: <AC id — the edge input no scenario states — what the story's words say should happen, or "not said">
  REQUEST_CONTRADICTED: <the person's words — the scenario or ASSUMED line that takes them back>
  UNPICKED_BEHAVIOUR: <a concrete input — outcome A (its line) — outcome B (its line) — the question, with the recommended answer>

If you genuinely have no challenges:
  STATUS: NO_CHALLENGES
  REASON: <one paragraph confirming you considered each adversarial angle>

You are READ-ONLY: no edits, no commits, no spawning subagents.
)
```

**Process the critic's findings:**

1. Read the `PRIORITY ACTIONS` section — these are mandatory fixes
2. For each FAIL item and HIGH-risk assumption, classify by fix-shape (the classification determines routing, not the critic's confidence):
   - **Mechanical / non-semantic fix** — pure formatting (Given/When/Then restructuring of existing-text scenarios with no semantic change), typo correction, missing-citation backfill, internal-link repair. Apply directly to the story file.
   - **Semantic / policy-shaped fix** — anything that ADDS a new acceptance criterion, MAKES an implicit assumption explicit in the spec, ADDS a noted dependency edge, CHANGES error-handling behavior, INTRODUCES a rate limit / timeout / retry policy, or otherwise encodes a product decision. **These MUST go through `AskUserQuestion`** even when the model judges them "obvious" or "standard practice." Adding `rate-limit at 5/min` looks mechanical from the model's perspective but is a policy decision the user has standing on. Silent auto-fixes of this shape encode product policy under the cover of "the critic said to fix it."
   - **Ambiguous case** — if it's unclear whether a fix is mechanical or semantic, route through `AskUserQuestion`. Cheap to ask, expensive to silently encode a wrong policy.

   Render each policy-shaped item as chat text first — the critic's finding verbatim, its evidence, and your recommended fix (compact list) — then put each decision on the question list (`shipyard-data discuss-questions add`) and ask what the list hands out, one card at a time. The critic's return is a subagent payload the user has never seen, so the render step is mandatory (rules printed at startup under SHIPYARD_STARTUP_RULES). Do not present the critic's findings as questions for the user to interpret — present them as: "Critic flagged [issue]. Recommend [fix]. Apply? (apply / modify / skip — log as accepted-risk)".
   **An UNMEETABLE_CRITERIA item is always a question for the owner**, never a mechanical fix: write the measured numbers and the options (reword the criterion, change the thing it measures, drop it) in the chat, recommend one, and put it on the question list. The story is not approved while one is open.
   **An UNSTATED_CASES item whose outcome the story's own words already decide** (the same rule, one more input) is added as a row of that criterion's scenario, with no question: it adds no policy. It shows in the approval summary like every other criterion. One whose outcome is "not said" is a question on the list. **An UNPICKED_BEHAVIOUR item is a question on the list**, shown with its example; several that each have a recommended answer go in one card ("use the recommended answers for these cases?"), and every answer is written into the story as a `DECIDED` line. **A REQUEST_CONTRADICTED item is fixed to follow the person's words**, and said in the chat; it is a question only when the words themselves can be read two ways.
3. For CONCERN items: note them in the feature's `## Decision Log` as "Critic flagged — [summary]. Accepted because: [your reasoning]" or fix if quick (mechanical only — semantic CONCERNs go through AskUserQuestion per the rule above).
4. For RECONSIDER verdicts from Pass 3 (steel-man challenges): AskUserQuestion with both options and the critic's reasoning, plus your recommendation
5. If the critic identified assumptions that the spec relies on silently, **do NOT make them explicit in the spec silently.** These items follow the same render-first rule as step 2 — the steel-man reasoning and the assumption text appear as chat text above the ask, never only inside the question. Making an assumption explicit IS a policy decision (you're committing the spec to a specific reading the user may not have intended). AskUserQuestion: "Critic flagged silent assumption: [text]. Apply as explicit acceptance criterion / Apply as Technical Notes line / Decline (assumption may not be load-bearing)". Default-recommend "Apply as Technical Notes line" — that's the lowest-commitment way to surface the assumption without baking it into the test contract.

**Do NOT re-run the critic after fixes.** One round only. Address what you can, ask the user about the rest, and proceed.
