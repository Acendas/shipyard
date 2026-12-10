---
type: UX Law
title: Law of Closure
description: People see incomplete shapes as complete wholes, filling in the missing parts themselves.
tags: [perception, gestalt, layout, expectations]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:36:46Z }
sources:
  - id: wertheimer-1923
    resource: https://psychclassics.yorku.ca/Wertheimer/Forms/forms.htm
    title: "Wertheimer (1923) Laws of organization in perceptual forms (Untersuchungen zur Lehre von der Gestalt II), Psychologische Forschung 4; English translation, Classics in the History of Psychology"
    author: human:max-wertheimer
  - id: kanizsa-1976
    resource: https://pubmed.ncbi.nlm.nih.gov/1257734/
    title: "Kanizsa (1976) Subjective contours. Scientific American 234:48–52"
    author: human:gaetano-kanizsa
  - id: wagemans-2012
    resource: https://doi.org/10.1037/a0029333
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: I. Perceptual grouping and figure–ground organization. Psychological Bulletin 138(6):1172–1217"
    author: human:johan-wagemans
  - id: nngroup-closure
    resource: https://www.nngroup.com/articles/principle-closure/
    title: "Kendrick (2021) Principle of Closure in Visual Design. Nielsen Norman Group"
    author: human:alita-kendrick
---

> **Rule:** show enough of a shape and people complete it — use that to signal "there's more", but give them enough to infer what.

| | |
|---|---|
| **Category** | Perception and grouping (Gestalt) |
| **Origin** | Max Wertheimer, 1923 ("factor of closure")[^wertheimer-1923]; illusory contours popularised by Gaetano Kanizsa, 1976[^kanizsa-1976] |
| **Key numbers** | No formula; closure is a qualitative grouping factor[^wagemans-2012]. One field example: a third button cut off by about 40% read as "more options"; a much thinner sliver was missed[^nngroup-closure]. How much must show in general: (unverified). |

# What it says

When parts form a closed, self-contained unit, people see that unit rather than the loose parts.[^wertheimer-1923]
When a shape has gaps, people "fill in blanks to perceive a complete object" if what's shown partially
matches something they know.[^nngroup-closure] The Kanizsa triangle shows this at its strongest:
three notched circles create a bright triangle with edges that are not drawn at all.[^kanizsa-1976]

Closure is one of several grouping factors. Wertheimer noted it does not always win — sometimes a
smooth "good curve" ([continuity](/laws/law-of-continuity.md)) groups things differently.[^wertheimer-1923]

# Why it works

The visual system tries to explain the image with the simplest set of whole objects, so it treats a
gap as something hidden or occluded rather than missing.[^wagemans-2012] This is fast and automatic,
which is why a partial card at a screen edge reads as "more to the side" before anyone thinks about it.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item list on a tall screen | Last row of item buttons ends exactly at the screen's bottom edge, so the list looks finished; 3 more items are below | Last visible button cut off clearly (a good part of it shown) plus a "More items ↓" label | Customers see there is more and scroll instead of assuming their item doesn't exist |
| **Mobile app** carousel | Three cards fill the width perfectly; nothing hints at a fourth | Fourth card peeks in from the right edge[^nngroup-closure] | Users swipe, discovering more items |
| **Website** long page | Full-width banner ends right at the fold — "illusion of completeness"[^nngroup-closure] | Next section's heading visible above the fold | Users keep scrolling |
| **Icon set** | Icon so reduced (2 strokes) that it matches nothing familiar | Minimal icon whose gaps still suggest a known shape, plus a text label[^nngroup-closure] | Users recognise the icon instead of guessing |
| **Progress ring** | Ring with no track; partial arc reads as decoration | Full faint track with a bold arc over it | The missing part reads as "work left to do" |

# Visual

```
❌ Looks complete — nothing below?     ✅ Cut-off item signals more
┌────────────────────────────┐        ┌────────────────────────────┐
│ [ Single item      $2.75 ] │        │ [ Single item      $2.75 ] │
│ [ Meal box         $7.50 ] │        │ [ Meal box         $7.50 ] │
│ [ Meal deal       $30.00 ] │        │ [ Meal deal       $30.00 ] │
└────────────────────────────┘        │ [ Party pack    ─ ─ ─ ─ ─  │ ← partial
   (3 more items hidden below)        └──── More items ↓ ──────────┘
```

# How to apply

- Use a partly visible item at a scroll edge to signal more content; show enough to recognise it.[^nngroup-closure]
- Check folds and screen edges for accidental "finished" lines — a hard edge right under a block says "end".
- Pair closure cues with an explicit label or arrow on public screens (kiosk), where not everyone recognises the cue.
- Use closure for minimal icons and logos only after testing recognition; add a text label.[^nngroup-closure]
- In charts and progress indicators, draw the full track so the gap has meaning.

# Common mistakes

- **Too small a sliver.** A thin edge is missed as noise; it needs enough shape to read as an item.[^nngroup-closure]
- **Relying on closure alone for ADA users.** Screen-reader and audio users get no visual cue; announce "3 more items".
- **Over-abstracted icons** that rely on closure but match nothing familiar.
- **Cutting off text mid-word** in a way that hides the meaning instead of hinting at more.

# Related

- [Law of Continuity](/laws/law-of-continuity.md) — the competing factor: the eye follows smooth paths.
- [Law of Prägnanz](/laws/law-of-pragnanz.md) — the umbrella idea: we see the simplest whole.
- [Law of Figure–Ground](/laws/law-of-figure-ground.md) — closed shapes tend to read as figure.
- [Law of Common Region](/laws/law-of-common-region.md) — a drawn boundary is closure made explicit.
- [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md) — how clipped edges read.

[^wertheimer-1923]: Wertheimer (1923), Psychologische Forschung 4; English translation in Classics in the History of Psychology.
[^kanizsa-1976]: Kanizsa (1976), Scientific American 234:48–52.
[^wagemans-2012]: Wagemans et al. (2012), Psychological Bulletin 138(6):1172–1217.
[^nngroup-closure]: Kendrick, Nielsen Norman Group (2021), "Principle of Closure in Visual Design".
