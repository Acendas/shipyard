---
type: UX Law
title: Mental Model
description: A user's mental model is what they believe about how a system works; design succeeds when the system behaves the way that belief predicts.
tags: [expectations, memory, decisions, consistency]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:38:08Z }
sources:
  - id: gregory-1983
    resource: https://doi.org/10.1068/p120233
    title: "Gregory (1983) Forty years on: Kenneth Craik's The Nature of Explanation (1943). Perception 12, 233–237"
    author: human:richard-gregory
  - id: norman-1983
    resource: https://doi.org/10.4324/9781315802725-5
    title: "Norman (1983) Some observations on mental models. In Gentner & Stevens (eds), Mental Models"
    author: human:donald-norman
  - id: nng-mental-models
    resource: https://www.nngroup.com/articles/mental-models/
    title: "Nielsen Norman Group — Mental Models and User Experience Design"
    author: org:nielsen-norman-group
---

> **Rule:** find out what users *believe* the system does, then make it do that — or make the
> real behaviour visible enough to correct the belief.

| | |
|---|---|
| **Category** | Expectations |
| **Origin** | Kenneth Craik, *The Nature of Explanation*, 1943[^gregory-1983]; applied to devices by Donald Norman, 1983[^norman-1983] |
| **Key numbers** | None. A qualitative concept. |

# What it says

Craik proposed that the mind builds small-scale models of the world and uses them to predict
what will happen.[^gregory-1983] In UX, a mental model is "what the user believes about the
system at hand" — a belief, not a fact.[^nng-mental-models] Users plan every action from it.

# Why it works

Norman observed that people's models of devices are incomplete, unstable (details are
forgotten), lack firm boundaries (similar devices get mixed up), are "unscientific" (superstitious
habits survive), and are parsimonious (people accept extra actions to keep the model simple).[^norman-1983]

The designer's model is detailed; the user's is thin. When the two differ, users make errors and
blame themselves or the product.[^nng-mental-models] Models are also sticky: users keep an old
model even after the system changes.[^nng-mental-models]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** inserted a $20 note for a $2.75 item | Machine holds the note silently while it checks change; screen still says "Insert payment" | Screen updates at once: "$20.00 received — change due $17.25", and a "Cancel and return my note" button | Customer's model ("the machine has my money") matches what they see; no second note inserted, no help-call |
| **Kiosk** "Cancel" after paying by card | Cancel quietly voids the order but the refund takes days, with no message | Before cancel: "Your card will be refunded; this can take a few days" | Customer is not surprised by a missing refund |
| **Mobile app** back button | Back jumps up the hierarchy instead of returning to the previous screen | Back returns to where the user just was | User's "back = undo last move" belief holds[^nng-mental-models] |
| **Website** shopping cart | Site adds shipping insurance to the cart automatically | Optional add-on the user ticks | User's belief "I control what's in my cart" holds[^nng-mental-models] |
| **Smart thermostat** | Turning the dial to 30° to "heat faster" (user thinks it's a valve) | UI shows "Heating to 22° — about 15 min" | User sets the target they want; less overshoot |

# Visual

```
   designer's model           user's model            system
  ┌───────────────┐        ┌──────────────┐       ┌──────────┐
  │ escrow → bill │        │ "I put money │  ?=   │ behaviour │
  │ validate → hold│        │  in, it's    │ ◄───► │ shown on  │
  │ → dispense chg│        │  counted"    │       │  screen   │
  └───────────────┘        └──────────────┘       └──────────┘
   gap = errors         feedback closes the gap
```

# How to apply

- Interview or observe first-time users; write down what they say the system will do.
- Use familiar metaphors and patterns so users can reuse models they already have.
- Show system state after every action (money received, item printing, refund pending).
- Name things in the user's words ("change", "refund"), not internal terms ("escrow", "void").
- When you change behaviour, signal it clearly and expect old habits for a while.[^nng-mental-models]
- Test with novices; experts and the team share the designer's model and cannot see the gap.

# Common mistakes

- **Assuming one model for everyone.** Each user builds their own from their own past.[^nng-mental-models]
- **Explaining instead of fixing.** A help screen that corrects a model is weaker than a UI that matches it.
- **Leaking implementation.** States like "escrow" or "authorising" make sense only in the designer's model.
- **Silent waits.** No feedback lets the user's model drift ("it ate my money").

# Related

- [Jakob's Law](/laws/jakobs-law.md) — users' models come from other products.
- [Norman's Design Principles](/heuristics/norman-design-principles.md) — conceptual models, mapping and feedback.
- [Paradox of the Active User](/laws/paradox-of-the-active-user.md) — users act on their model instead of reading docs.
- [Cognitive Load](/laws/cognitive-load.md) — a mismatched model costs effort on every step.
- [Tesler's Law](/laws/teslers-law.md) — hide complexity the user's model doesn't need.

[^gregory-1983]: Gregory (1983), *Perception* 12, 233–237, on Craik (1943).
[^norman-1983]: Norman (1983), in Gentner & Stevens (eds), *Mental Models*, Erlbaum (reissued 2014, Psychology Press). The five properties are checked against secondary summaries, not the chapter.
[^nng-mental-models]: Nielsen Norman Group, "Mental Models and User Experience Design" (updated 2024).
