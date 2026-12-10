---
type: Spacing Rule
title: Internal ≤ External Spacing Rule
description: Space inside a group (padding, gaps between its parts) must be no larger than the space separating that group from its neighbours, so proximity shows what belongs together.
tags: [spacing, gestalt, perception, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:54:01Z }
sources:
  - id: wertheimer-1923
    resource: https://doi.org/10.1007/BF00410640
    title: "Untersuchungen zur Lehre von der Gestalt II, Psychologische Forschung 4:301–350 (1923)"
    author: human:max-wertheimer
  - id: nng-proximity
    resource: https://www.nngroup.com/articles/gestalt-proximity/
    title: "Proximity Principle in Visual Design (NN/g, 2 Aug 2020)"
    author: human:aurora-harley
  - id: cieden-spacing
    resource: https://cieden.com/book/sub-atomic/spacing/spacing-best-practices
    title: "What are spacing best practices (8pt grid system, internal ≤ external rule, etc.)?"
    author: team:cieden
  - id: m3-spacing-overview
    resource: https://m3.material.io/styles/spacing/overview
    title: "Material Design 3 — Spacing: Overview (padding, gaps, margins)"
    author: team:google-material
---

> **Rule:** The space inside a group must be smaller than (or at most equal to) the space around
> it — `internal ≤ external` — or people will group the wrong things.

| | |
|---|---|
| **Category** | Spacing & grouping |
| **Origin** | Practitioner rule credited to Alla Romasheva ("The rule of internal and external")[^cieden-spacing]; it applies Wertheimer's 1923 Gestalt factor of proximity[^wertheimer-1923] |
| **Key numbers** | No fixed ratio is published; the rule is an inequality: external ≥ internal, "ideally, greater"[^cieden-spacing]. Ratios like 1 : 2 used below are house practice (unverified) |

# What it says

**Internal** spacing is the padding inside a container plus the gaps between its parts. **External**
spacing is the margin or gap between that container and the next one. Material 3 names the same
three parts: padding ("space inside an element"), gap ("space between elements in a grid or
container") and margin ("space outside an element")[^m3-spacing-overview].

The rule: a label must sit closer to its own field than to the next field; a card's padding must be
no bigger than the gap to the next card. If not, the eye pairs items across the boundary.

# Why it works

Wertheimer showed that, other things equal, elements that are closer together are seen as one unit —
the *factor of proximity*[^wertheimer-1923]. NN/g calls proximity "one of the most important grouping
principles", able to "overpower competing visual cues such as similarity of color or
shape"[^nng-proximity]. So spacing is not decoration: it is the cheapest grouping signal you have,
and it works even before people read a word. Breaking the inequality sends a false grouping signal
that outweighs borders and colour.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** payment screen: "Card" and "Cash" buttons, each with a caption | Caption 24 dp below its button; buttons 16 dp apart | Caption 8 dp below its button; buttons 32 dp apart | A customer reads "Contactless, chip" as belonging to Card, not Cash; fewer wrong taps by customers in a hurry or using ADA audio + touch |
| **Mobile app** sign-up form | Label 16 dp above field, fields 12 dp apart | Label 4–8 dp above field, fields 24 dp apart | "Email" no longer looks like the caption of the password box above it |
| **Website** product cards | Card padding 32 px, gap between cards 16 px | Card padding 16 px, gap 24–32 px | Cards read as separate products; price stays with its own title |
| **Settings list** with section headers | Header equidistant (16 dp) from the list above and below | Header 32 dp below the previous section, 8 dp above its own items | Users see where one section ends and the next begins without dividers |
| **Dialog** buttons | "Cancel" and "OK" 48 px apart, 24 px from the body text | Buttons 8 px apart as one group, 24 px from the body | Buttons read as one choice set that answers the dialog, not two stray controls |

# Visual

```
 ❌ internal > external            ✅ internal ≤ external
 Name                              Name
                                   [______________]
 [______________]
 Email                             Email
                                   [______________]
 [______________]
 "Email" floats between two        each label hugs its field;
  fields — which one is it?         the gap between pairs is larger
```

# How to apply

- For every container, check: padding ≤ gap to its siblings ≤ margin to the next section.
- Step up the [spacing scale](/spacing/spacing-scale-tokens.md) as you go out a level, e.g.
  4 → 8 → 16 → 32 (house practice, unverified as a standard ratio).
- Put padding and gaps on the parent container, not margins on children — Material 3's "Do"
  guidance[^m3-spacing-overview] — so the inequality is defined in one place.
- When a border or card already encloses a group ([Common Region](/laws/law-of-common-region.md)),
  still keep the outside gap larger; proximity can override the border[^nng-proximity].
- Test by blurring the screenshot: the blobs you see should be your intended groups.

# Common mistakes

- **Equal spacing everywhere.** 16 everywhere is consistent but groupless; nothing is "closer".
- **Generous card padding, tight card gaps.** Common in dense web grids; content leaks to the
  neighbour.
- **Section headers centred in the gap.** A header must sit nearer the content it labels.
- **Treating `=` as the goal.** Equal is the limit, not the target; leave a clear step.
- **Applying it to touch targets only by eye.** Gaps between tappable groups also serve
  [Touch Target Spacing](/spacing/touch-target-spacing.md); check both.

# Related

- [Law of Proximity](/laws/law-of-proximity.md) — the perception law this rule operationalises.
- [Law of Common Region](/laws/law-of-common-region.md) — borders as a second grouping cue.
- [Whitespace: Macro and Micro](/spacing/whitespace-macro-micro.md) — external vs internal space at page scale.
- [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) — the steps to choose from.
- [8-Point Grid](/spacing/eight-point-grid.md) — the unit the steps are built on.

[^wertheimer-1923]: Wertheimer (1923), Psychologische Forschung 4, 301–350.
[^nng-proximity]: Aurora Harley, NN/g, "Proximity Principle in Visual Design" (2020).
[^cieden-spacing]: Cieden, "Spacing best practices", crediting Alla Romasheva.
[^m3-spacing-overview]: Material Design 3, Spacing — Overview.
