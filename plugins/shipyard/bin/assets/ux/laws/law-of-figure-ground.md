---
type: UX Law
title: Law of Figure–Ground
description: People split a scene into a shaped object in front (figure) and a shapeless background behind it (ground); design must make the intended figure win.
tags: [perception, gestalt, attention, accessibility, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:39Z }
sources:
  - id: wagemans-2012
    resource: https://doi.org/10.1037/a0029333
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: I. Perceptual grouping and figure–ground organization. Psychological Bulletin 138(6), 1172–1217"
    author: human:johan-wagemans
  - id: vecera-2002
    resource: https://doi.org/10.1037/0096-3445.131.2.194
    title: "Vecera, Vogel & Woodman (2002) Lower region: A new cue for figure–ground assignment. J. Exp. Psych.: General 131(2), 194–205"
    author: human:shaun-vecera
  - id: wcag-1-4-11
    resource: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
    title: "Understanding SC 1.4.11 Non-text Contrast (WCAG 2.2)"
    author: team:w3c-wai
---

> **Rule:** The eye picks one region as the "thing" and treats the rest as background — make sure the thing it picks is the one you want the user to act on.

| | |
|---|---|
| **Category** | Perception (Gestalt) |
| **Origin** | Edgar Rubin, 1915 (the Rubin vase)[^wagemans-2012] |
| **Key numbers** | No single threshold. For UI, the figure needs contrast against its ground: ≥ 3:1 for UI components and graphics, ≥ 4.5:1 for normal text (WCAG AA)[^wcag-1-4-11]. |

# What it says

When two regions share a border, we see one as the **figure** (shaped, object-like, in front) and the
other as the **ground** (shapeless, continuing behind)[^wagemans-2012]. The border "belongs" to the
figure. In ambiguous images like the Rubin vase, the two readings flip but are never seen at once.

# Why it works

The visual system assigns figure status using cues. Classic cues: a region is more likely figure if it
is **smaller**, **convex**, **symmetric**, or **surrounded**[^wagemans-2012]. Newer cues include the
**lower region** (areas below a horizon read as figure)[^vecera-2002], top–bottom polarity, and
familiarity, i.e. past experience[^wagemans-2012]. Contrast lets the edge be seen at all; without it,
none of the cues can work[^wcag-1-4-11].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** – item buttons outdoors in afternoon glare | Light-grey buttons on a white screen; glare erases the edges, buttons read as background | Solid dark-blue buttons with a 3:1+ edge against the screen[^wcag-1-4-11]; white page behind | Customer sees 4 tappable "things" at a glance, not a blank page |
| **Kiosk** – "Insert cash" modal over the item list | Modal same colour as the list, no scrim | Dimmed scrim behind; modal is smaller, surrounded, centred | The modal pops forward; customer knows the list is paused |
| **Mobile app** – bottom sheet | Sheet and page both white, no shadow or handle | Sheet sits lower with a raised surface and grab handle; page behind dims | User knows the sheet is the active layer and can drag it down |
| **Website** – white logo on a busy hero photo | Logo dissolves into bright sky in the photo | Logo on a solid band, or photo darkened behind text | Brand and headline are readable on every image |
| **Car UI** – night mode | Bright map ground overpowers small alert icons | Dark map ground, alerts in a saturated colour with a halo | Driver spots the warning in a glance |

# Visual

```
❌ Weak figure (same tone)            ✅ Clear figure (contrast + surround)
+--------------------------+         +--------------------------+
|  ......................  |         |  ######################  |
|  . Latte  . . Scone   .  |         |  ##[ Latte ]##[ Scone ]#  |  ← ground dimmed
|  ......................  |         |  ######################  |
+--------------------------+         +--------------------------+
 buttons blend into page              buttons are the "things"
```

# How to apply

- Decide what the single figure on each screen is (on a kiosk, usually the next action).
- Give that figure a clear edge: ≥ 3:1 contrast against its neighbour for controls, ≥ 4.5:1 for normal text[^wcag-1-4-11].
- Use figure cues together: smaller, enclosed, convex shapes on a large, plain ground[^wagemans-2012].
- For overlays, dim the ground with a scrim so the overlay is clearly in front.
- Test outdoors-like conditions on a kiosk: high ambient light lowers effective contrast.
- Keep backgrounds plain behind text; busy photos compete for figure status.

# Common mistakes

- Relying on colour hue alone. Two different hues with similar lightness can fail contrast and blend.
- Low-contrast "ghost" buttons as the primary action.
- Large, bold background shapes that read as figure and pull attention away from controls.
- Assuming one cue is enough. The cues compete; a big, high-contrast background panel can beat a small, low-contrast button[^wagemans-2012].

# Related

- [Law of Common Region](/laws/law-of-common-region.md) — an enclosing region turns its contents into one figure.
- [Law of Prägnanz](/laws/law-of-pragnanz.md) — we read the simplest figure–ground split.
- [Von Restorff Effect](/laws/von-restorff-effect.md) — a figure that differs is remembered.
- [Selective Attention](/laws/selective-attention.md) — the figure is what gets attention.
- [Norman's Design Principles](/heuristics/norman-design-principles.md) — signifiers only work if they stand out as figure.

[^wagemans-2012]: Wagemans et al. (2012), Psychological Bulletin 138(6), 1172–1217 (figure–ground section; reviews Rubin 1915).
[^vecera-2002]: Vecera, Vogel & Woodman (2002), Journal of Experimental Psychology: General 131(2), 194–205.
[^wcag-1-4-11]: W3C, Understanding WCAG 2.2 SC 1.4.11 Non-text Contrast (AA; compares SC 1.4.3 text thresholds).
