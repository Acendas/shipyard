---
type: UX Law
title: Pareto Principle
description: For many outcomes, a small share of causes produces most of the effect — roughly 80/20 — so find the vital few and design for them first.
tags: [decisions, behaviour, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:45Z }
sources:
  - id: juran-1975
    resource: https://asq.org/quality-progress/articles/the-nonpareto-principle-mea-culpa?id=be4b6da104c64a6d9888f7fcead5aa92
    title: "Juran (1975) The Non-Pareto Principle; Mea Culpa. Quality Progress 8(5):8–9"
    author: human:joseph-juran
  - id: rooney-2002
    resource: https://www.crn.com/news/security/18821726/microsofts-ceo-80-20-rule-applies-to-bugs-not-just-features.htm
    title: "Rooney (2002) Microsoft's CEO: 80-20 Rule Applies To Bugs, Not Just Features. CRN, 3 Oct 2002"
    author: human:paula-rooney
  - id: lawsofux-pareto
    resource: https://lawsofux.com/pareto-principle/
    title: "Laws of UX — Pareto Principle"
    author: human:jon-yablonski
  - id: wiki-pareto
    resource: https://en.wikipedia.org/wiki/Pareto_principle
    title: "Pareto principle (Wikipedia, pointer to Pareto's Cours d'économie politique and Juran)"
---

> **Rule:** most of the value usually comes from a few causes — find those few and make them excellent.

| | |
|---|---|
| **Category** | Decisions & effort |
| **Origin** | Named after economist Vilfredo Pareto's observations of skewed land and income distribution (*Cours d'économie politique*, 1896–97)[^wiki-pareto]; generalised and named by quality engineer Joseph Juran, who later called the naming a historical mistake[^juran-1975] |
| **Key numbers** | "Roughly 80% of effects from 20% of causes" is a **rule of thumb, not a constant** — the real split varies with the data.[^wiki-pareto] Pareto's Italy land figure is often quoted as exactly 80/20 (unverified as a direct quote from Pareto). Microsoft: fixing the top 20% of reported bugs would remove 80% of related errors and crashes; 1% of bugs caused half of all errors.[^rooney-2002] |

# What it says

For many events, roughly 80% of the effects come from 20% of the causes.[^lawsofux-pareto] In
product terms: a few features get most of the use, a few screens cause most of the drop-offs, a
few bugs cause most of the crashes.[^rooney-2002] Juran's name for it was **"the vital few and the
useful many"** — he replaced his earlier "trivial many" to stress that the long tail still matters.[^juran-1975]

# Why it works

Many real systems are driven by compounding and preference: popular things get more popular, and
people repeat what worked last time. That produces skewed (power-law-like) distributions rather than
even ones. The principle is an **observation about data**, not a cause — it tells you to measure
and look for the skew, not to assume a ratio.[^wiki-pareto]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** home screen | All 20 products get equal-sized tiles | Sales logs show 3 products make most sales → those get large one-tap tiles; the rest sit under *More items* | Most customers finish in one tap; rare products still reachable |
| **Kiosk** fault triage | Field team chases every logged fault equally | Rank faults by out-of-service minutes; fix the top few causes (e.g. bill jams, receipt paper) first | Uptime rises fastest for the same engineering effort |
| **Mobile app** | Redesigning every settings page | Analytics show 2 actions drive most sessions → shorten those paths | The common journey gets faster for nearly everyone |
| **Website** support | FAQ lists 60 questions alphabetically | Top 5 questions by item volume shown first | Most visitors self-serve without scrolling |
| **Software quality** | Bugs fixed in report order | Crash reports grouped and the top crashers fixed first[^rooney-2002] | Large stability gain from a small fix list |

# Visual

```
Share of usage by feature (illustrative, not data)
Pay single item   ████████████████████████  ← vital few: optimise these
Meal box          ████████████
Extras            ██████
Gift card         ██
Party / other …   █ █ █ █ █                 ← useful many: keep reachable
```

# How to apply

- Measure first: rank features, items, errors or support topics by real frequency or impact.
- Give the top few the shortest path, the largest targets and the most polish.
- Keep the long tail reachable — one level down, searchable — not deleted.
- Re-measure regularly; the vital few shift with seasons, prices and new users.
- Weigh impact, not just frequency: a rare action (e.g. refund, accessibility mode) can be critical.

# Common mistakes

- **Treating 80/20 as exact.** It's a shape, not a ratio; use your own data.[^wiki-pareto]
- **Cutting the tail.** "Only 5% use it" can still be thousands of people — and for ADA or recovery paths, those users have no alternative.
- **Optimising for today's majority only.** Small problems can grow; the principle can miss them.[^wiki-pareto]
- **Assuming instead of measuring.** Team intuition about the "top 20%" is often wrong.

# Related

- [Hick's Law](/laws/hicks-law.md) — promoting the vital few reduces effective choices.
- [Choice Overload](/laws/choice-overload.md) — curation helps when users don't know what they want.
- [Occam's Razor](/laws/occams-razor.md) — trim what adds nothing, but keep the useful many reachable.
- [Tesler's Law](/laws/teslers-law.md) — hiding the tail must not dump complexity on the users who need it.
- [Paradox of the Active User](/laws/paradox-of-the-active-user.md) — most users stick to a small, familiar set of features.

[^juran-1975]: Juran (1975), "The Non-Pareto Principle; Mea Culpa", Quality Progress 8(5):8–9.
[^rooney-2002]: Rooney (2002), CRN, quoting a Steve Ballmer memo.
[^lawsofux-pareto]: Yablonski, Laws of UX, "Pareto Principle".
[^wiki-pareto]: Wikipedia, "Pareto principle" — pointer to Pareto (1896–97) and Juran.
