---
type: UX Law
title: Choice Overload
description: Large assortments can lower the chance people choose at all and their satisfaction afterwards — but only under specific conditions; the average effect across studies is close to zero.
tags: [decisions, motivation, behaviour, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:45Z }
sources:
  - id: iyengar-lepper-2000
    resource: https://doi.org/10.1037/0022-3514.79.6.995
    title: "Iyengar & Lepper (2000) When choice is demotivating: Can one desire too much of a good thing? JPSP 79(6):995–1006"
    author: human:sheena-iyengar
  - id: scheibehenne-2010
    resource: https://doi.org/10.1086/651235
    title: "Scheibehenne, Greifeneder & Todd (2010) Can there ever be too many options? A meta-analytic review of choice overload. Journal of Consumer Research 37(3):409–425"
    author: human:benjamin-scheibehenne
  - id: chernev-2015
    resource: https://doi.org/10.1016/j.jcps.2014.08.002
    title: "Chernev, Böckenholt & Goodman (2015) Choice overload: A conceptual review and meta-analysis. Journal of Consumer Psychology 25(2):333–358"
    author: human:alexander-chernev
  - id: lawsofux-choice
    resource: https://lawsofux.com/choice-overload/
    title: "Laws of UX — Choice Overload"
    author: human:jon-yablonski
---

> **Rule:** too many options *can* stop people choosing — when the options are hard to compare, the task is hard, or people don't know what they want.

| | |
|---|---|
| **Category** | Decisions & effort |
| **Origin** | Iyengar & Lepper, 2000 (the "jam study")[^iyengar-lepper-2000] |
| **Key numbers** | Jam study: 24 jams → 60% (145/242) of passers-by stopped, 3% of stoppers bought; 6 jams → 40% (104/260) stopped, 30% bought.[^iyengar-lepper-2000] Meta-analysis of 50 experiments (N = 5,036): mean effect **d = 0.02 — virtually zero**, with large variance between studies.[^scheibehenne-2010] Later meta-analysis of 99 observations (N = 7,202): the effect is real *when* four moderators are present.[^chernev-2015] |

# What it says

A large set of options can make people **less likely to choose** and **less satisfied** with what
they chose than a small set.[^iyengar-lepper-2000] It is often called the *paradox of choice*.[^lawsofux-choice]
Unlike [Hick's Law](/laws/hicks-law.md), which is about *time to decide*, choice overload is about
*motivation*: walking away, deferring, or regretting.

# The replication debate

The famous result is **contested**. Read it as a conditional effect, not a law.

| Study | What it found |
|---|---|
| Iyengar & Lepper 2000 | Big display drew more people but sold to ~10× fewer of them.[^iyengar-lepper-2000] |
| Scheibehenne et al. 2010 | Across 50 experiments the mean effect was d = 0.02 — near zero. Older, published studies showed bigger effects than later or unpublished ones; well-defined prior preferences remove the effect.[^scheibehenne-2010] |
| Chernev et al. 2015 | Overload appears reliably when there is high **choice-set complexity**, high **decision-task difficulty**, high **preference uncertainty**, and depending on the person's **decision goal**; without them, more choice can help.[^chernev-2015] |

So: big assortments are not bad by default. They hurt when options are hard to compare, the person
is unsure what they want, and they are in a hurry.

# Why it works

Comparing options has a cost. When options differ on many attributes and none is clearly best, the
cost of choosing — and the fear of choosing wrong — can outweigh the value of choosing at all, so
people defer.[^chernev-2015] People with a clear preference just pick it, which is why the average
effect washes out.[^scheibehenne-2010]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** first-time customer | 18 products with size, extras and discount variants side by side | Ask one question first (*"What would you like today?"*), then show the 2–3 items that fit, with *Cheapest for you* marked | A first-time visitor with no product knowledge buys instead of walking off to ask staff |
| **Mobile app** subscription | 6 plans × monthly/annual in a scrolling grid | 3 tiers in a side-by-side comparison table, middle one marked *Most popular* | Easier comparison lowers task difficulty; fewer abandoned paywalls |
| **Website** product listing | 400 phone cases, no filters | Filters (model, colour, price) first, then results | Preference uncertainty drops before the user faces the assortment |
| **Expert user** (counter-example) | Hiding 30 fonts behind "Recommended 5" for a pro designer | Full list with search | Experts have clear preferences — the effect does not apply, and hiding hurts them |

# Visual

```
❌ assortment first                      ✅ narrow, then compare
┌───────────────────────────┐            ┌──────────────────────────┐
│ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ │            │ What would you like?     │
│ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ │  → leave   │ [ Coffee ▾ ]             │
│ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ ▢ │            ├────────┬────────┬────────┤
└───────────────────────────┘            │ Small  │ ★ Meal │ Large  │ → buy
                                         └────────┴────────┴────────┘
```

# How to apply

- Find out who chooses: novices with fuzzy preferences need curation; experts need breadth + search.
- Reduce **complexity**, not just count: align attributes in a comparison table so options are easy to compare.
- Narrow first (one question, filters, sensible default), then show a short set.
- Mark a recommended option to give a safe default when preference uncertainty is high.
- Test with real users — the effect depends on context, so measure completion, don't assume.

# Common mistakes

- **Treating the jam study as settled fact.** Cite the meta-analyses; the average effect is near zero.[^scheibehenne-2010]
- **"Always show fewer options."** For people with clear preferences, more choice can raise satisfaction.[^chernev-2015]
- **Cutting options users need** to hit an arbitrary number — that moves complexity onto them ([Tesler's Law](/laws/teslers-law.md)).
- **Confusing it with Hick's Law.** One is about decision time, the other about walking away.

# Related

- [Hick's Law](/laws/hicks-law.md) — decision *time* rises with option count.
- [Cognitive Load](/laws/cognitive-load.md) — comparing many attributes fills working memory.
- [Pareto Principle](/laws/pareto-principle.md) — surface the few options most users pick.
- [Serial Position Effect](/laws/serial-position-effect.md) — in long lists, first and last items get chosen more.
- [Cognitive Bias](/laws/cognitive-bias.md) — defaults and "most popular" badges steer choice.

[^iyengar-lepper-2000]: Iyengar & Lepper (2000), Journal of Personality and Social Psychology 79(6):995–1006, Study 1.
[^scheibehenne-2010]: Scheibehenne, Greifeneder & Todd (2010), Journal of Consumer Research 37(3):409–425.
[^chernev-2015]: Chernev, Böckenholt & Goodman (2015), Journal of Consumer Psychology 25(2):333–358.
[^lawsofux-choice]: Yablonski, Laws of UX, "Choice Overload".
