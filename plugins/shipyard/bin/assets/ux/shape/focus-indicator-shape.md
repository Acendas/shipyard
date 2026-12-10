---
type: Shape Rule
title: Focus Indicator Shape (WCAG 2.4.11/2.4.13)
description: A focus ring should trace the component's own shape, sit outside it with outer radius = component radius + offset, stay visible, and change contrast by at least 3:1.
tags: [shape, corners, accessibility, self-service, platform-material]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:21Z }
sources:
  - id: wcag-2413
    resource: https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
    title: "Understanding SC 2.4.13 Focus Appearance (Level AAA), WCAG 2.2"
    author: team:w3c-wai
  - id: wcag-2411
    resource: https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
    title: "Understanding SC 2.4.11 Focus Not Obscured (Minimum) (Level AA), WCAG 2.2"
    author: team:w3c-wai
  - id: wcag-1411
    resource: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
    title: "Understanding SC 1.4.11 Non-text Contrast (Level AA), WCAG 2.2"
    author: team:w3c-wai
  - id: wcag2ict
    resource: https://www.w3.org/TR/wcag2ict-22/
    title: "Guidance on Applying WCAG 2.2 to Non-Web Information and Communications Technologies (WCAG2ICT)"
    author: team:w3c-wai
  - id: mwc-focus-ring
    resource: https://github.com/material-components/material-web/blob/main/focus/internal/_focus-ring.scss
    title: "Material Web (M3) focus ring styles and tokens (_focus-ring.scss, tokens/_md-comp-focus-ring.scss)"
    author: team:google-material
---

> **Rule:** draw the focus ring in the component's own shape, outside it, with
> **ring radius = component radius + offset**, never hidden, and with a clear 3:1 change.

| | |
|---|---|
| **Category** | Shape × accessibility |
| **Origin** | WCAG 2.2 SC 2.4.11 (AA) and SC 2.4.13 (AAA)[^wcag-2411][^wcag-2413]; ring geometry from Material Web's focus ring[^mwc-focus-ring] |
| **Key numbers** | **2.4.13 (AAA):** indicator area ≥ area of a **2 CSS px** thick perimeter of the unfocused component, and **≥ 3:1** contrast between the same pixels focused vs unfocused.[^wcag-2413] **2.4.11 (AA):** the focused component is "not entirely hidden" by author content.[^wcag-2411] **1.4.11 (AA):** UI component visuals need **3:1** against adjacent colours.[^wcag-1411] Rounded perimeter area: `4h + 4w − (16 − 4π)r`.[^wcag-2413] Material Web ring: **3 px** wide, **2 px** outward offset, radius = shape + offset.[^mwc-focus-ring] |

# What it says

When a D-pad, keypad or keyboard moves **focus** (the "you are here" marker for non-touch input)
to a control, the marker must be visible and big enough. WCAG 2.4.11 (AA) only forbids the
focused control being *entirely* covered — by a sticky footer, header or non-modal dialog; partial
cover passes at AA.[^wcag-2411] WCAG 2.4.13 (AAA) sets size and contrast: the indicator's area must
be at least a 2 CSS px perimeter of the control and its pixels must change by 3:1.[^wcag-2413]

The shape part is a design rule, not a WCAG rule: the ring should look like the control, grown
outward. Material Web does exactly that — its outward ring sets `border-radius: shape + offset` and
`inset: -offset`.[^mwc-focus-ring]

**Units.** WCAG writes "CSS px". For non-web software WCAG2ICT says to use the platform's
density-independent unit: **dp** on Android, **pt** on iOS/macOS, **epx** on Windows. For a kiosk or other
device with known screen size and no such unit, it gives a recipe: reference pixel = viewing distance
÷ 2688 (about 28 in arm's length ÷ 2688 = 1/96 in).[^wcag2ict]

# Why it works

A ring that echoes the control's outline reads as "this control", by similarity and closure. A
rectangle around a pill, or a sharp ring around a soft card, reads as a separate box. Geometry
backs it: any curve offset outward by *d* has radius *r + d*. Use the same radius and the ring is
thick at the sides and thin at the corners.[^mwc-focus-ring]

The 2 px perimeter is a size floor. For a rounded rectangle, the area of a 2 px perimeter is
`4h + 4w − (16 − 4π)r`.[^wcag-2413] Worked out: a 300 × 96 dp kiosk button with r = 16 dp
→ 4·96 + 4·300 − 3.43·16 ≈ **1 529 dp²**. A solid 2 dp ring all the way round meets it. A 3 dp ring
gives headroom.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item list, ADA keypad navigation | 16 dp-radius item button gets a 1 dp, 0-radius grey rectangle; a sticky "Total / Pay" dock covers the last row when focus lands there | 3 dp ring, 2 dp outside the button, ring radius 18 dp (outer edge 21 dp); list scrolls so the focused row clears the dock | A customer using the keypad in outdoor glare can tell which item is focused; focus never vanishes under the dock (2.4.11) |
| **Mobile app** (Android, hardware keyboard / Switch Access) | Pill chip (full radius) gets a square ring from a default `Modifier.border` | Ring built from the chip's own `CircleShape`, outset 2 dp | Ring reads as part of the chip; no stray corners |
| **Website** | `outline: none` on buttons with `border-radius: 8px`, focus shown only as a slight tint change (1.4:1) | `outline: 3px solid; outline-offset: 2px` — the browser draws it rounded and curving outward | Keyboard users see a 3:1-plus change; meets 2.4.13 area |
| **TV / set-top app** (remote D-pad) | Poster card focus = 1.05× scale only | Scale plus a 4 dp ring at card radius + offset | Viewers at 3 m distance still find focus |
| **Form** on a desktop web app | Focused field sits under a sticky cookie banner | Banner pushes content, or `scroll-padding` keeps fields clear | Focus not obscured (AA) |

# Visual

```
 component r=16, ring offset 2, width 3

 ❌ ring reuses r=16 (or 0)        ✅ ring radius = 16 + 2 = 18
   ┌──────────────────┐              ╭────────────────────╮  ← ring outer edge r=21
   │╭────────────────╮│              │ ╭────────────────╮ │
   ││  Latte  $2.75  ││              │ │  Latte  $2.75  │ │  ← button r=16
   │╰────────────────╯│              │ ╰────────────────╯ │
   └──────────────────┘              ╰────────────────────╯
   corners gap / pinch               even 2 dp gap all round
```

# How to apply

- Ring path = component outline grown by `offset`: radius `r + offset` for the ring's inner edge,
  `r + offset + width` for its outer edge.[^mwc-focus-ring] Full-radius (pill) stays full radius.
- Floor: ≥ 2 dp (Android) / 2 pt (iOS) solid all round; Material Web defaults to 3 CSS px.[^mwc-focus-ring]
- Contrast: ring pixels change ≥ 3:1 from unfocused,[^wcag-2413] and the ring is ≥ 3:1 against
  what it sits on.[^wcag-1411] On mixed backgrounds (photos, glare), use a two-tone ring: light inner
  line plus dark outer line.
- Leave room: an outward ring needs `offset + width` (e.g. 5 dp) clear on every side. A parent that
  clips to its bounds will cut the ring off. Give the parent padding, or draw the ring inward.
- Scroll the focused item clear of sticky docks and dialogs (2.4.11).[^wcag-2411]
- On a kiosk, set dp → physical size from the known panel and viewing distance (WCAG2ICT recipe).[^wcag2ict]

# Common mistakes

- Treating 2.4.13 as AA. It is AAA. The AA floors are 2.4.7 Focus Visible, 2.4.11 and 1.4.11.
- Reusing the component radius for an offset ring, so the corners pinch.
- Drawing the ring inside a container that clips, so the corners of the ring disappear (see
  [Content Clipping](/shape/content-clipping-in-rounded-containers.md)).
- Using a colour change alone (e.g. tint 10 %) that fails 3:1.
- Measuring the 2 px floor in device pixels: on a 2× screen, 2 device px is only 1 dp.

# Related

- [Nested Corner Radius](/shape/nested-corner-radius.md) — same arithmetic, other direction (inner = outer − gap).
- [Strokes and Borders on Rounded Shapes](/shape/stroke-and-border-on-rounded-shapes.md) — where a ring's stroke sits.
- [Shape Signals State and Meaning](/shape/shape-signals-state.md) — focus is a state shown by shape.
- [Touch Target Spacing](/spacing/touch-target-spacing.md) — spacing that leaves room for the ring.
- [Law of Similarity](/laws/law-of-similarity.md) — why a matching ring reads as one object.

[^wcag-2413]: W3C WAI, Understanding SC 2.4.13 Focus Appearance (AAA), WCAG 2.2.
[^wcag-2411]: W3C WAI, Understanding SC 2.4.11 Focus Not Obscured (Minimum) (AA), WCAG 2.2.
[^wcag-1411]: W3C WAI, Understanding SC 1.4.11 Non-text Contrast (AA), WCAG 2.2.
[^wcag2ict]: W3C, WCAG2ICT for WCAG 2.2 — glossary "CSS pixel", notes 1–2.
[^mwc-focus-ring]: Material Web focus ring: `width 3px`, `outward-offset 2px`, `border-radius: calc(shape + outward-offset)`.
