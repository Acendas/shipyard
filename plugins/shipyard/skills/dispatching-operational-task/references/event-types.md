# Shipyard Event-Log Catalog

The structured event log at `<SHIPYARD_DATA>/.shipyard-events.jsonl` is Shipyard's machine-readable observability surface. Hooks and skills emit events via `shipyard-data events emit <type> [k=v ...]`; readers consume via `shipyard-context scan-events --tail N <type1> [type2 ...]`, `shipyard-context diagnose`, or direct Read/Grep on the JSONL file.

This catalog is the single source of truth for event types. When emitting an event from a skill, use a name from this catalog or extend the catalog first — drift between skills is what this doc exists to prevent.

## Canonical envelope

Every event is one JSON line with at minimum these fields:

```jsonc
{
  "type": "<event_type>",     // from the catalog below
  "timestamp": "<ISO 8601>",  // set by shipyard-data events emit
  // ... type-specific fields (always native JSON types — numbers as numbers,
  //     booleans as booleans, so jq can filter without re-parsing)
}
```

The `events emit` CLI handles timestamp injection and JSON-encoding of `k=v` arguments (`count=3` becomes `"count":3`, `sprint="S001"` becomes `"sprint":"S001"`).

## Catalog

Grouped by emitter. Within each group, listed alphabetically.

### Emitted by `dispatching-task-loop` (subagent context)

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `task_loop_iteration` | Each internal iteration of the per-task /goal loop | `task` (str), `iteration` (int), `probe_exit` (int) | `/ship-status` (trajectory render), `verifying-wave-completion` (invariant 1) |
| `task_dispatch_returned` | Orchestrator records the structured return regardless of status | `task` (str), `status` ("complete" \| "blocked"), `commit_sha` (str — set for `status=complete`), `sprint` (str), `wave` (int), `escalation_code` (str \| null), `role` / `model` / `effort` (str, optional), `attempt` / `tokens` (positive int, optional — dispatch attribution; `attempt` is the dispatch attempt, not the queue `claim_attempt`) | `verifying-wave-completion` (invariants 1, 4), `evaluating-sprint-complete` (invariant 1), `terminal-gate` (per-task complete evidence) |
| `subagent_completed` | Background-mode builder subagent finishes (emitted by `dispatching-task-loop`, step 9 of the Cycle) | `task` (str), `status` ("complete" \| "blocked"), `commit_sha` (str), `probe_exit_code` (int), `capture_file` (str), `role` / `model` / `effort` (str, optional), `attempt` / `tokens` (positive int, optional; absent = unknown; `tokens` is transcript-derived, not billed) | `/ship-execute` `wave_N_waiting` (Monitor drains `pending_subagents`); `verifying-wave-completion` (invariant 4 secondary signal) |
| `subagent_presumed_dead` | Cursor-tick detector finds a claimed builder past `execution.presumed_dead_minutes` with no `subagent_completed` and no `task_loop_iteration` within 15 minutes (once per agent; read-only) | `task` (str), `worker_id` (str), `completed_unacked` (bool, only when true: builder finished but `queue complete` never landed) | `/ship-execute` wrapper (TaskStop, anchor, park; when `completed_unacked=true` reconcile via `queue reconcile` instead); `/ship-status` |
| `task_blocked` | Orchestrator settles a feature task as blocked/needs-attention (parked and handed to review) | `task` (str), `reason` (str — e.g. `persistent_failure`, `presumed_dead`) | `verifying-wave-completion` (invariant 4 — a parked task is a legitimate wave outcome, not a missing completion); PROGRESS.md auto-render |

**Retired — never emitted.** `task_loop_completed` was consumed by `verifying-wave-completion` (invariant 4) and the resume protocol but no code path ever emitted it. Completion is proven by the orchestrator-gate event `task_dispatch_returned status=complete` (primary) / `subagent_completed status=complete` (secondary); those consumers now key off it. Do not reintroduce `task_loop_completed`.

### Emitted by `dispatching-operational-task` (subagent context)

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `operational_iteration` | Each Phase 1+2 cycle | `task` (str), `iteration` (int), `exit` (int), `findings` (int) | `/ship-status` |
| `operational_task_completed` | Subagent returns `STATUS: COMPLETE` with exit:0 capture | `task` (str), `verify_output` (str), `iterations_run` (int) | `verifying-wave-completion` (invariant 4), `evaluating-sprint-complete` (invariant 1) |
| `operational_task_bogus_pass` | Orchestrator-side gate catches false-pass — capture missing, empty, or non-zero | `task` (str), `reason` (str) | `evaluating-sprint-complete` (invariant 5) |

### Emitted by `/ship-review`

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `code_review_iteration` | Each pass of the Stage 0 multi-scanner + fixer loop | `sprint` (str), `iteration` (int), `must_fix` (int), `should_fix` (int) | `/ship-status` |
| `code_review_escalated` | Iteration cap hit with residual must-fix items | `sprint` (str), `residual_must_fix` (int) | User-visible via AskUserQuestion (render the residual must-fix findings as chat text before the ask) |
| `stage_0_skipped` | Stage 0 cannot run for a documented reason (empty diff, explicit flag) | `sprint` (str), `reason` (str) | Terminal-gate diagnostic; retro |
| `patch_step_created` | Stage 4 / Stage 6 files a patch task for the user to pick up | `sprint` (str), `task_id` (str), `feature` (str), `source` (str) | Terminal-gate (review path: terminal_changes / terminal_issues require ≥1) |
| `story_created` | `/ship-review` Stage 6 records an in-scope bug entry | `sprint` (str), `bug_id` (str), `feature` (str) | Terminal-gate (same as patch_step_created) |
| `sprint_archived_unreviewed` | `shipyard-data archive-sprint <id> --unreviewed` archives a completed sprint the review gate would refuse | `sprint` (str), `review_evidence` (bool), `in_progress_features` (str — csv, may be empty) | Retro / audit of skipped reviews |

### Emitted by `verifying-wave-completion`

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `wave_check_started` | At entry | `wave` (int), `task_ids` (array), `base_sha` (str), `head_sha` (str) | `/ship-status` |
| `wave_check_iteration` | Per recovery iteration | `wave` (int), `iteration` (int), `invariants_pass` (array), `invariants_recoverable` (array), `invariants_escalate` (array) | `/ship-status` |
| `story_reviewed` | `shipyard-data story-review record` after a story's per-story spec review + gap analysis (F028, wave boundary item 3b) | `story` (str), `sprint` (str), `verdict` (approve \| changes), `spec` (PASS \| FINDINGS), `gaps` (int), `head` (sha) | execute terminal gate (settled per story), `evaluating-sprint-complete` (invariant 9), `/ship-review` Stage 1b/4 (skip settled stories) |
| `story_review_dispositioned` | `shipyard-data story-review disposition` once a `changes` verdict's findings were routed | `story`, `sprint`, `via` (patch_steps \| bug_story \| needs_attention \| accepted), `ids` (csv) | same readers — a `changes` verdict is settled only with this event |
| `wave_check_passed` | All six invariants green | `wave` (int), `iterations_run` (int) | `/ship-execute` (resume protocol, last-clean-checkpoint), `evaluating-sprint-complete` (invariant 5 — absence of escalated) |
| `wave_check_recoverable` | One or more invariants RECOVERABLE; iterating | `wave` (int), `iteration` (int), `invariant` (int), `recovery_action` (str) | `/ship-status` |
| `wave_check_escalated` | Halting; un-recoverable invariant or budget exhausted | `wave` (int), `invariant` (int), `reason` (str) | `evaluating-sprint-complete` (invariant 5) |
| `wave_check_flake_suspected` | Invariant 3 second-run differs from first | `wave` (int), `first_capture` (str), `second_capture` (str) | Retro / `/ship-review` |
| `wave_check_worktree_leftover` | Invariant 6 stale worktree | `wave` (int), `worktree_path` (str) | Next-session worktree salvage |

### Emitted by `evaluating-sprint-complete`

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `sprint_complete_check_started` | At entry | `sprint_id` (str), `base_sha` (str), `head_sha` (str) | `/ship-status` |
| `sprint_complete_passed` | All eight invariants green | `sprint_id` (str) | `/ship-execute` step 4 (flips sprint to `completed`) |
| `sprint_complete_failed` | Any invariant red | `sprint_id` (str), `invariants_failed` (array) | User-visible via AskUserQuestion (render the failed invariants and their evidence as chat text before the ask) |

### Emitted by `shipyard-data` (CLI — worktree integration)

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `worktree_baseref_ensured` | `ensure-worktree-baseref` sets/confirms `worktree.baseRef: "head"` (run at `/ship-execute` Step 0) | `was` (str \| null), `now` ("head"), `changed` (bool) | Retro; `/ship-status` diagnostics |
| `task_commit_anchored` | `anchor-commit` pins a `shipyard/keep-<task>` ref to a verified return commit (run at the orchestrator gate on every COMPLETE return) | `task` (str), `sha` (str), `ref` (str) | `verify-wave-integrated` (the anchor is the reachability source that keeps a return commit non-dangling through rebase/teardown) |
| `wave_integration_verified` | `verify-wave-integrated` passes — every live `shipyard/wt-*` branch merged into working AND no `COMPLETE` return commit dangling | `working_branch` (str), `worktree_branches` (int), `returns_checked` (int) | `/ship-execute` Step 4 item 1 (teardown gate), `verifying-wave-completion` (invariants 2 & 6) |
| `wave_integration_failed` | `verify-wave-integrated` fails (exit 3) — un-integrated worktree branch or dangling return commit | `working_branch` (str), `unintegrated_branches` (array), `dangling_tasks` (array of `{task, sha}`) | `/ship-execute` Step 4 item 1 (HARD STOP), `cursor advance` (refuses leaving `wave_N_boundary` while this is the latest integration verdict), `verifying-wave-completion` (invariants 2 & 6) |
| `worktree_cleaned` | `clean-worktrees` removes a stale worktree or orphaned `shipyard/wt-*` branch | `branch` (str), `reason` ("merged" \| "gone" \| "force" \| "orphaned_branch"), `path` (str, optional), `merged` (bool, optional) | Retro; next-session salvage |

### Emitted by `/ship-execute`

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `sprint_goal_preflight_failed` | Any /goal pre-flight gate refuses entry | `gate` (str), `sprint` (str) | User-visible halt message |
| `verify_flaky_suspected` | Subagent returns `ESCALATION_CODE: verify_flaky` | `task` (str), `probe_output_first` (str), `probe_output_second` (str) | `bisect-flaky`-style narrowing, retro |
| `pipeline_tick_completed` | Each pipeline-cursor stage transition completes a tick | `pipeline` (str — "ship-execute" or "ship-review"), `sprint` (str), `stage` (str — current stage_id), `outcome` (str — "advanced" \| "self_loop"), `next_stage` (str), `trigger` ("verify_findings" \| "blocked" \| "gate_failure" \| "recovery" — only on a tick entering `wave_<N>_redispatch_iter_K`, from `cursor advance --trigger`), `trigger_missing` (true — same tick when `--trigger` was omitted; never guessed) | Terminal-gate (execute: requires per-wave `wave_<N>_gate` ticks; review: requires `demo_user` tick) |
| `pipeline_terminal` | Pipeline writes its terminal cursor (success or escalated) | `pipeline` (str), `sprint` (str), `outcome` (str — "success" \| "issues" \| "changes" \| "escalated"), `reason` (str) | Loop-stop signal; retro |
| `acceptance_probe_completed` | After every probe invocation (per-task or per-feature) by `running-acceptance-probe`'s caller | `feature` (str, optional — set for user-flow probes), `task` (str, optional — set for task probes), `probe_type` ("task" \| "demo"), `exit_code` (int), `verdict` ("PASS" \| "FAIL" \| "TIMEOUT" \| "ERROR"), `skipped` (bool, optional, true for `skip-with-reason`) | `evaluating-sprint-complete` Invariant 8; `/ship-review` Stage 4.8 skip-if-already-passed preflight |
| `user_flow_probe_confirmed` | Emitted by `shipyard-data story record-proof` when a human confirms an `assisted`/`manual` `user_flow_probe` | `feature` (str), `kind` ("assisted" \| "manual"), `verdict` ("pass" \| "fail"), `commit` (str, sha the verdict was given against), `confirmed_by` (str) | `evaluating-sprint-complete` Invariant 8 (the human-verdict half of its dual acceptance rule); `/ship-review` Stage 4.8 carry-forward, which re-asks only when `commit` is no longer an ancestor of HEAD |

### Emitted by `shipyard-data` (CLI — wave verify findings and worker queue)

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `wave_verify_findings` | `verify findings --wave <n> --tasks <P001,P002> --met <n> --partial <n> --missing <n> --over-built <n>` after the wave spec review (`wave_N_verify`); counts only, any other flag is rejected | `wave` (int), `task_ids` (str, comma-joined), `finding_count` (int — sum of the four classes), `met` (int), `partial` (int), `missing` (int), `over_built` (int) | None yet (audit record of review outcomes; no gate reads it) |
| `worker_queue_completed` | `queue complete` (or `queue reconcile`, which also sets `reconciled: true`) lands a valid artifact | `pipeline` (str), `stage` (str), `task` (str), `worker` (str), `result` (str), `artifact_status` (str), `claim_attempt` (int — queue claim attempt), `kind` (str — `work` default, `review_fix` for review batches) | `report time` / `report cost` (attempt pairing); `/ship-execute` queue handlers |
| `worker_queue_failed` | `queue fail` records a failed item | `pipeline` (str), `stage` (str), `task` (str), `worker` (str), `reason` (str), `claim_attempt` (int), `kind` (str) | `report time` (rework); `/ship-execute` queue handlers |

### Emitted by `shipyard-data buzz` (CLI — Shipyard in a Buzz chat)

| Event type | When | Fields | Consumers |
|---|---|---|---|
| `buzz_bound` | `shipyard-data buzz bind`, or the card hook in a Buzz turn on another thread, ties the commands that follow to a Buzz chat thread; the forward position moves to the end of the log | `channel` (str — channel UUID), `thread` (str — thread root event id), `skipped` (int — events of `buzz.forward` not posted under the previous thread), `by` ("bind" \| "card") | None by name |
| `buzz_post_failed` | A post to the thread fails. A forward run stops there and the next run retries the event, unless the buzz CLI exits 1 (an input error or a missing event): then the event is skipped | `source` (str — the event type, "post", "ask" or "card"), `code` (int — the buzz CLI exit code, or "none"), `error` (str), `permanent` (bool — true when the event is skipped) | None by name |
| `buzz_posted` | `buzz forward` posts one event of `buzz.forward` to the thread, or `buzz post` posts text | `source` (str — the event type, or "post"), `message` (str — the posted event id), `thread` (str) | None by name |
| `buzz_question_posted` | `shipyard-data buzz ask <Q#>` posts a question of the question list to the thread and mentions the owner, or the card hook posts a card asked in a Buzz turn; a question of the list then needs `--evidence buzz:<reply id>` for its answer | `topic` (str — "" outside a discussion), `question` (str — Q id; "" for a card outside the list), `message` (str — the posted event id), `thread` (str) | `ask-after-explain` stop hook (by the question's `asked_via`, not by name) |
| `buzz_unbound` | `shipyard-data buzz unbind` posts what is waiting, then forgets the thread | `thread` (str), `posted` (int), `waiting` (int — events that could not be posted) | None by name |

Two discussion events also carry Buzz data. `shipyard-data buzz ask <Q#>` logs `discuss_question_shown` when the question was never shown before. `discuss-questions answer <Q#> … --evidence buzz:<reply id>` adds `via` ("buzz") to `discuss_question_answered`.

### Negative-assertion markers (reserved — no current emitter)

These event types are **defined so the wave/sprint invariant-5 scans can assert their ABSENCE** — the invariant passes precisely when none of them appear in the window. **There is currently no producer**: the detectors/hooks that would write them are not wired (e.g., the `loop-detect` hook was retired in the 2.0 overhaul). The rows document the contract a future guard would emit against, not a live emitter. If one is ever wired, `evaluating-sprint-complete` / `verifying-wave-completion` invariant-5 will catch it.

| Event type | When (if a future guard emits it) | Fields | Consumers (absence-scan) |
|---|---|---|---|
| `silent_failure` | A guard catches a swallowed error | `task` (str), `pattern` (str) | `evaluating-sprint-complete` (invariant 5), `verifying-wave-completion` (invariant 5) |
| `loop_detected` | An edit-loop / repeated-fix detector trips | `task` (str), `pattern_count` (int) | Same as above |
| `anti_stub_finding` | A stub is found in a claimed-complete diff | `task` (str), `file` (str), `line` (int), `confidence` (number) | Same as above |

## Extending the catalog

When adding a new event type:

1. Pick a name that mirrors an existing pattern (`<area>_<verb>` is the convention — `wave_check_passed`, `task_loop_iteration`, not generic verbs).
2. List it here with emitter, fields, and consumers.
3. If multiple skills will emit the same type (rare — usually each event has one emitter), document why.
4. Numbers and booleans must pass through as native JSON types via the `events emit` CLI's `k=v` parsing, not as strings.
5. Update consumers — if a new event would be useful to `/ship-status`, add a render line for it.

## Querying

Three ways to read the log:

```bash
# Tail filtered to specific types (the canonical primitive used by verifying-* skills).
shipyard-context scan-events --tail 200 wave_check_passed wave_check_escalated

# Full diagnostic dump (used in bug reports).
shipyard-context diagnose

# Raw file (when ad-hoc queries are needed; `jq` works because fields are native JSON).
jq -c 'select(.type == "task_loop_iteration") | {task, iteration, probe_exit}' \
  <SHIPYARD_DATA>/.shipyard-events.jsonl
```

The file is capped at 5000 lines / 1 MB via the `shipyard-data events emit` write path — old entries rotate out. Long-lived consumers should not rely on events older than ~1 day on an active project.
