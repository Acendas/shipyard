---
type: Shape Rule
title: Pill Shape (Full Radius)
description: A pill (capsule) uses a corner radius of half the shorter side, so the short ends are semicircles; it suits single-line touch controls and fails on tall, multi-line or dense containers.
tags: [shape, corners, touch, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:00:25Z }
sources:
  - id: swiftui-capsule
    resource: https://developer.apple.com/documentation/swiftui/capsule
    title: "SwiftUI — Capsule"
    author: team:apple
  - id: apple-wwdc25-356
    resource: https://developer.apple.com/videos/play/wwdc2025/356/
    title: "Get to know the new design system — WWDC25 session 356 (transcript)"
    author: team:apple
  - id: m3-corner-radius-scale
    resource: https://m3.material.io/styles/shape/corner-radius-scale
    title: "Material Design 3 — Shape: Corner radius scale"
    author: team:google-material
  - id: compose-foundation-shape
    resource: https://developer.android.com/reference/kotlin/androidx/compose/foundation/shape/package-summary
    title: "Jetpack Compose foundation — shape package (CircleShape, RoundedCornerShape(percent))"
    author: team:android
  - id: w3c-css-backgrounds-3
    resource: https://www.w3.org/TR/css-backgrounds-3/#border-radius
    title: "W3C CSS Backgrounds and Borders Module Level 3 — border-radius and overlapping curves"
    author: team:w3c
---

> **Rule:** pill radius = **min(width, height) ÷ 2** — for a normal wide button that is height ÷ 2.
> Use pills for single-line controls; don't use them for tall or dense containers.

| | |
|---|---|
| **Category** | Shape & corners |
| **Origin** | Apple `Capsule`: "the corner radius is chosen as half the length of the rectangle's smallest edge"[^swiftui-capsule]; Material 3's "Full" step[^m3-corner-radius-scale] |
| **Key numbers** | `r = min(w, h)/2`. 48 dp tall Android button → 24 dp; 44 pt tall iOS control → 22 pt; 56 px tall web button → 28 px (inputs are examples; the formula is the source). |

# What it says

A pill is a rectangle whose short ends are full semicircles. The radius is half the **shorter** side:
for a wide button that is half its height. Apple's design system names it as one of three shape types:
"Capsules use a radius that's half the height of the container"[^apple-wwdc25-356]. Material 3 maps
buttons to the **full** step by default[^m3-corner-radius-scale].

## How each platform spells "full"

| Platform | Code | Result |
|---|---|---|
| SwiftUI (pt) | `Capsule()` | Half the smallest edge[^swiftui-capsule] |
| Compose (dp) | `CircleShape` = "all the corners sized as the 50 percent of the shape size"; `RoundedCornerShape(percent)` sizes are "percents of the shape's smaller side"[^compose-foundation-shape] | 50 % of the smaller side = pill |
| CSS (px) | `border-radius: 50%` | **Not a pill** on a non-square box: horizontal % is of the width, vertical % of the height[^w3c-css-backgrounds-3] — a 200×48 px button gets 100×24 px elliptical corners |
| CSS (px) | `border-radius: 9999px` | Pill: when adjacent radii exceed the box, the browser must "proportionally reduce the used values of all border radii"[^w3c-css-backgrounds-3], landing on h/2 |

# Why it works

The capsule has no corners to compete with its outline, so a row of pills reads as clear,
tappable objects. Apple: the capsule's geometry "naturally supports concentricity", which is why it
shows up in sliders, switches, bars and buttons, and "Capsules bring focus and clarity to
touch-friendly layouts"[^apple-wwdc25-356].

## When pills don't work

| Situation | Why it fails | Source |
|---|---|---|
| Dense desktop UIs | Capsules are "best used for standout actions" there; macOS keeps small controls as rounded rectangles | [^apple-wwdc25-356] |
| Information-dense containers (cards, lists) | "Be careful not to apply large or full corners to information-dense components" | [^m3-corner-radius-scale] |
| Multi-line or growing text | Radius = h/2 grows with height; a two-line 96 dp button becomes a lozenge that clips text corners | own geometry |
| Square-ish boxes | A 64×64 pill is a circle — no longer reads as a button with a label | own geometry |
| Nested pill inside a pill | Inner must be `(H − 2p)/2`, which a capsule gives automatically — but only if padding is equal on all sides | [Nested Corner Radius](/shape/nested-corner-radius.md) |

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** (Compose, dp) "Pay $2.75" primary button, ADA user | Pay button 12 dp radius, same as the item cards around it | `CircleShape` on the single-line Pay button; cards stay `medium` | Primary action stands out from the card grid at ~5 ft and in glare |
| **Kiosk** two-line item button ("Meal Box / served until 3 am") | Pill on a 112 dp-tall button | Rounded rectangle (`medium`/`large`) | Text corners aren't clipped; button still reads as a tile |
| **Mobile app** (iOS, pt) filter chips | 8 pt radius on 32 pt chips mixed with capsule buttons | `Capsule()` for all chips | One consistent, thumb-friendly control family |
| **Website** (CSS px) 200×48 CTA | `border-radius:50%` → oval ends | `border-radius:9999px` (or `24px`) | True semicircle ends at every width |
| **Dashboard** row actions in a dense table | Pill buttons in every cell | Small rounded rects; one pill for the page's main action | Table stays scannable; the main action stays special |

# Visual

```
 r = h/2                    border-radius:50% on 200×48       9999px (clamped)
 ╭────────────────╮         ⬭ elliptical ends (100×24)        ╭────────────────╮
 (   Pay $2.75     )                                          (   Pay $2.75     )
 ╰────────────────╯                                           ╰────────────────╯

 1 line → pill ✓            2 lines → lozenge ✗ (use a rounded rect)
```

# How to apply

- Use the platform's capsule primitive (`Capsule`, `CircleShape`, M3 "full") instead of a hard
  number — it stays correct when height changes.
- On the web, use a large length (`9999px`), not `50%`.
- Reserve pills for single-line buttons, chips, toggles, search fields and badges.
- Keep a minimum touch size; a pill does not enlarge the target — see
  [Touch Target Size](/spacing/touch-target-size.md).
- Pair pills with clear [shape signals for state](/shape/shape-signals-state.md) (e.g. selected vs not).

# Common mistakes

- **`border-radius: 50%` on rectangles** — ellipses, not pills.
- **Hard-coding `r = 24` for a 48-tall button**, then raising the height to 56 — no longer a pill.
- **Pills everywhere** — the primary action loses emphasis, and dense screens get noisy.
- **Pill around wrapping text** — switch to a rounded rectangle once text can wrap.

# Related

- [Material 3 Shape Scale](/shape/material-3-shape-scale.md) — "full" is its last step.
- [Nested Corner Radius (Outer = Inner + Padding)](/shape/nested-corner-radius.md) — pills inside pills.
- [Radius Proportional to Size](/shape/radius-proportional-to-size.md) — why fixed radii break when size changes.
- [Shape Personality: Sharp vs Round](/shape/shape-personality-and-context.md) — what pills say about a product.
- [Touch Target Size](/spacing/touch-target-size.md) — the size the pill must still meet.

[^swiftui-capsule]: Apple, SwiftUI `Capsule`.
[^apple-wwdc25-356]: Apple, WWDC25 session 356 "Get to know the new design system", transcript.
[^m3-corner-radius-scale]: Material Design 3, Shape — Corner radius scale.
[^compose-foundation-shape]: Android Developers, `androidx.compose.foundation.shape` package summary.
[^w3c-css-backgrounds-3]: W3C, CSS Backgrounds and Borders Level 3, border-radius and "Corner curves must not overlap".
