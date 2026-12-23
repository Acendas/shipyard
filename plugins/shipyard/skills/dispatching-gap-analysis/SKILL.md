---
name: dispatching-gap-analysis
description: Dispatch a review gap-analysis subagent.
disable-model-invocation: true
---

# Dispatching Gap Analysis

Runs `/ship-review` Stage 4 + Stage 4.5 as a fresh-context registered agent.
The agent reads specs, delivered-code evidence, test captures, spec-review
findings, and goal-verification results, then returns a structured gap list and
the 10-check self-review result. The orchestrator owns all side effects:
classification actions, cursor advances, stuck-counter computation, task/IDEA
creation, user-facing surfacing, and read-only enforcement.

## Inputs

- `scope` — `"feature" | "sprint"`
- `target_ids` — feature IDs, or null when scope is sprint.
- `base_ref` / `head_ref` — diff range.
- `data_dir` — literal `<SHIPYARD_DATA>` path.
- `sprint_spec_paths` — feature/task/reference paths under `<SHIPYARD_DATA>/spec/`.
- `evidence_paths` — Stage 1 test captures, Stage 1b spec-review findings, and
  Stage 3 goal-verification artifacts gathered so far.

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

## Dispatching the Analyst

The gap-analysis methodology, classification boundaries, read-only contract,
and Required Return Shape live in the registered agent
`agents/shipyard-gap-analyst.md` — read it once if you need to know exactly
what it does; do not re-inline it here.

**Model + effort (resolved by CLI).** Run `shipyard-data resolve-model think` — it prints one line `model=<m> effort=<e>` from config.md (an empty value means OMIT that field on the Agent call so the subagent inherits; `inherit` is already normalized to empty). Never derive either from config.md prose and never hardcode a model literal. Then log it: `shipyard-data events emit dispatch_model_resolved role=think model=<m or inherit> effort=<e or inherit> skill=<this skill>` — the wrapper logs, the resolver stays silent, and a logging failure never blocks the dispatch.

Dispatch:

```
Agent(
  subagent_type: "shipyard:shipyard-gap-analyst",
  model: <model= from resolve-model, or omit if empty>,
  effort: <effort= from resolve-model, or omit if empty>,
  prompt: "
    Scope:              {{scope}}
    Target IDs:          {{target_ids}}
    Base ref:            {{base_ref}}
    Head ref:            {{head_ref}}
    Data dir:            {{data_dir}}
    Sprint/spec paths:   {{sprint_spec_paths}}
    Evidence paths:      {{evidence_paths}}
    {{the lines of `story-review files <story>` (Files to sweep, Prior findings, Fix diff), scope feature only}}
  "
)
```

## Orchestrator-Side Action Rules

The analyst return always carries `STATUS:`, `SCOPE:`, `TARGETS:`, `GAP_COUNT:`,
and `CHECKS:` unless it is BLOCKED.

1. **`STATUS: CLEAN`** — record the clean result and let `/ship-review` advance
   to `stage: critic`.

2. **`STATUS: GAPS`** — parse the per-gap block. `/ship-review` applies its
   classification tree: `inline-fix` and `patch-task` route to
   `dispatching-task-loop`, `debug-session` routes to the debug path, and
   `out-of-scope-idea` becomes an IDEA. The wrapper does not perform those
   side effects itself; the command skill owns them.

3. **`STATUS: BLOCKED`** — quote the `REASON:` paragraph as chat text before
   any ask. Do not invent a hand-rolled fallback; the failure is not recoverable that way.

4. **Silent return** — the Agent return is present but no `STATUS:` line
   appears, or the body is empty/whitespace. Treat this as a distinct outcome:
   emit `shipyard-data events emit gap_analysis_dispatch_returned scope=<scope>
   targets=<target_ids> status=needs-attention reason=silent_return` and
   re-dispatch ONCE with the same brief. If the re-dispatch is also silent,
   stop re-dispatching and surface it as a `STATUS: BLOCKED`-shaped ask rather
   than looping.

5. **Read-only enforcement** — post-return `git status --porcelain` + HEAD ref
   check. Any drift is a contract violation; treat as `STATUS: BLOCKED` and
   surface it. Do not continue with a possibly-mutated worktree.

## Pairing With `/ship-review`

`/ship-review` owns convergence. It compares the returned gap-list set with the
previous tick, passes `stuck_counter=0` only when the set changed, advances
`gap_analysis` for another tick while gaps are changing, and advances to
`critic` when the list stabilizes.
