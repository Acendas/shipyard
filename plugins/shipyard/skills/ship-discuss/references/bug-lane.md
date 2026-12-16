# Bugs as stories — refining a bug, and the hotfix lane (F025, F023 AC-6)

A bug is a story with `type: bug`. It has points, acceptance criteria, backlog presence and the same lifecycle as a feature story; what differs is the refinement record and the first acceptance criterion.

## Refining a bug (refine lane, `--kind bug`)

Runs inside NEW mode's rounds. Before the usual Phase-1 understanding questions, collect — from the input, the codebase and the linked story's acceptance criteria first, from the user only for what the record cannot answer (kill-list applies):

| Field | Where it lands in the story file |
|---|---|
| Reproduction steps | `## Steps to Reproduce` (numbered) and frontmatter `repro_steps:` |
| Expected vs actual | `## Expected (from spec)` — pull the matched story's acceptance scenario — and `## Actual`; frontmatter `expected:` / `actual:` |
| Environment | `environment:` (version, device, branch, data set) |
| Severity | `severity: low | medium | high | critical` — infer from words ("crash", "can't", "data loss" → high/critical; "typo", "wrong color" → low) and state it; ask only when the words do not say |

**First acceptance criterion is always a failing test** (AC-2). Write it first in `## Acceptance Criteria`:

```gherkin
@AC-1
Scenario: A regression test reproduces the bug
  Given the reproduction steps above
  When the test runs against the current code
  Then it FAILS with the reported symptom, and passes once the fix lands
```

The builder's hotfix/bug cycle (`tdd-cycle` § Bug fix with regression test) is Red → Green → Revert → Red → Restore → Green; a regression test that does not fail without the fix is not one.

**Root cause and siblings before the other scenarios.** The reporter's example is one input that reaches the fault. Before writing the remaining acceptance criteria, follow § Root cause and siblings below: find where the wrong value is first produced, try the sibling inputs that reach the same fault, and give each misbehaving sibling that its step 4 counts as part of the bug its own scenario.

**Unknown root cause → a debug-spike task (AC-4).** When the user does not know why it happens and the codebase does not show it in a few minutes of reading: allocate `shipyard-data next-id tasks`, Write `<SHIPYARD_DATA>/spec/tasks/T<id>-<slug>.md` (`kind: debug`, `parent: S<id>`, `## What`: the question to answer, `## Done When`: the root cause named with evidence), then `shipyard-data story add-dep S<id> T<id>` — the task blocks the story through `dependencies:` until it is `done`, and `/ship-sprint`'s readiness gate refuses the story while it is blocked. Record `debug_task: T<id>` on the story.

Points, RICE and `user_flow_probe` follow the normal Phase 3 rules; a bug's probe is usually `kind: auto` running the regression test. On finalize the story is `approved` and in the backlog like any other, so it is planned, built and reviewed as a story (AC-3, AC-5: `/ship-execute --hotfix S###` and `/ship-debug` keep working for urgent fixes).

## Root cause and siblings (before the scenarios are written)

The reporter's example is one input that reaches the fault. A fix that makes only that example pass, or that works around the bad value in the place where it surfaced, leaves the fault in place for every other input and caller. So before the scenarios of a bug are written, the person or session writing them reads the code and records what they find in the story; planning and the builders follow the story.

1. **Reproduce** the reported example on the current code: a short script from a heredoc or a file outside the repository. Nothing inside the repository changes.
2. **Find where the wrong value is first produced.** Follow the bad value back from where the error surfaces, through each call that hands it on, to the innermost call whose inputs are all right and whose result is wrong (a wrong value, a wrong type or a lost reference). When a function returns a wrong result because a call inside it did, keep going down into that call. Confirm the root cause by calling it directly with the right inputs and showing its wrong result. That call is the root cause; the code that crashed is often only its first victim. In `## Technical Notes`, name it (file and function), show the direct call and its wrong result, and say that the fix belongs there so that every caller gets the right value. A caller-side workaround (rebuilding the value, special-casing one type, catching the error) is the fix only when the root-cause function is right for its other callers and the caller misuses it; say why in the Decision Log.
3. **List the siblings.** Read the root-cause function's branches and its callers, and write down the other inputs that reach the same fault by another way: each argument kind, operand type, value form or option the code tells apart (the other arms of the same `if`/`isinstance`/dispatch, a related object instead of its key, an absolute instead of a relative value, another subtype or container, the negated or combined form of the same call). Then search the whole repository for the construct the bug is about (the class, function or kind of value the report names) and read every place that already special-cases it. A special case elsewhere is often what makes the reporter's input, or your probe, work by luck. **For each special case you find, build and run at least one sibling that reaches it and does not take it.** First find the call or check that consults the special case, and how the reporter's input gets there: inside your script's own process, wrap the special case so that it prints a stack trace (or its caller and arguments) when it runs, and run the reporter's example. Then build the sibling as a minimal pair of the reporter's input: keep the same entry point, the same kind of argument and the same path through the code (the same kind of relation, container, option or call form), and change only the property that the special case tests (its type, subtype, key or target). Run the sibling with the same trace and confirm that it reaches that call and goes the other way. A sibling that changes more than that one property, or that never reaches the call that consults the special case, does not test it: the main fix can make such a sibling pass while the code at that call stays wrong for every input the special case does not cover. Keep such an input as an ordinary sibling when it is one, and build the minimal pair as well. When the reporter's input does not reach a special case at all, neither on the current code nor with the fix applied (see the end of this step), build the pair from the closest input that does. The project's own test models, fixtures or sample data often already hold the input you need (another model, key, type or option on the same path); reuse them. Run each sibling on the current code, checking its result by value, not only that nothing raises. **Then repeat the special-case trace on the fixed path.** Once a candidate fix works inside your script's process (patched there, never in the repository), run the reporter's example again with that fix applied and every special-case trace on, and search the repository again for special cases of whatever the fixed code now hands on. A fix changes what reaches the code further down: a value that the current code resolves, converts or rejects early now arrives in its raw form, or a branch that never ran now runs. So a special case that the current code never reaches can decide the result once the fix is in, and a trace run on the current code alone reports it as unreachable. For each special case that the fixed path consults, build the minimal pair the same way (the reporter's input, changing only the property that special case tests) and run it with the fix applied, checking by value. A pair that is still wrong with the fix applied is part of this bug, whatever it does on the current code: it misbehaves because it does not take a special case (step 4), and the fix is incomplete for every input that special case does not cover.
4. **Decide what is part of this bug by where the wrong result is produced, not by how it looks.** For each sibling that misbehaves, find the statement that produces its wrong result, the same way as in step 2. The sibling is part of this bug when that statement is in the code the fix will rewrite (the same branch, loop or mapping of the root-cause function), or when the sibling misbehaves only because it does not take an existing special case of the construct. This holds when its symptom differs from the reporter's (a missing result instead of a wrong one, an error instead of a wrong value), and when it misbehaves in every mode, format or option, including the one the reporter says works: "it is broken there too" is not a reason to leave it out. The project's maintainers check a fix with every kind of input the changed code handles, so a fix that leaves one of them wrong in the lines it rewrites is not complete. Leave a misbehaving sibling out only when an existing test of the project asserts its current behaviour (then it is intended), or when the statement that produces its wrong result is in code the fix does not touch and the sibling does not merely miss a special case. Give each sibling that is part of this bug its own scenario after the reporter's (the next AC number), checked by value, add it to the Paths table, and make the story's probe cover it. The root-cause call from step 2 counts as a sibling when the reporter's example reaches it only indirectly. For a minimal pair from step 3 that misbehaves, the call that consults the special case is usually where its wrong result is produced: that call hands the construct to code that handles it for the covered kinds only. Say so in `## Technical Notes`, because a fix at that call covers every kind, while one more special case covers one more kind.
5. **Record the search.** In `## Technical Notes`, list each sibling tried and its result today; each special case found, with the call that consults it, whether the current code or only the fixed path reaches it, the minimal-pair sibling that reaches that call without taking the special case, and that sibling's result (with the fix applied, for a special case that only the fixed path reaches); and, for each misbehaving sibling left out, the existing test that asserts its behaviour or the statement outside the fix that produces its wrong result. Planning, the builders and the reviewers can then see what was ruled in and out. Keep the scope to the same fault: behaviour that the report does not call wrong and that no sibling shows wrong is not added.

## Hotfix lane (production incident)

No planning lock, no rounds, no RICE: the point is to get to `/ship-execute --hotfix` in seconds (AC-6 of F023).

1. **Allocate** `shipyard-data next-id stories` → `S<id>`.
2. **Write** `<SHIPYARD_DATA>/spec/stories/S<id>-<slug>.md`:
   ```yaml
   ---
   id: S<id>
   title: "[title]"
   type: bug
   lane: hotfix
   severity: critical
   status: approved          # a hotfix skips the backlog; approved so ship-execute --hotfix accepts it
   refined: false            # the full record (repro, expected/actual) is filled while fixing
   epic: ""
   story_points: 0
   dependencies: []
   external_refs: []
   steps: []
   found_during: "[current sprint id or manual report]"
   user_flow_probe:           # how the fix is seen working, the way the reporter saw it broken (4.0: `/ship-execute --hotfix` refuses a story without it)
     kind: auto               # auto when a command can show it; assisted or manual when a person must look
     command: "[the command that shows the fixed behaviour: the regression test or scenario, by name]"
   created: [today]
   updated: [today]
   ---

   # [Title]

   ## Bug
   [the report, verbatim-ish]

   ## Steps to Reproduce
   [what is known; "to be determined" is acceptable here]

   ## Acceptance Criteria
   @AC-1 Scenario: A regression test reproduces the bug (fails before the fix, passes after)
   ```
   `refined: false` is deliberate: the refined-story gate blocks `approved` for IMPORTED stories, but a hotfix is written `approved` directly by this lane (the file is created with that status, never transitioned into it), so the gate never fires and the flag still marks the record as unrefined for later grooming.
2b. **Check the probe now**: `shipyard-data story check-probes S<id>`. Exit 3 names what is wrong; fix the story and run it again before going on. `/ship-execute --hotfix` runs the same check first, and a hotfix filed without a probe was sent straight back here.
3. **Start the debug session**: Write `<SHIPYARD_DATA>/debug/S<id>.md` with the symptoms (the `ship-debug` file shape), so investigation is systematic from the first minute.
4. **Capture the repro** when one runs: `shipyard-logcap run S<id>-repro -- <command>`; read it back with `shipyard-logcap grep`, never re-trigger a flaky bug to re-filter.
5. **Say exactly** and stop (release the planning lock only if this session holds it — the lane runs lock-free when the lock was blocked):
   ```
   🚨 HOTFIX S<id> — [title]
     Debug session: <SHIPYARD_DATA>/debug/S<id>.md
     Fix it now: /ship-execute --hotfix S<id>   (regression test first; commit fix(S<id>): …)
     Investigate: /ship-debug --resume
   ```

Hotfix does not touch sprint state or velocity, and Shipyard never creates branches, merges or pushes for it — the user's git workflow applies.
