---
type: UX Law
title: Tesler's Law
description: Every task has some complexity that cannot be removed — the only question is whether the system or the user carries it.
tags: [decisions, behaviour, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:45Z }
sources:
  - id: saffer-2006
    resource: https://archive.org/details/designingforinte0000saff
    title: "Saffer (2006) Designing for Interaction: Creating Smart Applications and Clever Devices, New Riders (includes an interview with Larry Tesler)"
    author: human:dan-saffer
  - id: lawsofux-tesler
    resource: https://lawsofux.com/teslers-law/
    title: "Laws of UX — Tesler's Law"
    author: human:jon-yablonski
  - id: wiki-conservation-complexity
    resource: https://en.wikipedia.org/wiki/Law_of_conservation_of_complexity
    title: "Law of conservation of complexity (Wikipedia, pointer to Saffer 2006)"
---

> **Rule:** you can't delete a task's essential complexity — only move it. Move it onto the system, not the user.

| | |
|---|---|
| **Category** | Decisions & effort |
| **Origin** | Larry Tesler, Xerox PARC, mid-1980s; popularised through an interview in Saffer's *Designing for Interaction* (2006)[^saffer-2006][^lawsofux-tesler] |
| **Also called** | Law of Conservation of Complexity[^wiki-conservation-complexity] |
| **Key numbers** | None — it is a design principle, not a measured effect. Tesler's argument is a cost multiplier: one engineer-week vs a minute a day for each of a million users.[^wiki-conservation-complexity] |

# What it says

For any system there is a certain amount of complexity that **cannot be reduced**.[^lawsofux-tesler]
Someone has to deal with it: the designer and engineer who build the product, or every user who uses
it. Tesler argued the burden belongs on the builders: if a million users each waste a minute a day
on complexity an engineer could have removed in a week, you are penalising users to make the
engineer's job easier.[^wiki-conservation-complexity]

# Why it works

A task has *essential* complexity (what the user truly must decide: where to, how many people, how
to pay) and *accidental* complexity (format rules, steps the system could infer). Essential
complexity is fixed. Accidental complexity can be absorbed by smart defaults, inference and
validation — but that work has to be built. Because users vastly outnumber builders, absorbing it once
in code is cheaper overall.

Bruce Tognazzini adds a caveat: when you simplify a tool, people often use it for more ambitious
tasks, so total complexity creeps back.[^lawsofux-tesler]

# Examples

| Scenario | ❌ Breaks it (user carries it) | ✅ Follows it (system carries it) | What changes for the user |
|---|---|---|---|
| **Kiosk** meal order | Customer must know the deal number and pick *Deal 1–3 large plain* from a grid | Customer picks a drink and a food; the kiosk applies the matching deal and best price | The complexity of the price rules still exists — the machine handles it |
| **Kiosk** cash change | Screen says *"Exact change only"* when the coin hopper is low | Kiosk shows *"Change available up to $5"* and accepts card for the rest | Customer isn't left guessing whether their $20 will work |
| **Mobile app** address | User types city, state and ZIP separately | User types ZIP; city/state auto-fill; full address autocompletes | Fewer fields, fewer typos |
| **Website** date input | Field demands `MM/DD/YYYY` and errors on `3/7/26` | Accepts many formats, shows the parsed date back (*"Sat, 7 Mar 2026"*) | Parsing burden moves into code ([Postel's Law](/laws/postels-law.md)) |
| **Email client** | User must set up IMAP host, port and TLS | Enter address; client discovers server settings | Setup in one step |

# Visual

```
Essential complexity is constant — only where it sits moves.

❌  System [■]                 User [■■■■■■■]
✅  System [■■■■■■■]           User [■]
             ▲ built once                ▲ paid by every customer, every visit
```

# How to apply

- List what the user must supply; mark each item essential or accidental.
- Infer, default or look up every accidental item (location, saved card, last-used item).
- Validate leniently and repair inputs instead of rejecting them.
- Keep essential decisions visible — don't hide them so deep the user can't find them.
- Re-check after "simplifying": did the complexity vanish, or did it move to support staff, error states or the user's memory?

# Common mistakes

- **Over-simplifying.** Removing an essential choice (e.g. forcing one item type) doesn't remove the complexity — the user now solves it outside the system, or buys the wrong item.
- **Hiding instead of absorbing.** Burying options in settings keeps the complexity with the user, just less visibly.
- **Treating it as a measured law.** It is a heuristic for where to spend engineering effort; there are no numbers to cite beyond Tesler's illustrative example.
- **Magic without feedback.** When the system decides for the user, show what it decided so they can correct it.

# Related

- [Occam's Razor](/laws/occams-razor.md) — remove the accidental; Tesler warns you can't remove the essential.
- [Postel's Law](/laws/postels-law.md) — accept messy input, which is one way the system absorbs complexity.
- [Cognitive Load](/laws/cognitive-load.md) — complexity left with the user becomes mental load.
- [Mental Model](/laws/mental-model.md) — absorbed complexity must still match what users expect.
- [Choice Overload](/laws/choice-overload.md) — showing every option pushes comparison work onto the user.

[^saffer-2006]: Saffer (2006), Designing for Interaction, New Riders — interview with Larry Tesler.
[^lawsofux-tesler]: Yablonski, Laws of UX, "Tesler's Law".
[^wiki-conservation-complexity]: Wikipedia, "Law of conservation of complexity" — quotes Tesler's interview in Saffer (2006).
