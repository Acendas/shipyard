# Sprint start: Step 1.5 readiness check

Stage `readiness`; also the `readiness-check` verdict and ask protocol that `--hotfix` uses.

## Step 1.5: Execution Readiness Check (stage_id: readiness) (fresh-start only)

State a compact READINESS banner before any code is written, then advance straight to `wave_1_dispatch` — **invoking `/ship-execute` IS the consent to execute**, so a clean fresh start never asks "Begin?". Skip entirely on resume / crash recovery.

```
STARTING sprint-NNN: N tasks / M waves, <solo|task|track> mode, baseline tests <pass|fail|not-run>.
  Branch: <current> [matches SPRINT.md branch]
  Wave 1: <task IDs + titles + effort>
  Risks: <top 2-3 from SPRINT.md>
  Cost: <first line of shipyard-data cost estimate, as it is>
Type "pause" any time to stop.
```

**Numbers and branch.** Print `shipyard-data sprint numbers` as it is (waves, steps, points, capacity); never count them by hand. Put the one line of `shipyard-data sprint branch` in the banner. A branch of its own is made only with `shipyard-data sprint branch --create <name> --answer "<owner's words>"`; never `git checkout -b` by hand. It branches from the main tip. When the checked-out branch has commits of its own, it refuses; the owner then chooses `--from-here` (branch from the current commit) or switching to the main line.

**Isolation first.** Call `shipyard-data resolve-isolation [--flag <the run's --isolation>]` before `readiness-check`. Readiness then uses the run's flag even when it is not passed, and `check-dirty-tree` hides the left files only while the run's isolation is worktree.

**Cost line.** Run `shipyard-data cost estimate` and put its first line in the banner as it is. It is an estimate from past steps, or `no history yet`. Never write a number of your own, and never ask or stop because of it.

**Start items with the person (4.0).** Run `shipyard-data sprint needs-you`. When it says `you: needed now · <step and task>`, the plan put work at the start that needs the person, and this is the moment they are there. For each such step (they are all in Wave 1): write in the chat what to do and how long it takes, then one card: **Done** / **It failed** (say what happened) / **Not now**. Done → record what they reported in the step file and `shipyard-data step set-status <PID> done`. Failed → the result is the step's answer: record it, and follow the story's stated fallback (or park the dependants with `step set-status <PID> blocked --reason "<what failed>"`). Not now → `step set-status <PID> blocked --reason waiting_for_person` and the same for the steps that depend on it; say in one line which stories will not finish this sprint. Steps that do not depend on a start item are dispatched as usual. This is the only place the build asks for a person's time.

**Derive before asking — `shipyard-data readiness-check [--baseline-failing] [--isolation <value>] [--mode <value>]`.** Do NOT judge the readiness conditions yourself; the CLI adjudicates them and returns one JSON verdict. Pass `--baseline-failing` only when the baseline suite actually ran red. Pass `--isolation` and `--mode` with the same value only when this run got them. Read three fields:

- **`actions[]`** — deterministic, reversible fixes. **Apply each, state it in one line, do not ask.** `switch_branch` → `git checkout <target>`; `commit_dirty` → commits only Shipyard-written residue (`CHANGELOG.md`, `.claude/settings.local.json`) by path, never `git add -A`. A tree dirty with the user's own files is an ask reason (`dirty_tree`: commit, stash, or continue without it) — Shipyard never commits a user's files for them. Only two kinds of file make it: a tracked file with uncommitted changes, and an untracked file that a step names in `touches:`. Each action carries its own `command` and an undo hint.
- **`untracked_outside_plan[]`**: untracked files no step will touch. Never ask about them. Print the `left_lines` the CLI made (`left as it is: <path>`, at most five and a count) and go on. The in-place clean-tree check (`shipyard-context check-dirty-tree`) does not report them. The list is only filled when builders work in worktrees. In place (isolation `none`, or a solo sprint) the builder commits in this tree, so the CLI asks about such a file (`dirty_tree`) as before.
- **`must_ask`** — `false` means proceed. There is no second opinion to form.
- **`ask_reasons[]`** — only when `must_ask` is true. Each has a `code` and a `detail` sentence.

**Inform lines (no ask).** State what was done, one line each:

```
→ Switched to feat/sprint-008 (was shipyard/wt-agent-3 — leftover worktree branch).
→ Committed 3 uncommitted paths as 'wip: pre-sprint' — worktree agents build from the last commit. Undo: git reset --soft HEAD~1
```

**The ask (only when `must_ask` is true — one ask max, merged).** Render each reason's `detail` verbatim as chat text first, plus its evidence — the `git status --porcelain` listing, the two branch names, or the failing baseline test tail. Evidence sitting in a Bash result the user never saw does not count; the option labels carry only the choice. Then fire ONE `AskUserQuestion` with a question item per reason:

| `code` | Options |
|---|---|
| `dirty_and_branch_mismatch` | **Switch and carry the changes** (Recommended) / Commit here first / Stash / Continue as-is |
| `target_branch_missing` | **Create `<target>` from HEAD** (Recommended) / Pick a different branch / Abort |
| `baseline_failing` | **Investigate** (Recommended) / Proceed anyway |
| `tree_unreadable` | **I fixed git, check again** (Recommended) / Abort |

`baseline_failing` is deliberately never derived — whether a red baseline is tolerable is a judgment about this repo (known-flaky vs real regression), not something the CLI can compute.

**Before the AskUserQuestion, run `shipyard-data cursor pause execute --note "readiness anomaly: <codes>"`** (pause-before-blocking-ask — `/goal` must stop instead of re-running readiness and re-asking; the pause note is the resume surface). The `using-worktrees` capability skill encodes the trust-the-platform model; `dispatching-task-loop`'s HARD STOP catches genuinely-broken isolation.

**The build must start before any builder does: `shipyard-data build-gate check`.** Run it once here. It runs the project's quick build command (`test_commands.ready`, or the build tool's own configure-only call) through the build gate and prints one line. Exit 0 (passed or skipped): go on. Exit 75: another build holds the machine, run it again. Exit 3: the build does not start, usually an expired login or token, which only the person can renew. Show the printed output in the chat, `shipyard-data cursor pause execute --note "readiness anomaly: build_not_ready"`, and ask once: **I fixed it, check again** (Recommended) / **Start anyway** / Stop. "Start anyway" is recorded with `shipyard-data build-gate check --accept "<their answer>"`. Never renew a login or mint a token yourself, and never tell a builder to. `cursor advance execute wave_1_dispatch` is refused until the check is settled.

**The runner needs code it can fetch.** When `build-gate check` prints `the runner needs code on a remote`, the project's remote build host cannot build anything until the owner says code may go there. Ask once, after `shipyard-data cursor pause execute --note "readiness: runner needs code"`, and inside the readiness ask when there is one: **Allow scratch refs on `<remote>`** (Recommended) / **Builds run here**. Allowed → `shipyard-data build-gate runner allow --remote <remote> --ref-prefix refs/shipyard-build/ --answer "<their words>"` (a branch prefix they name works too). Builds run here → nothing to record. The go records where the remote pushes and which repository. After the go the push rule lets through only the printed push (`--no-follow-tags --no-recurse-submodules`) of a commit to `refs/shipyard-build/<full sha>` on that remote, from this repository, while the remote still points there, and deletes under that prefix (`build-gate runner show` prints the exact command); `shipyard-data build-gate runner cleanup` prints the command that removes the scratch refs. Shipyard never pushes them itself.

**→ `wave_1_dispatch`** (`wave_number=1 iteration=1`) when clean, or after the anomaly prompt resolves toward proceeding. If the user aborts from the anomaly prompt: `shipyard-data cursor escalate execute reason=readiness_anomaly_aborted`; echo and halt.
