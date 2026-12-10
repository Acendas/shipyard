# Code Review Orchestration

The full contract for code review dispatch lives in the **`dispatching-code-review`** capability skill. See `skills/dispatching-code-review/SKILL.md`.

## Quick summary

`/ship-review` Stage 0 runs code review on the sprint's diff via `dispatching-code-review`. The capability skill takes a `concerns` array and activates only the requested concern sections in its prompt:

- `security`, `bugs`, `silent-failures`, `patterns`, `tests`, optional `observability`, `scale` (auto-gating: only when the project is used by more than one user or process at once; the reviewer says which load it assumed), and `data` (auto-gating — produces findings only when the diff touches persistence; included by default so DB defects never slip past Stage 0).

`dispatching-spec-review` handles spec compliance separately ("did we deliver what was specified?" vs "is the delivery any good?").

## Parallel dispatch for high-stakes reviews

For release-bound changes or large diffs touching auth/payments/data, `/ship-review` may follow the `dispatching-code-review` playbook multiple times in parallel with non-overlapping `concerns` arrays:

- Subagent A: `concerns: ["security"]`
- Subagent B: `concerns: ["bugs", "scale", "silent-failures", "data"]`
- Subagent C: `concerns: ["patterns", "tests"]`

Assign `data` to exactly one subagent (above it rides with B) so the persistence checklist runs once, not zero or N times.

Each runs in its own context window for concurrent depth. Results merge orchestrator-side. More tokens for better depth — opt-in.

## Confidence threshold

Findings at confidence ≥ 80 block; 60–80 advisory; security ≥ 90 auto-redispatches via `dispatching-task-loop`. See `skills/dispatching-code-review/SKILL.md` for the full action rules.
