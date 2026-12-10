---
type: UX Law
title: Zeigarnik Effect
description: The classic claim that people remember interrupted tasks better than finished ones has not held up; what does replicate is the urge to resume an unfinished task.
tags: [memory, motivation, behaviour, time]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:38:08Z }
sources:
  - id: zeigarnik-1927
    resource: https://doi.org/10.1007/BF02409755
    title: "Zeigarnik (1927) Das Behalten erledigter und unerledigter Handlungen. Psychologische Forschung 9, 1–85"
    author: human:bluma-zeigarnik
  - id: ghibellini-meier-2025
    resource: https://doi.org/10.1057/s41599-025-05000-w
    title: "Ghibellini & Meier (2025) Interruption, recall and resumption: a meta-analysis of the Zeigarnik and Ovsiankina effects. Humanities and Social Sciences Communications 12, 962"
    author: human:ghibellini
  - id: macleod-2020
    resource: https://doi.org/10.3758/s13421-020-01033-5
    title: "MacLeod (2020) Zeigarnik and von Restorff: The memory effects and the stories behind them. Memory & Cognition 48, 1073–1088"
    author: human:colin-macleod
---

> **Rule:** do not count on users *remembering* an unfinished task. Do count on them wanting to
> *resume* one — so make resuming easy and visible.

| | |
|---|---|
| **Category** | Memory & motivation |
| **Origin** | Bluma Zeigarnik, 1927, Berlin Gestalt school[^zeigarnik-1927][^macleod-2020] |
| **Key numbers** | Recall ratio interrupted:finished = **0.99** (38 publications; 1.00 = no difference). Resumption rate = **67%** (21 publications) vs 50% chance[^ghibellini-meier-2025] |
| **Status** | ⚠️ Memory claim **contested** — failed to replicate in the 2025 meta-analysis[^ghibellini-meier-2025] |

# What it says

Zeigarnik gave people a series of tasks, interrupted some, and reported that the interrupted
ones were recalled better.[^zeigarnik-1927] A sister study by Ovsiankina (1928) found that people
tend to **go back and finish** interrupted tasks.[^ghibellini-meier-2025] Both came out of Gestalt-school dissertations at the same
university.[^macleod-2020]

# Why it works — and what didn't replicate

The 2025 meta-analysis pooled the later studies. For memory, the weighted ratio of recalled
interrupted to recalled finished tasks was 0.99 across 38 publications, and still 0.99 across 37
when Zeigarnik's own 1927 data were removed: **no memory advantage**. For resumption, people
resumed interrupted tasks 67.00% of the time across 21 publications (66.79% across 20 without the
original), well above the 50% chance rate.[^ghibellini-meier-2025]

The authors conclude the resumption tendency (the *Ovsiankina effect*) is general, while the
Zeigarnik memory effect "lacks universal validity". They suggest it may have depended on
conditions common in early studies, such as experimenter authority and high task
involvement.[^ghibellini-meier-2025]

**Design takeaway:** an open loop creates a pull to close it. It does not reliably make people
remember the loop exists — you have to show it.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** multi-item purchase, customer steps away to find a card | Session silently resets after 30 s; cart lost | Countdown screen "Still there? 2 items in your cart — Continue / Cancel", with audio for ADA users | Customer resumes instead of starting over; next customer is not shown someone else's cart for long |
| **Mobile app** onboarding | Assumes user will "remember to finish profile later" | Profile card shows "3 of 5 done — add photo" on the home screen | User sees the open item and finishes it |
| **Website** checkout abandoned | Cart cleared on session end | Cart restored on return with "Pick up where you left off" | Returning shopper resumes in one tap |
| **Learning platform** course | No marker of where the learner stopped | "Resume lesson 4, 6 min left" as the first action | Learner restarts at the right point |
| **Form** long application | Unsaved progress lost on timeout | Autosave + "Continue application" link | Applicant does not abandon after an interruption |

# Visual

```
 ❌ relies on memory              ✅ shows the open loop
 ┌────────────────────┐           ┌──────────────────────────────┐
 │  Home              │           │  Home                        │
 │  (nothing pending) │           │  ▶ Continue: 2 items    [Go] │
 └────────────────────┘           │  ▓▓▓▓▓░░  step 3 of 4        │
                                  └──────────────────────────────┘
```

# How to apply

- Persist partial progress and surface it as the **first** action on return.
- Show what is unfinished in plain words ("3 of 5 done"), not just a bare progress ring.
- On a kiosk, balance resumption against privacy: offer "Continue" briefly, then clear the cart.
- Never trap users: a visible open loop is a nudge, not a lock. Always offer Cancel.
- Measure resumption rate, not recall, if you want evidence the pattern works.

# Common mistakes

- **Citing "people remember unfinished tasks better" as fact.** The 2025 meta-analysis found no
  such advantage (ratio 0.99).[^ghibellini-meier-2025]
- **Manufacturing fake open loops** (fake "profile 80% complete") — a dark pattern that erodes trust.
- **Cliffhanger nags.** Repeated "you didn't finish!" pushes feel like pressure, not help.
- **Assuming the urge alone is enough.** Resumption is ~67%, not 100%; make it one tap.[^ghibellini-meier-2025]

# Related

- [Goal-Gradient Effect](/laws/goal-gradient-effect.md) — progress near the end speeds completion.
- [Peak-End Rule](/laws/peak-end-rule.md) — how the end of a task colours the whole.
- [Working Memory](/laws/working-memory.md) — why you should show state instead of relying on recall.
- [Von Restorff Effect](/laws/von-restorff-effect.md) — the sister effect from the same school.
- [Cognitive Bias](/laws/cognitive-bias.md) — handle "pop psychology" laws with care.

[^zeigarnik-1927]: Zeigarnik (1927), *Psychologische Forschung* 9, 1–85.
[^ghibellini-meier-2025]: Ghibellini & Meier (2025), *Humanities and Social Sciences Communications* 12, 962.
[^macleod-2020]: MacLeod (2020), *Memory & Cognition* 48, 1073–1088.
