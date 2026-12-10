# Shipyard in a Buzz chat

A Buzz turn is a prompt that a Buzz agent (buzz-acp) sent: it holds a `<context>` section and one or more `<buzz-event>` sections. The person in the Buzz app sees only messages posted to the chat. Text written in this session's own chat does not reach them, and neither does an AskUserQuestion card. Every Shipyard command can still ask: the card hook posts the card to the thread.

`shipyard-data buzz detect` says whether Buzz mode is on, who the owner is and which thread is bound.

## At the start of a command

Do this before the first stage of `/ship-execute`, `/ship-review` or `/ship-discuss`, in a Buzz turn only:

1. Read the `<context>` section. The channel UUID is on the `Channel:` line, between `(#` and `)`. The thread is on the `Thread root:` line. When the section has no `Thread root:` line, take the event id from the `--reply-to <id>` instruction.
2. Run `shipyard-data buzz bind --channel <uuid> --thread <id>`.
   - Exit 2: a value was read wrong. Read the section again.
   - Exit 3, `buzz is off`: carry on without Buzz.

Each new command binds again. Progress and questions go to the newest binding.

## Progress: `/ship-execute` and `/ship-review`

1. After `bind`, start the forwarder: `shipyard-data buzz forward --follow` as one Bash call with `run_in_background: true`. When a forwarder already runs, the new one exits at once.
2. After every `shipyard-data cursor advance|pause|escalate|noop` call, run `shipyard-data buzz forward --once`. A dead forwarder then loses nothing.

The forwarder posts the event types in `buzz.forward` (config.md), one message each, and mentions the owner where `buzz.mention_owner_on` says so. It is not a wake-up: when all that is left is waiting, still start `shipyard-data wake`.

## Questions

**Any question:** explain it and ask the card as every command says: the explanation ends with the line "Question follows.", then the card follows. Pause first where the skill says so. In a Buzz turn the card hook does the following:

1. It posts the explanation, the question and the numbered choices to the turn's thread, and mentions the owner.
2. It refuses the card with a reason that starts "Shipyard: this question is posted to the Buzz chat thread".

Then end the turn with no message. The person's reply arrives as a new turn.

**A question of the question list** (`/ship-discuss`): after `shipyard-data discuss-questions next`, run `shipyard-data buzz ask <Q#>`. That command posts the question without the card. Record the reply with the reply's `Event ID` from its `<buzz-event>` section: `shipyard-data discuss-questions answer <Q#> --choice <n> --evidence buzz:<Event ID>`. Use `--text "<their words>"` in place of `--choice` for anything else. The CLI reads the reply back and refuses an author that `buzz.answer_from` does not allow. A card of the list that the hook posts needs the same evidence.
