---
type: UX Law
title: Law of Uniform Connectedness
description: Elements that are visually joined (by a line, a shared shape or a continuous fill) are seen as more related than unjoined ones.
tags: [perception, gestalt, layout, accessibility]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:53:06Z }
sources:
  - id: palmer-rock-1994
    resource: https://doi.org/10.3758/BF03200760
    title: "Palmer & Rock (1994) Rethinking perceptual organization: The role of uniform connectedness. Psychonomic Bulletin & Review 1(1), 29–55"
    author: human:stephen-palmer
  - id: wagemans-2012a
    resource: https://doi.org/10.1037/a0029333
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: I. Perceptual grouping and figure–ground organization. Psychological Bulletin 138(6), 1172–1217"
    author: human:johan-wagemans
  - id: lawsofux-uc
    resource: https://lawsofux.com/law-of-uniform-connectedness/
    title: "Law of Uniform Connectedness (Laws of UX)"
    author: human:jon-yablonski
  - id: wcag-1-3-1
    resource: https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html
    title: "Understanding WCAG 2.2 SC 1.3.1: Info and Relationships"
    author: org:w3c
---

> **Rule:** If two things are physically joined on screen (a line, a bar, one continuous shape), people treat them as one unit.

| | |
|---|---|
| **Category** | Perception & grouping (Gestalt, post-Wertheimer) |
| **Origin** | Stephen Palmer & Irvin Rock, 1994[^palmer-rock-1994] |
| **Key numbers** | None, qualitative principle |

# What it says

UX guides state it as: elements that are visually connected look more related than elements with no
connection. Lines, arrows, frames, colors or shapes can make the connection[^lawsofux-uc].

**Two meanings share one name.** In the research, the UX-guide version is called **element
connectedness**: distinct elements that share a border or a joining line group together. Its basis is
the topological property of being connected[^wagemans-2012a]. Palmer & Rock's own **uniform
connectedness (UC)** is narrower. It says closed regions of uniform lightness, color or texture are
seen first as single units, *before* any grouping happens[^palmer-rock-1994]. This page uses the UX
meaning and notes the research meaning where it matters.

# Why it works

Connected things in the world usually move as one object. Push a paintbrush handle and the bristles
come too[^wagemans-2012a]. Palmer & Rock showed connectedness effects hold even when opposed by
proximity and similarity[^palmer-rock-1994]. In a timed task (Palmer & Beck 2007), connected element
pairs gave reliably faster responses than unconnected ones[^wagemans-2012a].

**Contested.** Palmer & Rock claimed UC regions are the "entry-level" units of vision. That claim has
not been uniformly accepted. Peterson (1994) argued UC is only one of many factors that divide up the
visual field[^wagemans-2012a].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** purchase progress: Item → Quantity → Pay → Receipt | Four separate step labels floating in the header | Step dots joined by one line, filled up to the current step | A customer sees one path with a position on it and knows Pay comes next. |
| **Kiosk** hardware cue: "Insert card here" on screen, card slot below the screen | On-screen text with no link to the physical slot | A bar or arrow running from the message to the screen edge right above the slot, with a lit slot bezel | The customer finds the slot without searching the cabinet face. |
| **Mobile app** segmented control: Day / Week / Month | Three loose buttons with gaps | One continuous pill track with the three segments inside | Users read it as one choice with three exclusive options. |
| **Website** pricing table | "Most popular" badge floating above the column | Badge joined to the plan column as one continuous shape | Visitors know which plan the badge describes. |
| **Dashboard** line chart with 3 series | Markers only, no lines | Each series' points joined by a line | Viewers follow one series over time instead of matching dots by color. |

# Visual

```
BAD: loose steps                     GOOD: connected steps

 Item   Qty   Pay   Receipt          (*)----(*)----( )----( )
                                     Item   Qty    Pay    Receipt
```

# How to apply

- Use a joining line or a shared shape for items that form one control or one sequence (steppers,
  progress, segmented buttons)[^lawsofux-uc].
- Use arrows or leader lines to tie a label or callout to what it describes.
- Remove connections that join things that are *not* related. A full-width divider running through
  two unrelated columns links them by accident.
- Connection can beat spacing[^palmer-rock-1994], so check that a line does not join across groups
  you separated with whitespace ([Law of Proximity](/laws/law-of-proximity.md)).
- **Connections are visual only.** For audio and keypad ADA users on a kiosk, expose the sequence or
  group in structure, labels and focus order ("Step 2 of 4, Quantity"). Relationships shown visually
  must be programmatically determinable under WCAG 1.3.1[^wcag-1-3-1].

# Common mistakes

- **Mixing up the two meanings** when citing the literature. Lines joining cards are element
  connectedness, not Palmer & Rock's UC regions[^wagemans-2012a].
- **Decorative connectors** (swooshes, background lines) that imply relationships that do not exist.
- **Line-only cues** that disappear in kiosk glare. Pair them with numbering or text.
- **Overstating strength.** Whether connectedness is the most basic grouping process is still
  debated[^wagemans-2012a].

# Related

- [Law of Common Region](/laws/law-of-common-region.md): enclosing instead of joining.
- [Law of Proximity](/laws/law-of-proximity.md): connection can override spacing.
- [Law of Continuity](/laws/law-of-continuity.md): the eye follows smooth lines, which helps connectors read as paths.
- [Goal-Gradient Effect](/laws/goal-gradient-effect.md): connected progress bars show distance to the goal.
- [Law of Prägnanz](/laws/law-of-pragnanz.md): the umbrella simplicity idea.

[^palmer-rock-1994]: Palmer & Rock (1994), Psychonomic Bulletin & Review 1(1), 29–55. Abstract: UC defined; effects hold against proximity and similarity.
[^wagemans-2012a]: Wagemans et al. (2012), Psychological Bulletin 138(6), §3.2.4 Element connectedness and §3.2.5 Uniform connectedness (incl. Palmer & Beck 2007; Peterson 1994).
[^lawsofux-uc]: Yablonski, Laws of UX. The UX-practice definition and takeaways.
[^wcag-1-3-1]: W3C, Understanding SC 1.3.1 (Level A).
