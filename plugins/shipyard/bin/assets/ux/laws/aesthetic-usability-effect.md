---
type: UX Law
title: Aesthetic-Usability Effect
description: People tend to judge attractive interfaces as easier to use and forgive their small flaws, though later studies show bad usability can also drag down perceived beauty.
tags: [perception, emotion, expectations, behaviour]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:40Z }
sources:
  - id: kurosu-kashimura-1995
    resource: https://doi.org/10.1145/223355.223680
    title: "Apparent usability vs. inherent usability (CHI '95 Companion, pp. 292–293)"
    author: human:masaaki-kurosu
  - id: tractinsky-2000
    resource: https://doi.org/10.1016/S0953-5438(00)00031-X
    title: "What is beautiful is usable, Interacting with Computers 13(2):127–145 (2000)"
    author: human:noam-tractinsky
  - id: tuch-2012
    resource: https://doi.org/10.1016/j.chb.2012.03.024
    title: "Is beautiful really usable? Toward understanding the relation between usability, aesthetics, and affect in HCI, Computers in Human Behavior 28:1596–1607 (2012)"
    author: human:alexandre-n-tuch
  - id: hassenzahl-2004
    resource: https://doi.org/10.1207/s15327051hci1904_2
    title: "The Interplay of Beauty, Goodness, and Usability in Interactive Products, Human-Computer Interaction 19(4):319–349 (2004)"
    author: human:marc-hassenzahl
  - id: nng-aesthetic-usability
    resource: https://www.nngroup.com/articles/aesthetic-usability-effect/
    title: "The Aesthetic-Usability Effect"
    author: human:kate-moran
---

> **Rule:** A clean, attractive screen earns patience and trust — but it buys tolerance for small
> problems only, and it can hide them from your usability tests.

| | |
|---|---|
| **Category** | Perception & emotion |
| **Origin** | Masaaki Kurosu & Kaori Kashimura, Hitachi Design Center, CHI 1995[^kurosu-kashimura-1995] |
| **Key numbers** | 26 ATM-screen layouts rated by 252 participants; aesthetic rating tracked *apparent* usability more than *inherent* usability[^nng-aesthetic-usability]. Contested: 80-participant online-shop study found aesthetics did **not** raise perceived usability, while poor usability lowered post-use beauty ratings[^tuch-2012]. |

# What it says

Kurosu and Kashimura had people rate ATM layouts that varied in look and in real ease of use. How
pretty a layout looked predicted how usable people *thought* it was better than its real usability
did[^kurosu-kashimura-1995][^nng-aesthetic-usability]. Tractinsky, Katz and Ikar repeated the study
with an ATM simulation and found the beauty–usability link held even **after** people used it[^tractinsky-2000].
The common summary: "what is beautiful is usable."

# Why it works

Attractive design gives a positive first impression and a good mood, and people read that as a sign
of quality ("a halo"). It shapes expectations before the first tap.

**Contested.** The effect is not one-way or universal:

| Study | Finding |
|---|---|
| Hassenzahl 2004 | Beauty tracked hedonic (pleasure/identity) qualities; perceived usability and overall "goodness" changed with real experience while beauty stayed stable[^hassenzahl-2004] |
| Tuch et al. 2012 | Aesthetics did not affect perceived usability; strong usability problems *lowered* perceived aesthetics after use — frustration made the shop look worse[^tuch-2012] |

So: looks set expectations; experience decides. Severe usability problems are not forgiven[^nng-aesthetic-usability].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk**: start screen in outdoor glare | Busy screen, mixed fonts, faded stickers over a scratched bezel; customer assumes it is broken and walks to the next kiosk | One clear "Buy items" call to action, consistent type and colour, clean hardware | Customer trusts the machine with a $20 bill |
| **Kiosk**: usability test of a polished new flow | Team asks "Did you like it?" — customers say yes, and the 3 of 10 customers who missed the Pay button go unnoticed | Team counts task success and time on task, then asks open questions | Real problems are found despite good ratings[^nng-aesthetic-usability] |
| **Mobile app**: payment app with a slick redesign | Pretty but the "Send" button moved and is now low contrast | Same polish, button stays in place with strong contrast | Users like it **and** can still pay |
| **Website**: checkout | Animations and hero images slow the page on mobile | Clean, fast layout; imagery only where it helps | Attractiveness without a usability cost |
| **Dashboard**: ops console | Beautiful charts that hide the alert count | Visual polish applied to the most important figure | Staff spot faults faster |

# Visual

```
First look            After use
pretty + usable   →   "great"         (effect holds)
pretty + broken   →   "looks worse"   (Tuch 2012: frustration lowers beauty)
plain  + usable   →   "fine"          (good usability still wins over time)
```

# How to apply

- Invest in visual consistency and hardware condition on kiosks — first impressions decide whether
  customers even try.
- Never use polish to cover a broken flow; fix severe issues first.
- In usability tests, measure what people **do** (success, errors, time), not only what they **say**[^nng-aesthetic-usability].
- Keep accessibility (contrast, size) intact when styling — beauty must not lower legibility.
- Re-test after a redesign: satisfaction scores may rise while task success falls.

# Common mistakes

- Treating the effect as proof that looks matter more than function — later work contests this[^tuch-2012][^hassenzahl-2004].
- Reading high satisfaction scores as "no usability problems."
- Decorative animation that delays the action it decorates.
- Low-contrast "elegant" palettes that fail in sunlight.

# Related

- [Peak-End Rule](/laws/peak-end-rule.md) — the emotional high and the ending shape the remembered experience.
- [Cognitive Bias](/laws/cognitive-bias.md) — the halo of attractiveness is a judgement bias.
- [Mental Model](/laws/mental-model.md) — appearance sets expectations of how the system works.
- [Law of Prägnanz](/laws/law-of-pragnanz.md) — simple, orderly forms read as cleaner and calmer.
- [Contour Bias](/shape/contour-bias.md) — preference for curved shapes is part of perceived attractiveness.

[^kurosu-kashimura-1995]: Kurosu, M. & Kashimura, K. (1995). Apparent usability vs. inherent usability. *CHI '95 Conference Companion*, 292–293.
[^tractinsky-2000]: Tractinsky, N., Katz, A. S. & Ikar, D. (2000). What is beautiful is usable. *Interacting with Computers*, 13(2), 127–145.
[^tuch-2012]: Tuch, A. N., Roth, S. P., Hornbæk, K., Opwis, K. & Bargas-Avila, J. A. (2012). Is beautiful really usable? *Computers in Human Behavior*, 28, 1596–1607.
[^hassenzahl-2004]: Hassenzahl, M. (2004). The interplay of beauty, goodness, and usability in interactive products. *Human-Computer Interaction*, 19(4), 319–349.
[^nng-aesthetic-usability]: Moran, K. (2024). The Aesthetic-Usability Effect. Nielsen Norman Group. Source for the 26 layouts / 252 participants figures.
