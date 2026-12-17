# Phase 3 Write to Spec — Detail

This is the full protocol for Phase 3 in `/ship-discuss`. The SKILL body summarizes; this file holds the how.

## Research draft absorption

Run `shipyard-context draft-state research` first. If `SHIPYARD_RESEARCH_DRAFT_PRESENT=true` and `SHIPYARD_RESEARCH_DRAFT_OBSOLETE=false`, use the Read tool on `<SHIPYARD_DATA>/spec/.research-draft.md` for the narrative body and absorb its content into the story file's `## Technical Notes` and `## Decision Log` sections. **Do not mark it obsolete yet** — it serves as a recovery checkpoint until Phase 3 is fully complete (story file written with acceptance criteria, estimates, and epic assignment). After Phase 3 finishes, mark it obsolete only via `shipyard-data draft obsolete-research --topic "<current topic>"`; do not hand-Edit its frontmatter.

## Per feature

For each well-defined feature:

1. **Generate ID** — Next available SNNN (S001, S002, etc.)

2. **Determine epic** — Use Glob `<SHIPYARD_DATA>/spec/epics/E*.md` to enumerate epics and Read each. Use Grep with `pattern: ^epic:`, `path: <SHIPYARD_DATA>/spec`, `glob: {stories,features}/[SF]*.md`, `output_mode: content`, `-n: false` to see how features are grouped. Then decide:

   **Does it belong to an existing epic?** Check if the feature:
   - Shares the same user-facing domain (e.g., auth, payments, onboarding)
   - Would be described under the same section of a product overview
   - Depends on or extends features already in an existing epic

   **Should it create a new epic?** Check if:
   - It introduces a new product area not covered by existing epics
   - It involves 3+ features that logically group together (1-2 features don't justify an epic)
   - Existing epics would be diluted by adding unrelated functionality

   **If unclear** — explain the options and AskUserQuestion:
   ```
   This feature touches [domain]. I see two options:

   1. Add to E002 (Payments) — it's related to billing, but the scope is broader
   2. Create new epic "Revenue Analytics" — this is the first of likely 3+ features in this area

   Recommended: 2 — this feels like a distinct product area that will grow
   ```

   **If no epics exist yet** — create the first one if the feature is part of a larger initiative. Otherwise, leave `epic: ""` and let it accumulate. Epics emerge from patterns, don't force them early.

3. **Write story file** to `<SHIPYARD_DATA>/spec/stories/SNNN-[slug].md`.

   **Frontmatter — every field is required. No omissions.**
   ```yaml
   ---
   id: SNNN
   title: ""
   type: feature
   epic: ""               # E00N if assigned, empty string if none
   status: proposed
   story_points: 0        # rough estimate from discussion
   complexity: ""         # low | medium | high
   token_estimate: 0      # estimated total tokens (input+output) to implement this feature. Guide: S task ~50K, M task ~150K, L task ~300K. Sum across expected tasks.
   rice_reach: 0          # 0–10: how many users affected
   rice_impact: 0         # 0–3: massive=3, high=2, medium=1, low=0.5
   rice_confidence: 0     # 0–100: % confidence in reach/impact estimates
   rice_effort: 0         # person-months (use 0.5 for small features)
   rice_score: 0          # leave 0: `story set` writes it from the four components (step 4)
   feasibility: 0         # 1–10 from viability gate
   dependencies: []       # feature IDs this depends on
   references: []         # full relative paths: <SHIPYARD_DATA>/spec/references/SNNN-slug.md
   children: []           # sub-feature IDs if split
   tasks: []              # populated during sprint planning
   created: YYYY-MM-DD
   updated: YYYY-MM-DD
   user_flow_probe:       # REQUIRED — see below
     kind: auto           # auto | assisted | manual
     command: |           # auto + assisted only
       <command>
     steps: |             # assisted + manual only
       <numbered user steps + expected observable outcome>
   ---
   ```

   **`user_flow_probe` is authored HERE, with the acceptance criteria — not later.** It is the proof the feature works *for a user*: unit/integration/e2e-in-CI runs do not exercise the path a user takes, and the per-task `acceptance_probe` only proves wiring inside one task. Authoring it at spec time is what makes it a real bar; a probe written after the sprint has already built the feature is a rubber stamp. `/ship-sprint` refuses to plan a feature without one, and `/ship-execute` re-checks before wave 1 — so omitting it here blocks the feature downstream rather than silently deferring. **A probe proves this story, not the project:** never end it with the project's full test command (`test_commands.*`). The sprint proves the suite once at its boundary; a probe that repeats it costs a full run per story.

   Pick `kind` from what actually demonstrates the flow — this is a two-way door, so decide and inform rather than asking (confidence gate, `question-design.md`):

   | Signal | kind |
   |---|---|
   | The flow has a callable surface (HTTP endpoint, CLI, library entry point) | `auto` — one command, exit 0 == works |
   | The flow is on-device / in-UI but a machine can deploy and launch to it | `assisted` — `command` sets up, a human confirms `steps` |
   | The flow can only be judged by a person (visual, hardware, third-party sandbox) | `manual` — `steps` only |

   For `assisted`/`manual`, write `steps` as numbered user actions with the **expected observable outcome** on each — "2. Expect: lands on the home screen with the account name in the header", not "2. Check it works". The person confirming may not be the person who wrote it, and a step with no stated expectation cannot be failed.

   An `assisted`/`manual` verdict is recorded as evidence (`shipyard-data story record-proof`) and satisfies sprint-complete invariant 8 exactly as an `auto` exit-0 does. `skip-with-reason` is reserved for features where **no proof of any kind exists** — a hand-checked flow is `kind: manual`, not a skip.

   **Body sections:**
   - User story ("As a... I want... so that...")
   - Why This Matters (business reasoning)
   - **Paths** (`## Paths`) — written BEFORE the scenarios: every path from the trigger to each way it can end (success, each refusal, each failure, each timeout), one row per ending, each naming the scenario that covers it (`@AC-n`) or the stated reason it cannot happen. Start from the behaviour, not the code.
   - Acceptance criteria: one scenario per criterion, in Given (the starting state) / When (what the user or the outside world does) / Then (what someone outside the system can observe: a screen, a saved record, a message sent, money moved — never a function, a flag or an internal state). One scenario per ending in the path map
   - **Interface** — only if API endpoints, method signatures, or event schemas were discussed. Skip the section entirely if nothing was covered.
   - **Data Model** — only if schema fields, entity relationships, or data constraints were discussed. Skip if not.
   - **Configuration** — only if settings, environment variables, or feature flags were discussed. Skip if not.
   - **Flows** — convert every diagram shown during Phase 1.5 Research to Mermaid and write it here. This is the persistence step — diagrams shown in conversation vanish after the session; Mermaid in the spec file survives. **This list is the canonical diagram-type → Mermaid-syntax mapping — `ship-discuss/SKILL.md`'s persistence line and `epic-integration-ac.md`'s Flows reference both defer to it. Keep them in lock-step.** Include:
     - **C4 diagrams** → `C4Context` / `C4Container` / `C4Component` (or `graph TD`)
     - **Sequence diagrams** → `sequenceDiagram` Mermaid syntax
     - **State machines** → `stateDiagram-v2` Mermaid syntax
     - **ER / data-model diagrams** → `erDiagram` Mermaid syntax (may live under `## Data Model` instead when the schema is the feature's primary artifact)
     - **Deployment / runtime-topology diagrams** → `C4Deployment` (or `graph TD` with node groupings)
     - **Data-flow diagrams** → `flowchart LR` / `graph LR` with trust-boundary `subgraph`s
     - **User journeys** → `journey` Mermaid syntax
     If no diagrams were shown and no flows were discussed, skip this section entirely.
   - **Error Handling** — only if specific failure modes or error responses were discussed. Skip if not.
   - Technical notes (research findings — from `.research-draft.md`)
   - Decision log (decisions made during this discussion)
   - **No inline task table** — tasks are created as separate files in `<SHIPYARD_DATA>/spec/steps/` and referenced via the `tasks:` array in frontmatter. Preliminary task IDs can be listed during discuss; full step files are created during sprint planning.
   - **Hard limit: 200 lines per file.** If the feature has 10+ acceptance scenarios or extensive technical notes, split it:
     - Split into sub-features (S001a, S001b) for large scenario sets
     - Extract API contracts, data models, wireframes to `<SHIPYARD_DATA>/spec/references/SNNN-<slug>.md`. Add frontmatter to each extracted file: `feature: SNNN` and `source: extracted from SNNN during discuss`.
     - `<SHIPYARD_DATA>/spec/references/SNNN-flows.md` — Mermaid diagrams (C4, sequence, state machine, ER, deployment, data-flow, user journey) when `## Flows` exceeds ~30 lines
     - Add full relative paths (e.g., `<SHIPYARD_DATA>/spec/references/S001-api.md`) to the `references:` array in the feature's frontmatter
     - Plan the split BEFORE writing, not after

4. **Estimates are Shipyard-decided — NEVER a user question.** Fill every estimate field (`rice_reach`, `rice_impact`, `rice_confidence`, `rice_effort`, `story_points`, `complexity`, `token_estimate`, `feasibility`) yourself from the evidence in this discussion (scope, acceptance-scenario count, touched surfaces, prior similar features). Do NOT AskUserQuestion for any estimate value. Record a one-line rationale per non-obvious value in the Decision Log as `ASSUMED: story_points=5 because ...`. The numbers appear in the Phase 5 ESTIMATES section with rationale; the user vetoes at the approval card ("Refine"), never via a question. Low confidence goes into `rice_confidence` and the rationale, not into a question. Once the file exists, set the four components with `shipyard-data story set <SID> rice_reach=<n> rice_impact=<n> rice_confidence=<n> rice_effort=<n>`: the CLI writes `rice_score` as reach × impact × confidence ÷ effort, with the confidence as a share of 1 (90 counts as 0.9). Never compute `rice_score` by hand: a percentage multiplied as written gives a score 100 times too large.

5. **Epic**: If an epic was assigned, set `epic: E00N` in story frontmatter. Do NOT update the epic file with a features list — epic membership is derived by querying story files.

## Scenario level tags (test economy)

Next to its `@AC-n` tag, every Gherkin scenario carries one level tag that says where its single proof lives. **The default is `@e2e`:** an end-to-end journey through the real code wired together, with fakes only at the true edges (hardware, network, clock) — the acceptance probe, a scenario file, a device run. Drop to `@component` (one real composed piece) only for a fault, race or timing the journey cannot stage. Use `@unit` only for a rule with many input values, proven as one table. The builder writes exactly one test per scenario at that level and nowhere else (`${CLAUDE_PLUGIN_ROOT}/skills/tdd-cycle/references/test-economy.md`); choosing the level here, with the product decision fresh, is what keeps the suite from re-proving the same promise three times. A lower level needs its reason on the line under its tags: `# why not e2e: <reason>`. `shipyard-data story check-scenarios <ID>` checks ids, level tags, reasons and the path map; finalize runs it.
