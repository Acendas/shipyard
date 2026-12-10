---
type: Shape Rule
title: Material 3 Shape Scale
description: Material 3's ten-step corner radius scale (none 0dp to full) with exact dp values, which components use which step, and how Compose exposes it through MaterialTheme.shapes.
tags: [shape, corners, platform-material, consistency]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:00:25Z }
sources:
  - id: m3-corner-radius-scale
    resource: https://m3.material.io/styles/shape/corner-radius-scale
    title: "Material Design 3 — Shape: Corner radius scale"
    author: team:google-material
  - id: m3-shape-overview
    resource: https://m3.material.io/styles/shape/overview-principles
    title: "Material Design 3 — Shape: Overview & principles (M3 Expressive update, May 2025)"
    author: team:google-material
  - id: compose-m3-shapes
    resource: https://developer.android.com/reference/kotlin/androidx/compose/material3/Shapes
    title: "Jetpack Compose Material 3 — Shapes (API reference)"
    author: team:android
  - id: androidx-m3-tokens
    resource: https://github.com/androidx/androidx/tree/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/tokens
    title: "androidx Compose Material 3 token sources (ShapeTokens.kt, DialogTokens.kt, SheetBottomTokens.kt, SearchBarTokens.kt …), androidx-main, fetched 2026-10-01"
    author: team:android
  - id: mdc-android-shape
    resource: https://github.com/material-components/material-components-android/blob/master/docs/theming/Shape.md
    title: "Material Components for Android — Shape theming (ShapeAppearance.Material3.Corner.*)"
    author: team:google-material
---

> **Rule:** pick corner radii only from Material's ten named steps; change a step's value
> theme-wide, not per screen.

| | |
|---|---|
| **Category** | Shape & corners |
| **Origin** | Google Material Design 3; three steps (large increased, extra large increased, extra extra large) added in the M3 Expressive update, May 2025[^m3-shape-overview] |
| **Key numbers** | 0 · 4 · 8 · 12 · 16 · 20 · 28 · 32 · 48 dp · full[^m3-corner-radius-scale] (Android **dp**) |

# What it says

"The Material 3 shape system uses a size-based scale with ten styles. Styles are assigned to
components based on the desired amount of roundedness"[^m3-corner-radius-scale]. M2 used three
levels based on component size; M3 names steps by how round the corner is[^m3-corner-radius-scale].

## The ten steps (verbatim values from m3.material.io)

| Step | Value[^m3-corner-radius-scale] | Compose `MaterialTheme.shapes` slot[^compose-m3-shapes] | Default users (Compose)[^compose-m3-shapes] |
|---|---|---|---|
| None | 0dp | — (use `RectangleShape`) | Docked bottom sheet when minimized[^androidx-m3-tokens] |
| Extra small | 4dp | `extraSmall` | Autocomplete menu, select menu, snackbars, standard menu, text fields |
| Small | 8dp | `small` | Chips |
| Medium | 12dp | `medium` | Cards, small FABs |
| Large | 16dp | `large` | FABs, extended FABs, navigation drawers |
| Large increased | 20dp | `largeIncreased` | none listed |
| Extra large | 28dp | `extraLarge` | Large FABs; dialogs (`DialogTokens` → `CornerExtraLarge`)[^androidx-m3-tokens] |
| Extra large increased | 32dp | `extraLargeIncreased` | none listed |
| Extra extra large | 48dp | `extraExtraLarge` | none listed |
| Full | fully rounded | — (use `CircleShape`) | Buttons ("by default, buttons are mapped to the full corner radius")[^m3-corner-radius-scale]; search bar container[^androidx-m3-tokens] |

Asymmetric variants are **not** extra steps — they reuse the scale on some corners: e.g. extra
large *top* (docked bottom sheet), extra small *top* (filled text field), large *end* (navigation
drawer)[^androidx-m3-tokens]. "Both symmetric and asymmetric shapes use the same 10-step
scale"[^m3-corner-radius-scale].

## Full: 50% vs "full"

The May 2025 update "Updated fully rounded corners to use full. Previously, this was defined using
50% of the component size"[^m3-shape-overview]. MDC-Android still documents
`ShapeAppearance.Material3.Corner.Full` as **50%**[^mdc-android-shape]. In practice both give a
capsule on a rectangle — see [Pill Shape (Full Radius)](/shape/pill-shape-full-radius.md).

## Compose specifics

- `MaterialTheme.shapes` is a `Shapes` with **8 slots** (none and full are not slots)[^compose-m3-shapes].
- The 5-slot constructor dates from 1.0.0; the 8-slot constructor and the `largeIncreased`,
  `extraLargeIncreased`, `extraExtraLarge` properties were added in **1.5.0-alpha29**[^compose-m3-shapes].
- Override one step to retheme every component on it; the M3 page's example is medium, which moves
  "cards and small FABs" together[^m3-corner-radius-scale].
- MDC-Android (Views) exposes the same values as `shapeCornerSize*` attrs (4/8/12/16/20/28/32/48 dp)[^mdc-android-shape].

# Why it works

A short, named scale keeps every surface in one family, so a card, a dialog and a chip look related.
Retheming by step (not by component) keeps that relationship when the brand changes. Material also
warns: "Be careful not to apply large or full corners to information-dense components, such as
cards"[^m3-corner-radius-scale].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** (Compose, dp) item list, outdoor glare | Item cards at 28 dp, buttons 10 dp, dialog 18 dp — each chosen by eye | Cards `medium` 12 dp, Pay button full, confirm dialog `extraLarge` 28 dp | Dense item rows stay readable; one visual family across every screen |
| **Kiosk** brand wants squarer look | Edit each card's shape in code | Set `shapes = Shapes(medium = RoundedCornerShape(4.dp))` once | All cards and small FABs change together |
| **Mobile app** (Android) settings | Custom 6 dp chips, 14 dp cards | Chips `small` 8 dp, cards `medium` 12 dp | Matches system apps and Material components the user already knows |
| **Website** using Material tokens (CSS px) | Mix of 5px, 10px, 22px radii | Map the same ten steps to CSS custom properties | Consistent shapes between the Android app and the site |
| **Dashboard** with dense data tables | Tables inside 48 dp extra-extra-large containers | `medium` or `small`; reserve 32–48 dp for hero moments | Corners don't eat table cells; aligns with M3's dense-content caution |

# Visual

```
 none  xs   s    m    l    l+   xl   xl+  xxl   full
  0    4    8    12   16   20   28   32   48    h/2
 ┌─┐  ╭─╮  ╭─╮  ╭─╮  ╭─╮  ╭─╮  ╭─╮  ╭─╮  ╭─╮  (──)
 dense ◄─────────────────────────────────────► expressive
```

# How to apply

- Use `MaterialTheme.shapes.*` (Compose) or `?attr/shapeAppearanceCorner*` (Views); no raw `dp` radii.
- For nested shapes, subtract padding, then snap to the nearest step — see
  [Nested Corner Radius](/shape/nested-corner-radius.md).
- Keep the three newest steps (20/32/48 dp) for large, visual containers.
- Retheme by step; remap one component only when it truly differs (M3 "Component changes").

# Common mistakes

- **Inventing in-between values** (10, 14, 24 dp) — breaks the family.
- **Treating top/end variants as new steps** — they are partial-corner uses of existing steps.
- **Assuming `none`/`full` are `Shapes` slots in Compose** — they are `RectangleShape`/`CircleShape`.
- **Large or full corners on dense content** — Material cautions against it.

# Related

- [Consistent Radius Family](/shape/consistent-radius-family.md) — why one scale beats ad hoc values.
- [Radius Proportional to Size](/shape/radius-proportional-to-size.md) — picking a step by element size.
- [Pill Shape (Full Radius)](/shape/pill-shape-full-radius.md) — the "full" step.
- [Nested Corner Radius (Outer = Inner + Padding)](/shape/nested-corner-radius.md) — deriving inner steps.
- [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) — the matching spacing tokens.

[^m3-corner-radius-scale]: Material Design 3, Shape — Corner radius scale.
[^m3-shape-overview]: Material Design 3, Shape — Overview & principles, "M3 Expressive update" (May 2025).
[^compose-m3-shapes]: Android Developers, `androidx.compose.material3.Shapes` reference.
[^androidx-m3-tokens]: androidx, Compose Material 3 `tokens/*.kt` (androidx-main, fetched 2026-10-01).
[^mdc-android-shape]: Material Components for Android, `docs/theming/Shape.md`.
