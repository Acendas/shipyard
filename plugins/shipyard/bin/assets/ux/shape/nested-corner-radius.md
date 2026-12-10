---
type: Shape Rule
title: Nested Corner Radius (Outer = Inner + Padding)
description: When one rounded shape sits inside another, give the inner shape the outer radius minus the padding so both corners share one centre and the gap stays even.
tags: [shape, corners, consistency, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:00:25Z }
sources:
  - id: m3-corner-radius-scale
    resource: https://m3.material.io/styles/shape/corner-radius-scale
    title: "Material Design 3 — Shape: Corner radius scale (section 'Adjust for optical roundness')"
    author: team:google-material
  - id: apple-wwdc25-356
    resource: https://developer.apple.com/videos/play/wwdc2025/356/
    title: "Get to know the new design system — WWDC25 session 356 (transcript)"
    author: team:apple
  - id: swiftui-corner-concentric
    resource: https://developer.apple.com/documentation/swiftui/edge/corner/style/concentric
    title: "SwiftUI — Edge.Corner.Style.concentric"
    author: team:apple
  - id: swiftui-concentric-minimum
    resource: https://developer.apple.com/documentation/swiftui/roundedrectangularshapecorners/concentric(minimum:)
    title: "SwiftUI — RoundedRectangularShapeCorners.concentric(minimum:)"
    author: team:apple
  - id: w3c-css-backgrounds-3
    resource: https://www.w3.org/TR/css-backgrounds-3/#border-radius
    title: "W3C CSS Backgrounds and Borders Module Level 3 — border-radius"
    author: team:w3c
---

> **Rule:** inner radius = outer radius − padding. If that is 0 or less, the inner corner is square.

| | |
|---|---|
| **Category** | Shape & corners |
| **Origin** | Material 3 calls it "optical roundness": "Outer radius - padding = inner radius", e.g. 48dp − 14dp = 34dp[^m3-corner-radius-scale]. Apple calls it concentricity: concentric shapes "calculate their radius by subtracting padding from the parent's"[^apple-wwdc25-356]. |
| **Key numbers** | `r = R − p` (same unit throughout: dp on Android, pt on Apple, CSS px on the web). If `r ≤ 0` → square corner[^swiftui-corner-concentric], or a floor you set[^swiftui-concentric-minimum]. |

# What it says

Two rounded rectangles, one inside the other, look right when their corner arcs share the same
centre point. That only happens when the inner radius equals the outer radius minus the gap
(padding) between them. Material 3 warns: "avoid using the same corner radii for both objects. This
can make the corners look unbalanced"[^m3-corner-radius-scale].

# Why it works

It is plain geometry. Put the outer corner at (0, 0) with radius `R`; its arc centre is at (R, R).
The inner box starts at (p, p). An inner radius `r` puts its arc centre at (p + r, p + r). The two
centres meet only when `p + r = R`, so `r = R − p`. With a shared centre the band between the two
edges is `p` wide everywhere, corners included.

Use the same radius inside and the band at the corner grows. Measured along the 45° diagonal it is
`p·√2` instead of `p` (our own arithmetic from the coordinates above): with `p = 8`, the corner
band is ≈ 11.3 against 8 on the straight sides. Apple describes the result as corners that "feel
too pinched— or flared"[^apple-wwdc25-356].

## Edge case: the inner radius would be 0 or negative

When `p ≥ R` there is no circle with a shared centre. SwiftUI's rule: "When the system calculates a
zero radius, the corner is square"[^swiftui-corner-concentric]. `concentric(minimum:)` varies the
radius "but never going below zero, or the provided minimum"[^swiftui-concentric-minimum].

| Choice when `R − p ≤ 0` | Result | Use when |
|---|---|---|
| Square inner corner (`r = 0`) | Exact geometry; inner box looks sharp | Big padding, small outer radius — the gap already hides the mismatch |
| Floor at a small radius (e.g. 4) | Not concentric, but not sharp | The inner element also appears on its own and must stay rounded |
| Raise `R` or cut `p` | Concentric again | You control the container |

## Edge case: unequal padding

If the left inset `px` and the top inset `py` differ, `R − px` and `R − py` cannot both hold, so a
circular inner corner cannot be exactly concentric (our own geometry). Either accept a mismatch of
`|px − py|`, or use an elliptical corner where the platform allows it. CSS does: `border-radius`
takes a horizontal and a vertical radius per corner[^w3c-css-backgrounds-3].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item tile (Android, dp), customer ~5 ft away | Tile radius 24 dp, "Select" button inside with 8 dp padding, button radius 24 dp | Button radius 24 − 8 = **16 dp** | Even 8 dp ring around the button; the tile reads as one object even when glare washes out its border |
| **Kiosk** status banner with large padding | Banner radius 12 dp, icon chip with 16 dp padding, chip radius 12 dp | 12 − 16 = −4 → chip corner **square** (or floor at 4 dp) | No fat rounded "blob" in a small corner; banner still looks tidy |
| **Mobile app** (iOS, pt) card with artwork | Card 20 pt, image inset 12 pt, image 20 pt | Image 20 − 12 = **8 pt** (or a SwiftUI concentric shape that computes it)[^swiftui-corner-concentric] | Artwork corners follow the card instead of bulging at the corners |
| **Website** (CSS px) pricing card | `border-radius:16px; padding:4px` and inner `16px` | Inner `12px` | The 4 px frame looks like a frame, not a gap that widens at corners |
| **Desktop dialog** (Material, dp) | Dialog 28 dp, 24 dp padding, text field 28 dp | Field 28 − 24 = **4 dp** — which is Material's extra-small step[^m3-corner-radius-scale] | Field sits flush with the dialog's curve; matches the scale |

# Visual

```
 ❌ same radius (R inside R)          ✅ concentric (R − p inside R)
 ╭──────────────────╮                ╭──────────────────╮
 │   ╭──────────╮   │  corner gap    │ ╭──────────────╮ │  gap = p
 │   │          │   │  ≈ 1.41 p      │ │              │ │  everywhere
 │   ╰──────────╯   │                │ ╰──────────────╯ │
 ╰──────────────────╯                ╰──────────────────╯

 Geometry:  outer centre (R,R)   inner centre (p+r, p+r)   →  r = R − p
 p ≥ R  →  r ≤ 0  →  square inner corner (or floor at a minimum)
```

# How to apply

- Compute the inner radius; never copy the outer value.
- Keep every term in one unit: dp (Android), pt (Apple), CSS px (web).
- In SwiftUI 26+, prefer `ConcentricRectangle` / `.concentric` so the system does the subtraction.
- On Android/Compose there is no concentric shape helper in the sources above; compute
  `RoundedCornerShape(outer - padding)` and clamp at 0.
- Snap the result to the [Material 3 Shape Scale](/shape/material-3-shape-scale.md) when it lands
  close to a step (e.g. 28 − 24 = 4 dp = extra-small).
- For three levels (card → tile → chip), subtract at each level; you hit 0 fast.

# Common mistakes

- **Same radius on every layer** — the classic "flared corners" look.
- **Subtracting from the wrong edge** — padding is measured from the outer *edge*, not from the
  outer stroke's inside; with a thick border, subtract the border width too.
- **Negative radius** — some renderers clamp, others ignore it; clamp yourself.
- **Forcing concentricity on huge padding** — once `r` hits 0, a square inner box is correct.

# Related

- [Concentric Corners with the Device](/shape/concentric-corners-hardware.md) — the same rule against the screen's own corners.
- [Material 3 Shape Scale](/shape/material-3-shape-scale.md) — the steps to snap results to.
- [Continuous Corners (Squircle)](/shape/continuous-corners-squircle.md) — concentric math assumes circular arcs.
- [Strokes and Borders on Rounded Shapes](/shape/stroke-and-border-on-rounded-shapes.md) — border width counts as padding.
- [Consistent Radius Family](/shape/consistent-radius-family.md) — keeping derived radii in one family.
- [Internal ≤ External Spacing Rule](/spacing/internal-external-spacing-rule.md) — the padding that drives `p`.

[^m3-corner-radius-scale]: Material Design 3, Shape — Corner radius scale, "Adjust for optical roundness".
[^apple-wwdc25-356]: Apple, WWDC25 session 356 "Get to know the new design system", transcript.
[^swiftui-corner-concentric]: Apple, SwiftUI `Edge.Corner.Style.concentric` (iOS 26.0+).
[^swiftui-concentric-minimum]: Apple, SwiftUI `RoundedRectangularShapeCorners.concentric(minimum:)`.
[^w3c-css-backgrounds-3]: W3C, CSS Backgrounds and Borders Level 3, §5 border-radius.
