---
type: Shape Rule
title: Strokes and Borders on Rounded Shapes
description: Where a stroke sits (inside, centre, outside) changes the radius you see; a border's inner radius is the outer radius minus the stroke width, and hairlines snap to device pixels.
tags: [shape, corners, consistency, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:21Z }
sources:
  - id: css-backgrounds-3
    resource: https://www.w3.org/TR/css-backgrounds-3/
    title: "W3C CSS Backgrounds and Borders Module Level 3 — §4.2 Corner Shaping, §6.1.1 Shadow Shape"
    author: team:w3c-csswg
  - id: compose-border
    resource: https://android.googlesource.com/platform/frameworks/support/+/androidx-main/compose/foundation/foundation/src/commonMain/kotlin/androidx/compose/foundation/Border.kt
    title: "Jetpack Compose Foundation — Border.kt (Modifier.border implementation)"
    author: team:android-jetpack
  - id: swiftui-strokeborder
    resource: https://developer.apple.com/documentation/swiftui/insettableshape/strokeborder(_:linewidth:antialiased:)
    title: "Apple Developer — SwiftUI InsettableShape.strokeBorder(_:lineWidth:antialiased:)"
    author: team:apple
  - id: figma-stroke
    resource: https://help.figma.com/hc/en-us/articles/360049283914-Apply-and-adjust-stroke-properties
    title: "Figma Help Center — Apply and adjust stroke properties"
    author: team:figma
  - id: css-values-4
    resource: https://drafts.csswg.org/css-values-4/
    title: "CSS Values and Units Module Level 4 (Editor's Draft) — snap a length as a line width"
    author: team:w3c-csswg
---

> **Rule:** decide where the stroke sits. For an **inside** border the inner radius is
> **outer radius − stroke width**, floored at 0. A **centred** stroke grows the shape by half its width.

| | |
|---|---|
| **Category** | Shape × rendering |
| **Origin** | CSS corner shaping[^css-backgrounds-3]; Compose `Modifier.border`[^compose-border]; SwiftUI `strokeBorder`[^swiftui-strokeborder]; Figma stroke position[^figma-stroke] |
| **Key numbers** | CSS: inner (padding-edge) radius = outer radius − border width, negative → 0.[^css-backgrounds-3] Compose: border drawn **inside** bounds; width rounded **up** to whole px; `Dp.Hairline` = **1 px**; inner radius = outer − width, floored at 0.[^compose-border] SwiftUI `strokeBorder` = shape inset by **lineWidth / 2**, then stroked.[^swiftui-strokeborder] CSS line widths between 0 and 1 device px round **up to 1**; wider ones round **down** to whole device px.[^css-values-4] |

# What it says

A **stroke** is a line drawn along a shape's edge. Its **alignment** says where the line sits on that edge:

| Alignment | Where the ink goes | Visible outer radius | Visible inner radius | Who uses it |
|---|---|---|---|---|
| **Inside** | All inside the shape | *r* | *r − w* (≥ 0) | CSS `border`[^css-backgrounds-3], Compose `Modifier.border`[^compose-border], SwiftUI `strokeBorder`[^swiftui-strokeborder], Figma default for shapes[^figma-stroke] |
| **Centre** | Half in, half out | *r + w/2* | *r − w/2* | SwiftUI `stroke`[^swiftui-strokeborder], SVG (only option), Figma lines[^figma-stroke] |
| **Outside** | All outside | *r + w* | *r* | Figma option[^figma-stroke]; CSS spread `box-shadow` (radius + spread when r ≥ spread)[^css-backgrounds-3] |

So one "12 dp radius, 2 dp stroke" card can show a 12, 13 or 14 dp outer corner. The answer
depends on the tool. Figma's SVG export supports only centred strokes. It "simplifies" inside and
outside strokes, so the radius can change on the way from design to code.[^figma-stroke]

# Why it works

Offset curves add or subtract radius. Moving an edge inward by *w* shrinks the corner by *w*. When
*w* > *r*, the inner corner goes square. CSS notes that the inner and outer curves then no longer
share a centre.[^css-backgrounds-3] Compose follows the same rules. It strokes a rounded rect inset by
`w/2` with radius `r − w/2`, so the **outer** edge keeps radius *r*. When `r < w/2` it draws a filled
rounded rect and clips out a sharp inner rectangle.[^compose-border]

**Hairlines** are the thinnest line the screen can show. CSS rounds a line width between 0 and 1 device px up to 1 device px. Wider lines round down to a whole number of
device px.[^css-values-4] Compose rounds border width up with `ceil` and maps `Dp.Hairline` to 1 px.[^compose-border]
So on a 2.0× Android screen a "1.5 dp" border (3 px) stays 3 px, but a 0.75 dp border becomes 2 px.
On a 1.0× screen, 0.5 dp becomes 1 px.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** selected-item card (r = 16 dp) gets a 4 dp highlight border | Designer used a Figma *centre* stroke (outer r = 18 dp, card grows 2 dp each side); app draws an inside border (outer r = 16) → selected card jumps size and the inner content corner (12 dp) clashes with a 16 dp image | Spec as **inside** 4 dp; inner content radius = 16 − 4 = **12 dp** | Selecting an item doesn't make the layout jump; the photo corner matches the border |
| **Mobile app** (Android Compose) outlined text field | `Modifier.border(0.5.dp, …)` expecting a hairline; on a 2.75× phone it rounds up to 2 px | `Modifier.border(Dp.Hairline, …)` for a true 1 px line, or a 1 dp border on purpose | Consistent line weight across phones |
| **Website** button with `border: 2px; border-radius: 8px` and an inner icon chip | Inner chip also `8px` → thick-looking corners | Inner chip radius `8 − 2 − padding`, floored at 0 (CSS content-edge rule)[^css-backgrounds-3] | Even ring of border all round |
| **iOS app** avatar ring | `Circle().stroke(lineWidth: 4)` on a 40 pt frame — ring spills 2 pt outside and gets clipped by the cell | `Circle().strokeBorder(lineWidth: 4)` | Ring stays within the 40 pt frame |
| **Design hand-off** | Inside strokes exported to SVG | Outline the stroke before export, or note alignment in the spec | Code matches the mock-up |

# Visual

```
 outer box r=16, stroke w=4

 inside           centre              outside
 ╭──────────╮    ╭────────────╮      ╭──────────────╮   ← outer r=16 / 18 / 20
 │╭────────╮│    │ ╭────────╮ │      │ ╭──────────╮ │
 ││ r=12   ││    │ │ r=14   │ │      │ │  r=16    │ │   ← inner radius
 │╰────────╯│    │ ╰────────╯ │      │ ╰──────────╯ │
 ╰──────────╯    ╰────────────╯      ╰──────────────╯
 size unchanged  grows 2 each side   grows 4 each side
```

# How to apply

- Write alignment into the spec: "4 dp **inside** border, outer r 16 dp".
- Default to **inside** for UI borders. Size and outer radius stay put across states, and it matches
  CSS, Compose and SwiftUI `strokeBorder`.[^css-backgrounds-3][^compose-border][^swiftui-strokeborder]
- Child radius inside a bordered container = outer r − border − padding, never below 0.[^css-backgrounds-3]
- Use whole device px for thin lines. For a true hairline use `Dp.Hairline` (Compose) or 1 device px.[^compose-border][^css-values-4]
- Animating border width on focus or selection? Keep it inside, so neighbours don't move.

# Common mistakes

- Reading the radius off a Figma centre stroke and coding an inside border (2 dp off per side).
- Giving a nested element the same radius as its bordered parent.
- Expecting `0.5.dp` to look thinner than `Dp.Hairline` on every screen. Compose rounds it up.[^compose-border]
- Stroke wider than half the radius, then wondering why the inner corner is sharp. That is the spec
  behaviour.[^css-backgrounds-3]

# Related

- [Nested Corner Radius](/shape/nested-corner-radius.md) — the general inner = outer − gap rule.
- [Focus Indicator Shape](/shape/focus-indicator-shape.md) — an outside ring: radius + offset.
- [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md) — what sits under the border.
- [Shape Signals State and Meaning](/shape/shape-signals-state.md) — borders as selection state.

[^css-backgrounds-3]: W3C CSS Backgrounds and Borders 3, §4.2 Corner Shaping and §6.1.1 (spread adds to radius).
[^compose-border]: AOSP `androidx-main`, `compose/foundation/.../Border.kt` (`ceil`, `Dp.Hairline → 1f`, `shrink(halfStroke)`).
[^swiftui-strokeborder]: Apple Developer, SwiftUI `strokeBorder` — "inner stroke… insetting self by lineWidth / 2".
[^figma-stroke]: Figma Help Center, stroke Position: inside default, lines centre, SVG centre-only.
[^css-values-4]: CSS Values 4 Editor's Draft, "snap a length as a line width".
