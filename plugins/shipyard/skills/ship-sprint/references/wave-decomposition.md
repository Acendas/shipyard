# Task Decomposition (Step 4: 5-stage protocol) and Wave Assignment (Steps 5-7)

Detail for `/ship-sprint` PLAN-mode task decomposition and wave grouping.

## Step 4 — Decompose Tasks (5-stage protocol)

**Read first:** `${CLAUDE_PLUGIN_ROOT}/skills/ship-sprint/references/task-decomposition-patterns.md` — contains the splitting patterns, walking skeleton rules, Red step examples, and effort anchors (the canonical 11 patterns are walked by `splitting-stories` at Stage 3).

Always include cleanup as explicit tasks — not afterthoughts. If architecture analysis found dead code, deprecated patterns, stale config, or migration shims, create dedicated cleanup tasks in the final wave so they don't block feature work.

**Do not write step files until Stage 4.** Follow these stages in order for each selected feature.

### Which cut: units and a test step, or self-proving steps (4.1)

Run `shipyard-data milestone status`. Its `verify:` line says which cut the sprint gets:

| `verify:` in force | The cut | Why |
|---|---|---|
| `milestone` (the default, `execution.verify: milestone`) | each story = **one test step** + **units**, plus `foundation: true` steps when stories share a base | units are small enough for the light model; the build and the suite run once per milestone instead of once per step |
| `step` (the owner set `execution.verify: step`, or the project has no test command) | every feature step proves itself: Red step, `acceptance_probe`, its own tests (Stages 1-5 as written) | with no test command there is no milestone run to catch a wrong unit, so each step must check itself |

**Before any `gives:`: what is already there.**

Run the map once per story group, before its units are written, with no `--path` first: the helper a story needs is often outside the folders it changes. Use `--path` only for folders the budget left out:

```bash
shipyard-data map
shipyard-data map --path src/utils   # only when the first run left it out
```

Its last line says what it did not show: names left out by the budget (narrow with `--path`), files not read, and languages it does not cover (search those with Grep). A name that is not listed is not proof that it does not exist. Then walk each planned unit down this list and stop at the first yes:

| Ask | If yes |
|---|---|
| Does no criterion need it? | do not plan it |
| Does the project already define it? | no new unit: it is a `uses:` line, with its path (`src/utils/money.ts#formatMoney(m: Money): string`) |
| Does the standard library or the platform do it? | no new unit: name the call in the Technical Notes of the step that needs it |
| Does an installed dependency do it? | same; never plan a new dependency for a few lines |
| None of these | the smallest unit that does it |

Never plan away checking input at a trust boundary, error handling that prevents data loss, security or accessibility. A shortcut the plan accepts on purpose is a line in that step's Technical Notes, which the builder writes into the code as a comment: `shortcut: <the limit>, <when to revisit>`.

**The milestone cut, per story:**

- **One test step.** `kind: feature`, `proves: [AC-1, AC-2, ...]` (every criterion of the story), writes the tests from the spec before any code exists, one test per criterion at its level tag (`tdd-cycle/references/test-economy.md`). It changes test files only. Effort by size (a story with many criteria is M or L). No `acceptance_probe`: it is proven when the milestone runs its tests.
- **Units.** `kind: feature`, `unit: true`, **one file** in `touches:`, `effort: S`, `proved_by: [AC-n]` (the criteria whose tests prove this unit), exact `gives:` and `uses:` signatures, `rules:` it must honour, no `acceptance_probe`. A unit writes code only: no build, no test run, no decision. **If you cannot write the unit's signature, the design is not finished:** settle it here, in the plan (Step 3.7 decision, or a `foundation: true` step that defines the type), never inside the unit.
- **Foundation.** The shared base several units use (types, interfaces, a schema, a route table) goes in `foundation: true` steps in the first wave. That wave is a milestone: it is built and tested before anything is coded against it, so a wrong base is found before twenty units copy it. A foundation step exists only when stories or units really share a base; a sprint with none has no foundation wave.
- **Wiring.** A `uses:` entry that a step of this sprint gives comes from an **earlier** wave, and this step lists the giver in `dependencies:`. A symbol the code already has needs no giver: it is a `uses:` line alone. The symbol key is the text before `(` (`src/cart/tax.ts#taxFor`); the rest is the signature the builder sees.
- **Rules.** `rules: ["project-api"]` names `.claude/rules/project-api.md`; `rules: ["ux:touch-target-size"]` names a bundled UX page (`shipyard-data ux find <words>` finds one, `shipyard-data ux brief <page>` shows it). Name only the rules the unit can break.
- **Endings.** Every unit and test step carries `endings:`, copied from the story's `## Paths` map: the trigger or the ending as the map writes it, plus `: AC-<n>` when two rows read alike (`endings: ["Pick an item, then Cancel: AC-2"]`, no double quotes). A unit lists the endings it builds, the test step the endings it proves. Think of the states a builder would miss: loading, empty, error, cancel, timeout, and which caller passes what. Once one step of a story names endings, the plan score refuses a map ending that no code step and no test step claims (`endings:`). If a unit needs a state the map does not list, the map is wrong: add the row to the story through `/ship-discuss` (refine), never only in the unit.
- **Real entries (`wiring:`).** A step that must go through a real entry or caller names it in `wiring:` (one free-text entry each: the entry that builds the screen or service, which caller passes which value, the config that must ship). **Every test step says how each scenario's Given is staged for real**: the real entry or wiring the test drives, never a rig that stands in for it (`wiring: ["MainActivity builds the pay screen through NavHost", "the cart passes the total in cents"]`). The builder ticks each entry in its return. A test step that proves a journey-level (`@e2e`) scenario with no `wiring:` gets a plan note (`wiring:`). **Why:** 16 test fixes of one real sprint were "the test ran a staged or wrong subject".
- **Review points.** The sprint end is not the only milestone. A story is reviewed after the first green milestone at or after its last code, so a sprint whose stories all end in the last wave reviews them all at once and the fixes pile up there. Let stories finish in different waves, and mark the wave where one is complete `### Wave <n> (milestone)` when that does not lengthen the longest chain. A milestone costs one build and one suite run, so place few: one that frees a story or two is enough. With two or more stories, the plan score refuses a plan where no story can be reviewed before the last code wave (`review:`) and names the wave to mark.

**Keep a self-proving step (acceptance probe, Red step, its own tests) even in milestone mode when** a wrong guess would poison the units after it:

- a migration or any change to stored data;
- a risky change to existing behaviour (the impact map lists `high` reaches it changes);
- a step whose result the next steps depend on in ways a signature cannot state (a protocol, a timing, a third-party call).

Such a step has no `unit: true` and keeps its `acceptance_probe`; `shipyard-data milestone status` counts it as `self-proving`, and its wave is built and tested at its own boundary.

**Worked example.** S012 "The cart shows its total with tax". Criteria: AC-1 the total is the sum of the lines, AC-2 tax is added by the buyer's region, AC-3 an empty cart shows 0.00. Its `## Paths` map has three rows: "Lines in the cart" ends as the sum (AC-1), "A region with a tax rule" ends as the sum plus tax (AC-2), "An empty cart" ends as 0.00 (AC-3).

```yaml
# P101  foundation step (wave 1)
kind: feature
foundation: true
effort: S
touches: [src/cart/types.ts]
gives: ["src/cart/types.ts#Money(type { cents: number; currency: string })",
        "src/cart/types.ts#CartLine(type { sku: string; qty: number; price: Money })",
        "src/cart/types.ts#TaxRule(type { region: string; rate: number })"]

# P102  unit (wave 2)
kind: feature
unit: true
effort: S
touches: [src/cart/subtotal.ts]
dependencies: [P101]
uses: ["src/cart/types.ts#CartLine(type { sku: string; qty: number; price: Money })",
       "src/cart/types.ts#Money(type { cents: number; currency: string })"]
gives: ["src/cart/subtotal.ts#subtotal(lines: CartLine[], currency: string): Money"]
proved_by: [AC-1, AC-3]
endings: ["Lines in the cart", "An empty cart"]
rules: ["project-money"]

# P103  unit (wave 2)
kind: feature
unit: true
effort: S
touches: [src/cart/tax.ts]
dependencies: [P101]
uses: ["src/cart/types.ts#Money(type { cents: number; currency: string })",
       "src/cart/types.ts#TaxRule(type { region: string; rate: number })"]
gives: ["src/cart/tax.ts#taxFor(amount: Money, region: string, rules: TaxRule[]): Money"]
proved_by: [AC-2]
endings: ["A region with a tax rule"]

# P104  unit (wave 3)
kind: feature
unit: true
effort: S
touches: [src/cart/total.ts]
dependencies: [P102, P103]
uses: ["src/cart/subtotal.ts#subtotal(lines: CartLine[], currency: string): Money",
       "src/cart/tax.ts#taxFor(amount: Money, region: string, rules: TaxRule[]): Money"]
gives: ["src/cart/total.ts#cartTotal(lines: CartLine[], region: string, rules: TaxRule[]): Money"]
proved_by: [AC-1, AC-2, AC-3]
endings: ["Lines in the cart", "A region with a tax rule", "An empty cart"]

# P105  test step (wave 2)
kind: feature
effort: M
touches: [tests/cart/total.test.ts]
dependencies: [P101]
proves: [AC-1, AC-2, AC-3]
endings: ["Lines in the cart", "A region with a tax rule", "An empty cart"]
```

```
Wave 1  P101                 foundation: built and tested here (milestone)
Wave 2  P102, P103, P105     code only: two units and the test step side by side
Wave 3  P104                 code only
Sprint end                   build + suite once; a failure maps to its story (milestone map)
```

Each `uses:` entry repeats the giver's text exactly; a different signature behind the same key is reported as a warning. P104 sits in wave 3 because it uses what P102 and P103 give; that is a real wait. The test step calls `cartTotal` as P104's `gives:` states it, so it needs only the types and runs beside the units; it carries no `uses:` for P104 because nothing is built until the milestone.

### Stage 1: Map acceptance criteria to task drafts

Check the feature's `tasks:` frontmatter array first — if tasks already exist from a prior session, verify each self-proving step has a `First failing test:` entry in its Technical Notes (sign that the protocol was followed). If yes, skip to Stage 3 for any remaining `approved`-status tasks. If a self-proving step has none, re-decompose from here; units, test steps and foundation steps have none by design.

Read the feature spec's acceptance criteria (written by `/ship-discuss` in Gherkin form). List one draft entry per criterion — no step files yet, just a named mapping:

```
Criterion: "User can refresh an expired access token"  → draft: "Add JWT refresh endpoint"
Criterion: "Refresh token is invalidated after use"    → draft: "Invalidate refresh token on use"
Criterion: "Expired refresh token returns 401"         → draft: "Return 401 for expired refresh token"
```

Every final task traces to exactly one acceptance criterion or carries a label: `[infrastructure]`, `[cleanup]`, or `[spike]`. In the milestone cut a unit traces through `proved_by:` (it may serve several criteria), the test step through `proves:`, and a foundation step through the units that use it.

### Stage 2: Extract the walking skeleton (Wave 1 foundation)

Before any behavior task, identify what must exist across all layers for any behavior to be testable: schema migrations, new route registrations, type/interface/enum definitions, service stubs, dependency injection wiring. Extract these into a single foundation task (see the patterns reference for the task template).

**Data features (gated):** when the feature has a `## Data Model` section or otherwise persists data, consult `${CLAUDE_PLUGIN_ROOT}/project-files/references/data-modeling-guide.md` while shaping the foundation task — ensure schema/migration, constraint (`FK`/`NOT NULL`/`UNIQUE`/`CHECK`), and index work that the feature's Data Model and Technical Notes imply are captured as explicit tasks rather than left implicit, and apply the guide's right-sizing routine to keep those tasks neither over- nor under-scoped. Skip for features with no persistence concern.

**Rule:** when the sprint needs a foundation step, it goes in Wave 1 (in milestone mode marked `foundation: true`, which makes that wave a milestone) and every behaviour step that uses it lists it in `dependencies:`. Steps that need nothing from it may share Wave 1. This enforces vertical slicing — each behaviour step is a thin, independently testable end-to-end slice through the foundation. Keep the foundation as small as the contract the others need (types, a route, a stub): the smaller it is, the sooner everything else starts. A sprint whose steps need nothing new underneath has no foundation step, and its behaviour steps start in Wave 1. To run the build and tests after a later wave, where a journey first becomes runnable, write that wave's heading as `### Wave <n> (milestone)`. A step whose own command needs a shared fixed resource (a port, an emulator, a database) lists it in `uses_resources: [port:3000]`: the build gate then runs one such command at a time.

If the feature has no cross-layer infrastructure needs (e.g., a pure UI wording change or isolated function fix), skip this stage and place behavior tasks in Wave 1 directly.

### Stage 3: Run each behavior draft through the splitting-stories capability skill

For each behavior draft from Stage 1, follow the **`splitting-stories` playbook** with `level: task`, the draft title and description, the AC text from the parent feature, and `domain_hints` (inferred from the parent feature's tech stack and frontmatter). The skill applies the "and" test, walks the 11 splitting patterns, rejects horizontal slices structurally, and returns either a no-split signal or a list of vertical child candidates with cited patterns and `acceptance_hint`s.

If the skill returns `candidates`, replace the draft with those children before continuing. Re-invoke on any child the model is unsure about — a single draft may need multiple passes. Do not proceed to Stage 4 until the skill returns no-split (or `partial: true` in a complex domain — see the skill's Cynefin handling) for every remaining draft.

The capability skill is the single source of truth for the patterns; the trigger phrases, examples, stack-specific notes, and selection tiebreaker live in `${CLAUDE_PLUGIN_ROOT}/skills/splitting-stories/references/patterns.md`. The local `task-decomposition-patterns.md` is kept as a sprint-level summary and may lag the canonical catalogue — when in doubt, the capability skill wins. Patterns that fire most often in software sprints:

- **Workflow steps** — sequential process steps bundled into one draft
- **CRUD operations** — "manage X" or multiple data verbs on the same entity
- **Happy path vs. edge cases** — "implement X and handle errors / validate / edge cases"
- **Make-it-work vs. make-it-fast** — any mention of caching, performance, or optimization

### Stage 4: Write the Red step, author the acceptance probe, then write the step file

In the milestone cut, items 1 and 2 apply only to the self-proving steps kept above. A unit has no Red step and no probe: its Technical Notes name the test that proves it (`Proved by: P105 · AC-2`). The test step's Technical Notes list one test per criterion it `proves`. Foundation steps have neither: their wave's milestone run is the check.

For each draft that survived Stage 3:

1. **Red step.** Complete this sentence before creating the file:

   > "The first failing test for this task is: `[specific assertion]`"

   If the sentence requires "and" — Stage 3 applies again, split.
   If the sentence is vague ("tests for the auth flow") — scope is unresolved; do not write the file. Clarify the acceptance criterion before proceeding.

2. **Acceptance probe.** For `kind: feature` tasks, follow the **`authoring-acceptance-probe` playbook** to derive the smoke command from the task's acceptance criteria. Pass `feature_text` (the AC text), `parent_context` (parent feature path), and `domain_hints` (inferred from the feature's tech stack and frontmatter). The capability skill:

   - Asks the canonical "what one shell command, run from a clean state, prints observable evidence the wiring works" question.
   - Walks the probe-pattern catalogue (HTTP, CLI, library, migration, refactor, frontend, background job, config) plus the anti-patterns table.
   - Runs the quality checklist: one command, self-contained, exit-0-means-pass, observable output, deterministic, bounded ≤60s, AND fails today against the unimplemented state.
   - Returns the probe command as a YAML-ready string.

   Write the returned probe to the task's frontmatter `acceptance_probe:` field (use a YAML block scalar `|` for multi-line probes). **"Fails today" is checked by the CLI, not by eye (4.21):** once the step files and the wave list are written, run `shipyard-data sprint probes-at-base --draft` (`--next` for a sprint drafted ahead). It runs every feature step's probe on the code as it is now. A probe that already passes proves nothing when it passes later: rewrite it so it checks what the step adds, and run the command again (unchanged probes are not re-run). Only when a pass is right — a pure refactor guarded by an existing check — say so in the step: `probe_passes_at_base: "<reason>"`. A story cannot enter the sprint while a probe is unrun or passes with no reason. **Without a probe, dispatching-task-loop refuses to dispatch — task is unauthorable.** If the probe is genuinely elusive after the patterns are tried, surface to the user:

   > *"This task's acceptance criteria don't reduce to a single observable command. Should we (a) refine the criteria, (b) split into smaller tasks, or (c) mark this task `kind: research` and produce a findings doc instead? Recommended: (a)."*

   Skip probe authoring for `kind: operational` (the verify_command IS the probe — see operational task guidance) and `kind: research` (no code commit, no probe — research_output is the deliverable).

3. **Write the step file.** In PLAN mode the step is an entry of the draft JSON and `shipyard-data sprint write-steps` writes the file (see `plan-shared-steps.md`, Draft-first handoff); the fields below are that entry's fields. Only in EXTEND mode, or for a single step added by hand, use the Write tool to create `<SHIPYARD_DATA>/spec/steps/TNNN-[slug].md` from `${CLAUDE_PLUGIN_ROOT}/project-files/templates/task.md`. Required frontmatter:
   - `id`, `title`, `feature` (parent ID), `status`, `effort` (S/M/L), `dependencies`
   - **`touches`** (4.19): the files this step changes, as a list (`touches: [src/hud.c, tests/test_hud.c]`). When two steps must change the same file, name the part each one changes (`"src/app.c#render queue"`, `"src/app.c#input"`), cut the work so each has its own file, or make one wait for the other. `dependencies:` lists only what this step truly waits for: every entry adds to the chain that sets how long the sprint takes.
   - **`needs_person`** when a person has to do the step (4.0): `before` if its result changes what gets built (a spike, a device test, a decision, access to something), `after` if it only confirms what was built (a look, a manual test). With it, `person_task: "<what the person does, one line>"`, and optionally `person_minutes:` and `person_where:` (for example the device, so the end-of-sprint checks can be done in one sitting). A `before` step goes in Wave 1 and the steps that need its result list it in `dependencies:`. Nothing may depend on an `after` step. **There is no third kind:** a person is never needed in the middle of a sprint.
   - **Size is also the model (4.10).** `effort` routes the step: **S** = straightforward, runs on the light tier (Haiku) — one or two files, an exact spec, no design choice, nothing to find out; **M** = needs reasoning (build tier, Sonnet) — several files, a choice between approaches, or behaviour to work out from the code; **L** = hard (think tier, Opus) — cross-cutting, subtle, or easy to get wrong. Size honestly: an S that is not straightforward costs a failed dispatch before it climbs. A small step that still needs judgment gets `tier: build` (or `think`) in its frontmatter; a pin only raises. **Units are always `effort: S`**, so the existing size rule sends them to the light model; the test step and foundation steps route by their own size.
   - **`kind`** (see Task Kinds below)
   - **`acceptance_probe`** for a self-proving `kind: feature` step (the probe authored in step 2); none on a unit, a test step or a foundation step
   - **Milestone cut fields** (4.1): `unit`, `foundation`, `gives`, `uses`, `proves`, `proved_by`, `rules`, as in "Which cut" above
   - **`verify_command`** for `kind: operational`
   - **`research_scope`** for `kind: research`

   Write the Red step into `## Technical Notes` under the heading `First failing test:`.

Step files are the **single source of truth** — title, effort, status, dependencies, touches, kind, and probe all live there.

### Stage 5: Assign effort using the adapted 8/80 rule

| Effort | Range | When to use |
|--------|-------|-------------|
| **S** | 1-4 hrs | One clear Red step, obvious implementation, pattern exists in codebase |
| **M** | 4-8 hrs | Some exploration needed, bounded scope |
| **L** | 1-2 days | Significant implementation, one coherent area, no splitting pattern fired |

For any task assigned `effort: L`: confirm the splitting patterns were checked and none fired, and the Red step covers exactly one behavior. If uncertain — AskUserQuestion: *"This task is estimated L (1-2 days). Could it split into [specific suggestions]? (split / no, it's cohesive)"*. Write the justification in Technical Notes: "L effort because: [reason]."

**No task exceeds L.** A task requiring more than 1-2 days is a feature, not a task — return it to the backlog.

---

After all stages: populate `## Technical Notes` in each step file using findings from Steps 3-3.5: architecture impact, files to modify, implementation strategy, Decision Log choices, patterns to follow, gotchas, cleanup items. Use the template in `references/task-tech-notes-template.md`. Every task must have Technical Notes — the builder reads these before writing any code. Update the feature's `tasks:` array with all final task IDs.

**INVEST output check.** After all tasks are written for a feature:
- **I (Independent):** No task in the same wave depends on another task in the same wave. Same-wave dependencies indicate a missed foundation task — revisit Stage 2.
- **T (Testable):** Every task has exactly one specific done-condition (one Red step; for a unit, its one file matching its `gives:`). Multiple or ambiguous conditions — split.

**Task Kinds.** Every task has a `kind:` field that tells the executor *which agent runs it* and *what "done" means*. See `references/task-kinds.md` for the full taxonomy. Summary:
- **`kind: feature`** (default) — task writes new code or modifies existing code. A self-proving step follows the TDD cycle (Red → Green → Refactor). Dispatched via the `dispatching-task-loop` capability skill (general-purpose subagent, inline prompt). Done = atomic commit: impl + tests for a self-proving step, one file of code for a unit, tests only for a test step. This is the implicit default if `kind:` is absent.
- **`kind: operational`** — task's deliverable IS running a command and responding to its output. Examples: "run the full E2E suite and fix findings", "run `npm audit` and patch vulnerabilities", "benchmark the query planner and investigate regressions". **Requires `verify_command:`** — either a literal shell command or a config-key reference like `test_commands.e2e`. Dispatched via `dispatching-operational-task` (NOT the builder loop) because operational tasks have no Red step and no code commit. Done = `verify_output:` field populated pointing at a non-empty `shipyard-logcap` capture from a passing run.
- **`kind: research`** — task's deliverable is written findings / a decision doc; no code expected. Dispatched via `dispatching-research-task`, which owns the research execution contract and its escalation gate.

**Why this matters.** The silent-pass failure mode — task marked done without tests actually running — happens when an operational-shaped task is routed to the builder, which exits clean on an empty tree because there's no code for it to write. The `kind:` field is the load-bearing signal that prevents this.

**Kind auto-classifier.** Before writing each step file, scan the task description for operational signals — they are easy to miss by eye and the classifier is how users surface them. Signal phrases (case-insensitive):
- `run the … tests`, `run the full suite`, `run all …`
- `audit`, `scan for`, `check for` (when used as a command, not as a metaphor)
- `benchmark`, `measure`, `profile`
- `verify` / `validate` when the verification IS the deliverable (not "implement X and verify it works")
- `investigate` when the investigation is command-driven (e.g., re-run a flaky test N times)

When a signal fires, **do NOT auto-assign `kind: operational` silently.** Use AskUserQuestion: *"This task looks operational (its deliverable is running a command and responding to output, not writing code). Classify as `kind: operational` with `verify_command: [inferred]`? (yes, operational / no, it's a feature task / no, research)"* — because misclassification in either direction is costly (silent-pass for false-negative; wrong agent dispatched for false-positive). Make the recommended option first in the AskUserQuestion list. If confirmed operational and the `verify_command` is not obvious from the task description, prompt the user for it with examples from their `config.md` test_commands block.

**Task size guard:** A single builder agent has limited context. Tasks with many discrete items (migrations, endpoints, config entries, etc.) MUST be split so no single task has more than **8 discrete items** to implement. For example, "migrate 24 ConfigLoader calls" becomes 3 tasks of 8 each, not one task of 24. The builder will lose items past ~10 and silently mark the task done. Count the items in Technical Notes — if >8, split the task. Each sub-task should list its specific items in an explicit checklist in Technical Notes so the builder can verify completeness.

## Step 5 — Build Task Dependency Graph

Build the dependency graph from step files. Read each step file's frontmatter to determine which tasks depend on which. Do NOT duplicate task data into SPRINT.md — the sprint file only stores task IDs grouped by wave.

## Step 6 — Find the Bottleneck

The longest chain of steps that must wait for each other sets how long the sprint takes; everything else can run beside it. Do not work it out by hand: `shipyard-data sprint plan-score` prints it (Step 7).

## Step 7 — Wave Assignment: as wide as the dependencies allow

A wave is a group of steps that run at the same time. The aim is the **fewest waves** and the **shortest chain**, so the most work runs in parallel.

1. **Put every step in the earliest wave its `dependencies:` allow.** Wave 1: steps that wait for nothing. Wave N: steps whose dependencies all finish by wave N-1. A step in a later wave than that is refused by the CLI (`late`).
2. **Steps in one wave never depend on each other and never change the same file.** The CLI checks both from `dependencies:` and `touches:`.
3. **A wave is as wide as it comes.** The only ceiling is `execution.max_agents` (default 100 agents alive at once; `shipyard-data resolve-wave-caps` prints the numbers in force). Each story is reviewed when its own last step merges, so a wide wave does not make reviews rarer. Never cap the number of waves: that is the depth of the dependencies.
4. **Score the plan and shorten the chain.** Write the wave list into the sprint draft, then run:

   ```
   shipyard-data sprint plan-score --draft        (--next for a sprint drafted ahead)
   ```

   ```
   plan score: 9 steps in 3 waves · widest wave 6 · longest chain 3 (P001 → P004 → P009)
     wave  1 ██████ 6
     wave  2 ██ 2
     wave  3 █ 1
   ```

   Fix every problem it lists by changing the plan, never by loosening the check. The milestone cut adds these problems (all but `impact:` and `probe:` fire only on steps that carry a marker, so a plan without units is otherwise scored as before):

   | Problem | What the planner does |
   |---|---|
   | `unproved:` | give the unit `proved_by:` (the criteria its test proves), or make it self-proving with a probe |
   | `no test:` | add the criterion to the story's test step `proves:`, or fix the id in `proved_by:` |
   | `uses:` | move the giving step to an earlier wave and add it to `dependencies:`, or correct the key to what is really given. A file no step writes must exist today: correct the path from `shipyard-data map`, or add the name to the `gives:` of the step that writes it. Owner's waiver: `--accept uses --story <id> --answer "<the owner's words>"`. A name the map does not see in a file that exists is a note only: check it with `shipyard-data map` (the note names the closest ones) |
   | `gate:` | a story's scenario text (`.feature` file, or `spec_text: true`) lands at a milestone before its tests: put the test step in the same milestone or earlier, or move the text later. Only the owner may waive it: `shipyard-data sprint plan-score --accept gate --story <id> --answer "<the owner's words>"` |
   | `journey:` | a journey test could run before the sprint's end but no milestone runs it: make that wave a milestone (its shared step `foundation: true`), or move the walking skeleton (one journey test and its units) into an earlier milestone. Owner's waiver: `--accept journey --answer "<the owner's words>"` |
   | `wide unit:` | split the unit to one file and `effort: S`; if it cannot be, it is not a unit (drop `unit: true`, give it a probe) |
   | `rule:` | fix the name (`shipyard-data ux find <words>`) or drop the entry; never invent a page |
   | `foundation:` | nothing uses it, so drop `foundation: true` (and the step, if it was only a guess at a base) |
   | `impact:` | record the story's map (`shipyard-data impact record`, plan-shared-steps.md Step 3.1), or add the shared file to the map the problem names |
   | `contract:` | the contract review (plan-mode Step 9.8) found a gap with no plan change and no reason: change the plan and `sprint contract-review resolve --gap <G#> --plan "<steps>"`, or `--reason "<why>"`. Owner's waiver: `--accept contract --story <id> --answer "<the owner's words>"` |
   | `probe:` | run `shipyard-data sprint probes-at-base --draft` (item 5 below), and fix every probe it says already passes |

   Two more outputs are not counted. `note` lines: a check that could not tell (a language the map cannot read, no project folder) or a rule that only notes on a started sprint. `for the owner` lines (`behaviour:`): units no scenario of their story names. Show those lines to the owner with the plan; a change no scenario names is added to the story or removed.

   **Scenario text.** A step that writes a story's scenario text into the project (a `.feature` file, a spec document under the project's docs) says `spec_text: true`. Then `gate:` can see where the text lands.

   **Milestones and journeys.** Plan the walking skeleton first: one journey test (`@e2e`) and the units it needs, in the first milestone. Every later milestone runs it again. The journey tests must never first run at the sprint's end.

   Then look at the chain it names and ask of each link: **is this a real wait?**

   | The link exists because | Make it parallel by |
   |---|---|
   | Both steps change the same file | Cutting the work along the file: each step owns its file, or names its own part (`file#part`) |
   | The second needs a type, a route or a data shape from the first | Moving that contract into a small first step, so the rest of both steps runs side by side |
   | One step does two things | Splitting it (Stage 3) so the independent half leaves the chain |
   | The second really needs the first's behaviour | Nothing. That is the chain; say so |

   Re-run the score after each change. Stop when every remaining link is a real wait.
5. **Run the probes on today's code:** `shipyard-data sprint probes-at-base --draft`, and fix every probe it says already passes (Stage 4). Units, test steps and foundation steps have no probe and are skipped.
6. **A person at the start or at the end, never in the middle.** The score's `you:` line says what the sprint needs from the person: `you: 2 things at the start (about 10 min): … · 3 checks at the end`. The CLI refuses a `needs_person: before` step outside Wave 1 and a step that waits for an `after` step. When a person step could go either way, the rule decides: its result changes what is built → `before`; it only confirms → `after`.
7. **Show the score in the plan summary** (the first line, the bars and the `you:` line), so the owner sees how parallel the sprint is and what it needs from them before approving it.

The gate behind this: a story cannot enter the sprint, and a sprint drafted ahead cannot be queued, while `plan-score` reports a problem. `execution.parallel_plan: false` is the owner's switch to turn it off.
