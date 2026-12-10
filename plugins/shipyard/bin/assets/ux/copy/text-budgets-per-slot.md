---
type: Copy Rule
title: "Text Budgets per Slot"
description: "UX writing and design system practice: give every text slot a character or line budget, keep all fixed strings in one copy deck, and check each string against its budget."
tags: [copy, layout, consistency, patterns]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "every fixed string is listed with its slot and fits that slot's budget in every supported language; a script can decide this for fixed-width type" }
platforms: [all]
---

> **Rule:** every place text can appear has a stated budget, every string is listed against its slot, and nothing ships over budget.

| | |
|---|---|
| **Category** | UX writing: fitting text |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **Slot** | a named place text appears: title, button, list row, notice, hint |
| **Budget** | the most a slot holds: characters for fixed-width type, lines and width otherwise |
| **Copy deck** | one data file of every fixed string with the slot it goes in |
| **Check** | a script tests each string against its slot's budget |
| **Over budget** | shorten or wrap; never shrink the type |
| **Deviations** | a slot that needs more gets its own budget, with the reason recorded |
| **Key numbers** | none; budgets are set per design |

# What it says

A **slot** is a named place where text appears. A **budget** is how much fits there.

Without budgets, each overflow is found late, on one screen, and fixed locally: a smaller font here, an abbreviation there. With budgets, the writer knows the limit before writing and the layout is never asked to bend.

The method has three parts. Name the slots and give each a budget. List every fixed string in one file, the **copy deck**, with its slot. Run a check that fails when a string is over.

Translation raises the stakes. A string that fits in English may not fit in another language, so the check runs on every language, and budgets are set with growth in mind.

When a string truly needs more room, do not stretch the slot quietly. Give that case its own named budget and write down why.

# Why it works

Text and layout are designed by different people at different times. A budget is the contract between them. It moves the discovery of "this does not fit" from the screenshot review to the moment of writing, when shortening is easy. It also protects [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md): the fallback is never a smaller font.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** primary button | Label written freely; the button wraps to three lines on a phone | A button budget; the label is rewritten to fit | Buttons stay one size |
| **Mobile app** list row | Long item names collide with the value on the right | Two budgets: label with a value, label without | Rows never overlap |
| **Dashboard** tile title | Font shrunk on one tile to fit a long title | Title shortened; the full name in a tooltip or detail view | All tiles read at the same size |
| **Desktop app** translated notice | Fits in English, clipped in a longer language | The check runs on every language in the copy deck | Clipping is caught before release |
| **Shared public terminal** error message | Says what failed but has no room for what to do next | The notice slot is budgeted for two parts: what happened and the next step | People are not left stuck |

# Visual

```
slots and budgets                    copy deck                      check

┌ title ............ 1 line  ┐       title   "Your orders"          ✔
│ row label ........ short   │       button  "Continue"             ✔
│ notice ........... 2 lines │       notice  "Payment failed. …"    ✔
└ button ........... short   ┘       button  "Proceed to the next…" ✘ over budget
                                                                      → shorten or wrap
```

# How to apply

- Name every text slot in each screen template.
- Set a budget for each: characters, or lines at the smallest width.
- Keep every fixed string in one file with its slot.
- Add new strings to that file first.
- Check every string, in every language, on every run.
- Shorten or wrap. Never shrink the type.
- Give dynamic text, such as names, a rule for what happens when it is too long.
- Record any slot that gets a larger budget, and why.

# Common mistakes

- **Budgets for English only.** See [Text Expansion in Translation](/layout/text-expansion-in-translation.md).
- **Strings scattered through the code,** so no check can see them.
- **Truncating as the first resort.**
- **Too little is also a fault:** an error with no next step.

# Slop tell

Labels written to taste and fixed by shrinking the font when they overflow. Any string with no slot and no budget needs a stated reason.

# Related

- [Text Expansion in Translation](/layout/text-expansion-in-translation.md) — why budgets need headroom.
- [Translatable Strings](/copy/translatable-strings.md) — the same single file of strings.
- [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md) — never shrink text to fit.
- [Line Length](/spacing/line-length.md) — budgets for running text.


