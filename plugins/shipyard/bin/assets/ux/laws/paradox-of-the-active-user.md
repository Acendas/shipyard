---
type: UX Law
title: Paradox of the Active User
description: Users skip instructions and start doing the task at once, and keep using familiar slow methods even when faster ones exist.
tags: [behaviour, expectations, motivation, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:40Z }
sources:
  - id: carroll-rosson-1987
    resource: https://www.researchgate.net/publication/239563461_Paradox_of_the_active_user_in_interfacing_thought_cognitive_aspects_of_human_computer_interaction
    title: "Paradox of the active user, in J. M. Carroll (ed.), Interfacing Thought: Cognitive Aspects of Human-Computer Interaction, MIT Press, pp. 80–111 (1987)"
    author: human:john-m-carroll
  - id: nielsen-1998-active-user
    resource: https://www.nngroup.com/articles/paradox-of-the-active-user/
    title: "Paradox of the Active User"
    author: human:jakob-nielsen
  - id: fu-gray-2004
    resource: https://doi.org/10.1207/s15516709cog2806_2
    title: "Resolving the paradox of the active user: stable suboptimal performance in interactive tasks, Cognitive Science 28(6):901–935 (2004)"
    author: human:wai-tat-fu
  - id: lawsofux-active-user
    resource: https://lawsofux.com/paradox-of-the-active-user/
    title: "Laws of UX: Paradox of the Active User"
    author: human:jon-yablonski
---

> **Rule:** Nobody reads the instructions first. Design so the first tap teaches, and so the fast
> path is also the obvious one.

| | |
|---|---|
| **Category** | Behaviour & learning |
| **Origin** | John M. Carroll & Mary Beth Rosson, IBM, 1987[^carroll-rosson-1987] |
| **Key numbers** | None — this is a qualitative observation from IBM user studies in the early 1980s[^nielsen-1998-active-user] |

# What it says

Carroll and Rosson saw that new users "never read manuals but start using the software
immediately"[^nielsen-1998-active-user]. They want to get their task done now, not to learn the
system. That is the paradox: a little learning up front would save them time, yet they skip it
and stay with whatever slow method first worked[^carroll-rosson-1987][^lawsofux-active-user].

The second half matters as much: even **experienced** users keep using inefficient procedures when
more efficient ones are available[^fu-gray-2004].

# Why it works

Fu and Gray (2004) explain why the slow habit sticks. The method people keep using tends to be:

| Trait | Meaning |
|---|---|
| Well-practised and generic | It works in many contexts, so it is always ready to hand[^fu-gray-2004] |
| Built from small interactive steps | Each step gives fast, incremental feedback that it is working[^fu-gray-2004] |

A new, faster method gives no feedback until it is learned, so it feels risky. Nielsen's reading:
this is how people really behave, so design for it rather than for an ideal rational user[^nielsen-1998-active-user].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk**: first-time customer | A 6-line "How to buy an item" panel above the screen; nobody reads it, customer pokes the screen at random | The start screen *is* the instruction: one large "Buy items" button, then one question per screen | Customer buys an item without reading anything |
| **Kiosk**: multi-item savings | Price table on a sticker explains a 10-item pack is cheaper; regulars keep buying singles | When a customer adds a 3rd single, an inline hint: "10-item pack saves $X — switch?" | The cheaper path appears at the moment it pays off |
| **Mobile app**: 5-screen onboarding carousel | Users swipe through it without reading, then can't find features | Skip the carousel; show a one-line tip the first time a feature is used | Help arrives when it is needed |
| **Website**: power-user shortcut | Keyboard shortcuts only in a help page | Shortcut shown next to the menu item ("Archive  E") | Users learn the fast path while using the slow one |
| **Spreadsheet / desktop tool** | Users copy-paste a formula into 500 rows by hand | App offers "Fill down?" after the 3rd identical paste | Better method offered inside the current habit |

# Visual

```
❌  [ READ ME FIRST: 1. Select… 2. Insert… 3. Collect… ]   ← ignored
    [  item screen  ]                                    ← user starts here

✅  ┌──────────────────────┐
    │   BUY ITEMS    ▶     │   ← the first tap is the tutorial
    └──────────────────────┘
```

# How to apply

- Assume zero reading. Each screen must make its one next action obvious.
- Put help in context: tooltips, inline hints and empty states, not manuals or splash screens[^lawsofux-active-user].
- Offer the faster method at the moment the slow one is being used, with one tap to switch.
- Make undo and Cancel cheap, so trying things is safe for users who learn by doing.
- Keep the familiar path working; don't force users off it to "teach" them.
- Watch real first-time users; their first three taps reveal what they expect.

# Common mistakes

- Treating instructions as a fix for a confusing screen ("but it says so on the sign").
- Mandatory tutorials and multi-screen carousels before the first task.
- Removing a slow-but-familiar path to push people to a new one.
- Assuming experts will discover efficient features on their own[^fu-gray-2004].

# Related

- [Jakob's Law](/laws/jakobs-law.md) — users bring habits from other products and act on them at once.
- [Mental Model](/laws/mental-model.md) — users act on their guess of how it works, not on the manual.
- [Tesler's Law](/laws/teslers-law.md) — the system, not the user, should carry the complexity.
- [Cognitive Load](/laws/cognitive-load.md) — instructions add load users try to avoid.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — #7 flexibility and efficiency, #10 help in context.

[^carroll-rosson-1987]: Carroll, J. M. & Rosson, M. B. (1987). Paradox of the active user. In J. M. Carroll (Ed.), *Interfacing Thought*, MIT Press, 80–111.
[^nielsen-1998-active-user]: Nielsen, J. (1998). Paradox of the Active User. Nielsen Norman Group.
[^fu-gray-2004]: Fu, W.-T. & Gray, W. D. (2004). Resolving the paradox of the active user. *Cognitive Science*, 28(6), 901–935.
[^lawsofux-active-user]: Yablonski, J. Laws of UX — Paradox of the Active User.
