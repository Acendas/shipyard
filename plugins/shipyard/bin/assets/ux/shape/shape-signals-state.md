---
type: Shape Rule
title: Shape Signals State and Meaning
description: A change of shape can show press, selection or progress, but shape must never be the only cue — pair it with color, contrast, icon or text, as WCAG asks for color.
tags: [shape, corners, accessibility, platform-material, expectations]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:46Z }
sources:
  - id: m3-shape-overview
    resource: https://m3.material.io/styles/shape/overview-principles
    title: "Material Design 3 — Shape: Overview & principles (M3 Expressive, May 2025)"
    author: team:google-material-design
  - id: m3-button-specs
    resource: https://m3.material.io/components/buttons/specs
    title: "Material Design 3 — Buttons: Specs (shape morph, corner sizes)"
    author: team:google-material-design
  - id: wcag-use-of-color
    resource: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
    title: "W3C — Understanding WCAG 2.2 SC 1.4.1 Use of Color"
    author: team:w3c-wai
  - id: wcag-sensory
    resource: https://www.w3.org/WAI/WCAG22/Understanding/sensory-characteristics.html
    title: "W3C — Understanding WCAG 2.2 SC 1.3.3 Sensory Characteristics"
    author: team:w3c-wai
  - id: wcag-non-text-contrast
    resource: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
    title: "W3C — Understanding WCAG 2.2 SC 1.4.11 Non-text Contrast"
    author: team:w3c-wai
---

> **Rule:** let shape *reinforce* a state change; never let it be the only thing that changes.

| | |
|---|---|
| **Category** | Perception and meaning |
| **Origin** | Material 3 Expressive shape morphing, May 2025[^m3-shape-overview]; WCAG 1.4.1 and 1.3.3 as the accessibility guard[^wcag-use-of-color][^wcag-sensory] |
| **Key numbers (Android, dp)** | M3 buttons, pressed corner radius: XS 8, S 8, M 12, L 16, XL 16 dp; square resting radius XS 12, S 12, M 16, L 28, XL 28 dp; round buttons are full radius.[^m3-button-specs] |
| **Accessibility numbers** | State indicators (e.g. a checkmark, a selected marker) need at least **3:1** contrast with adjacent colors (SC 1.4.11, Level AA).[^wcag-non-text-contrast] |

# What it says

M3 Expressive uses **shape morphing** — animating one shape into another — to show interaction
states ("like when a button is selected"), actions in progress and changes in the environment.[^m3-shape-overview]
Concretely, buttons can morph to become more square when pressed, and toggle buttons change their
resting shape from round (unselected) to square (selected); if the unselected shape is square, the
selected one is round.[^m3-button-specs]

WCAG has no criterion named "use of shape", but two criteria cover it:

| WCAG | Says | Applied to shape |
|---|---|---|
| **1.4.1 Use of Color** (A) | Color is not the only visual means of conveying information or distinguishing an element[^wcag-use-of-color] | Shape is a good *second* cue next to color |
| **1.3.3 Sensory Characteristics** (A) | Instructions do not rely solely on shape, color, size, location, orientation or sound[^wcag-sensory] | "Tap the round button" alone fails |
| **1.4.11 Non-text Contrast** (AA) | Visual information needed to identify a state has ≥ 3:1 contrast[^wcag-non-text-contrast] | A shape change that carries state must be visible enough |

# Why it works

Motion and silhouette changes are noticed quickly, so a morph confirms "the kiosk felt my tap".
But a radius change from 28 dp to 16 dp is subtle, invisible to screen-reader users and easy to miss
with low vision or in glare. Hence the WCAG analogue: shape, like color, must be backed by another
cue.[^wcag-use-of-color][^wcag-sensory] M3 itself says shape is "versatile, not semantic" — don't
assign a fixed meaning to one shape.[^m3-shape-overview]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** size toggle (Android, dp) | "Large" vs "Small" selected state shown only by round → square morph | Morph **plus** filled color, a ✓ icon at ≥ 3:1 contrast,[^wcag-non-text-contrast] and the state spoken by ADA audio | Customer in glare, a low-vision customer and a headphone user all know which is selected |
| **Mobile app** button (Android, dp) | Pressed state is only 28 → 16 dp radius on an L button | 28 → 16 dp morph[^m3-button-specs] plus state layer and haptic | Tap feels confirmed even if the morph is missed |
| **Website** filter chips | Help text: "Active filters are the rounded ones" | "Active filters show a ✓ and are highlighted" | Passes 1.3.3; works for everyone[^wcag-sensory] |
| **Loading** | Static spinner shape only | Morphing loading indicator plus "Printing receipt…" text[^m3-shape-overview] | Progress is clear without decoding a shape |

# Visual

```
unselected        pressed          selected
╭──────────╮     ┌──────────┐     ┏━━━━━━━━━━┓
│  Small   │ →   │  Small   │ →   ┃ ✓ Small  ┃   shape + fill + icon + label
╰──────────╯     └──────────┘     ┗━━━━━━━━━━┛
round (full)     more square      square, filled, ✓ (≥3:1)
```

# How to apply

- Use shape change as feedback for press and selection, following platform specs.[^m3-button-specs]
- Always add a second cue: fill/color, icon, label text, and the programmatic state for assistive tech.
- Check the state indicator against 3:1 contrast with its neighbours.[^wcag-non-text-contrast]
- Never write instructions that point only to a shape.[^wcag-sensory]
- Respect reduced-motion settings; the end state must still differ without the animation.
- Keep pressed and selected shapes the same across buttons of a type — M3 gives round and square buttons the same pressed shape.[^m3-button-specs]

# Common mistakes

- **Shape-only state.** Fails users who can't see or notice it.
- **Subtle morphs on large touch screens.** The M3 XL press morph is 28 → 16 dp on a 136 dp button[^m3-button-specs] — easy to miss from ~5 ft in glare.
- **Giving one shape a fixed meaning.** M3 advises against making shapes literal.[^m3-shape-overview]
- **Forgetting focus.** Keyboard and D-pad users need a focus indicator too — see [Focus Indicator Shape](/shape/focus-indicator-shape.md).

# Related

- [Focus Indicator Shape (WCAG 2.4.11/2.4.13)](/shape/focus-indicator-shape.md) — the focus state's own shape rules.
- [Shape Personality: Sharp vs Round](/shape/shape-personality-and-context.md) — what each shape tends to say.
- [Material 3 Shape Scale](/shape/material-3-shape-scale.md) — the tokens morphs move between.
- [Norman's Design Principles](/heuristics/norman-design-principles.md) — feedback and signifiers.
- [Doherty Threshold](/laws/doherty-threshold.md) — feedback must be fast to feel connected.

[^m3-shape-overview]: Material Design 3, "Shape — Overview & principles", m3.material.io.
[^m3-button-specs]: Material Design 3, "Buttons — Specs", shape morph and corner sizes, m3.material.io.
[^wcag-use-of-color]: W3C, Understanding SC 1.4.1 Use of Color (Level A).
[^wcag-sensory]: W3C, Understanding SC 1.3.3 Sensory Characteristics (Level A).
[^wcag-non-text-contrast]: W3C, Understanding SC 1.4.11 Non-text Contrast (Level AA).
