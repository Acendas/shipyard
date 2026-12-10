---
type: UX Law
title: Goal-Gradient Effect
description: People speed up as they get closer to a goal, and even an illusion of head-start progress makes them finish sooner.
tags: [motivation, behaviour, time, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:40Z }
sources:
  - id: hull-1932
    resource: https://doi.org/10.1037/h0072640
    title: "The goal-gradient hypothesis and maze learning, Psychological Review 39(1):25–43 (1932)"
    author: human:clark-l-hull
  - id: kivetz-2006
    resource: https://doi.org/10.1509/jmkr.43.1.39
    title: "The Goal-Gradient Hypothesis Resurrected: Purchase Acceleration, Illusionary Goal Progress, and Customer Retention, Journal of Marketing Research 43(1):39–58 (2006)"
    author: human:ran-kivetz
  - id: myers-1985
    resource: https://doi.org/10.1145/317456.317459
    title: "The importance of percent-done progress indicators for computer-human interfaces (CHI '85, pp. 11–17)"
    author: human:brad-a-myers
  - id: lawsofux-goal-gradient
    resource: https://lawsofux.com/goal-gradient-effect/
    title: "Laws of UX: Goal-Gradient Effect"
    author: human:jon-yablonski
---

> **Rule:** Show people how close they are to done. The nearer the finish looks, the faster and more
> reliably they get there.

| | |
|---|---|
| **Category** | Motivation |
| **Origin** | Clark Hull, 1932 (hypothesis)[^hull-1932]; tested on human consumers by Kivetz, Urminsky & Zheng, 2006[^kivetz-2006] |
| **Key numbers** | Café reward card: time between coffee purchases fell ~20 % (0.7 days) from first to last stamp[^kivetz-2006]. Head-start card (12 stamps, 2 pre-filled) vs plain 10-stamp card, n = 108: 10 purchases done in 12.7 vs 15.6 days, ~20 % faster[^kivetz-2006]. |

# What it says

Hull proposed in 1932 that the tendency to approach a goal grows with proximity to it[^hull-1932];
in his 1934 straight-alley test, rats ran progressively faster as they neared the food (as summarised
by Kivetz et al.)[^kivetz-2006]. Kivetz and
colleagues showed the same pattern in people: café customers bought coffee more often as their
loyalty card filled up, and web users rated more songs per visit as they neared a reward[^kivetz-2006].

The striking part is **illusionary progress**. Two groups needed exactly 10 more purchases. One got a
10-stamp card; the other a 12-stamp card with 2 "bonus" stamps already on it. The head-start group
finished about 3 days sooner[^kivetz-2006].

# Why it works

Kivetz et al. model effort as a function of the **proportion** of the distance still left, not the
absolute amount[^kivetz-2006]. 10 of 12 left (83 %) feels nearer than 10 of 10 (100 %), even though
the work is identical. Visible progress turns an open-ended task into a closing gap, and motivation
rises as the gap shrinks. Laws of UX applies this to interfaces: visible progress, even artificial, nudges users to
finish[^lawsofux-goal-gradient]; Myers (1985) is the classic HCI paper arguing for percent-done
indicators[^myers-1985] (its user-preference figures: (unverified)).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk**: buying an item (choose → quantity → pay → print) | No sense of how many screens remain; customer at screen 3 wonders if there are 6 more | Step bar "1 Item · 2 Quantity · 3 Pay · 4 Print" with the current step filled | Customer at "Pay" knows they are nearly done and does not walk away |
| **Kiosk**: cash payment, $5.00 due | Only "Insert cash" | "Paid $3.00 of $5.00" with a filling bar after each bill | Customer feeds the last $2 confidently instead of pressing Cancel |
| **Mobile app**: account setup with 5 steps | Long single form, no progress | "Step 2 of 5", and the first step (email) pre-filled from sign-up | Fewer drop-offs mid-setup |
| **Website**: profile completeness | Empty "Complete your profile" link | "Profile 60 % complete — add a photo to reach 80 %" | Users add the missing field |
| **Loyalty / rewards**: 10 purchases for a free one | Blank 10-slot punch card | Card shows 12 slots with 2 pre-filled on sign-up | Same 10 purchases, finished sooner |

# Visual

```
❌  [ . . . . . . . . . . ]   0 of 10 — "a long way to go"
✅  [ ■ ■ . . . . . . . . . . ]  2 of 12 already done — "I've started"

Step bar on a kiosk:
   (1) Item ── (2) Quantity ── (3) PAY ── (4) Print
      ■              ■             ◉           ○
```

# How to apply

- Put a step indicator on any multi-screen flow; keep labels to one word each.
- Show money-in progress live: "Paid $X of $Y".
- Count steps the user already did (signed in, chose a location) as done — honestly.
- Make the remaining steps look short: merge trivial screens instead of padding the bar.
- For long waits (printing, card approval) use a determinate bar when you can estimate time[^myers-1985].
- Reset gracefully: after a reward is earned, effort drops and then re-accelerates[^kivetz-2006] —
  show the next goal at once.

# Common mistakes

- Fake progress that jumps backwards or stalls at 99 % — it destroys trust.
- Bars that count screens of very different length equally, so the "last step" takes longest.
- Adding steps just to make the bar fill in tiny increments.
- Head-start tricks that misstate what is actually required (dark pattern).

# Related

- [Zeigarnik Effect](/laws/zeigarnik-effect.md) — unfinished tasks stay on the mind; progress bars exploit both.
- [Peak-End Rule](/laws/peak-end-rule.md) — the final step and its feedback shape the memory of the flow.
- [Doherty Threshold](/laws/doherty-threshold.md) — feedback during waits keeps the user engaged.
- [Chunking](/laws/chunking.md) — splitting a flow into named steps makes progress visible.
- [Flow](/laws/flow.md) — clear goals and feedback are flow conditions.

[^hull-1932]: Hull, C. L. (1932). The goal-gradient hypothesis and maze learning. *Psychological Review*, 39(1), 25–43.
[^kivetz-2006]: Kivetz, R., Urminsky, O. & Zheng, Y. (2006). The goal-gradient hypothesis resurrected. *Journal of Marketing Research*, 43(1), 39–58.
[^myers-1985]: Myers, B. A. (1985). The importance of percent-done progress indicators for computer-human interfaces. *CHI '85*, 11–17.
[^lawsofux-goal-gradient]: Yablonski, J. Laws of UX — Goal-Gradient Effect.
