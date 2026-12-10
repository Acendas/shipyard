---
type: UX Law
title: Hick's Law
description: Decision time grows with the logarithm of the number of equally likely choices, so fewer or better-grouped options mean faster picks.
tags: [decisions, time, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:45Z }
sources:
  - id: hick-1952
    resource: https://doi.org/10.1080/17470215208416600
    title: "Hick (1952) On the rate of gain of information. Quarterly Journal of Experimental Psychology 4(1):11–26"
    author: human:william-edmund-hick
  - id: hyman-1953
    resource: https://doi.org/10.1037/h0056940
    title: "Hyman (1953) Stimulus information as a determinant of reaction time. Journal of Experimental Psychology 45(3):188–196"
    author: human:ray-hyman
  - id: nngroup-hick
    resource: https://www.nngroup.com/videos/hicks-law-long-menus/
    title: "Hick's Law: Designing Long Menu Lists (NN/g video, 2018)"
    author: human:katie-sherwin
---

> **Rule:** every extra option adds decision time — but only a little each time, because time grows with the log of the count.

| | |
|---|---|
| **Category** | Decisions & effort |
| **Origin** | W. E. Hick, 1952[^hick-1952]; Ray Hyman, 1953[^hyman-1953] — also called the Hick–Hyman Law |
| **Key numbers** | `T = b · log₂(n + 1)` for *n* equally likely choices, *b* fitted per task[^hick-1952]; with unequal odds, `T = a + b · H` where *H* is the information (bits) in the stimulus[^hyman-1953]. Doubling options adds roughly one bit, i.e. one fixed step of time. |

# What it says

When a person must pick one of *n* options and react, their reaction time rises with the
**logarithm** of *n*, not with *n* itself.[^hick-1952] Hyman showed the real driver is the
**information** (uncertainty, measured in bits) in the choice: making some options far more likely
than others lowers decision time even when the count stays the same.[^hyman-1953] In UX terms:
the more choices you show, the longer it takes to decide.[^nngroup-hick]

# Why it works

The brain narrows options roughly by halving — a binary search. Each halving costs about the same
time, so time tracks the number of halvings, which is `log₂(n)`. The `+1` in Hick's formula covers
the extra "should I respond at all?" uncertainty.[^hick-1952]

The law was measured on simple stimulus→response tasks (lamps and keys), where the person already
knows every option. It does **not** describe reading an unfamiliar list item by item — that scan is
roughly linear (unverified) and is better reduced with grouping and search.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** home screen | 14 item buttons at once (coffee, tea, juice, soup, meal, snack, size 1–4 variants…) | 3 big buttons: *Single item*, *Meal box*, *More items*; the 80% case gets a one-tap path | Customer with a queue forming behind them decides in one glance instead of scanning a wall of tiles |
| **Mobile app** bottom nav | 7 equal tabs, each a small icon | 4 tabs + a *More* screen | Faster tab choice; the rare tabs cost one extra tap only for the few who need them |
| **Website** checkout | Shipping step lists 9 carriers × speeds | Default *Standard (free, 3–5 days)* pre-selected, *Other options* collapsed | Most buyers confirm with zero decisions; the bits of uncertainty drop because one option is far more likely |
| **Car infotainment** | Driver must pick from a 12-item flat menu while moving | Top 4 actions on screen, rest behind voice | Shorter glance away from the road |

# Visual

```
❌ 12 equal choices (≈3.7 bits)        ✅ 3 choices, then refine (≈2 bits per step)
┌──┬──┬──┬──┐                         ┌────────────┐
│C1│C2│T1│T2│                         │ Single item│ ← most customers stop here
├──┼──┼──┼──┤                         ├────────────┤
│B │M │S │J1│                         │  Meal box  │
├──┼──┼──┼──┤                         ├────────────┤
│J2│Sd│E3│E4│                         │ More…      │ → 4 grouped options
└──┴──┴──┴──┘                         └────────────┘
```

# How to apply

- Count the options on each screen; ask which one most users need and make it the obvious default.
- Group options into 3–5 meaningful categories, then let the user refine (progressive disclosure).
- Make likely options visibly dominant — larger, first, pre-selected — to cut uncertainty, not just count.
- Remove options that serve almost nobody (see [Pareto Principle](/laws/pareto-principle.md)).
- Measure: time-to-first-tap on the screen before and after the change.

# Common mistakes

- **Splitting everything into tiny steps.** Each extra screen adds load and tap time; log growth
  means cutting from 8 to 6 options saves little. Merge or remove, don't just paginate.
- **Applying it to search tasks.** When users don't know the labels, they read; the cost is linear
  in reading time (unverified) and is fixed by clear labels and search, not by Hick's formula.
- **Citing it for "never show more than N options".** The law gives no magic number; *b* is task-specific.
- **Hiding critical actions** (cancel, help) to "reduce choices" — that breaks discoverability.

# Related

- [Choice Overload](/laws/choice-overload.md) — the motivational cousin: many options can lower satisfaction, not just speed.
- [Fitts's Law](/laws/fitts-law.md) — the other half of a tap: time to decide, then time to reach.
- [Cognitive Load](/laws/cognitive-load.md) — each option is something to hold in mind.
- [Chunking](/laws/chunking.md) — grouping is how you shrink the effective choice count.
- [Occam's Razor](/laws/occams-razor.md) — remove options that don't earn their place.

[^hick-1952]: Hick (1952), Quarterly Journal of Experimental Psychology 4(1):11–26.
[^hyman-1953]: Hyman (1953), Journal of Experimental Psychology 45(3):188–196.
[^nngroup-hick]: Sherwin, Nielsen Norman Group (2018), "Hick's Law: Designing Long Menu Lists".
