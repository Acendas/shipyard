---
type: Inspiration Guide
title: How to Use Inspiration
description: A five-step process to turn other people's work into an original kiosk design — moodboard, name the qualities, translate them into tokens, sketch your own, check against the laws — and why you steal the feeling, not the component.
tags: [inspiration, platform-material, self-service, accessibility]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:14:41Z }
sources:
  - id: jansson-smith-1991
    resource: https://doi.org/10.1016/0142-694X(91)90003-F
    title: "Jansson & Smith (1991) Design fixation. Design Studies 12(1):3–11"
    author: human:david-jansson
  - id: purcell-gero-1996
    resource: https://doi.org/10.1016/S0142-694X(96)00023-3
    title: "Purcell & Gero (1996) Design and other types of fixation. Design Studies 17(4):363–383"
    author: human:a-terry-purcell
  - id: lucero-2012
    resource: https://doi.org/10.1145/2317956.2318021
    title: "Lucero (2012) Framing, aligning, paradoxing, abstracting, and directing: how design mood boards work. Proc. DIS 2012, pp. 438–447"
    author: human:andres-lucero
  - id: cassidy-2011
    resource: https://doi.org/10.2752/175693811X13080607764854
    title: "Cassidy (2011) The mood board process modeled and understood as a qualitative design research tool. Fashion Practice 3(2):225–251"
    author: human:tracy-cassidy
---

> **Rule:** steal the *feeling*, not the component — name what you like in plain words, turn it into tokens, then design your own screen and test it against the laws.

| | |
|---|---|
| **Steps** | 1 Moodboard → 2 Name the qualities → 3 Translate to tokens → 4 Sketch original → 5 Check against the bundle |
| **Why** | Looking at examples makes designers repeat their features — even the flawed ones (*design fixation*).[^jansson-smith-1991] |
| **Time box** | Moodboard about 1 hour; stop collecting once new images add no new quality `(unverified: house practice, not a study result)` |

# Why "steal the feeling, not the component"

Jansson and Smith showed engineering designers one example before a design task. Their designs copied
features of that example — including features the brief said were bad — more than designers who saw no
example.[^jansson-smith-1991] Later work found the effect depends on the discipline and the example, and
that it is not always harmful; but copying the *specific form* is the common trap.[^purcell-gero-1996]

So: look widely, then step back from the pictures. A component built for a phone, a mouse or a dark
web landing page carries assumptions a kiosk breaks — a ~1321×991 dp landscape panel, a standing user
at about 5 ft, outdoor glare, D-pad and audio for ADA users, short sessions with money involved.

# The process

```
 1 MOODBOARD        2 NAME IT           3 TOKENS              4 SKETCH          5 CHECK
 10–20 images  →   "calm, warm,    →   colour  type  shape  →  your own kiosk → laws, spacing,
 from the pages     one bright          spacing  motion         screens,         shape pages;
 below              accent, chunky"     (M3 theme values)       not a collage     glare + ADA test
        ▲                                                                              │
        └──────────────────── loop if a check fails ─────────────────────────────────┘
```

**1. Moodboard.** Collect from several *kinds* of source (galleries, real apps, system docs). Mood
boards help a team frame the problem, align on a direction, hold opposing ideas, abstract and
direct the work.[^lucero-2012] Treat the board as research, not decoration.[^cassidy-2011]

**2. Name the qualities.** Under each cluster write adjectives and observations, not component
names: "one saturated accent on quiet neutrals", "huge numerals", "soft, round corners", "springy but
short motion". If you can only say "that card", look again.

**3. Translate to tokens.**

| Quality | Token in Compose / M3 | Example |
|---|---|---|
| Colour mood | `ColorScheme` roles | Accent → `primary`; quiet neutrals → `surfaceContainer*` |
| Type mood | `Typography` scale | "Huge numerals" → `displayLarge` for price and change due |
| Shape mood | `Shapes` scale | "Soft, round" → large radius on cards, full pill on chips |
| Spacing mood | spacing tokens (multiples of 8 dp) | "Airy" → wide outer margins, internal ≤ external |
| Motion mood | `MotionScheme` / animation specs | "Springy but short" → spring with no long overshoot |

**4. Sketch original.** Draw your own kiosk screens with those tokens. Never paste a found layout and
re-skin it. Start with the hard states: card declined, partial cash, printer out, audio mode.

**5. Check against the bundle.** Run every sketch past the laws, spacing and shape pages (below).
If a quality fails a check — e.g. "frosted glass" fails contrast in sun — drop the quality, keep the rest.

# Examples

| Found inspiration | Quality named | Token decision | Check it against |
|---|---|---|---|
| A gallery shot with one bright button on soft grey | "One loud action, quiet everything else" | `primary` used only on "Pay" | [Von Restorff Effect](/laws/von-restorff-effect.md) |
| A banking app with huge balance numerals | "Numbers are the hero" | `displayLarge` for price | [Selective Attention](/laws/selective-attention.md) |
| A rounded, friendly landing page | "Soft and approachable" | One radius family, nested correctly | [Nested Corner Radius](/shape/nested-corner-radius.md) |
| A dark, glowing hero animation | "Energy" — but dark/glow fails glare | Keep energy as short spring motion on light surfaces | [Doherty Threshold](/laws/doherty-threshold.md) |
| A dense dashboard | "Everything at a glance" — too dense for 5 ft | Two panes, fewer, bigger items | [Information Density](/spacing/information-density.md) |

# Common mistakes

- **Moodboard from one source** — every image shares the same trend; you copy the trend.
- **Naming components, not qualities** — "use that carousel" leads straight to fixation.[^jansson-smith-1991]
- **Skipping step 5** — pretty does not mean usable; see [Aesthetic-Usability Effect](/laws/aesthetic-usability-effect.md).
- **Ignoring hover/cursor** — anything that needs a pointer has no kiosk equivalent.
- **Licence blindness** — inspiration is free to look at; assets and code are not always free to take.

# Related

Inspiration sources:
21st.dev · Uiverse · Aceternity UI · Magic UI · shadcn/ui ·
Material 3 Design Site · Compose Samples and Material Catalog · Material 3 Design Kit (Figma) · composables.com · Mobbin ·
Refero · Page Flows · Dribbble · Behance · Awwwards ·
Godly · Land-book · Apple Design Resources and Awards

Checks for step 5:
- [Fitts's Law](/laws/fitts-law.md) and [Touch Target Size](/spacing/touch-target-size.md) — size for a standing finger.
- [Hick's Law](/laws/hicks-law.md) — fewer choices per screen.
- [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) — turning "airy" into numbers.
- [Material 3 Shape Scale](/shape/material-3-shape-scale.md) — turning "soft" into numbers.
- [Focus Indicator Shape](/shape/focus-indicator-shape.md) — the D-pad user sees focus, not hover.

[^jansson-smith-1991]: Jansson & Smith (1991), "Design fixation", Design Studies 12(1):3–11.
[^purcell-gero-1996]: Purcell & Gero (1996), "Design and other types of fixation", Design Studies 17(4):363–383.
[^lucero-2012]: Lucero (2012), "Framing, aligning, paradoxing, abstracting, and directing: how design mood boards work", DIS '12, pp. 438–447.
[^cassidy-2011]: Cassidy (2011), "The mood board process modeled and understood as a qualitative design research tool", Fashion Practice 3(2):225–251.
