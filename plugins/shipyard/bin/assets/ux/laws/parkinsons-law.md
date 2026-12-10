---
type: UX Law
title: Parkinson's Law
description: Work expands to fill the time available, so tasks take as long as the time you allow for them.
tags: [time, behaviour, motivation, accessibility]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:36:46Z }
sources:
  - id: parkinson-1955
    resource: https://doc.cat-v.org/economics/parkinsons-law/the-economist-article.pdf
    title: "Parkinson (1955) Parkinson's Law. The Economist, November 1955"
    author: human:c-northcote-parkinson
  - id: bryan-locke-1967
    resource: https://doi.org/10.1016/0030-5073(67)90021-9
    title: "Bryan & Locke (1967) Parkinson's Law as a goal-setting phenomenon. Organizational Behavior and Human Performance 2:258–275"
    author: human:edwin-locke
  - id: lawsofux-parkinson
    resource: https://lawsofux.com/parkinsons-law/
    title: "Laws of UX — Parkinson's Law"
    author: human:jon-yablonski
  - id: wcag-221
    resource: https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html
    title: "W3C — Understanding WCAG 2.2 Success Criterion 2.2.1: Timing Adjustable"
    author: team:w3c-wai
  - id: uxdi-laws-2024
    resource: https://www.uxdesigninstitute.com/blog/laws-of-ux
    title: "Stevens (2024) What are the laws of UX? All 21 laws explained. UX Design Institute blog (secondary, cites no sources)"
    author: human:emily-stevens
---

> **Rule:** a task fills whatever time you give it — so make the expected time short, but never punish people who need longer.

| | |
|---|---|
| **Category** | Time, motivation and feeling |
| **Origin** | C. Northcote Parkinson, satirical essay in *The Economist*, 1955[^parkinson-1955] |
| **Key numbers** | No formula. Lab support: in two experiments, people given more time for the same task worked slower; the effect ran through the goals they set[^bryan-locke-1967]. Accessibility floor for any time limit: the user can turn it off, adjust it to at least 10× the default, or be warned and given at least 20 s to extend it, at least 10 times[^wcag-221]. |

# What it says

"Work expands so as to fill the time available for its completion."[^parkinson-1955] In UX it
means: if a flow *feels* like it has lots of time, users (and teams) spend it.[^lawsofux-parkinson]
If the expected time is short and the next step is obvious, people finish faster.

Parkinson wrote it as satire about civil-service growth, not as a measured result.[^parkinson-1955]
The best lab evidence (Bryan & Locke) recasts it as **goal-setting**: people pick a pace that fits the
time limit they are given.[^bryan-locke-1967] So it is a tendency, not a law of nature.

# Why it works

People set an internal goal from the time they believe they have, then pace themselves to it.
Given a long window, the goal is loose and the work slows; given a short, clear target, the pace
rises.[^bryan-locke-1967] In interfaces, the "time window" is signalled by the length of a form,
the number of steps, and whether anything shows progress.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item purchase | 6 screens with optional extras (receipt type, language, survey) before payment | 3 steps: item → pay → take item; extras only if asked | A customer with only 2 minutes to spare finishes in well under a minute instead of browsing |
| **Kiosk** inactivity timeout (ADA user) | Hard 30 s timeout wipes the cart with no warning | "Need more time?" prompt with a big *Yes* button and ≥ 20 s to answer, repeatable[^wcag-221] | Fast customers aren't slowed, and a customer using audio + keypad isn't kicked out |
| **Mobile app** sign-up | 12 fields, all visible, no sense of length | Email + password now, the rest later; autofill on | Done in under a minute; fewer drop-offs |
| **Website** checkout | Address typed by hand across 6 fields | Address autocomplete + saved card[^lawsofux-parkinson] | Same task, far less time to fill |
| **Team process** (design review) | Review "sometime this sprint" | 30-minute timebox with a decision at the end | Decisions arrive instead of drifting |

# Visual

```
❌ Open-ended                         ✅ Short, clear, extendable
[ step 1 ][ step 2 ][ ? ][ ? ][ ? ]  [ 1 Item ]→[ 2 Pay ]→[ 3 Take it ]   ●●○
 user wanders, browses extras         ⏱ "Need more time?"  [ Yes, more time ]
 → long, unpredictable                → short, and no one is locked out
```

# How to apply

- Show the length of the task up front (step counter, "3 steps").
- Give a time estimate where you can, and aim to finish faster than people expect.[^uxdi-laws-2024]
- Remove optional steps from the main path; put extras behind a clear secondary link.
- Use autofill, defaults, saved payment and address lookup to shrink the work itself.
- Any time limit must meet WCAG 2.2.1: turn off, adjust ≥ 10×, or warn with ≥ 20 s to extend.[^wcag-221]
- On a kiosk, keep a sale timeout for abandoned carts, but warn first and make *More time* a large, ADA-reachable action.

# Common mistakes

- **Using countdowns to pressure users.** A hard timer is not "applying Parkinson's Law"; it fails
  WCAG 2.2.1 and locks out slower users.[^wcag-221]
- **Treating it as proven science.** It started as satire; the evidence supports a goal-setting effect,
  not a fixed rule.[^bryan-locke-1967]
- **Shortening by hiding.** Fewer visible fields that reappear later don't shorten the task.

# Related

- [Goal-Gradient Effect](/laws/goal-gradient-effect.md) — progress markers make people speed up toward the end.
- [Doherty Threshold](/laws/doherty-threshold.md) — the system's own time; slow responses also stretch the task.
- [Tesler's Law](/laws/teslers-law.md) — complexity you can't remove should move to the system (autofill).
- [Cognitive Load](/laws/cognitive-load.md) — fewer steps also means less to hold in mind.
- [Flow](/laws/flow.md) — clear goals and feedback keep pace up without pressure.

[^parkinson-1955]: Parkinson (1955), "Parkinson's Law", The Economist.
[^bryan-locke-1967]: Bryan & Locke (1967), Organizational Behavior and Human Performance 2:258–275.
[^lawsofux-parkinson]: Yablonski, Laws of UX, "Parkinson's Law".
[^wcag-221]: W3C WAI, Understanding SC 2.2.1 Timing Adjustable (WCAG 2.2).
[^uxdi-laws-2024]: Stevens (2024), UX Design Institute blog. Secondary source with no citations; used for a practical tip only.
