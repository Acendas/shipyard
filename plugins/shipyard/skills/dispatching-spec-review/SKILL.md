---
name: dispatching-spec-review
description: Dispatch a fresh-context spec review subagent.
disable-model-invocation: true
---

# Dispatching a Spec Review

**Render before asking.** Render the decision context as chat text before any AskUserQuestion (rules printed at startup under SHIPYARD_STARTUP_RULES).

Sends a fresh-context subagent to compare what the spec requires against what the diff delivers. The subagent reads, reasons, and reports — it does not edit code or commit. The orchestrator uses the structured findings to decide whether to mark a task done, request fixes, or block approval.

## When to Invoke

| Caller | Scope | Trigger |
|---|---|---|
| `/ship-execute` test check (`scope: step`) | One test step (`proves:`) | When the test step returns, before units are built against its tests (`pipeline-wave.md`, Test check). One reviewer per test step, never per unit |
| `/ship-execute` story round 1, tester (`scope: feature`, `Perspective: tester`) | The story's test files only (`story-review files <story> --tests`) | Beside the code and spec reviewers of round 1. One tester per story: never a second run of the same reviewer |
| `/ship-execute` per-story review (Step 4 item 3b) | One story (`feature`) | Every story when its last step merged and its code is green; each later round reviews the fix diff |
| `/ship-execute` wave VERIFY | All tasks in a wave | After wave-boundary REFACTOR — confirms wave-level acceptance scenarios all hold |
| `/ship-review` | Sprint or feature | Full audit before user approval |
| Manual / ad-hoc | Single feature | When the user asks "did we actually deliver F-007?" |


## Inputs

- `scope` — `"step" | "task" | "wave" | "feature" | "sprint"`. Determines which spec files and which diff range. `step` is the test check of one test step: the brief adds `Files to sweep:` (the step's test files, from its return), `Test economy:` (the literal path of `skills/tdd-cycle/references/test-economy.md`, resolved here) and the line "Run nothing: no build and no test". A step check and a round-1 tester both get the line `Perspective: tester`; the reviewer then returns `PERSPECTIVE: tester` first, and the CLI records every one of its findings as a defect. Both run at the think tier (the `resolve-model think` line below), never lower.
- `target_ids` — list of task IDs (scope=task), feature IDs (scope=feature), or null for wave/sprint (those are inferred from sprint state).
- `base_ref` — git ref the diff started from. For wave: the working branch HEAD before wave kickoff. For sprint: the sprint's base ref.
- `head_ref` — current HEAD (or the sprint's working branch HEAD).
- `data_dir` — literal `<SHIPYARD_DATA>` path.

## Sweep and rounds (scope `feature`)

A per-story review is a sweep, not a sample. Before the dispatch run `shipyard-data story-review files <story>` and put its lines in the brief as printed:

| Line | Round 1 | A later round |
|---|---|---|
| `Files to sweep:` | the files the story's own steps changed | the fix diff, plus files no earlier round read |
| `Prior findings:` | not printed | the earlier round's saved returns |
| `Fix diff:` | not printed | `<last round's head>..HEAD` |
| `Endings to check:` | each step's `endings:` (the path-map rows it reaches) | the same |
| `Done by eye:` | each done rule with no mechanical check (`story-review done-list <story>` runs the others) | the same |
| `Fix diff check:` | not printed | for each fix, what it changed beyond its finding |
| `Tests the fix added or changed (tester view):` | not printed | the fix diff's test files, read with the tester's checklist |

A later round confirms each prior finding fixed, reads the fix diff in full, then only the files no earlier round read. A prior finding it cannot reproduce goes in its return as `NOT_REPRODUCED: <id>` (the ids are in the `Prior findings by id` lines). Save the reviewer's whole return to a file with the Write tool (`<SHIPYARD_DATA>/sprints/current/story-reviews/<story>-<kind>.md`), then pass every return of the round to `shipyard-data story-review record <story> … --returns <file>,<file>`. The CLI stores what each reviewer read, prints the sweep files nobody read (a partial sweep), and marks a later round's findings missed earlier or caused by a fix. The CLI reads two lines of each return: `READ: <path>, …` and `NOT_READ: <path> (<reason>)`. A return with neither is recorded as coverage unknown, never refused. There is no cap on findings: never ask for "the top N". Each finding also carries `kind: defect|tidy|criterion|choice` and `class: <slug>`: the CLI decides a finding's class from them and the concern (unstated is defect, a test that proves nothing is always defect), and `story-review fixes` writes defect steps first and one tidy step per story after them.

## Dispatching the Reviewer

The reviewer methodology (AC classification, the Iron Law, the read-only contract, the Required Return Shape) lives in the registered agent `agents/shipyard-spec-reviewer.md` — read it once if you need to know exactly what it does; do not re-inline it here.

**Model + effort (resolved by CLI).** Run `shipyard-data resolve-model think` — it prints one line `model=<m> effort=<e>` from config.md (an empty value means OMIT that field on the Agent call so the subagent inherits; `inherit` is already normalized to empty). Never derive either from config.md prose and never hardcode a model literal. Then log it: `shipyard-data events emit dispatch_model_resolved role=think model=<m or inherit> effort=<e or inherit> skill=<this skill>` — the wrapper logs, the resolver stays silent, and a logging failure never blocks the dispatch.

**Plugin-relative paths are resolved here, not in the agent.** `${CLAUDE_PLUGIN_ROOT}` is not verified to expand inside a registered agent's body — resolve any plugin-relative reference path (e.g. the data-implementation guide) to a literal path before including it in the brief.

Dispatch:

```
Agent(
  subagent_type: "shipyard:shipyard-spec-reviewer",
  model: <model= from resolve-model, or omit if empty>,
  effort: <effort= from resolve-model, or omit if empty>,
  prompt: "
    Scope:        {{scope}}                  (task | wave | feature | sprint)
    Target IDs:   {{target_ids}}
    Base ref:     {{base_ref}}
    Head ref:     {{head_ref}}
    Data dir:     {{data_dir}}
    {{scope_specific_intro}}
    {{the lines of `story-review files <story>` (scope feature), or the step's Files to sweep and Test economy lines (scope step)}}
    {{data_impl_guide path, if gated on a DB-touching diff — otherwise omit}}
  "
)
```

## Orchestrator-Side Action Rules

The reviewer's return always carries `STATUS:`, `SCOPE:`, and `TARGETS:`; a `FINDINGS:` count (0 on PASS, an integer on FINDINGS) accompanies the per-finding block.

1. **`STATUS: PASS`** — record it; allow the calling skill to advance (mark task done, approve feature, etc.).

2. **`STATUS: FINDINGS`** — parse the per-finding block. Two sub-rules:

   - **Any MISSING or critical PARTIAL** (test asserts a stub) → re-dispatch the corresponding task via `dispatching-task-loop` with the findings inlined: *"Spec review found gaps: <list>; please re-implement and re-probe."* Single redispatch per task per wave (consistent with `dispatching-task-loop`'s rule). If a second pass still has findings → `shipyard-data step set-status <id> needs-attention --reason "spec_review_findings_persist"`, log to PROGRESS.md, continue.
   - **Only OVER-BUILT findings** → flag in PROGRESS.md deviations table; do NOT auto-revert (the user may want to keep extras). `/ship-review` surfaces these for explicit user decision. When the extra is what a rubric rule asked for and the owner answers that the rule does not fit this project, the rule can be replaced for this project with their words: `shipyard-data rubric add --kind <the rule's kind> --id <the rule's rb- id> --rule "<the project's rule>" --answer "<their words>" [--must]`. The builders' rubric and the code reviewer then read the project's text. Only on the owner's word, never on your own.

3. **`STATUS: BLOCKED`** — quote the subagent's `REASON:` paragraph verbatim as chat text before the ask (it lives only in the Agent return; return content and question/option strings do not count as rendered), then AskUserQuestion. Do not retry: spec missing, invalid target IDs, or a malformed diff range are not recoverable that way.

4. **Silent return** — the Agent return is present but no `STATUS:` line appears, or the body is empty/whitespace. Treat this as distinct from all three documented outcomes above: `shipyard-data step set-status <id> needs-attention --reason "silent_return"`, emit an event, and re-dispatch once with the same brief. If the re-dispatch is also silent, stop re-dispatching and surface it as a `STATUS: BLOCKED`-shaped ask instead of looping.

5. **`STATUS: PLAN` (`Scope: plan`, planner step 9.8)**: a plan review, not a code review: no refs. Its `STORIES:` line and one `STORY:` section per story, with `GAP <kind>:` lines or `NONE`, are read by the CLI, never by this wrapper: save the whole return to a file and run `shipyard-data sprint contract-review record --story <id> --returns <file>`. A BLOCKED or empty return is recorded as a round that read nothing.

## Read-Only Contract Enforcement

Even though the prompt forbids edits, the orchestrator should verify:

1. After the subagent returns, check `git status --porcelain`. If non-empty → contract violation; the subagent edited despite being told not to. Treat as `STATUS: BLOCKED` and surface.
2. Verify no new commits exist (`git rev-parse HEAD` matches `head_ref` from the inputs). If different → violation.

## Pairing With Other Skills

- **`dispatching-task-loop`** is re-dispatched by the orchestrator if MISSING/PARTIAL findings demand re-implementation. The findings string is passed in the task-loop prompt as additional context.
- **`running-acceptance-probe`** may be followed by the spec reviewer (per the prompt) to validate a probe-defined AC. Same probe contract, just a read-only execution.
- **`anti-stub-scan`** is a *structural* stub check; this skill is the *semantic* spec-vs-code check. They complement: anti-stub catches "the function body is `pass`"; spec-review catches "the function exists but doesn't satisfy AC #3."
