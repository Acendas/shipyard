---
type: Shape Rule
title: Content Clipping in Rounded Containers
description: Images, list rows, ripples and scroll content must be clipped to the container's rounded shape, and text needs enough padding to stay out of the corner curve; painting a rounded background does not clip anything.
tags: [shape, corners, layout, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:21Z }
sources:
  - id: css-backgrounds-3
    resource: https://www.w3.org/TR/css-backgrounds-3/
    title: "W3C CSS Backgrounds and Borders Module Level 3 — §4.2 Corner Shaping, §4.3 Corner Clipping"
    author: team:w3c-csswg
  - id: compose-m3-surface
    resource: https://android.googlesource.com/platform/frameworks/support/+/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/Surface.kt
    title: "Jetpack Compose Material 3 — Surface.kt (KDoc: Surface clips its children to shape)"
    author: team:android-jetpack
  - id: compose-m3-ripple
    resource: https://android.googlesource.com/platform/frameworks/support/+/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/Ripple.kt
    title: "Jetpack Compose Material 3 — Ripple.kt (KDoc: bounded ripples are clipped by the bounds of the target layout)"
    author: team:android-jetpack
  - id: compose-scroll-clip
    resource: https://android.googlesource.com/platform/frameworks/support/+/androidx-main/compose/foundation/foundation/src/commonMain/kotlin/androidx/compose/foundation/ClipScrollableContainer.kt
    title: "Jetpack Compose Foundation — ClipScrollableContainer.kt (Modifier.clipScrollableContainer)"
    author: team:android-jetpack
  - id: calayer-cornerradius
    resource: https://developer.apple.com/documentation/quartzcore/calayer/cornerradius
    title: "Apple Developer — CALayer.cornerRadius (and masksToBounds)"
    author: team:apple
---

> **Rule:** a rounded *background* is paint, not a mask. Clip images, rows, ripples and scroll
> content to the container's **shape**. Keep text at least **≈ 0.29 × radius** in from each edge.

| | |
|---|---|
| **Category** | Shape × layout |
| **Origin** | CSS corner clipping[^css-backgrounds-3]; Compose `Surface`, ripple and scroll clipping[^compose-m3-surface][^compose-m3-ripple][^compose-scroll-clip]; Core Animation `cornerRadius` / `masksToBounds`[^calayer-cornerradius] |
| **Key numbers** | Content-edge radius = padding-edge radius − padding, floored at 0.[^css-backgrounds-3] Text box corner clears a circular corner when padding *p* ≥ *r*(1 − 1/√2) ≈ **0.293 r** (geometry, derived below). Ripples are clipped to the **rectangular** layout bounds unless a shape clip comes first.[^compose-m3-ripple] |

# What it says

Painting a rounded background and clipping are separate steps on every platform:

| Platform | Paints rounded | Clips children to the curve |
|---|---|---|
| **CSS (web)** | `border-radius` + background (background clips to the curve) | Only with `overflow` other than `visible`, and then to the curved **padding** edge[^css-backgrounds-3] |
| **Compose (Android)** | `Modifier.background(color, shape)` | `Modifier.clip(shape)`, or a Material `Surface(shape = …)`, which "clips its children to the shape"[^compose-m3-surface] |
| **Core Animation (iOS)** | `cornerRadius` rounds background colour and border only | `masksToBounds = true` clips contents to the rounded corners[^calayer-cornerradius] |

A **ripple** (Material's touch feedback) that is "bounded" is clipped to the target layout's
*bounds*, which is a rectangle.[^compose-m3-ripple] Compose scroll containers clip on their scroll
axis with a rectangular clip shape.[^compose-scroll-clip] Neither knows about your rounded corner
unless a shape clip wraps it.

# Why it works

The eye reads a rounded container as one closed figure. A photo corner or ripple that pokes past
the curve breaks that outline. The figure then reads as a box with a sticker on top.

For **text and padding**, the corner curve eats into the content box. Take a circular corner of
radius *r* and content inset by *p* from both edges. The content box's corner sits at
(*r − p*, *r − p*) from the arc's centre. It is inside the arc when 2(*r − p*)² ≤ *r*², so when
**p ≥ r(1 − 1/√2) ≈ 0.29 r**. CSS uses the same idea: the content edge has its own smaller radius,
padding radius − padding.[^css-backgrounds-3] Text is square, so it needs the content box itself to
clear the curve.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** location card, r = 24 dp, shop photo on top | `Modifier.background(color, RoundedCornerShape(24.dp))` with the photo drawn after it; the photo's square corners stick out; press ripple paints a square flash | `Card`/`Surface(shape = RoundedCornerShape(24.dp))` (clips children), or `.clip(shape)` before `.clickable` | Clean card edge in glare; press feedback stays inside the card the customer touched |
| **Kiosk** scrolling receipt panel, r = 16 dp | Rows scroll under square-cornered clip; text at 4 dp padding is cut by the curve | `.clip(RoundedCornerShape(16.dp))` on the panel, padding ≥ 0.29 × 16 ≈ **5 dp** (use 8 dp on the grid) | No clipped letters at the panel corners |
| **Mobile app** (iOS) avatar | `layer.cornerRadius = 20` on a 40 pt image view without `masksToBounds` → image stays square | `masksToBounds = true` (or SwiftUI `.clipShape(Circle())`) | Round avatars as designed |
| **Website** card with `border-radius: 12px` and a hero `<img>` | No `overflow: hidden` → image corners poke out | `overflow: hidden` on the card, or radius on the image's top corners | Corners match on every browser |
| **Dashboard** chart tile, r = 16 | Chart grid lines run into the corner | Inner padding ≥ 5 px (0.29 × 16) or clip the plot area | Chart reads as inside the tile |

# Visual

```
 ❌ rounded background only           ✅ clip(shape) + padding ≥ 0.29 r
 ┌──────────────────╮                ╭──────────────────╮
 │▓▓ photo corner   │                │▓▓▓ photo ▓▓▓▓▓▓▓▓│
 │▓▓ sticks out ▓▓▓▓│                │▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│
 │ Latte $2.75      │                │                  │
 │Text hits curve ──╯                │   Latte  $2.75   │
 ╰──────────────────                 ╰──────────────────╯
```

# How to apply

- Compose order matters. `Modifier.clip(shape).clickable { }` gives a ripple inside the curve.
  `clickable` before `clip` gives a rectangular ripple.[^compose-m3-ripple] Prefer `Surface`/`Card`
  with `shape`; they clip for you.[^compose-m3-surface]
- Scrolling inside a rounded panel: put `clip(shape)` on the panel. The scroll container's own
  clip is rectangular.[^compose-scroll-clip]
- Web: `overflow: hidden` (or `clip`) on the rounded container.[^css-backgrounds-3]
- iOS: `masksToBounds = true` with `cornerRadius`.[^calayer-cornerradius] Clipping
  also clips the layer's shadow (unverified). Put the shadow on a parent layer.
- Padding near corners: ≥ 0.29 × r for square content, then round up to your spacing grid.
- Child radii inside a padded container = parent radius − padding.[^css-backgrounds-3]
- Leave focus rings and badges *outside* the clip. Put them on a parent, or they get cut.

# Common mistakes

- Thinking `background(shape)` or `border(shape)` clips content. Only an explicit clip, or a
  component that documents it (Material `Surface`), does.[^compose-m3-surface]
- Clipping a container that also draws an outward focus ring. The ring is then cut at the corners
  (see [Focus Indicator Shape](/shape/focus-indicator-shape.md)).
- Using the full parent radius on an inset image, which leaves a thick wedge at the corners.
- Clipping on every list row in a long list just to round the first and last rows. Clip the list
  container once instead.

# Related

- [Nested Corner Radius](/shape/nested-corner-radius.md) — child radius = parent − padding.
- [Strokes and Borders on Rounded Shapes](/shape/stroke-and-border-on-rounded-shapes.md) — border on top of clipped content.
- [Law of Common Region](/laws/law-of-common-region.md) — an unbroken container edge groups its content.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — same corner problem at the screen level.

[^css-backgrounds-3]: W3C CSS Backgrounds and Borders 3, §4.2 Corner Shaping and §4.3 Corner Clipping.
[^compose-m3-surface]: AOSP `androidx-main`, Material 3 `Surface.kt` KDoc: "Surface clips its children to the shape specified by [shape]".
[^compose-m3-ripple]: AOSP `androidx-main`, Material 3 `Ripple.kt` KDoc: "If true, ripples are clipped by the bounds of the target layout".
[^compose-scroll-clip]: AOSP `androidx-main`, `ClipScrollableContainer.kt`: "Clips bounds of scrollable container on main axis…".
[^calayer-cornerradius]: Apple Developer, `CALayer.cornerRadius` and `masksToBounds`.
