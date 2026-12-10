---
type: UX Law
title: Law of Common Region
description: Items inside the same bounded area, such as a card, panel or shaded band, are seen as one group.
tags: [perception, gestalt, layout, accessibility]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:53:06Z }
sources:
  - id: palmer-1992
    resource: https://doi.org/10.1016/0010-0285(92)90014-S
    title: "Palmer (1992) Common region: A new principle of perceptual grouping. Cognitive Psychology 24(3), 436–447"
    author: human:stephen-palmer
  - id: wagemans-2012a
    resource: https://doi.org/10.1037/a0029333
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: I. Perceptual grouping and figure–ground organization. Psychological Bulletin 138(6), 1172–1217"
    author: human:johan-wagemans
  - id: nng-common-region
    resource: https://www.nngroup.com/articles/common-region/
    title: "The Principle of Common Region: Containers Create Groupings (Nielsen Norman Group, 2020)"
    author: human:aurora-harley
  - id: wcag-1-3-1
    resource: https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html
    title: "Understanding WCAG 2.2 SC 1.3.1: Info and Relationships"
    author: org:w3c
---

> **Rule:** Draw a box (border or background) around things that belong together. People read the box as "one group".

| | |
|---|---|
| **Category** | Perception & grouping (Gestalt) |
| **Origin** | Stephen Palmer, 1992[^palmer-1992]. Added to the classic Gestalt set, not one of Wertheimer's originals |
| **Key numbers** | None, qualitative principle |

# What it says

Elements that lie inside the same bounded area are grouped together[^palmer-1992]. The boundary can
be a border, an outline or a shared background fill[^nng-common-region]. Palmer showed this factor can
beat other strong grouping factors such as proximity and similarity. He also argued it cannot be
reduced to proximity or closure, so it counts as a new principle[^palmer-1992].

# Why it works

All items inside a region share the property of being "contained by" a surrounding contour. This makes
common region a kind of similarity of containment[^wagemans-2012a]. It also matches the real world: things
inside one bounded area are usually parts of one object, like the features of a face[^wagemans-2012a].
Palmer found the grouping depends on perceived depth. When regions are nested, the smallest enclosing
region wins, and regions can nest in a hierarchy[^palmer-1992].

**Strength vs other cues.** Nielsen Norman Group calls a clear boundary a strong cue that "can overpower
other grouping principles such as proximity or similarity"[^nng-common-region]. Treat this as usually
true, not a fixed ranking. How strong the boundary is, and how big the gaps are, both still matter.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** order summary before payment: "2 × Latte, 1 × Scone, Total $6.50" next to the item picker | Summary lines float in the same white space as the item buttons | Summary sits in its own card (outline plus a solid border), apart from the picker | A customer standing ~5 ft away sees at a glance what they are buying vs what they can still add. |
| **Kiosk** outdoors in sun glare | Groups shown only by a light grey tinted background that washes out in glare | Groups shown by a solid border **and** a heading ("Your items"), plus spacing | The grouping still works when the screen is washed out. A border and text hold up better than a pale tint. |
| **Mobile app** recipe feed | Image, title, rating and byline spread out with big, uneven gaps, so ratings look like they belong to the next recipe | Each recipe in a card | Nielsen Norman Group reports the Food Network app moved to cards to fix this[^nng-common-region]. |
| **Website** settings page | Every section in a full-width coloured band | Light cards only where groups mix control types; plain spacing elsewhere | Fewer "false floors". Full-width bands can make users think the page has ended and stop scrolling[^nng-common-region]. |
| **Print dialog** (desktop) | Printer, pages and copies controls in one flat list | Bordered group boxes: "Printer", "Page range", "Copies" | The user finds "Copies" without scanning every control[^nng-common-region]. |

# Visual

```
BAD: proximity alone, ambiguous          GOOD: a region settles it

 o  o     o  o     o  o                  [ o  o ]  [ o  o ]  [ o  o ]
                                          
Item A  [+]   Item B  [+]                +-------------+  +-------------+
                                         | Item A  [+] |  | Item B  [+] |
                                         +-------------+  +-------------+
```

# How to apply

- Try whitespace first. Add a container only when spacing alone does not make the group clear, or
  when one group holds mixed element types[^nng-common-region].
- Use cards for repeated items that each hold several parts (image, title, price, action).
- Nest at most one or two levels. Inner regions win over outer ones[^palmer-1992], so deep nesting
  breaks the screen into fragments.
- On a kiosk, back up every region with a border or heading, not a tint alone, so it survives glare and
  low-contrast viewing.
- **Make the region exist in code too.** A visual box means nothing to an audio or keypad ADA user.
  WCAG 1.3.1 lists "a different background color … to indicate that several items are related" as
  information that must be programmatically determinable. `fieldset`/`legend` (technique H71) is one
  sufficient technique[^wcag-1-3-1]. On a kiosk, announce the group heading when focus enters it.
- When rounding a card's corners, see [Nested Corner Radius](/shape/nested-corner-radius.md).

# Common mistakes

- **Box everything.** Too many containers add visual clutter and slow processing[^nng-common-region].
- **Full-width bands** that create false floors on long pages[^nng-common-region].
- **A region that cuts across a real group**, like a card holding an item's price but not its stepper.
- **Region as the only cue.** Pale fills fail in glare and say nothing to screen readers.

# Related

- [Law of Proximity](/laws/law-of-proximity.md): try spacing first; a region overrides it when you need certainty.
- [Law of Similarity](/laws/law-of-similarity.md): Wagemans frames common region as similarity of containment.
- [Law of Uniform Connectedness](/laws/law-of-uniform-connectedness.md): connecting lines are the other explicit grouping tool.
- [Law of Figure–Ground](/laws/law-of-figure-ground.md): a card is a figure on the page background.
- [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md): how content sits inside the region.
- [Information Density](/spacing/information-density.md): containers cost space.

[^palmer-1992]: Palmer (1992), Cognitive Psychology 24(3), 436–447. Abstract: overcomes proximity and similarity; depends on perceived depth; smallest region dominates; hierarchical.
[^wagemans-2012a]: Wagemans et al. (2012), Psychological Bulletin 138(6), §3.2.3 Common region.
[^nng-common-region]: Harley (2020), Nielsen Norman Group. Overpowering claim, Food Network cards, print dialog, false floors.
[^wcag-1-3-1]: W3C, Understanding SC 1.3.1 (Level A), intent section and technique H71.
