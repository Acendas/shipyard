# Deliver: one branch and pull request per story, then follow them

Why: a customer with several tracker stories in one sprint wants one pull request per story to review, and wants the work seen through, not left at "approved".

This is a step inside `process_approved` (stage_id stays `process_approved`; no cursor stage is added). It runs after the owner approved the sprint review and before the advance to `retro_decision` (or `release_step_1` with `--skip-retro`). The archive refuses while a delivery is owed (`shipyard-data deliver status` shows it). If it refuses, show its reason and do what it names; never work around it.

```
approved ─> status ─> plan ─> cut ─> push + open PR ─> tickets ─> follow ─> report
              │                        (mode pr only)   (tracker_sync)  (bounded)
              └─ off, no tickets: skip, say nothing
```

## Rules that do not bend

| Rule | Why |
|---|---|
| Shipyard never merges | The person merges. |
| The CLI never pushes, opens a pull request or calls a tracker | The session does, with the tools it has, and only when the owner allowed it. |
| While delivery is off, a hook refuses a push or a pull-request command typed in the shell. While it is allowed, the hook lets through only pushes of branches `deliver cut` made | The only way to allow it is `shipyard-data deliver allow`, with the owner's words. The hook does not see a code-host connector call: for those the owner's recorded answer is the only rule, so follow it. |
| Never commit on a cut branch | A cut branch is a copy of the reviewed tree. A fix goes on the sprint's working branch, then the branches are cut again (step 6). |
| The person's checkout is never touched | `deliver cut` works in a temporary worktree. |
| No manual cut | If `deliver cut` refuses, show its reason and stop. A hand-made branch has no proof it equals the reviewed tree. |

## 1. Status, and the one question

Run `shipyard-data deliver status`. It prints the mode, `never set` when the owner was never asked, and how many of the sprint's stories have a ticket.

| Mode | Sprint stories have tickets | Do |
|---|---|---|
| `off` (recorded) | any | Skip silently. The owner already said no. |
| never set | no | Skip silently. |
| never set | yes | Ask once (below). |
| `branches` or `pr` | any | Go to step 2. |

The question is asked once per project, never per sprint. Write it in the chat first: a summary of 40 words or fewer, a table of the three choices, the line `Question follows.`, end the turn, then the card with the one question:

| Choice | What it means |
|---|---|
| One pull request per story (Recommended when the team reviews by story) | Shipyard cuts a branch per story, pushes it, opens the pull request, moves the ticket and follows the pull request. It never merges. |
| Branches only | Shipyard cuts the branches in your repository; you push and open the pull requests. |
| Neither | Nothing is delivered, and you are not asked again. |

Record the answer in the owner's words: `shipyard-data deliver allow --mode <pr|branches|off> --answer "<their words>"`. Until this is on record, a hook refuses a push typed in the shell.

## 2. Plan

`shipyard-data deliver plan --json`, and once without `--json` for the table. Each unit in the JSON has its `target` branch and `"pr": {"title", "body"}`. Show the table: one row per unit, its branch name, the stories it holds, and why stories were put together when they were (one commit names steps of both, or the owner asked with `--together`). Show the table in the chat, whole.

When the plan prints a "Needs a later branch" section, show it to the owner too, before the cut and before `deliver allow` when that is still to come. Each line is a story whose pull request cannot build alone, because a step of it needs a step on a branch above it. It is a warning: the owner may accept a stack that builds only from the top.

If `deliver plan` refuses (for example, the sprint was built on the main line and no base is recorded), print its reason as it is and stop this step: the owner decides. Never guess a base: a wrong one hands a reviewer someone else's commits.

## 3. Cut

`shipyard-data deliver cut` (add `--dry-run` first when the plan shows a stack or a joined unit and the owner wants to see it). It makes the branches in a temporary worktree, all or nothing. It keeps them only when the top of the stack is tree-identical to the reviewed HEAD.

If it refuses, print its reason as it is and stop this step: the owner decides. The usual reason: the stack does not match what was reviewed.

When stories took turns on the same files, the plan says `cut by replay` and names the shared files. Each branch is then one commit that holds its story's change, on top of the branch below, so the owner sees one pull request per story. The plan proves every branch from clean picks before it prints. A commit that needs a later story's lines moves up to that story's branch; one that needs the top story's lines goes to the last branch, "Changes that cross stories". Show the plan's move lines to the owner (`S014 also carries ...`, `... cross stories: they are in ...`). If the cut still meets a conflict, the plan is stale: plan again. The owner's other way is `shipyard-data deliver plan --together` (one unit for those stories), and `--split` undoes it.

Mode `branches` skips steps 4 and 6. Show the branch names, say they are not pushed (the owner pushes them), then go to step 5 for the ticket moves and step 7 for the report.

## 4. Push and open (mode `pr` only)

For each unit, in plan order (a unit that stacks on another is opened after it):

1. Push the branch with the tools the session has. Use the code host's connector when one is connected; otherwise the host's command line (`git push -u origin <branch>`).
2. Open the pull request the same way (with the GitHub command line: `gh pr create --head <branch> --base <base> --title "<title>" --body-file <file>`). The base of the first unit is its `target` branch from `deliver plan --json`; every later unit's base is the branch it stacks on. The title and body are the unit's `pr.title` and `pr.body` from `shipyard-data deliver plan --json` (`deliver next` prints the same as `TITLE:` and `BODY:`): use them word for word. The body says the work was built and tested as part of the whole reviewed tree and names what it stacks on. Do not rewrite it.
3. Record it: `shipyard-data deliver record <unit> --pr <url> --state open`.

Never merge. A push or a pull-request open that fails goes to the report with the error text; the unit stays unrecorded (`deliver status` shows it still owed).

## 5. Tickets

For each story with a linked ticket: move the ticket to the team's "in review" state and add the pull request link. This follows the tracker sync rules in `tracker-sync.md` § 3 (which SKILL.md names): `tracker_sync` is `ask`, `auto` or `off`. A write needs the owner's recorded answer unless it is `auto`; `off` means no ticket write, and the report says so. A state is changed only through a transition the ticket really offers; when none fits, say so and leave the status alone. Then `shipyard-data tracker synced <id> --ticket-status "<its status now>"` and, once all rows are settled, `shipyard-data tracker decided --sync applied|later|none`.

## 6. Follow

`shipyard-data deliver next` names the one next thing. Do exactly that thing and nothing more:

| It says | Do |
|---|---|
| `fix CI on <unit>` | Read the failing check with the host's tools. The fix is made on the sprint's working branch, never on the cut branch: file it as a land-now task (the `/ship-discuss` land-now lane) with the story as its parent (`parent: "<story id>"`), built by `/ship-execute --task <id>`, whose one commit names the task (`fix(T###): ...`). The parent is how `deliver plan` puts the fix in that story's unit; a task with no story parent goes to the last unit, whose pull request is not the one that failed. Then `deliver plan` and `deliver cut` again, and follow `deliver next`. |
| `answer the review on <unit>` | Read the comment. When it asks for a change, fix it the same way as a failed check. When no change is needed, answer it in the thread with the host's tools. Record `--state open` again. |
| `push the branches cut again` | Run the push it prints, word for word: `git push --force-with-lease origin <branch> ...`. A re-cut rewrites the fixed branch and every branch above it, so a plain push is refused by the host; the lease refuses too when the host has commits nobody here has seen. Never `--force` (the hook refuses it). Then run the `shipyard-data deliver pushed <unit> ...` line it prints: no round is counted, and a fixed unit waits for the host again. |
| `waiting on CI or review` | Start the session's own wake-up as a background call: `shipyard-data wake`, then end the turn with no message. When it ends you are woken: look at the pull request yourself. |

`/ship-execute` needs the execution lock, which this review holds. So a fix task is built after this review run has ended; then run `/ship-review` again, and it comes back to this step with the unit still owed.

Each look is recorded: `shipyard-data deliver record <unit> --pr <url> --state <open|ci_failed|changes_requested|ready|merged>`. A state you did not read from the host is not recorded.

It is bounded. After `max_rounds` rounds on one unit (the CLI counts them, not you) the unit is parked: `deliver next` says so, and it goes to the report as "needs a person". When the owner says to leave a unit with its reviewer, record it in their words: `shipyard-data deliver park <unit|all> --answer "<their words>"`. The loop ends when every unit is `ready`, `merged` or parked. Say plainly which ended it.

A ticket's state follows the pull request: when it changes (for example to done after a merge the person made), the same sync rules in step 5 apply; Shipyard does not poll for a merge after the session ends.

## 7. The closing report

In the customer's terms, one table, one row per story, shown in the chat:

| Ticket | Story | Pull request | State | Left for a person |
|---|---|---|---|---|
| PROJ-123 | Cart total shows tax | link | ready | Review and merge |
| PROJ-124 | Reorder from history | link | changes requested, round 2 of 3 | Answer the comment on `src/cart.ts` |

Use the ticket key first and the internal id in brackets when the story has one (`PROJ-123 (S012)`). A story with no ticket shows its internal id alone. State words are the ones above, never the CLI's field names. Then leave this step: the approved path continues with its own cursor advance (SKILL.md Stage 6).
