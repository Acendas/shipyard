---
type: UX Law
title: Law of Prägnanz
description: People see an ambiguous or complex image in its simplest, most orderly form, so simple, regular layouts read faster than busy ones.
tags: [perception, gestalt, layout, attention]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:53:06Z }
sources:
  - id: wagemans-2012a
    resource: https://doi.org/10.1037/a0029333
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: I. Perceptual grouping and figure–ground organization. Psychological Bulletin 138(6), 1172–1217"
    author: human:johan-wagemans
  - id: wagemans-2012b
    resource: https://doi.org/10.1037/a0029334
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: II. Conceptual and theoretical foundations. Psychological Bulletin 138(6), 1218–1252"
    author: human:johan-wagemans
  - id: lawsofux-pragnanz
    resource: https://lawsofux.com/law-of-pr%C3%A4gnanz/
    title: "Law of Prägnanz (Laws of UX)"
    author: human:jon-yablonski
---

> **Rule:** Users will see your screen in the simplest way it can be read. Design so that the simplest reading is the right one.

| | |
|---|---|
| **Category** | Perception & grouping (Gestalt umbrella law) |
| **Origin** | Berlin school of Gestalt psychology. Gestalt psychology dates from Wertheimer's 1912 paper on phi motion[^wagemans-2012a]; Koffka gave the classic wording in 1935, as quoted in[^wagemans-2012a] |
| **Key numbers** | None, qualitative principle |

# What it says

Prägnanz (German for "conciseness" or "pithiness") is also called the **simplicity** or **minimum
principle**. Perception settles on the simplest organization the input allows[^wagemans-2012b].
Koffka put it as "psychological organization will always be as 'good' as the prevailing conditions
allow" (1935, p. 110, quoted in[^wagemans-2012a]). It was meant as the one law that covers the others
(proximity, similarity, closure …)[^wagemans-2012a]. UX guides restate it as: people interpret
ambiguous or complex images in the simplest form possible[^lawsofux-pragnanz].

# Why it works

**Contested, and still vague.** Even the Gestaltists left "good" undefined. Their wording was
"intentionally vague"[^wagemans-2012a], and early Gestalt psychology could not define or measure
Prägnanz precisely[^wagemans-2012b]. A rival account, the **likelihood principle** (from von
Helmholtz), says we see the most *probable* real-world cause of an image, not the simplest one.
Example: is a Necker-cube drawing seen as a cube because a cube is simplest, or because it is the most
likely source[^wagemans-2012b]? Modern work tries to reconcile the two with self-organizing
dynamics, neural efficiency, Bayesian optimality and structural information theory. No single
synthesis has won[^wagemans-2012b].

For design the practical point holds either way: a layout with one obvious, regular reading is
parsed faster and misread less than one with several competing readings. Laws of UX adds that this
avoids "cognitive overload"[^lawsofux-pragnanz]. No study measuring that effect for UI was found
(unverified).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** home screen | 9 differently sized tiles, 3 accent colors, a promo banner and a map | One clear grid: 2 large primary actions ("Buy item", "Reload card") and a short row of secondary ones | A customer reads the screen as "two choices" from ~5 ft and taps in seconds. |
| **Kiosk** ADA audio mode | The audio reads every on-screen element, decorations included, in visual order | Audio gives the same simple structure: "2 options. 1, Buy item. 2, Reload card." | A blind customer builds the same simple mental map a sighted customer gets from the grid. |
| **Mobile app** icon set | Icons with detailed gradients and fine lines | Simple, geometric glyphs on a shared keyline grid | Users recognize icons at small sizes. See [Icon Keyline Shapes](/shape/icon-keyline-shapes.md). |
| **Website** hero section | Overlapping images, angled text and three CTAs | One headline, one image, one primary CTA | Visitors know what the page is and what to do next. |
| **Data chart** | 3-D pie chart with 12 slices | Sorted horizontal bar chart | Readers compare values without decoding perspective. |

# Visual

```
BAD: many competing readings           GOOD: one obvious reading

 [Buy] (Map)  <Promo!!>                +-----------+ +-----------+
   [Reload]  {Help} [Lang]             | Buy       | | Reload    |
 (Info)   [Card]   ~~banner~~          | item      | | card      |
                                       +-----------+ +-----------+
                                        [Help]  [Language]  [Info]
```

# How to apply

- Use a regular grid and a few repeated shapes. See [8-Point Grid](/spacing/eight-point-grid.md).
- Make sure grouping cues agree with each other: spacing, regions and styles should all imply the same
  groups ([Law of Proximity](/laws/law-of-proximity.md), [Law of Common Region](/laws/law-of-common-region.md),
  [Law of Similarity](/laws/law-of-similarity.md)).
- Test the "squint view": blur the screen and check that the intended groups and the primary action
  still stand out.
- On a kiosk, put one primary task per screen and push rare tasks into a secondary row.
- Give audio and keypad ADA users the same simple structure in announcement order, not a flat list of
  every element.

# Common mistakes

- **Simplifying away needed information.** Simplest *reading*, not fewest elements. See
  [Tesler's Law](/laws/teslers-law.md).
- **Treating Prägnanz as a precise, testable rule.** It is a broad tendency with an open theoretical
  debate[^wagemans-2012b].
- **Repeating the railroad-light origin story as fact.** Laws of UX tells a 1910 railway-crossing
  anecdote[^lawsofux-pragnanz]. No primary source for it was found (unverified). The cited start of
  Gestalt psychology is the 1912 phi-motion paper[^wagemans-2012a].
- **Visual simplicity that hides state.** A minimal screen still needs clear feedback.

# Related

- [Law of Closure](/laws/law-of-closure.md): completing shapes toward the simplest whole.
- [Law of Figure–Ground](/laws/law-of-figure-ground.md): the simplest split into object and background.
- [Occam's Razor](/laws/occams-razor.md): the design-side parallel of preferring the simpler option.
- [Cognitive Load](/laws/cognitive-load.md): why simpler readings matter.
- [Aesthetic-Usability Effect](/laws/aesthetic-usability-effect.md): orderly layouts also look better.

[^wagemans-2012a]: Wagemans et al. (2012), Psychological Bulletin 138(6), 1172–1217. 1912 phi paper; Koffka (1935, p. 110) quote; Prägnanz as umbrella law, "intentionally vague".
[^wagemans-2012b]: Wagemans et al. (2012), Psychological Bulletin 138(6), 1218–1252. Simplicity vs likelihood; four lines of theoretical progress.
[^lawsofux-pragnanz]: Yablonski, Laws of UX. The UX-practice definition and the 1910 anecdote.
