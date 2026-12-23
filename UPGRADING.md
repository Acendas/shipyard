# Upgrading Shipyard

> **Note:** `/ship-init` was removed in v3.20.0. Onboarding now runs automatically on the first `/ship-status` in a project. Older sections below still mention `/ship-init` as historical record.

## 4.1.3 → 4.2.0

No migration. Nothing a command checks has changed: this release adds a view and four ways to act without a model turn. They are hooks modules ("mods"), which Claude Code runs beside the plugin's command hooks. They were built and tried on Claude Code 2.1.357.

| New | What it does |
|---|---|
| `/ship-nav [spec\|backlog\|sprint\|release\|you]` | Opens a pane beside the chat. Spec: epics, stories, steps and each story's criteria. Backlog: the list in its order, ideas below. Sprint: stage, agents at work, waves. Release: each version and what is left. You: your open checks and the decisions made for you |
| `/ship-board` | The Backlog view. `/ship-board text` prints the board as `shipyard-data backlog board` writes it |
| A line above the prompt | How far a running command is, for discuss, plan, build and review. Two commands side by side: the one that waits for you is first |
| `idea: <title>` at the prompt | Runs `shipyard-data idea capture`. The prompt is not sent to the model. If the capture fails, the prompt goes on as typed |
| `u` `d` `t` in the Backlog view | Runs `shipyard-data backlog move … --why "<your words>"` |
| `c` `x` in the You view | Runs `shipyard-data sprint person-check <step> --answer "<your words>"` |
| Right-click on an id or a ticket key (desktop app) | Shows the record in the pane, or opens its ticket |
| `shipyard-data nav [--json]` | The one read behind all of the above. It writes nothing |

The mods show and collect. They never write a record themselves, no check reads anything they store, and in a folder that never ran Shipyard they make no call at all.

### Known limits

- Run and looked at on Claude Code 2.1.357, in a terminal, on a copy of one real project. Not seen: the desktop app's right-click menu, a narrow terminal, the notices, the Release view with real versions, Windows.
- A Claude Code older than 2.1.287 has no mods. What it does with the second hooks file (`hooks/mods.json`) and the `types` entry in the manifest was not tried. The file with Shipyard's own hooks is unchanged.
- The progress numbers come from made-up records and tests; no real discussion, plan or review has been watched with them yet. A plan's bar counts six things its commands put on record, so it moves in jumps, and a check your project has switched off stays open.
- After `idea:` is captured, Claude Code leaves the words in the prompt box. A second Enter says "Already captured"; clear the box to go on.
- A ticket link needs the ticket's address on the record (`upstream.url`, written by a tracker pull). A ticket linked by key alone has no link.
- A number in the Backlog view is the item's place among what is left: stories in the sprint or done are not counted, so it can be one lower than the place `backlog move` prints.
- Two independent reviews found 16 points in the mods and all were fixed; the fixes of the second review have had no review of their own.
- Not built: the explanation drawn with a question card, a calm row for a held call, a "disagree" mark on a decision, sound.

### Also fixed

- `sprint person-check <step> --answer "--failed"` recorded the check as failed. The words after `--answer` are the answer.
- `sprint needs-you` data: the checks for the review are listed also while the sprint is paused or a start item is open.

## 4.1.2 → 4.1.3

No migration. Old review data and old events read as before. This release follows Claude Code 2.1.355 and the 5.6 models, drops the advisor, and fixes what three-story benchmark builds showed: review rounds that went in circles on a behaviour the story never decided, and an unattended build that stopped to ask before it had tried to decide. On the same job the build went from 60 to 39 minutes, from 8 review rounds to 4, and from 2 stops to none, with every hidden test passing both times. The review fixes went through six independent reviews.

### Known limits

- The last commit of the review fixes has had no independent review of its own. Each earlier round found something in the round before it.
- The benchmark numbers were measured on the first commit of the choice work; the fixes after it are covered by tests only.
- A reviewer that labels a real defect as a choice is caught only where the choice is decided.
- A fix of a defect can still confirm a round whose screen differed when the same round also held that defect and nobody compared the screen again.
- A park's rule reason is taken as typed. A consult that itself says "park" must be logged with `source=parked`.
- `sprint fix-step add --finding` still takes a criterion's id. `verify record --exit 0` still takes a passing result on the session's word (see 4.1.2).
- A pause you make, and a build that asks after it, were tested on recorded data, not in a live session.
- A three-story build still costs about as much as before (about 8 percent less at list price); time is what dropped.

While `/ship-execute` runs, a new hook holds the session to the rule the skill already states. While `/ship-execute` runs, a new hook holds the session to the rule the skill already states: the orchestrator never edits or writes a repository file itself, and every step is built by a builder agent. The session may still commit. A second hook watches the test-first order inside the full builder; it only gives messages. Both hooks act on a sprint that has already started.

### New checks that can stop a command

| What | Detail |
|---|---|
| The session edits or writes a repository file during `/ship-execute` | While `/ship-execute` holds the execution lock, the `orchestrator-hands-off` hook refuses a repository write by the session itself: Edit, Write, MultiEdit or NotebookEdit on a repository file; a shell redirect or `tee` onto one; `sed -i`, `perl -i`, `cp`, `mv` or `git mv` onto one; Python or `node -e` code that writes one; `git apply`, `git am` and `patch`. Integration (`git merge`, `git rebase`, `git cherry-pick`, `git stash`, `git worktree`) is never refused, and the data folder, `/tmp`, `.git/` and `.claude/` stay writable (`.claude/worktrees/` does not). The session's own `git commit` always passes. It may commit work a builder left uncommitted, a merge or a state update. A commit is never a way to land a change of its own, and a write elsewhere in the same command is still refused. The hook does not see every way to write (`xargs sed -i`, `find -exec`, text inside `$( )`), so it is a reminder and not a wall. Pass: dispatch the step's builder (`dispatching-task-loop`, Which agent), and send a fix to that builder or to a fix step (`sprint fix-step add`). A refusal is logged as `orchestrator_write_refused` |
| An agent that is not one of Shipyard's changes the repository during `/ship-execute` | The same hook refuses the same writes, and a `git commit` in this repository, by an agent whose type is not `shipyard:*`, except while the cursor stands at `sprint_refactor` or `wave_<N>_refactor`, where Shipyard's refactor pass runs as a `general-purpose` agent. Pass: the work goes to a builder, as above. A refusal is logged as `foreign_agent_write_refused` |

| A Shipyard helper writes into the plugin's own folder | The write hook refuses it, with one calm line for you and the steps for the helper, and logs `plugin_file_write_refused`. In a watched build a small-model helper tried to overwrite one of Shipyard's own reference files and the build waited at a permission prompt. A data folder inside the plugin folder stays writable |
| An approve after a screen that differed | `story-review record --verdict approve` is refused when an earlier round said the screen differs from its design and this round did not compare it again (`--design MATCHES` with a `ui verify --level screen` run newer than that round). No code change is needed for it. The other way out is your words: `story-review disposition <story> --via accepted --answer "…"` |
| Excusing the awaited finding is not the end of a wait | While a story waits on fix steps, a later round's finding with no fix step, a round whose findings did not parse, a screen that differs, or a decision that asks for a change keeps the story open, also after the awaited finding was accepted by id or closed with no change. Accepting findings by id says which others are still owed; a screen is named `<story>-r<round>-design` |

### Notes and new commands (these never stop a command)

| What | Detail |
|---|---|
| Test-first order in the full builder | Inside `shipyard-disciplined-builder`, the `builder-tdd-order` hook follows each step's calls: a test change, a run that shows the test failing, the source change, a run that shows it passing. When a source file changes before any test file, changes before a failing run, or a commit or `task-return` comes with no passing run since the last source change, it tells the builder what to do, at most twice per kind, and logs `builder_tdd_order_nudge`. A second order or red message waits until the builder has run tests, undone the change or committed, so calls sent in one message get one message. The no-behaviour case covers only edits with no behaviour: an edit that the step's probe or criteria check, or that adds or removes a log call, an output, an error, a check or a write, gets a failing test first. It never refuses a call. It reads the summary lines of pytest, unittest-style runners, Jest and Vitest, Mocha, Go, Cargo, RSpec, JUnit runners and PHPUnit. Its record of each builder is under `.tdd-order/` in the data folder. The unit writer is not watched |
| Claude Code 2.1.355 with Code Mode on | Checked on a live session: the hooks see a script's tool calls under their own names, and a question card passes as before. Three gaps are closed. A card called from a script is read with the text of the message that ran the script, a short line written beside the script does not hide the explanation before it, and a script that asks a second, different question on the same explanation gets it sent back (each question has its own). A helper that leaves a command running from a script (a shell call with a short timeout, which has no `run_in_background`) is sent back to wait for it, as any other helper is. A spawn that Claude Code refuses to start (it runs at most 64 subagents at once, 32 on a small machine; `execution.max_agents` is 100) no longer stays in the agent ledger: the hook closes it as `never_started`, and the session starts it again when one has ended. Only that refusal closes a row; any other failed start leaves it for `shipyard-data agents stopped`. |
| A session command inside a Shipyard command | `/compact`, `/model`, `/effort` and the other commands of Claude Code that only change the session no longer count as "the person ran something else". Before, the question and stop rules of a discussion went quiet after a `/compact`. |
| The advisor rung is gone | Claude Code has retired its advisor (it turns off on 2027-01-05). The decision ladder of `/ship-execute` is now: already decided, rule, quick decision, one think-tier consult, park. `shipyard-data doctor` no longer suggests `/advisor opus`. An `execute_decision` event with `source=advisor` in an older log is still read and shown. |
| The model that really ran | Claude Code 2.1.355 names the model it started each agent on. The agent hook logs it (`agent_model`), and the sprint review has a new measured row, "Builder starts by the model that ran", beside the reported "Steps finished by model". The two differ on purpose: the new row counts every start of a step builder, finished or not, so a step that climbed a rung shows on both models. On an older Claude Code the row is left out. |
| The design prototype in a session without the `Artifact` tool | The discuss design stage now also names the artifacts connector (`guide` with `intent: "design"`) before it falls back to an HTML mock-up. Standalone Claude Design has closed; Design artifacts have not. |
| Waiting for workers, said the way it works | The task-loop skill, the track playbook and `/ship-review` still said a Monitor and `/goal` bring a waiting session back. Since 4.0.8 the session's own `shipyard-data wake` does; the three texts now say so. `/ship-review` has no Stop hand-back of its own yet: a review turn that ends with workers running and no wake-up is not caught by a hook. |
| A cut prompt says it was cut | `shipyard-data decide` (facts over 24,000 characters) and the intake classifier (a request over 4,000) now end the cut text with a line saying how much is missing, so a quick decision is not "high confidence" on half the facts (the classifier has no confidence field; there the line is only information). |
| The whole suite is proven by its tiers | Two watched sprints ended with a green suite run that was recorded under the command's own name only, so the review read "no recorded verification for key=sprint_full_tests" and ran the suite again. The review, `verify check --key sprint_full_tests` and the release gate now also take the suite as proven when every configured `test_commands` tier has a fresh proof on this code. With no tier configured, only the named proof counts, as before. A red result recorded later under the suite's or a tier's own name, or a proof taken from a sub-folder, never stands for the suite, and `verify check` still compares the command of a proof recorded under the suite's name. |
| Review numbers that were wrong | The review counted a criterion twice when its tag was named again in a table (14 scenarios for a story with 7), and showed "0 code-review findings" for a story whose first round had some. It now counts each criterion once, and when a story was reviewed more than once the line says that its counts are each story's last round and how many times findings were reported over those rounds (a finding left open is reported again, so this is not a count of findings). "Nothing was captured" now reads "No idea was captured". |
| Two fixes proven by the same test file | `sprint fix-step add` names fixes of one wave whose probes run the same test file, and says that findings which say the same thing belong in one fix. Two fixes of one review round had been written into the same test file; the second ended as "already covered". A line, not a placement rule: every fix of a round carries the story's probe, so keeping them apart would give each fix a wave of its own. |
| Smaller holes closed | A builder's `rm -r` rule now reads a launcher behind `do` / `then` (`do env rm -rf $d`), the body of a here-document handed to a shell, and paths after `--`. A tier proof taken from inside the project (a kept `cd sub`) no longer stands for the suite when the same ledger holds a wider entry. The review counts a criterion only from a tag line, so a tag named in a note is not one more criterion. `verify check --ttl-hours` refuses a value that is not a number. `infra check` says when a test command is written as a list. |
| A review finding that asks for one more test on code that is right | It is a criterion the story does not have, not a defect. The CLI classes it only on the reviewer's explicit `kind: criterion` and only for a test finding, a PARTIAL criterion or a gap sent to a step; it makes no fix step for it, and records a round that holds nothing else as approve when every reviewer's return was saved. `shipyard-data story-review criteria` lists them and the sprint review shows them under "Found but not done", to add or drop when the story is next discussed. A missing or wrong behaviour, a test that cannot fail, a failed done rule and a mutation survivor are never a criterion. Reviewers now start from the story's own words and report a promise a scenario or an assumption takes back; the discussion's critic lists edge cases no scenario states (`UNSTATED_CASES`) and lines that go against the request (`REQUEST_CONTRADICTED`); a question the person's words already answer is not asked. "Builder runs" in the review counts builders only. | Nothing to do. A sprint that built three stories spent 19 of 24 build minutes on six fix steps that changed tests only. |
| A build that pauses itself to ask you something | The card is held while the build has not tried to decide it, and you see one calm line. The story's own words (criteria, `DECIDED` lines) outrank a plan row; `shipyard-data decide --story <S###>` reads the story itself. A question reaches you when you wrote something since the build last started or resumed, when the consult came back with low confidence or its recommendation could not be applied, or when no consult is possible and the quick decision could not decide. A pause you made yourself, from any terminal, is left alone, and so is a build you are writing to. A build that ends its turn on a held question is handed back to decide it and carry on. Decisions made this way are listed in the review. Set `execution.unattended: false` to be asked as before. |
| A review finding the story does not decide | Reviewers now write `kind: choice` when the story's words support two behaviours for an input, or say nothing about it. Such a finding gets no fix step: `sprint fix-step add` and `story-review disposition` refuse while one is open, and an approve cannot be recorded over it. The build decides it once (`shipyard-data story-review decide`), the CLI checks where the decision came from (a line of the story, a quick decision, a consult, or your words) and writes it into the story's Decision Log, so the next reviewer reads it as the story's word. A consult that was not sure keeps what is built and marks the line as yours to change (`story-review decide … --source owner --answer "…"` replaces it; with `--change` it is recorded as not built yet, which is new work, and nothing settled is reopened); the sprint review lists every such case. No sprint stops for a choice. The discussion's critic now looks for these before any code is written (`UNPICKED_BEHAVIOUR`). |
| An unattended build that would stop for you | `shipyard-data cursor escalate execute` is refused (exit 3) for a running unattended sprint build while its decision ladder has not run for the thing it parks: it needs a think-tier consult that came back (whatever it said), or, when no consult can run, a quick decision that could not decide. The park names what it parks (`subject=<id>`); without a name only a record newer than the last stage change counts. Parks before the builders start, in task and hotfix mode, with `execution.unattended: false`, and with the reasons the skills name for a stop a rule sends the build to (`milestone_red`, `milestone_build_red`, `milestone_unmapped`, `tree_unreadable`, `user_flow_probe_missing`, `user_flow_probe_failed`, `risk_cap_reached`, `hard_ceiling_stage_<stage>`) are as before. A tidy-only fix step that a builder tried and could not build no longer holds its story open. |
| A red run takes back a green proof | `shipyard-logcap run` used to record green runs only, so a command that passed and later failed on the same code kept its proof. A red run now replaces every green entry of that same command, and the next reader runs it again. |
| A builder's `rm -r` through a bare variable | Refused by the builder hook with the way to write it (the path in full, or `"${X:?}"/name`); a path from a command substitution is refused the same way. Claude Code asks the person before such a removal, which stopped an unattended build at a prompt. Only inside a builder; logged as `builder_rm_by_variable_refused`. |
| Wake-ups end together, and end with the build | A build started a new `shipyard-data wake` at the end of every turn, so several ended one after another and the last ones ended inside the review. A new timer now takes the end time of the one already running, and a timer started while the build ran ends within seconds once the build is over or paused, with "NOTHING TO WAIT FOR". A timer started outside a running build is unchanged. |
| A refusal is logged where the action ends | The code rule `rb-code-refusal-logged` made builders add `console.warn` to plain library functions that already throw. Its text now says: log where the code ends a person's request; a function that hands the refusal to its caller adds none, and a project with no logger gets none. New projects get the new text; an existing project keeps its copy of `code-quality-standards.md` until it is edited there. |
| Outside research in a discussion | Only for new ground, and never required: a search or fetch that is refused or would wait for a permission is dropped and the findings say so. |
| Opus 5.6 and Sonnet 5.6 | Nothing to do: Shipyard routes by `opus`, `sonnet` and `haiku`, which Claude Code now points at the 5.6 models. The effort numbers in `config.md` were measured on 5.5 and have not been measured again. |

## 4.1.1 → 4.1.2

No migration. Review data written by 4.1.1 reads as before: a story settled by a fix-step disposition stays settled, and old events keep their meaning. A sprint that has already started is never held by a new planning check.

This release changes how a story is reviewed. It comes from a five-story sprint that was built in about 6 hours and then fixed for over 10: review started late, each round found a few more things, and builders never saw the rules the reviewer judged by. The fixes went through six independent reviews.

```
plan     units carry endings and wiring → a contract review reads them against the ticket
build    the builder sees the reviewer's rules and ticks them in its return
review   done list → round 1 is a full sweep (code, spec, tester view, gaps)
         → defect fix steps → one tidy step per story → a confirming round on the fix
```

### What is on by default, and its switch

| Check | Cost | Switch |
|---|---|---|
| Tester view of a test step's tests | One think-tier reviewer per test step; runs nothing | None of its own |
| Contract review at planning | One think-tier reviewer per story group | Per story: `sprint plan-score --accept contract --story <id> --answer "<words>"`. The whole plan gate: `execution.parallel_plan: false` |
| Done list | Seconds | None of its own; it is part of the story review (`execution.story_review: false` turns that off) |
| Journeys at every milestone | One run of `test_commands.e2e` per milestone wave | `execution.milestone_journeys: false` |
| Tidy findings in one step per story | Saves steps | `execution.batch_tidy: false` |
| Mutation per story | N runs of the story's tests | Off. `execution.mutants_per_story: <n>` turns it on (experimental) |

### Known limits

- The checks in this release are tested on recorded data of a finished sprint and on samples. They have not yet run through a whole sprint on a real project.
- Two owner acceptances can still be written with `events emit` and no words: `terminal_parked_accepted` and `idea_backlog_accepted`. They get verbs in a later release.
- `sprint fix-step adopt` holds a finding for any change to its file, a comment included. The confirming round is the check after it.
- **`shipyard-data verify record --exit 0` takes a passing result on the session's word.** It does not check that the command ran, so a proof of a test tier or of the sprint's full suite can be recorded with no run behind it, and the gates read it as green. This is as old as the verb, not new here. A stricter rule was built for this release and backed out before it shipped, because it also refused documented flows (a tier written as `cd app && …`, a tier with a redirect). `shipyard-logcap run` records a real run's proof by itself; the fix belongs in a later release.
- The hook that guards `fix_from:` stops the plain forms. A variant spelling (a space before the colon, a deeper indent) or a write from the shell still passes. The cost is one wave's own build and test run; the sprint's end still runs everything.
- `sprint fix-step adopt` in a project that is a sub-folder of its repository: a finding whose path is written from the project's folder (`src/a.ts`, not `app/src/a.ts`) is not held. The call says so; pass with a fix step or the owner's `--answer`.
- The sprint window is cut at `started_at`: a start time written later than the sprint's first work loses the rounds before it. Past 32 MB of archived events the window is cut with no warning.
- A test file whose name git prints in quotes (a non-ASCII name) is not read for markers; its criteria read as orphans.
- A marker pattern with an `n` group and no `story` group counts for the story whose step changed the file, whatever else the tag says.
- `story-review check --sprint <an archived sprint>` lists the current sprint's stories.
- Mutation's process-group stop and repository lock have not been run on Windows.

**Mutation is off by default and experimental.** With the setting at 0 or unset, `mutation run` and `mutation recheck` print `mutation: off` and touch nothing, even when an old record has mutants waiting. `execution.mutants_per_story` is 0 unless the project sets a number (`shipyard-data config set mutants-per-story <n>`). It has not yet had a clean run on a real project: turn it on to try it, and expect rough edges. While it is off, a mutation record left by an earlier run is display only: it adds no finding, overrules no approve and holds no story. Known rough edge, left on purpose while it is off: a survivor whose line number now holds a comment, a blank line or another mutant's line reads as `gone` (resolved with no test), so one inserted line above a survivor resolves it. A later release tracks the line by its content.

### Fixes

| What | Detail |
|---|---|
| A review is a sweep, in rounds | `shipyard-data story-review files <story>` prints the files the story's own steps changed. Every reviewer reads them and ends its return with `READ:` and `NOT_READ:` lines. `story-review record … --returns <files>` keeps each round's findings. A later round gets the prior findings by id and the fix diff. `story-review rounds <story>` lists them |
| A fix is confirmed on its own diff | When an earlier round has defects that no settling disposition covers, a later approve is judged as a confirming round, with or without a disposition: each defect counted since the last settling point must be held by a `done` fix step, adopted, closed with no change on record, or (a survivor) resolved, and the head must be a real commit after the reviewed one. Otherwise the approve is stored as overruled, with the reason and the ways forward. A finding closed with `--via no_change` needs no fix and no head move (the pack lists these under "Closed with no change"). A round with new findings while the story waits keeps it waiting. The gate, `story-review check`, `sprint fix-step adopt`, the count of outside fix work and the agent-ledger note read the sprint's whole window of the event log, never a fixed tail: back through every archive day to the sprint's first event. An untagged line at the top of a day does not end the search; only an event older than the sprint's start (or, with no start on record, another sprint's event) does |
| One path for review findings | `story-review fixes <story> --probe "<the story's tests>" --out <file>`, then `sprint fix-step add --input <file>`. Defects first, at most `execution.review_fix_batch` per step; every tidy finding of a round becomes one step per story after them. A finding a live step already holds is skipped and named |
| Defect or tidy is the CLI's call | Tidy is a short list: patterns, naming, comments, doc and docs, structure, wording, a done rule marked `(tidy)`, and the tester's items 4 and 5. Every spec finding, every gap, tests and ui are defects, whatever the reviewer wrote |
| A story's tests are read by a tester | One tester at the think tier, when a test step returns and beside round 1. It reads the test files only and runs nothing |
| The done list | `story-review done-list <story>` checks the story's Definition of Done and the project's done rules on the story's files. A failed rule is a finding. A line with no check reaches the reviewers "by eye" |
| Mutation per story (off by default, experimental) | When the project turned it on, at a story's review point `mutation run --story <id>` changes a few of the story's own code lines, one at a time, and runs the story's tests on each. A mutant the tests miss (a survivor) is a defect in the tests. It stays a finding in every round until `mutation recheck` kills it. The probe's `command:` is run whatever its kind (a person's steps are never run). A survivor is confirmed by one more run of the wider tier (`test_commands.scoped` with `{files}`/`{base}`, else the unit tier) with the mutant in place; killed there it is "covered outside the story's tests", shown, not a finding. A survivor whose line a fix rewrote gets a fresh mutant on the changed line (same id); one whose line left the story's changes is "gone" (resolved, shown). A skip is never final: every `run` plans again (`--fresh` forces it, keeping every unresolved survivor). A story with no code a mutant can go in says "nothing to mutate" and runs no baseline. The run's output goes to its capture file, not to the caller |
| A mutation pass never harms the checkout | One pass at a time per repository when the data folder is under `<plugin data>/projects/`; elsewhere one per data folder. Each mutant has a timeout, a hang stops its whole process group, and the file is put back after each run, on Ctrl-C and on a signal. A stopped pass's file is put back only while it still holds exactly the mutant; a file changed since is left for a person to compare. The next run stops the old test group first |
| A mutation pass fits its time | A pass stops inside 8 minutes. It starts a mutant only when the time left covers that mutant's timeout, and records how many it did not run and why. A run cut at the end of the call is unfinished (exit 75), never killed and never a red baseline. The next `run` or `recheck` picks up the rest; when HEAD moved since, it runs the baseline again first |
| Units carry their endings | A step names the endings of its story's path map it reaches (`endings:`). Reviewers get `Endings to check:` and check each has code and a test |
| Builders get a rubric | 5 to 8 rules with ids, from the code-quality standards the reviewer judges by, plus the owner's own (`rubric add`). A builder's return ticks each rule, ending and wiring entry. An open item goes back to the same builder once |
| Wrappers of the build tool | A launcher in front (`nice`, `timeout`), a script that runs its arguments, a shebang script, and a Python or Node script whose process call runs the tool all go through the build gate. A script is read at most 64 KB, only from a regular file. On Windows a script inside the project is now read |
| Contract review at planning | One reviewer per story group reads each story's ticket and scenarios against the units' contracts before the build. Each gap is a plan change or a written reason |
| A project's own scenario tags count | `shipyard-data config set ac-marker-patterns '<regex>'` and `config set ac-marker-example '<how a builder writes one>'`. Groups named `story` and `n` give a story (its id or its `ticket:`) and the criterion number; else a group named `ref` (or the first) holds a scenario reference: a captured number is `AC-<n>`, any other value is a tag written on the scenario's tag line in its story file. A JSON list sets several. A `story` group that names no sprint story maps to nothing and is listed as `unknown story <name>` (a project's tags may name its spec's own ids: scenario 9 of another feature is not this story's AC-9). The coverage check, the risk score and the builder's `Markers:` brief line all read it |
| Two stories' AC-1 are told apart | A marker may name its story (`S012-AC-1`). An unqualified `AC-1` counts for the story whose steps changed that file; when that cannot be read, for every story with that id, as before |
| Markers are checked when a step returns | `step accept-return` prints `note: <step> claims AC-2 with no marker in its own files: S012-AC-2` so the warm builder adds it at once. A note, never a refusal; the hard gate stays at the sprint's end |
| Fix work done outside the steps can be recorded | `shipyard-data sprint fix-step adopt --story <id> --commits <a..b or sha,sha> [--finding <ids>] [--answer "<the owner's words>"]` writes a done fix step (`adopted: true`) for commits no step made. It never refuses. A finding is held only when an adopted commit comes after that finding's round head and changes the finding's file (a finding with no file: a file of the story's sweep list); any other finding is not held, the call says why, and it stays open for a fix step. The file must be the same file: one elsewhere whose path ends the same way (`vendor/src/a.ts` for `src/a.ts`) does not count, and a finding that names a bare file name is held only by the story's own file of that name. The owner's `--answer` is the only override, and it is recorded. The review pack lists "Closed by adoption" (step, commits, findings) beside "Closed with no change" |
| The coverage check reads the whole diff | `verify-ac-coverage` read the sprint diff with a 1 MB buffer: a larger diff read as empty and every criterion was an orphan (on a real sprint, 2.4 MB: 0 of 52 covered; read whole, 52 of 52). It now reads the diff, the file list and each test file whole. A read that fails is `unknown: could not read the diff` (exit 4, a red line), never orphans and never OK, also in advisory mode. Other git reads that feed a gate got the same larger buffer; a worktree whose `git status` could not finish is listed as dirty |
| Coverage before adoption | A project with no tagged acceptance criteria gets the advisory result (exit 0), also when the range cannot be read. Exit 4 is for projects with tagged criteria |
| Journeys run at every milestone | `milestone run --wave <n>` runs `test_commands.e2e` after the unit tier, through the build gate and the proof ledger. A red journey makes the milestone red. `--failed-only` runs them again. Off: `execution.milestone_journeys: false` (they still run at the sprint's end) |

### New checks that can stop a command

| What | Detail |
|---|---|
| `endings:` in the plan score | Once a story's steps carry `endings:`, an ending with no code step or no test step is refused. Pass: put it on the unit that builds it and the test step that proves it. Waive: `sprint plan-score --accept endings --story <id> --answer "<words>"`. A started sprint is spared |
| `review:` in the plan score (milestone mode, two or more stories) | No story can be reviewed before the last code wave. Pass: mark a wave `(milestone)` at a story's end. Waive: `--accept review --answer "<words>"` |
| `contract:` in the plan gate (fresh plan) | An open gap from the contract review. Pass: change the plan, then `sprint contract-review resolve --story <id> --gap <G#> --plan "<step ids: what changed>"`, or `--reason "<why not>"`. Waive: `--accept contract --story <id> --answer "<words>"`. Off: `execution.parallel_plan: false` |
| A story waits for its confirming round | The terminal gate and `story-review check` hold a story whose findings went to fix steps until a confirming round counts. Pass: finish the fix steps, then review the fixed head. Off: `execution.story_review: false` |
| An approve over defects the CLI counted | Saved findings, a failed done rule, a mutation survivor not yet killed or a mutation record that cannot be read (both only while mutation is on), or findings that did not parse, in this round or in any round since the last settling point: the approve is stored as overruled and read as changes. Pass: route the findings to fix steps and review the fixed head, or close a finding a later round could not reproduce with `--via no_change`; for an unreadable mutation record, `mutation run --story <id>` plans the pass again. Off: `execution.story_review: false` |
| `story-review disposition --via accepted` | Needs the owner's words: `--answer "<their words>"` (exit 2 without). So do `--via bug_story` and `--via needs_attention` when any round since the last settling point counted defects (an empty round in between does not clear them) |
| `--via no_change --finding <id>` | Closes a finding with no fix only after a later approving round wrote `NOT_REPRODUCED: <id>` (exit 3 otherwise). It refuses a mutation survivor: run `mutation recheck`, or the owner's `--via accepted --answer` |
| `story-review fixes --tidy` and `fix-step add` with a tidy step | Refused while a defect of the round has no fix step. Pass: add the defect steps first. Off: `execution.batch_tidy: false` |
| `sprint fix-step add` | Refuses a finding a live step already holds, a `--depends` step in no wave, and a `#n` that names a later fix. Pass: let the step finish (or block or park it), or name a step of the plan |
| `mutation run` / `recheck` (only when mutation is on) | Exit 3 while a target file has uncommitted changes (commit or set it aside), or while a builder of the running sprint may work in the checkout (isolation not on record as worktree and a `builder-*` or `fix-*` agent started in this sprint's window with no stop on record). The line names each agent and how long ago it started, and the way through: `shipyard-data agents stopped <name>` once it returned. Agents an earlier sprint left in the ledger, or any agent while the sprint is planned and not started, do not count. Exit 75 while another pass holds the same repository, when the baseline or a mutant did not finish inside the call, or queued at the build gate: run it again. Off: `execution.mutants_per_story: 0` (the default) |
| Readers wait for a mutation pass | While a pass holds the checkout, `story-review files`, `stray list` and `stray set-aside`, `shipyard-context check-dirty-tree` and `verify-wave-integrated` exit 75 with one line: a mutant may be in a file. Run them again when it ends. A marker left by a process of this machine that is gone does not block, nor one older than 15 minutes (the longest a pass can hold it); a young marker from another machine does. When no pass runs but a stopped one left a file holding its mutant, the same readers exit 3 and name `shipyard-data mutation restore`. Off: none (it is a wait, never a verdict) |
| A journal of a stopped pass | A file back to the original only loses its journal, whoever wrote it. A journal older than 15 minutes is judged by its file's hash alone, whatever host or pid it names. A file that changed since the pass, a journal that cannot be read, or a young journal of a live pass (this machine) or of another machine: `mutation run`, `recheck` and `restore` exit 3. Pass: for a changed file, compare it with git, put it back by hand, delete the journal; for a live pass, wait for it |
| Write or Edit of `<data>/rubric.md` or `<data>/done.md` | Denied by the hook. Pass: `rubric add --kind code|tests|ui --rule "<rule>" --answer "<words>" [--must]`, `rubric done-rule add "<line>" --answer "<words>"`, or `rubric accept <rp-id> --answer "<words>"` |
| `rubric add`, `rubric done-rule add`, `rubric accept` | Need the owner's words (exit 2 without). A done-rule check the done list would not run is refused (exit 3) |
| `config set ac-marker-patterns` | Refuses (exit 2, nothing written) a pattern the done-list rule calls unsafe, one with no group, or one that runs over 250 ms on a fixed 300 KB test text (several `.*` or `[\s\S]*?` parts). Pass: write it with fixed parts |
| `verify-ac-coverage` exit 4 (unknown) | The diff or a test file could not be read, or the marker patterns did not run on every file inside one 10 s budget for the whole command while orphans were found. Not passed and not orphans, whatever `enforce_ac_coverage` says. Pass: fix the cause on the red line and run it again (a slow pattern: rewrite it) |
| `events emit` of a gate's decision or proof | Refused (exit 3, nothing written, no override): `story_reviewed`, `story_review_dispositioned`, `fix_outside_adopted`, `milestone_green_accepted`, `verification_recorded`, `verification_reused`, `task_return_recorded`, `task_commit_anchored`, `ui_verified` (old spellings, and any upper-case or spaced form, too), and `patch_step_created` carrying `finding`, `adopted` or `commits`. The line names the verb that writes it. Pass: that verb. `milestone_green_accepted` has one now: `shipyard-data milestone accept --answer "<the owner's words>"` |
| A fix-only wave is made by the verb | A wave skips its build and tests only when each of its steps was made by `sprint fix-step add` or `adopt` (its step file has `fix_from:`). An emitted `patch_step_created` alone no longer counts, so such a wave runs its build and tests (also a fix wave whose steps were written by 4.1.0 or earlier). Pass: add fix work with the verb |
| `fix_from:` in a step file | Written only by `sprint fix-step add` and `adopt`. An Edit or Write that adds or changes it in its plain form is refused, and `sprint write-steps` / `revise-steps` refuse an input that sets it (a carried-over fix step keeps its own). Pass: `shipyard-data sprint fix-step add …` |
| `cursor advance … --via wave_<n>_tests` on a fix-only wave marked `(milestone)` | Refused: that wave runs its build and tests (`milestone run --wave <n>`). Off: remove `(milestone)` from the wave's heading |
| Done-list patterns | A pattern with two repeated parts side by side that can match the same character (`a*a*b`, also across an optional part `a*b?a*` and into a group `x*(y|x*)`) or a repeated group is refused; a slow one is `invalid: too slow` (1 s per rule). The owner's rules (`done.md`, `execution.done_rules`) run first with 5 s of their own; the story's lines get another 5 s. An owner rule that cannot run is never dropped: it is "by eye", with why, in the reviewer's brief and the pack. Repeats of characters that cannot overlap (`\s*\w+`) are now allowed. Pass: rewrite the pattern; a story rule can be removed from the story |
| A story waits while fix work sits outside the steps | After a disposition to fix steps, a confirming round counts the commits on the story's files that no step made (`fix work outside steps: N commits, M files`). The story does not settle until they are adopted. Pass: `sprint fix-step adopt --story <id> --commits <shas>`, with `--finding <id>` only for a finding those commits fixed (see the adopt row). Off: `execution.story_review: false`. Spared: a disposition recorded by 4.1.1 |
| A story is green at its milestone only with its journeys green | When a milestone run ran the journeys, a green rerun of failed units no longer clears a red journey; only a green journey run does. Pass: a green journey run (`milestone run --wave <n> --failed-only`), or the owner's `shipyard-data milestone accept --answer "<their words>"`. Off: `execution.milestone_journeys: false` stops future milestone runs from running the journeys; a stage whose journeys already ran red stays red. Spared: a stage recorded by 4.1.1 (no `journeys` field) is read as before |

### Notes and new commands (these never stop a command)

| What | Detail |
|---|---|
| Partial sweep | The sweep files no reviewer read: in `record`, `check` and the review pack. A return with no `READ:` line is coverage unknown |
| Not parsed | A return whose findings do not parse is "not parsed", never 0, with the count the return claims |
| Rounds line | `cursor advance` out of a boundary or the sprint's code review prints each story's rounds (a count, never a stop) |
| Mutation line | `mutation:` per story in `mutation show`, `story-review files` and the review pack: run of budget, survived, killed, not a mutant, unresolved, gone, covered outside the story's tests, the wider runs and their seconds, and `N not run (why): run it again to finish` after a stopped pass. With mutation on, a story with no pass on record, or with mutants not run, shows `mutation: not done` on its review round and in the pack (display only, never a stop) |
| Closed with no change | The pack's story section lists every finding closed with `--via no_change`, with its reason |
| Mutation's kill count | A run with a counted failed test is killed, whatever task names a build console's progress bar printed. A real compile failure (`> Task :…compile…Kotlin FAILED`, `Compilation error`, …) is not a mutant |
| `mutation restore` | New verb: puts back a file a stopped pass left changed, and stops that pass's test group first |
| Builder claims in the pack | How many steps stated the rubric, the items left open, and findings on a rule a builder ticked `ok`. Left out for returns that predate the rubric |
| Rule proposals | A finding class seen three times in a sprint is proposed as a rule in the review; added only with the owner's words |
| New config keys | `execution.review_fix_batch` (6), `execution.batch_tidy` (true), `execution.done_rules` (unset: `<data>/done.md` only), `execution.mutants_per_story` (0: off; a number turns it on, experimental), `rubric:` block (rule files per kind: `code`, `tests`, `ui`) |
| Outside fix work, said early | `story-review files <id>` prints `fix work outside steps: N commits, M files` with the adopt command; the review pack shows the count on the story's rounds line |
| A general agent sent to fix a finding | While a story waits for its confirming round, the agent-ledger hook notes a non-Shipyard agent whose prompt names that story (`fix_outside_steps_spawn`) and tells the session about `fix-step add`. It never blocks the spawn |
| Planning notes | `infra check` suggests `ac-marker-patterns` when the tests carry their own scenario tags (it never sets it), and says when journeys have no command (`test_commands.e2e`) |
| `verify-ac-coverage --data-dir`, `verify --data-dir` | Now honoured |
| Unknown stories and the tag suggestion | `verify-ac-coverage` warns `unknown story <name>` for a tag a project pattern gave that no sprint story has. `infra check` says what the `story` group must be; when the tests' tags name the spec's own scenario ids it suggests a `ref` pattern only if story files carry those ids on their scenario tag lines, and otherwise says there is no honest mapping and suggests nothing |
| `milestone accept` | New verb: the owner's words let the sprint's returned stories count as green when their runs cannot be recorded (was `events emit milestone_green_accepted`) |
| The `not_descendant` note | Says the second step: after a changes round on the rebased head, the next approve needs a commit after it, or `NOT_REPRODUCED` and `--via no_change` per finding |
| New config keys | `execution.ac_marker_patterns`, `execution.ac_marker_example`, `execution.milestone_journeys` (true) |

## 4.1.0 → 4.1.1

No migration. A release from the first full sprint run on 4.1.0 (five stories, about 340 commits, two independent reviews of the fixes) and two reported bugs. A sprint that has already started is never held by a new check.

### Fixes

| What | Detail |
|---|---|
| Anchor names carry their run | `shipyard/keep-<step>` is now `shipyard/keep-<scope>.<step>`, where the scope comes from the data folder. Two runs on one repository no longer move each other's anchors. Anchors written before the update still count for the run that sees them. If a gate already reports a "dangling" commit, run the command it prints: it now names this run's own ref and moves no other |
| `quick start` reads your checkout | With several worktrees on one data folder, the branch is read from the checkout you stand in, when it belongs to the same repository |
| One pull request per story, when stories took turns on files | `deliver plan` now proves the split before it prints it. A commit that cannot be shown inside its own story moves to the next branch up, or to one branch for changes that cross stories. Each branch is one commit. The plan takes a few minutes on a large sprint. `deliver plan --together` keeps such stories in one branch |
| `shipyard-data milestone run` | One command runs a milestone's build and tests and records the result: `milestone run --wave <n>` or `--sprint-end`. The session no longer assembles it by hand |
| `shipyard-data sprint write-steps` | Planning writes all step files from one input file (`--dry-run` first). `sprint revise-steps` changes them after the critic. `next-id <kind> --count <n>` reserves several ids |
| A main branch that does not exist | `git.main_branch` naming a branch the repository lacks is a warning in `doctor` and one line on the dashboard. Fix: `shipyard-data config set main-branch <name>` |
| Your own untracked files | With isolated builders, an untracked file that the plan does not touch is left alone and no longer asked about. In place (`--isolation false`, solo) readiness asks as before |
| A paused discussion | `lock release discuss --pause` no longer leaves its topic attached to the next discussion |
| A carried-over story | `sprint write-steps` takes a story's unstarted steps from an earlier sprint into the new plan (`"drop"` leaves one out) |

### New checks that can stop a command

| What | Detail |
|---|---|
| Ticket coverage before approval | A story with its own ticket is approved only when each sentence of the ticket maps to a scenario or a reason (`shipyard-data coverage draft`, then `coverage record`). Pass: record the map. Waive one story: `coverage waive --story <id> --answer "<the owner's words>"`. Turn off: `execution.ticket_coverage: false`. |
| A unit that uses a file that does not exist | `sprint plan-score` refuses it. Pass: correct the path (from `shipyard-data map`) or add the name to an earlier step's `gives:`. Waive for one story: `--accept uses --story <id> --answer "<words>"`. A name the code map does not see in a file that exists is a note with close names, never a refusal (the map misses re-exports, constants and macros). Turn off with the rest of the plan score: `execution.parallel_plan: false`. |
| Scenario text at a milestone before its tests (`gate:`) | `sprint plan-score` refuses it. Waive: `--accept gate --story <id> --answer "<words>"`. |
| A journey that first runs at the sprint's end (`journey:`) | `sprint plan-score` refuses a plan where a journey could run mid-sprint but no milestone runs it. Pass: mark a wave `### Wave <n> (milestone)` or move a milestone. Waive: `--accept journey --answer "<words>"`. |
| `sprint fix-step add` | New verb. Refuses with no running sprint (use `task add`), a sprint not yet started (use `revise-steps`), a story outside the sprint (use `/ship-sprint extend`), a bad `--from`, or a `--depends` with no step file. |
| `sprint branch --create` | Makes a branch for the sprint only with `--answer "<the owner's words>"`. Without it, the branch is only shown. Refuses (exit 3) when the checked-out branch has commits the main tip does not hold: pass with `--from-here` (branches from the current commit, owner's words still needed, the base is logged) or switch to the main line first. Also refuses on a branch a quick run is bound to, and when the sprint's `base_sha` would not be in the new branch. |
| Runner pushes | A `git push` stays refused unless the owner recorded a go once: `shipyard-data build-gate runner allow --remote <name> --ref-prefix <prefix> --answer "<words>"`. Then only the printed push passes: `git push --no-follow-tags --no-recurse-submodules <remote> HEAD:<prefix><sha>`, from this repository (a worktree of it counts), while the remote's push URL is the one recorded at the go. A push without the two flags, with `HOME=`, `XDG_CONFIG_HOME=` or `GIT_CONFIG*=` on the line, from another repository, or after the remote's URL changed is refused. Pass: run `runner allow` again with the owner's words. Revoke: `build-gate runner revoke`. |
| Queue for a no-isolation wave | `queue enqueue --require-isolation` refuses a `ship-execute` wave when isolation resolves to none (as before), and now records the isolation it found. |
| Shared resources (new) | With `execution.exclusive_resources: [port:3000]`, a second run that uses the same resource waits and gets exit 75 (`QUEUED, not run`, run it again), with a line that names the resource. This is a wait, not a failure. Turn off: remove the key. Note: every configured test and build command holds every listed resource, unless a `command_resources:` block says what each command holds (`unit: []` holds none). |
| `shipyard-data port` range full | `port --for <step>` exits 3 when every port in `execution.port_range` is given to a live builder of any project of this install. Pass: widen the range, or `port --release <name>`. |
| `shipyard-data port` record unreadable | The ports record is shared by every project of this install (`.ports.json` beside `projects/` in the plugin data folder). When it cannot be read, `port` exits 1 and gives no port, never a duplicate. Pass: fix or remove the file. |
| Ticket coverage: one sentence per requirement | `coverage check` refuses a requirement that quotes more than one sentence of the ticket, and a `none:` reason under three words. Pass: one sentence per requirement, each with its scenarios or a reason. |
| A push run from inside `"$(...)"`, a backtick, an alias, `send-pack` or `env -S` | Judged like any other push (refused without the owner's go). Text in single quotes and here-documents is still not judged. |
| `shipyard-logcap run` of a shell chain | Each part of `sh -c "a && b"` is proven only when every part is a plain command (no builtin such as `exit`, `cd`, `true`, no assignment, no `$`/quote in the first word, no other shell syntax). Otherwise only the whole script's own text is recorded. A chain that used to prove its parts may now run once more before `--reuse` finds them. |
| A model write to the shared `.ports.json` | Denied; the CLI owns it. |
| Windows test tier with shell syntax | Refused again (exit 3). Put it in a script the project owns, or set a plain command. |
| `shipyard-logcap run --as <text>` | Must name the command after `--`; otherwise exit 2 and nothing is recorded. |
| A model write to `runner-push.json` or `.ports.json` | Denied; the CLI owns both files. |

### Notes and new commands (these never stop a command)

| What | Detail |
|---|---|
| Fix work goes through one verb | Every fix found in a sprint (review, gap, journey, milestone) becomes a step through `sprint fix-step add` and is built by a Shipyard builder. A fix that spans two stories is marked `cross_story` and its commit names no story's ticket. |
| Fix budget | Past the budget, fixes still go in. The progress view and the review show `fix steps: 19 of 10 planned (190%)`; at 150% the review lists it under decisions made for you. |
| Work outside the step list | `sprint fix-step outside` counts commits that name no step. Above `execution.unledgered_commit_warn` (default 10) the review shows a warning. |
| Old agents | `shipyard-data wake`, `agents old` and the build's hand-back name an agent running longer than `execution.presumed_dead_minutes` (default 60). |
| Unnamed helpers | Releasing a planning or discussion lock says when the command started helpers it cannot see end. |
| `sprint numbers` | One source for waves, steps (planned, fix, person), points and capacity. Readiness prints it as it is. |
| `sprint branch` | Shows the branch a sprint runs on; readiness puts it in the banner. |
| Isolation first | Readiness runs `resolve-isolation` before its checks and records the run's isolation. The record lives in `.readiness-left.json`, beside the left list, and `resolve-isolation`, `queue enqueue` and readiness update it; `check-dirty-tree` reads only that file, so a long sprint no longer loses it. `resolve-isolation` logs `isolation_resolved` every time. At `readiness → wave_1_dispatch`, when the run gave no isolation of its own, the cursor resolves it from the config, records it and prints how to pass the person's `--isolation`; it never refuses there. A list written by 4.1.0 hides nothing until readiness runs again. |
| Milestone wave marker | A planner can write `### Wave <n> (milestone)` to make a wave a milestone. The mark survives `revise-steps`. |
| `risk score` breakdown | One line per signal; the signals that set the level are marked. |
| Critical from size alone | When the diff's size is the only signal that made a story critical, `risk score` prints `critical (from size alone)` and the review says "critical from size alone". The level does not change. |
| Token history | Each Shipyard builder's tokens are recorded when it stops (read once from its own transcript, and only when it grew since the last record). A transcript over 8 MB is not read: an `agent_tokens_skipped` event says so. `shipyard-data cost estimate` uses them; until a project has history it says "no history yet". |
| Remote runner | A builder whose brief says `Runner: push first` pushes before the build. At the sprint's end, `archive-sprint` prints the command that removes the scratch refs; Shipyard never contacts a remote itself. |
| Long runs | A run the platform moved to the background is waited for with `shipyard-data wake --until-file <exit file>`, never by polling. |
| A port per builder (new) | `shipyard-data port --for <step> [--count n]` gives each builder its own port from `execution.port_range` (default 42000-42999). Unique by one record shared by every project of this install; the start place depends on the project and the step. The network is never probed, so pick a range nothing else uses. A port is given back when its builder is stopped, its claim fails, its wave's gate passes, the sprint ends, or after a day. Dispatch puts `Port:` and `Port env:` lines in the brief only when the project set `port_range` or `port_env`. |
| `uses_resources` on a step | A step whose own command needs a shared resource lists it (`uses_resources: [port:3000]`); `shipyard-logcap run --uses <name>` does the same for one run. |
| `infra check` port note | One note line when a command looks like it starts a server on a fixed port (`--port 3000`, `PORT=3000`, `:3000` in a URL) and nothing is declared, and when `ui.base_url` is one address for isolated builders. Never a refusal and never a filed task. |
| `build-gate status` | Shows the declared resources and who holds them, also when the build gate is off. |
| Deliver | Its temporary checkout no longer runs your git hooks, `core.fsmonitor`, LFS downloads or rerere, and ignores `GIT_DIR` / `GIT_WORK_TREE`. Other clean and smudge filters still run there, so its trees match yours. A long replay no longer dies at 120 s. A delivery planned on 4.1.0 keeps its shape (`deliver plan --as-is`, `--split` to change it). |
| Commands with shell characters | Recorded under a quoted name; only a real `sh -c` script of plain commands is split into `&&` parts. Such commands run once more before `--reuse` finds them. |
| Runner go, shown | `build-gate runner show` and the readiness line name where the remote pushes. A go recorded before this change says to record it again. |
| New config keys | `execution.ticket_coverage` (true), `execution.unledgered_commit_warn` (10), `execution.exclusive_resources` ([]), `command_resources:` (block), `execution.port_range` (42000-42999), `execution.port_env` (""). |

## 4.0.8 → 4.1.0

No migration. One change of default: builders no longer build or test each step. Things you will notice:

| What | Detail |
|---|---|
| Build and tests at milestones | `execution.verify: milestone` is the default when the project has a test command. Builders return with `verify=deferred` and no probe; the build and the suite run after the foundation wave and at the sprint's end. To keep the old cycle: `verify: step` under `execution:` in `config.md` |
| A running sprint is not changed | Only steps that carry the new fields (`unit`, `foundation`, `proves`, `proved_by`) and have no `acceptance_probe` are code only. A plan made on 4.0.8 has none, so it finishes as it started |
| The plan gate asks for an impact map | `story set-status … in-progress` and `sprint queue-next` refuse a sprint that has not started while a story has no map. Record one (`shipyard-data impact record --story <id> --input <file>`), say there is none (`--none "<reason>"`), or set `execution.impact_map: false` |
| Story review waits | `shipyard-data story-review record` refuses a code-only story until a test run that included its code passed. `story-review check` lists it as held |
| New step fields | `unit`, `foundation`, `gives`, `uses`, `proves`, `proved_by`, `rules`. All optional. The plan score reports `unproved:`, `no test:`, `uses:`, `wide unit:`, `rule:`, `foundation:` and `impact:` problems |
| Ids in lists | A record with a `ticket:` is shown as `PROJ-123 (S012)`. Commands still take the Shipyard id. Output for a record with no ticket is unchanged |
| `shipyard-data tracker render <id>` | Writes the ticket text to the outbox in the shape of `shipyard-data authoring show`. The session no longer composes a description by hand |
| `shipyard-data deliver` | Off until you run `deliver allow --mode pr\|branches --answer "<your words>"`. Then `archive-sprint` waits until each story's branch is cut and its pull request is ready, merged or parked (`deliver park`) |
| A push is refused without your go | Inside a Shipyard command, a push or a pull-request command typed in the shell is refused while delivery is off |
| `base_sha` in SPRINT.md | Written once when the build starts (`sprint set started_at`): the commit the sprint started from. Delivery cuts the story branches from it. A sprint started on 4.0.8 has none; `deliver plan --base <sha>` names it |
| A second builder agent | A step that runs no build and no test is written by `shipyard-unit-writer`, a short agent. Every other step, every fix, task and hotfix still gets `shipyard-disciplined-builder`. A hook refuses the wrong one at spawn |
| `shipyard-data map` | What the project already defines, inside a character budget. Planning runs it before it gives a unit new code to write |
| `shortcut:` comments | `shortcut: <the limit>, <when to revisit>` marks a deliberate shortcut. `shipyard-data shortcuts [--base <sha>]` lists them; the stub scan no longer flags a complete one as a TODO (a stub before it on the same line is still flagged, and Rust `todo!()` and `unimplemented!()` are now flagged by themselves); the review lists the ones the sprint added. They are listed, not triaged |
| `task-return … not-checked="<text>"` | What the builder did not check. Optional; shown in the review under risks and debt |
| Review pack | The numbers table has a Basis column: measured, estimated or reported |
| Code review | One more concern, `scale` (only for a project used by more than one user or process at once; the reviewer says which load it assumed). It travels with `bugs`, so no extra reviewer runs. A finding with no concrete case is dropped and the drop is logged; a security finding is never dropped |
| `shipyard-logcap summary <name>` | Counts, failing tests and the first error of a run. Each capture gets a small `.run.json` file beside it (where the last run starts, its exit code). `shipyard-logcap tail <name> --lines <n>` prints the last lines and ends |
| `shipyard-data ux` | `find`, `brief`, `page`, `grep`, `numbers`, `coverage` over the bundled UX pages. Works outside a project |
| `archive-sprint --data-dir` | The flag is now honoured. Before, it was ignored and the command acted on the project of the working directory |
| New CLI-owned files | `deliver.json`, files under `deliver/`, `authoring.json` and the plan's `.impact.json`: a model edit is refused |
| Sprint-end stages | `sprint_full_build` may repeat while compile fixes land; in milestone mode the suite and the code review may follow each other in either order |

## 4.0.7 → 4.0.8

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| `shipyard-data wake` in the background | During a build you will see one background command, `shipyard-data wake`, while it waits. It ends after `execution.wake_minutes` (default 10) and the session then looks at builders, reviews and outside jobs itself. Each wake is one short turn |
| A build that ends its turn is handed back | "Stop hook feedback: Shipyard: this sprint's build is not finished" appears when a turn ends mid-sprint with no wake-up running. To stop a build on purpose, pause it: type `pause`, or `shipyard-data cursor pause execute --note "<why>"` |
| `/goal` is optional | Nothing in Shipyard asks for it any more. An active goal does no harm |
| Helpers wait for their command | A Shipyard helper that tries to hand back while a command or watcher it started still runs is sent back to wait for it (up to three times). `shipyard-data wake --until-file <path>` and `--until "<command>"` end as soon as the thing has happened, or with exit 75 after nine minutes: run again |
| Needs a current Claude Code | Both rules read the list of running background work that Claude Code 2.1.327 sends to the Stop hook. On an older version they do nothing |
| One new line on the dashboard, once | The first `/ship-status` after the upgrade offers `/ship-quick --tutorial` in its NEXT ACTION when the project has nothing more pressing. The offer is recorded in `<data>/onboarding.json` and not shown again |
| `onboarding.json` is CLI-owned | The `auto-approve-data` hook refuses a model edit to it. `shipyard-data onboarding status` reads it; `shipyard-data quick finish` writes the completion |
| `shipyard-data quick start --tutorial` | A quick run may now open without an item and pick one in a `pick` stage; `quick pick "<item>"` sets it. A tutorial run prints `TUTORIAL:` blocks; a plain run's output is unchanged |
| `shipyard-data tutorial sandbox` | New verb. Makes a throwaway Node project in a temporary folder, on branch `tutorial`, with Shipyard set up; `--remove <folder>` deletes one it made |

## 4.0.6 → 4.0.7

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| A screen story asks one more thing, once per project | `story set-status approved` refuses a story with `ui: true` until the project's design system is on record, with or without a mock-up. The discussion asks; your answer is one of: define one, use the project's own (`design-system adopt --path … --answer "…"`), or none (`design-system none --answer "…"`). After that it is not asked again |
| A changed system is signed again | When the files of a signed system are edited, its state is `changed` and a screen story waits for `design-system approve --answer "…"` |
| `design-system.json` is written by the CLI only | The record lives in `<data>/spec/design-system/`. The tokens, rules, document, component pages and prototype are edited by the session; the decision file is not |
| Screen checks use your values | With `ui.adapter: web` and a signed system, `ui verify` checks colours, spacing, radii and text sizes against the system's tokens. Rules with no standard behind their number are warnings |

## 4.0.5 → 4.0.6

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| `/ship-quick` is back, as a different command | It no longer means "a small change" (that is still `/ship-discuss`, land-now lane). It takes one item through discussion, plan, build and review on a branch you made, with records of its own under `<data>/quick/<run>/`. It refuses on `main`/`master` and on the branch a regular sprint builds on |
| Builder branches have an owner | A quick run's `shipyard/wt-*` and `shipyard/keep-*` branches carry `branch.<name>.shipyard-owner` in the repository's config. The regular project's checks and sweeps skip them, and the run skips the project's |
| A runner script gets `--job <id>` | The call is now `<script> --worktree <dir> --job <id> -- <command...>`. A script that reads its arguments by position must skip the two new words |
| Exit 75 from a runner | Means "still running": return it before about 8 minutes are up, and when called again with the same `--job`, wait for the run you already started. `shipyard-logcap run` then ends with 75 and `RUNNING`; nothing is recorded until the run ends |
| Builders | A command is checked by what it runs. Text inside quotes or a here-document is not read as a command; a build inside `$( )` or `sh -c` is |
| A capture that goes on | A discussion that confirms the capture lane and then promotes the idea to an epic owes the sources record like any other discussion |

## 4.0.4 → 4.0.5

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| Builds wait their turn | The tool named in `test_commands` and `build_commands` is held at the build gate when it is run through `shipyard-logcap run`. The first builds of a project run one at a time until one was measured alone. `shipyard-data build-gate status` shows the room and the reason |
| Exit 75 and 69 | `shipyard-logcap run` can now end with 75 (queued, or "your turn": not run, run the same command again) and, with a runner, 69 (the runner could not run it). Neither is recorded as a run. A script of your own that wraps `shipyard-logcap run` should treat both as "again" |
| Builders | A builder that runs the build tool outside `shipyard-logcap run` is sent back with the command to use |
| Ready check | `/ship-execute` runs `shipyard-data build-gate check` before the first wave. Gradle and Maven projects get a configure-only call; for other tools set `test_commands.ready` to a command that takes seconds, or the check is skipped with one line. When the build does not start you are shown its output and asked once |
| New settings | Under `execution:` in `config.md`: `build_slots: <n>`, `runner_command: <script>`, `build_gate: false`. Under `test_commands:`: `ready`. None is required |
| A runner script | Called as `<script> --worktree <dir> -- <command...>`; its output and exit code are the command's. `<script> --capacity` prints how many runs it takes at once; a script that does not answer is not used |

## 4.0.3 → 4.0.4

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| One question per project | The first time a story is approved in a discussion (or a discussion that wrote specs ends), you are asked where the project's knowledge lives, besides the code. Your answer is kept in `sources.json` in the project's data folder. To see or change it: `shipyard-data sources list`, `sources add "<name>" --holds "<what it holds>" [--tool <word>\|--path <folder>\|--url <address>] [--always] --answer "<your words>"`, `sources remove`, `sources none` |
| A project with no other sources | Answer "only the repository". No search of a tracker, wiki or drive is made, and no record of one is asked for |
| `discuss-questions sources` | The flags `--wiki`, `--tracker` and `--drive` are gone. It takes one line per place you named: `--looked`, `--skipped` or `--unreachable`. A record made on 4.0.3 or earlier still counts |
| Open windows | Close Claude Code windows opened before the update and start new ones. A window on 4.0.3 stops at its first command once 4.0.4 has worked on the project, and says so |

## 4.0.2 → 4.0.3

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| Open windows | A session keeps the plugin version it started with. After updating, close open Claude Code windows on the project and start new ones. From 4.0.3 on, a window older than the version that last worked on the project stops at its first command and says so. `SHIPYARD_ALLOW_OLDER_SESSION=1` is the way past it |
| `rice_confidence` | A value above 1 is a percentage: `70` and `0.7` give the same score. A score computed from a whole number on 4.0.2 was 100 times too high; `shipyard-data story set <id> rice_confidence=<n>` recomputes it |
| Stories without a release | A story split from a story in a release now takes that release. Slices made on 4.0.2 have none: `shipyard-data story set <id> fix_version=<name>` |
| `story refine` | The way a `refined: false` story becomes refined. Do not edit the field by hand |
| Background commands in a builder | Refused by a hook; the builder runs the command in the foreground. Nothing to set |
| A new hook | `builder-foreground` runs before shell commands and returns at once unless the command asks to run in the background |

## 4.0.1 → 4.0.2

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| The `ticket:` field | A record's own ticket is now `ticket:`, written by `tracker link` and `tracker pull`. Records imported or linked on 4.0.1 are recognised as before. A record that only lists a key in `external_refs` (added by hand, or on 4.0.0 and earlier) is shown on the tracker plan as having no ticket, with the key it mentions: if that key is its own ticket, run `shipyard-data tracker link <id> <KEY>` once |
| Fewer rows to update | The tracker plan no longer proposes updating a ticket from a record that only mentions it. If you were on 4.0.1, do the next sync on 4.0.2 |
| Version names | `version add v4.2` is refused when `v4.2.0` exists (the same release). To fold two existing versions: `shipyard-data version rename <from> <into> --merge` |
| Health check | Stories without `rice_*`, `complexity`, `token_estimate` or `references` are no longer reported |
| Worktree branches | A worktree created in the project while no sprint is building is on a branch `worktree-<name>`, not `shipyard/wt-<name>` |

## 4.0.0 → 4.0.1

No migration and no breaking change. Things you may notice:

| What | Detail |
|---|---|
| Two new hooks | One counts which kinds of source (wiki, tracker, shared drive, web) a discussion read; one sends back a ticket write whose text was not shown to you first. Neither records what was asked or returned |
| New setting | `tracker_sync` in the project's config: `ask` (default), `auto`, `off`. Set it with `shipyard-data config set tracker-sync <value>` |
| Tracker import | A ticket typed epic now comes in as an idea, and a ticket typed task as a task. Before, both came in as unrefined stories |
| Backlog | Once you place an item with `backlog move`, new stories are added at the bottom and `backlog rank` refuses unless you pass `--by-score` |
| Ideas | `idea promote` turns an idea into an epic. Break the epic down with `/ship-discuss <E###>` |
| End of a discussion | A discussion that wrote specs records where its research looked, and asks about tracker tickets, before it can end |

## 3.26.0 → 4.0.0

4.0.0 is the first published release after 3.26.0. **It has breaking changes.** Read this section, then run the migration.

```
shipyard-data migrate --dry-run      read the plan
shipyard-data migrate                apply it (idempotent)
shipyard-data migrate --reverse      restore the original tree byte for byte
```

### What is different for you

| Area | 3.26.0 | 4.0.0 |
|---|---|---|
| Words and ids | features `F###`, bugs `B###`, tasks `T###` | stories `S###` (feature or bug), builder **steps** `P###`, enabling **tasks** `T###`. Old ids still resolve |
| Front door | `/ship-discuss`, `/ship-quick`, `/ship-bug` | `/ship-discuss` only. It proposes a lane: capture, refine, land now, or hotfix. `/ship-quick` and `/ship-bug` are removed |
| Questions in a discussion | Asked in rounds | Asked one card at a time as research finds them; research runs in the background and never waits for you |
| A discussion and the project | Could edit project files | Writes specs only. A small change becomes a task for `/ship-execute --task` |
| Planning | Small steps, waves capped at 6 | The plan is scored for parallel work (`sprint plan-score`); steps go in the earliest wave their dependencies allow; same-wave steps may not touch the same file; each step's check must fail before the work (`sprint probes-at-base`) |
| Agents at once | 3 builders, written in a skill | At most 100 agents alive at once (`execution.max_agents`), enforced when an agent is started |
| Executing a sprint | Could stop to ask | Unattended after readiness: it decides by a written ladder and records every decision for the review |
| Quality work | At sprint review | Inside execute, per story: spec review, gap analysis, code review, fixes in the same sprint |
| Sprint review | Scans and fixes | A twelve-section review document the CLI writes, shown whole, with one acceptance question |
| Models | One build model | Three speeds by step size: small steps on the light model, reasoning on the build model, hard work on the think model (`models.light`) |
| Tests | Test first | Behaviour first: one scenario per criterion, a journey test by default, scenario ids checked both ways |
| UI stories | Not checked against a design | A signed-off design in the discussion, compared with the delivered screen at review |
| Commands running together | One at a time | A lock only stops a second copy of the same command. You can discuss, and draft the next sprint, while a sprint runs |
| After a sprint | Branches and stale state left behind | Branches swept, drift repaired (`shipyard-data reconcile`), a dead session no longer blocks |
| When a person is needed | Whenever a step that needed you came up | At the start (spikes, tests, decisions whose result changes what is built) or at the end (looks and checks, in one sitting). Never in the middle. The plan says what it needs from you, and the progress line says when (`sprint needs-you`) |
| Test runs | Re-run at every stage | A passing run on this exact code is evidence and is not run again; a fix is confirmed with the failed tests only. `shipyard-data infra check` reports your test setup and `infra apply` sets up what is missing |
| Urgent bugs | `/ship-bug --hotfix` | `/ship-discuss` proposes the hotfix lane and writes the story with its check; `/ship-execute --hotfix S###` builds it beside a running sprint |
| Retiring a story | Edit the file | `shipyard-data story set-status <id> rejected --reason "<why>" --replaced-by <ids>`; it also lists where your project still names the story |
| How it talks | Assumed an engineer | Plain words, a short summary first, a picture or example, one question per card |

### Settings to know

| Setting | Default | Meaning |
|---|---|---|
| `execution.max_agents` | 100 | Most agents alive at once. Replaces `max_parallel_agents` |
| `execution.parallel_plan` | true | A story cannot enter a sprint while the plan score reports a problem |
| `execution.probe_must_fail_first` | true | A step's check must fail on today's code |
| `verify_ignore` | (empty) | Paths that cannot change a build or test result; a commit touching only these keeps a test proof fresh |
| `execution.patch_wave_tests` | sprint | A wave made only of fix steps skips its own build and test run; the sprint's full run covers it. `wave` runs them every time |
| `execution.unattended` | true | Execute does not ask questions mid-sprint |
| `execution.overlap_waves` | true | The next wave starts as soon as the previous one is merged |
| `models.light` | unset | Set it (for example `haiku`) to turn on the light tier for small steps |
| `spec.behaviour_first` | true | Scenario rules are checked when a story is approved |
| `discuss_writable` | empty | Project documents a discussion may write (your decision record) |

Old template values left in your `config.md` are ignored where the default changed (`max_parallel_agents: 3`, `max_tasks_per_wave: 6`, `max_tasks_per_wave_merged: 12`). A number you chose yourself is kept.

### How this release was built

4.0.0 was developed through milestones numbered 3.27 and 4.0 to 4.21. They were never published on their own. Where a skill, a message or a note says "(4.17)" or "v4.20", it names the milestone inside 4.0.0 that introduced the behaviour.

## Development milestones inside 4.0.0

The notes for each milestone (3.27 and 4.0 to 4.21), newest first, are in [docs/milestones-4.0.md](docs/milestones-4.0.md).

## 1.x → 2.0

Shipyard 2.0 is a substantial overhaul. Most installs upgrade cleanly via `claude plugin update`, but there are two situations that need a manual touch.

### Empty `/ship-init` after upgrade — orphan data recovery

**Symptom.** You upgrade, run `/ship-init` in a project where you previously had a Shipyard sprint or backlog, and Shipyard reports a fresh install — your prior sprint state, backlog, codebase context, and memory are all missing.

**Cause.** 2.0 changed how project hashes are computed for git worktrees. If your previous Shipyard sessions ran inside a user-owned worktree, the data was stored under the *parent repo's* hash. After the upgrade the resolver hashes the worktree path itself — so it looks at a different (empty) directory and reports no install.

**Recovery.** Your old data is still on disk; nothing was deleted. Two options:

1. **Repoint via env var (fast, non-destructive).** Set `CLAUDE_PLUGIN_DATA` to the parent repo's data dir before launching Claude Code:

   ```bash
   # Find the parent-repo data dir
   ls ~/.claude/plugins/data/shipyard/projects/

   # Identify the one that matches your repo (each has a .project-root breadcrumb)
   for d in ~/.claude/plugins/data/shipyard/projects/*/; do
     echo "$d → $(cat "$d/.project-root" 2>/dev/null)"
   done

   # Launch Claude Code pointed at the matching dir
   CLAUDE_PLUGIN_DATA=~/.claude/plugins/data/shipyard/projects/<hash>/ claude
   ```

   You can persist this in your shell profile if you always work in the same worktree.

2. **Copy into the new location (one-time).** Identify the new (empty) data dir Shipyard 2.0 expects:

   ```bash
   # From inside your worktree
   shipyard-data
   # → prints the expected path, e.g. ~/.claude/plugins/data/shipyard/projects/<new-hash>/
   ```

   Copy the populated dir's contents over:

   ```bash
   cp -R ~/.claude/plugins/data/shipyard/projects/<old-hash>/* <new-path>/
   # Update the breadcrumb so the resolver agrees
   echo "$(pwd)" > <new-path>/.project-root
   ```

   Re-run `/ship-init` to verify it now sees your sprint and backlog.

If you previously had two worktrees of the same repo whose Shipyard sessions co-mingled state under the parent hash, only one worktree can claim that data. The other will start fresh; there's no automatic way to de-interleave a shared dir.

### Legacy footprint cleanup

Pre-2.0 `/ship-init` silently installed two things into your project that 2.0 removed:

1. Rule files in `.claude/rules/shipyard-*.md` — these loaded into *every* Claude Code session in the project, not just Shipyard ones. 2.0 keeps rules in the plugin and loads them only inside `/ship-*` skills.
2. Permission entries in `.claude/settings.local.json` — silently merged. 2.0 makes permissions opt-in with explicit consent.

Run `/ship-init` once after upgrading. It detects both kinds of legacy footprint and offers cleanup with a clear before/after. Shipyard-specific entries are offered separately from generally-useful entries (`Bash(git:*)`, `Bash(ls:*)`, `WebSearch`, `WebFetch`) so you can keep your everyday allowlist.

### Retired CLI surface

These `shipyard-data` and `shipyard-context` subcommands were removed:

| Subcommand | Replacement |
|---|---|
| `shipyard-data migrate <src>` | None — manual recovery (above) for upgraders |
| `shipyard-data find-orphans` | None — see manual recovery |
| `shipyard-data drop-orphan <hash>` | `rm -rf` the dir directly after confirming via `.project-root` breadcrumb |
| `shipyard-data project-id` | `node ${CLAUDE_PLUGIN_ROOT}/bin/shipyard-resolver.mjs project-hash` |
| `shipyard-data project-root` | `node ${CLAUDE_PLUGIN_ROOT}/bin/shipyard-resolver.mjs project-root` |
| `shipyard-data reap-obsolete` | None — soft-deleted records stay on disk; manual cleanup if needed |
| `shipyard-data events {tail,grep,since,json}` | Read `<SHIPYARD_DATA>/.shipyard-events.jsonl` directly with `tail -f`, `jq`, etc. |
| `shipyard-context legacy-check` | None — `/ship-init`'s footprint cleanup section subsumes it |

If you have automation that called any of the above, update it to the replacement column.

### Hook surface trimmed

12 hooks → 3. The retired ones (TDD enforcement, session-guard, subagent-stop, agent-heartbeat, cwd-restore, loop-detect, on-commit, post-compact, block-bash-state-write) were *advisory* enforcement that 2.0 moves into prose-level "Iron Laws" inside the dispatching skills, with orchestrator-side gates as the safety net (commit-sha verification, anti-stub-scan, probe-output match). Surviving hooks: `SessionStart` plugin-data breadcrumb, `PreToolUse` auto-approve for SHIPYARD_DATA writes, `WorktreeCreate` branch setup.

If you depended on a retired hook (e.g., your CI grepped logs for tdd-check output), the replacement is the structured event log at `<SHIPYARD_DATA>/.shipyard-events.jsonl`.

### Registered agents removed

The `shipyard-builder`, `shipyard-critic`, `shipyard-investigator`, `shipyard-discovery-scout`, `shipyard-researcher`, `shipyard-test-runner`, `shipyard-skill-writer`, `shipyard-sprint-analyst`, and the six `shipyard-review-*` scanners are gone. Their work was folded into capability skills (`dispatching-task-loop`, `dispatching-spec-review`, `dispatching-code-review`, `discovering-edge-cases`, etc.) that dispatch fresh-context `general-purpose` subagents with structured-return contracts.

If you had `Task(subagent_type: "shipyard:shipyard-builder", …)` in custom workflow code, it won't resolve. Switch to invoking the relevant Shipyard `/ship-*` command skill instead.

**Note (3.12.0):** registered agents came back, under new names. `agents/shipyard-code-reviewer`, `shipyard-spec-reviewer`, `shipyard-disciplined-builder`, `shipyard-researcher`, `shipyard-operational-task`, and `shipyard-track-coordinator` are dispatched by thin `dispatching-*` capability-skill wrappers that own the verification spine (task-return contract, orchestrator gate, wave-integration check). See the 3.11.0 → 3.12.0 section below.

## 3.11.0 → 3.12.0

Registered agents, added back: 6 named agents live under `plugins/shipyard/agents/` (`shipyard-code-reviewer`, `shipyard-spec-reviewer`, `shipyard-disciplined-builder`, `shipyard-researcher`, `shipyard-operational-task`, `shipyard-track-coordinator`), dispatched via `subagent_type: shipyard:<name>` from the matching `dispatching-*` capability skill. This reverses the 2.0-era "no registered agents" position (see above) — the difference this time is that the verification spine (structured task-return contract, orchestrator-side gate, `verify-wave-integrated`, commit anchoring) stays in the thin wrapper skills and the `shipyard-data` CLI, not in the agents. Agents own the work; wrappers own the trust.

No user action required — same `/ship-*` commands, same pipeline behavior. Other changes in this release:

- `shipyard-data scan-stubs` — the anti-stub scan moved from skill prose into a CLI subcommand.
- `/ship-execute` and `/ship-review` gained a lightweight per-wave / per-stage task mirror (TaskList-visible progress, mirror-only — never authority, same discipline as the existing discuss/sprint task mirrors).
- Mode-semantics correction: Agent Teams do **not** get worktree isolation. Subagent mode (`isolation: "worktree"`) remains the build default; Teams is opt-in for large parallel waves.

## 3.24.0 → 3.25.0

The idea-backlog guard moved off the capture path. Previously `shipyard-data next-id ideas` **refused to allocate** once undispositioned ideas reached `execution.max_ideas_per_sprint` (default 12). That made writing a finding down the thing that failed: builders and reviewers hitting the cap had no sanctioned override in their agent bodies, so real findings ended up in task-scoped files and return notes instead of the backlog, where nothing indexes them.

Now:

- **`next-id ideas` always allocates.** Over cap it prints a warning to stderr and still returns a valid id on stdout. Capture is never blocked.
- **The cap gates opening a new sprint instead** — `/ship-sprint` Step 0.5 runs `shipyard-data check-idea-backlog` (exit 3 = over cap) and offers grooming, raising the cap, or explicit acceptance. That's the point where an ungroomed backlog is a real decision to defer rather than a bookkeeping lag.
- **New config key: `execution.max_undispositioned_ideas`** (default 12), set via `shipyard-data config set max-undispositioned-ideas <n>`. The old `max_ideas_per_sprint` is still read as a fallback, so **no action is required** — but the old name promised a per-sprint scoping that never existed (the count has always been a lifetime scan of `spec/ideas/`). Rename it when convenient; if both are present, the new key wins.
- **Escape hatch:** `shipyard-data events emit idea_backlog_accepted count=<n>` lets planning proceed over cap, but only while the backlog stays at or below `<n>`. It is not a permanent bypass.

**If you're already wedged** (a large backlog that was silently refusing allocations), run `/ship-backlog` and groom — then check what got lost during the refusal window: findings from that period may be sitting in task-scoped filenames or builder return notes rather than `spec/ideas/`.

## Older versions

Pre-2.0 in-project `.shipyard/` directories were migrated by 1.x's `/ship-init`. If you're upgrading from a much older version that still has `.shipyard/`, install 1.12.x first to migrate, then upgrade to 2.0.
