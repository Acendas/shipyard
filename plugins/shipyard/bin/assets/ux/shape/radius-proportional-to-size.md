---
type: Shape Rule
title: Radius Proportional to Size
description: Small elements get small corner radii and large containers get larger ones, so roundness looks similar across sizes; design systems do this in steps, not by a fixed ratio.
tags: [shape, corners, consistency, platform-material]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:46Z }
sources:
  - id: m3-corner-scale
    resource: https://m3.material.io/styles/shape/corner-radius-scale
    title: "Material Design 3 — Shape: Corner radius scale"
    author: team:google-material-design
  - id: m3-button-specs
    resource: https://m3.material.io/components/buttons/specs
    title: "Material Design 3 — Buttons: Specs (corner sizes per button size)"
    author: team:google-material-design
  - id: compose-button-tokens
    resource: https://github.com/androidx/androidx/tree/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/tokens
    title: "AndroidX Compose Material 3 — generated design tokens (ButtonXSmallTokens … ButtonXLargeTokens, FabSmallTokens, FabLargeTokens)"
    author: team:androidx
  - id: fluent2-shapes
    resource: https://fluent2.microsoft.design/shapes
    title: "Microsoft Fluent 2 Design System — Shapes (corner radius tokens)"
    author: team:microsoft-fluent
---

> **Rule:** the bigger the element, the bigger its corner radius — step up through tokens, don't apply one radius to everything.

| | |
|---|---|
| **Category** | Corner geometry |
| **Origin** | Design-system practice: Material 2's size-based shape scale[^m3-corner-scale]; Fluent 2's size-graded radii[^fluent2-shapes] |
| **Key numbers (Android, dp)** | M3 square buttons: XS 32 dp tall → 12 dp radius; S 40 → 12; M 56 → 16; L 96 → 28; XL 136 → 28.[^m3-button-specs][^compose-button-tokens] |
| **Key numbers (web, px)** | Fluent 2: 4 px default; 2 px for shapes smaller than 32 px; 8 px and 12 px for large and extra-large components.[^fluent2-shapes] |
| **Fixed ratio?** | **None published.** "Radius = ¼ of height" and similar rules are opinion — (unverified). |

# What it says

A 12 dp radius looks very round on a 32 dp chip and almost square on a 400 dp card. To keep the
*look* of roundness steady, larger shapes get larger radii. Fluent 2 states this directly: smaller
than 32 px drops to 2 px; large and extra-large components use 8 px and 12 px.[^fluent2-shapes]
Material 3's button sizes do the same in steps: radius grows from 12 dp to 28 dp as height grows from
32 dp to 136 dp.[^m3-button-specs]

Material 2 tied its three-level scale directly to component size. Material 3 renamed its ten steps by
**amount of roundness** (extra-small 4 dp … extra-extra-large 48 dp), and then assigns them per
component.[^m3-corner-scale] Size is one input; role and density are others.

# Why it works

Perceived roundness depends on the radius *relative* to the shape's short side. The ratio in M3
buttons is not constant — it falls as buttons grow:

| M3 square button | Height (dp) | Radius (dp) | Radius ÷ height |
|---|---|---|---|
| XS | 32 | 12 | 0.38 |
| S | 40 | 12 | 0.30 |
| M | 56 | 16 | 0.29 |
| L | 96 | 28 | 0.29 |
| XL | 136 | 28 | 0.21 |

Heights and radii from the Compose token files[^compose-button-tokens]; the ratio column is computed
here. Radius grows with size, but more slowly than size (sub-linear), so large shapes don't turn into
blobs.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item screen (Android, dp) | One 8 dp radius on 40 dp chips, 96 dp item buttons and the 600 dp cart panel — the panel looks square, the chips look round | 8 dp chips, 28 dp radius on 96 dp buttons (M3 L square), larger radius on the panel | A customer at ~5 ft sees one consistent "softness" across the whole screen |
| **Mobile app** (Android, dp) | 28 dp radius on a 32 dp filter chip → it becomes a lozenge and looks like a different control | Chip at M3 small (8 dp)[^compose-button-tokens]; dialog at extra-large (28 dp) | Chip and dialog read as one family |
| **Website** (Fluent 2, px) | 12 px radius on a 24 px badge | 2 px on the badge (under 32 px), 4 px on buttons, 12 px on popovers[^fluent2-shapes] | Small items stay crisp; big surfaces feel soft |
| **Dashboard** (dense data) | Large radius on a data card clips corner content | Modest radius; M3 warns against large or full corners on information-dense components[^m3-corner-scale] | Numbers in corners stay visible |

# Visual

```
same 12 dp radius everywhere          radius steps with size
╭──╮  chip 32 dp: very round           ╭──╮   chip 32 dp → 8 dp
╰──╯                                   ╰──╯
╭──────────────────────╮               ╭───────────────────────╮
│ card 400 dp: looks   │               │ card 400 dp → 16–28 dp│
│ almost square        │               │ looks as soft as chip │
╰──────────────────────╯               ╰───────────────────────╯
```

# How to apply

- Map each component size class to a radius token; don't hand-pick per screen.
- Expect the ratio to fall as size grows; check visually, not with one formula.
- Treat role and density as overrides: text fields and dense cards can stay small.
- Nested shapes are a separate rule — see [Nested Corner Radius](/shape/nested-corner-radius.md).
- Pills are the exception: full radius is defined by height, not by a token step — see [Pill Shape](/shape/pill-shape-full-radius.md).

# Common mistakes

- **One radius for everything.** Small things look round, big things look square.
- **A fixed percentage everywhere.** "25% of height" turns a 136 dp button into a 34 dp blob; M3 uses 28 dp.[^m3-button-specs]
- **Copying web px values to Android dp or iOS pt** without checking that platform's scale.
- **Forgetting density.** Large radius on dense cards clips content.[^m3-corner-scale]

# Related

- [Material 3 Shape Scale](/shape/material-3-shape-scale.md) — the token steps used here.
- [Consistent Radius Family](/shape/consistent-radius-family.md) — keep the set of radii small.
- [Nested Corner Radius](/shape/nested-corner-radius.md) — outer = inner + padding.
- [Continuous Corners (Squircle)](/shape/continuous-corners-squircle.md) — curve quality at large radii.
- [Touch Target Size](/spacing/touch-target-size.md) — size drives radius, so size first.

[^m3-corner-scale]: Material Design 3, "Corner radius scale", m3.material.io.
[^m3-button-specs]: Material Design 3, "Buttons — Specs", corner sizes table, m3.material.io.
[^compose-button-tokens]: AndroidX Compose Material 3 token sources (ContainerHeight and ContainerShapeSquare per button size).
[^fluent2-shapes]: Microsoft Fluent 2, "Shapes", fluent2.microsoft.design.
