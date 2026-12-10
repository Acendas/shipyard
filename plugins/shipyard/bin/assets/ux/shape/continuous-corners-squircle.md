---
type: Shape Rule
title: Continuous Corners (Squircle)
description: A circular-arc corner jumps from zero to full curvature where the straight edge meets the arc; a continuous ("squircle") corner ramps curvature up gradually, which reads as smoother and is Apple's system default look.
tags: [shape, corners, perception, platform-apple, platform-material]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:00:25Z }
sources:
  - id: figma-squircles
    resource: https://www.figma.com/blog/desperately-seeking-squircles/
    title: "Desperately seeking squircles (Figma blog, 3 Apr 2018)"
    author: human:daniel-furse
  - id: figma-help-smoothing
    resource: https://help.figma.com/hc/en-us/articles/360050986854-Adjust-corner-radius-and-smoothing
    title: "Figma Help — Adjust corner radius and smoothing"
    author: team:figma
  - id: swiftui-continuous
    resource: https://developer.apple.com/documentation/swiftui/roundedcornerstyle/continuous
    title: "SwiftUI — RoundedCornerStyle.continuous"
    author: team:apple
  - id: mdn-corner-shape
    resource: https://developer.mozilla.org/en-US/docs/Web/CSS/corner-shape
    title: "MDN — CSS corner-shape (experimental)"
    author: team:mdn
  - id: androidx-cornerrounding
    resource: https://developer.android.com/reference/kotlin/androidx/graphics/shapes/CornerRounding
    title: "AndroidX graphics-shapes — CornerRounding (radius, smoothing)"
    author: team:android
---

> **Rule:** where corners are large or highly visible, use a continuous-curvature corner instead of a
> plain circular arc — and match whatever the platform's own components use.

| | |
|---|---|
| **Category** | Shape & corners |
| **Origin** | Superellipse geometry; popular in UI since Apple's iOS 7 icons (2013), per Figma[^figma-squircles] |
| **Key numbers** | Superellipse `|x/a|ⁿ + |y/b|ⁿ = 1`, `n > 2`[^figma-squircles]. Figma smoothing 0–100 %, "iOS" preset = **60 %**[^figma-help-smoothing]. Apple continuous corners: SwiftUI/Core Animation since **iOS 13.0**[^swiftui-continuous]. Android: `CornerRounding(radius, smoothing ∈ 0..1)`[^androidx-cornerrounding]. |

# What it says

A normal rounded rectangle is a straight line that turns into a quarter circle. A **continuous**
corner (often called a *squircle*) eases into the curve: it starts bending earlier along the edge
and reaches its tightest point in the middle of the corner. Figma: "The curvature of a squircle's
perimeter is continuous, whereas a rounded square's is not"[^figma-squircles].

Terms differ by tool, and they are not all the same curve:

| Platform / tool | Name | What it is |
|---|---|---|
| Apple (SwiftUI) | `RoundedCornerStyle.continuous` — "Continuous curvature rounded rect corners"[^swiftui-continuous] | System curve; Apple does not publish its formula (unverified) |
| Apple (UIKit/Core Animation) | `CALayer.cornerCurve = .continuous` | Same look for layers |
| Figma | Corner smoothing 0–100 %; whole shape only, not per corner, not on instances[^figma-help-smoothing] | Figma's own construction; ξ = 0.6 "just about nails the iOS shape"[^figma-squircles] |
| Android (AndroidX graphics-shapes) | `CornerRounding(radius, smoothing)`; 0 = circular arc, 1 = flanking curves maximised[^androidx-cornerrounding] | Inner circular arc plus two flanking curves |
| CSS `corner-shape` | `squircle` = `superellipse(2)`; `round` = `superellipse(1)`; needs `border-radius`[^mdn-corner-shape] | Experimental, not Baseline — limited browser support[^mdn-corner-shape] |
| Compose `RoundedCornerShape` / CSS `border-radius` alone | — | Circular (or elliptical) arcs only; no smoothing parameter |

# Why it works

Curvature is how sharply a line bends: 0 on a straight edge, `1/r` on a circle of radius `r`. On a
circular-arc corner it jumps from 0 to `1/r` at the tangent point — a step. The eye picks up that
step as a faint "kink" where reflections and edges change, so the shape "looks like a square with
surgery performed on it"; the continuous version reads as "a unified and elemental whole"[^figma-squircles].
Figma's smoothing changes the curvature profile from a flat-topped "tabletop" (circular) towards a
trapezoid and then a triangle (no jump at all)[^figma-squircles].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** (Android/Compose, dp) large 28 dp "Buy meal" hero card | `RoundedCornerShape(28.dp)` next to glossy hardware bezels | `RoundedPolygon` with `CornerRounding(radius, smoothing = 0.6f)` (value chosen to echo Figma's iOS preset) | Hero card edge looks smooth even in harsh light; minor effect, so skip on small chips |
| **Mobile app** (iOS, pt) card 20 pt | Custom path with circular arcs drawn by hand | `RoundedRectangle(cornerRadius: 20, style: .continuous)`[^swiftui-continuous] | Card matches system sheets and buttons |
| **Website** (CSS px) app-icon grid | Icons masked with `border-radius:22%` beside real iOS icons | SVG squircle mask exported from Figma at 60 % smoothing[^figma-help-smoothing]; `corner-shape: squircle` only as progressive enhancement | Icons no longer look "off" next to native ones |
| **Design handoff** (Figma → Android) | Designer uses 60 % smoothing; dev ships `RoundedCornerShape` | Agree up front: either 0 % in Figma, or AndroidX `CornerRounding` in code | Build matches the mock; no "why do corners look different?" bug |

# Visual

```
 circular arc                       continuous (squircle)
 ──────────╮                        ──────────╮
           │  bend starts here,                ╲  bend starts earlier,
           │  all at once                       │ builds up gradually

 curvature along the edge:
 circular   0 0 0 ▇▇▇▇▇ 0 0 0       (step = visible kink)
 continuous 0 0 ▂▅▇▇▅▂ 0 0          (ramp = smooth)
```

# How to apply

- On Apple platforms use `.continuous` everywhere you draw rounded rects; system controls already do.
- On Android, plain `RoundedCornerShape` is fine for small radii; for large hero shapes use AndroidX
  graphics-shapes `CornerRounding` smoothing.
- A smoothed corner eats more of the edge than a circular one of the same radius — the smoothing
  "extends the curve … to the edge between vertices"[^androidx-cornerrounding] — so leave more padding.
- Agree the smoothing value in design handoff; it is not visible in a radius number.
- Concentric math ([Nested Corner Radius](/shape/nested-corner-radius.md)) assumes circular arcs;
  with smoothing, check nested corners by eye.

# Common mistakes

- **Calling every smooth corner a true superellipse** — Figma's and Android's curves are constructions,
  not the Lamé formula.
- **Expecting per-corner smoothing in Figma** — it applies to the whole shape only[^figma-help-smoothing].
- **Spending effort on tiny radii** — on a 4 dp corner the difference is hard to see.
- **Mixing styles** on one screen: circular buttons beside continuous cards.

# Related

- [Nested Corner Radius (Outer = Inner + Padding)](/shape/nested-corner-radius.md) — breaks down when curves are not circular.
- [Contour Bias (Preference for Curves)](/shape/contour-bias.md) — why smooth curves feel friendlier.
- [Consistent Radius Family](/shape/consistent-radius-family.md) — one corner style per product.
- [Icon Keyline Shapes](/shape/icon-keyline-shapes.md) — where squircle masks appear most.
- [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md) — smoothed corners clip more edge.

[^figma-squircles]: Daniel Furse, "Desperately seeking squircles", Figma blog, 3 Apr 2018.
[^figma-help-smoothing]: Figma Help Center, "Adjust corner radius and smoothing".
[^swiftui-continuous]: Apple, SwiftUI `RoundedCornerStyle.continuous` (iOS 13.0+).
[^mdn-corner-shape]: MDN Web Docs, CSS `corner-shape` (experimental).
[^androidx-cornerrounding]: Android Developers, AndroidX graphics-shapes `CornerRounding`.
