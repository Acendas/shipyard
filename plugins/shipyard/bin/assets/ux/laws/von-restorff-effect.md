---
type: UX Law
title: Von Restorff Effect
description: An item that differs from the similar items around it is remembered better, so make the one thing that matters different — and only that one thing.
tags: [memory, attention, perception, accessibility]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:38:08Z }
sources:
  - id: von-restorff-1933
    resource: https://doi.org/10.1007/BF02409636
    title: "von Restorff (1933) Über die Wirkung von Bereichsbildungen im Spurenfeld. Psychologische Forschung 18, 299–342"
    author: human:hedwig-von-restorff
  - id: hunt-1995
    resource: https://doi.org/10.3758/BF03214414
    title: "Hunt (1995) The subtlety of distinctiveness: What von Restorff really did. Psychonomic Bulletin & Review 2, 105–112"
    author: human:r-reed-hunt
  - id: wcag-use-of-color
    resource: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
    title: "W3C — Understanding Success Criterion 1.4.1: Use of Color (Level A)"
    author: org:w3c
---

> **Rule:** when items look alike, the one that differs is noticed and remembered. Spend that
> difference on the single item the user most needs.

| | |
|---|---|
| **Category** | Memory & attention |
| **Origin** | Hedwig von Restorff, 1933[^von-restorff-1933] (also called the *isolation effect*) |
| **Key numbers** | None that transfer to UI. The effect is relative: it depends on how alike the *other* items are, not on a fixed contrast value. |

# What it says

In a list of similar items, an item that is different in kind (an *isolate*) is recalled better
than the same item would be in a list where everything is alike.[^von-restorff-1933] In UI terms:
a primary button, a warning, or a "best value" item stands out only because the rest do not.

# Why it works

The popular reading is "the loud item grabs attention". The original work says more. Hunt's review
of von Restorff's experiments shows that perceptual salience was **not** necessary for the effect,
and that her own explanation stressed the *cost* to the similar items: they interfere with one
another in memory, while the isolate does not.[^hunt-1995] So the effect is about difference from
the group, not loudness alone. A calm item in a noisy screen can be the isolate too.

This matters for design: making one thing "pop" works only when the surrounding items are
genuinely uniform. Add a second or third highlight and the interference protection is gone.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item screen with 6 items | Every item tile has a badge, a colour and a price burst | Five plain tiles; the most-bought item has a distinct outline **plus** a "Most popular" text label | A customer standing 5 ft back finds the usual item first. A colour-blind customer still sees the label |
| **Kiosk** payment error in glare | Card-declined message is red text in the same box style as the instructions | Error uses a different shape (bordered panel with an icon) and the words "Card declined" | Customer notices the failure before walking away without their purchase |
| **Mobile app** checkout | "Pay $12.50" and "Add promo code" are both filled, same colour | One filled primary button; the rest are text buttons | Thumb goes to Pay; fewer accidental taps on secondary actions |
| **Website** pricing table | Three plans, each with a ribbon ("Popular", "Best", "New") | One plan is raised, the others flat | The visitor compares against one reference plan instead of three |
| **Dashboard** alert list | 40 rows, half flagged red | Only rows past a threshold get the flag and an icon | The on-call engineer sees the 2 urgent rows, not 20 |

# Visual

```
 ❌ everything stands out            ✅ one isolate
 ┌──────┐┌──────┐┌──────┐            ┌──────┐┌──────┐┌──────┐
 │★ $2 ★││!$5 !!││NEW $9│            │  $2  ││  $5  ││  $9  │
 └──────┘└──────┘└──────┘            └──────┘└──────┘└──────┘
 ┌──────┐┌──────┐┌──────┐            ┏━━━━━━┓┌──────┐┌──────┐
 │HOT$12││★$20★ ││SALE$4│            ┃ $12  ┃│ $20  ││  $4  │
 └──────┘└──────┘└──────┘            ┃Popular┃└──────┘└──────┘
                                     ┗━━━━━━┛
```

# How to apply

- Pick **one** isolate per screen region: the primary action, the critical error, or the default choice.
- Make the rest of the group visibly uniform first; the isolate depends on their sameness.
- Differ on more than one channel: shape, weight, border, icon and text — not colour alone.
  WCAG 1.4.1 (Level A) says colour must not be the only visual means of distinguishing an
  element.[^wcag-use-of-color]
- On a kiosk, check the isolate in direct sunlight and at arm's length; low-contrast tints vanish in glare.
- For ADA users on audio, give the isolate a distinct spoken cue too ("Recommended: …").
- Re-check after every content change; marketing tends to add a second "featured" item.

# Common mistakes

- **Highlight inflation.** Two badges cancel each other; ten make the plain item the isolate.
- **Colour-only emphasis.** Fails WCAG 1.4.1 and fails in glare and for colour-blind customers.[^wcag-use-of-color]
- **Isolating the wrong thing.** A flashy promo pulls attention from "Pay" or "Cancel".
- **Assuming "louder is better".** The original effect does not need perceptual salience;
  difference from the group is what counts.[^hunt-1995]
- **Using it on errors that need reading.** Standing out gets the eye there; the message still has to be clear.

# Related

- [Law of Similarity](/laws/law-of-similarity.md) — the uniform group the isolate breaks away from.
- [Selective Attention](/laws/selective-attention.md) — why only the isolate may get noticed at all.
- [Serial Position Effect](/laws/serial-position-effect.md) — the other big list-memory effect.
- [Law of Figure–Ground](/laws/law-of-figure-ground.md) — the isolate becomes the figure.
- [Hick's Law](/laws/hicks-law.md) — one clear isolate shortens a long choice.
- [Shape Signals State and Meaning](/shape/shape-signals-state.md) — shape as a non-colour channel for the isolate.

[^von-restorff-1933]: von Restorff (1933), *Psychologische Forschung* 18, 299–342.
[^hunt-1995]: Hunt (1995), *Psychonomic Bulletin & Review* 2, 105–112.
[^wcag-use-of-color]: W3C, Understanding SC 1.4.1 Use of Color (Level A).
