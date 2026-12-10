---
type: UX Law
title: Law of Continuity
description: Elements arranged along a line or smooth curve are seen as related, and the eye follows that path.
tags: [perception, gestalt, layout, attention]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:36:46Z }
sources:
  - id: wertheimer-1923
    resource: https://psychclassics.yorku.ca/Wertheimer/Forms/forms.htm
    title: "Wertheimer (1923) Laws of organization in perceptual forms (Untersuchungen zur Lehre von der Gestalt II), Psychologische Forschung 4; English translation, Classics in the History of Psychology"
    author: human:max-wertheimer
  - id: field-1993
    resource: https://doi.org/10.1016/0042-6989(93)90156-Q
    title: "Field, Hayes & Hess (1993) Contour integration by the human visual system: evidence for a local 'association field'. Vision Research 33(2):173–193"
    author: human:david-field
  - id: wagemans-2012
    resource: https://doi.org/10.1037/a0029333
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: I. Perceptual grouping and figure–ground organization. Psychological Bulletin 138(6):1172–1217"
    author: human:johan-wagemans
  - id: nngroup-continuation
    resource: https://www.nngroup.com/videos/continuation-gestalt/
    title: "Brown (2023) Continuation: Gestalt Principle for User Interface Design (NN/g video)"
    author: human:megan-brown
---

> **Rule:** put related things on one clean line or curve — the eye will follow it, and see them as a set.

| | |
|---|---|
| **Category** | Perception and grouping (Gestalt) |
| **Origin** | Max Wertheimer, 1923 (factors of "direction" and the "good curve", later called good continuation)[^wertheimer-1923] |
| **Key numbers** | No UI formula. Lab evidence: paths of aligned elements are found even among randomly oriented ones; the straighter the path, the easier it is to detect[^field-1993]. A safe maximum bend angle for UI paths: (unverified). |

# What it says

The eye "automatically follows lines and curves, continuing them".[^nngroup-continuation] Elements
lined up on a straight line or smooth curve are seen as one group, and where two lines cross, we see
two smooth lines passing through rather than two bent ones meeting.[^wertheimer-1923] An abrupt change of
direction breaks the group.

# Why it works

Early visual cortex links neighbouring edges that point in the same direction — an "association field".
Field, Hayes and Hess showed people spot a chain of aligned patches inside a field of random ones, and
that detection gets harder as the path bends more from one element to the next.[^field-1993] Smooth,
predictable paths are cheap to follow; jagged ones force the eye to search.[^wagemans-2012]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** payment screen | Total, "Insert cash" prompt and card icon scattered in three places; arrow to the bill slot points sideways | Total → prompt → large arrow in one vertical line pointing straight down to the physical bill slot | The customer's eye runs from the price to where the money goes, no search |
| **Kiosk** step indicator | Steps shown as loose icons at different heights | "1 Item — 2 Pay — 3 Take item" on one connected line, current step bold | Customers see the whole journey and where they are in it |
| **Mobile app** settings list | Labels centred, values ragged, icons offset | Labels on one left edge, values on one right edge | The eye slides straight down; scanning is faster |
| **Website** product row | Cards with varying heights break the baseline | Cards share top edge and title line; row continues off-screen | Reads as one set and invites horizontal scroll |
| **Line chart** | Two series with the same colour crossing | Distinct series; smooth lines; labels at line ends | Viewers follow each series through the crossing |

# Visual

```
❌ Broken path                       ✅ One line, eye runs straight down
  Total $7.50                         ┌──────────────────────┐
                 Insert cash          │     Total  $7.50     │
     💳 or card                       │     Insert cash      │
            ↘ (to slot?)              │          │           │
                                      │          ▼           │
                                      └──────────┼───────────┘
                                         [ bill slot ]
```

# How to apply

- Align related items on a shared edge or axis; keep that edge unbroken.
- Put sequence steps on one connected line, in reading order.
- Use lines, arrows or a row of items to lead the eye to the next action or to physical hardware (slots, readers, printer) on a kiosk.
- Let a row continue past the screen edge to signal "more this way" (pairs with [closure](/laws/law-of-closure.md)).
- In charts, keep series lines smooth and distinct so crossings don't swap them.

# Common mistakes

- **Accidental lines.** Unrelated items that happen to align read as a group; break the line or space them apart.
- **Jagged layouts for "visual interest"** — a zig-zag path makes the eye search for the next item.
- **Visual-only guidance.** Arrows and lines don't help screen-reader or audio users; keep the spoken order the same as the visual path.
- **Continuity fighting proximity.** If items are on one line but spaced into clusters, proximity wins; decide which grouping you mean.

# Related

- [Law of Closure](/laws/law-of-closure.md) — the competing factor Wertheimer contrasted it with.
- [Law of Proximity](/laws/law-of-proximity.md) — distance can override or reinforce a line.
- [Law of Uniform Connectedness](/laws/law-of-uniform-connectedness.md) — a drawn connector is continuity made explicit.
- [Law of Prägnanz](/laws/law-of-pragnanz.md) — smooth paths are the "simplest" reading.
- [Steering Law](/laws/steering-law.md) — the eye follows paths cheaply; the hand steering them does not.

[^wertheimer-1923]: Wertheimer (1923), Psychologische Forschung 4; English translation in Classics in the History of Psychology.
[^field-1993]: Field, Hayes & Hess (1993), Vision Research 33(2):173–193. Checked against the abstract or secondary summaries, not the full text.
[^wagemans-2012]: Wagemans et al. (2012), Psychological Bulletin 138(6):1172–1217.
[^nngroup-continuation]: Brown, Nielsen Norman Group (2023), "Continuation: Gestalt Principle for User Interface Design".
