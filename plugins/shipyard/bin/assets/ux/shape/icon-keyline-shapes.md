---
type: Shape Rule
title: Icon Keyline Shapes
description: Draw icons on a fixed grid with keyline shapes (circle, square, portrait and landscape rectangles) sized so different shapes look equally big, inside a live area with padding.
tags: [shape, grid, consistency, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:21Z }
sources:
  - id: m3-designing-icons
    resource: https://m3.material.io/styles/icons/designing-icons
    title: "Material Design 3 — Icons: Designing icons (sizes, live area, grid and keyline shapes, icon metrics)"
    author: team:google-material
  - id: m1-system-icons
    resource: https://m1.material.io/style/icons.html
    title: "Material Design (2014) — Style: Icons (system and product icon grids)"
    author: team:google-material
  - id: material-symbols
    resource: https://developers.google.com/fonts/docs/material_symbols
    title: "Google Fonts — Material Symbols guide (variable axes FILL, wght, GRAD, opsz)"
    author: team:google-fonts
  - id: hig-sf-symbols
    resource: https://developer.apple.com/design/human-interface-guidelines/sf-symbols
    title: "Apple Human Interface Guidelines — SF Symbols"
    author: team:apple
---

> **Rule:** draw every icon on the same grid. Fit its main form to a keyline shape. The shapes are
> sized so a circle, a square and a rectangle all *look* the same size.

| | |
|---|---|
| **Category** | Shape × consistency |
| **Origin** | Material Design icon grid (2014 onward)[^m1-system-icons]; current form in Material 3[^m3-designing-icons]; Apple's equivalent is SF Symbols weights and scales[^hig-sf-symbols] |
| **Key numbers (Material 3, dp)** | Standard icon **24 × 24 dp**. Other sizes **20, 40, 48 dp**. Live area **20 × 20 dp** with **2 dp** padding. Keylines: square **18 × 18**, circle **⌀ 20**, vertical rectangle **16 w × 20 h**, horizontal rectangle **20 w × 16 h**. Corner radius **2 dp** by default. Stroke **2 dp** (= weight 400).[^m3-designing-icons] |
| **Key numbers (Apple, pt)** | No published dp/pt keyline grid for SF Symbols. **9 weights** (ultralight → black) matched to San Francisco font weights. **3 scales** (small, medium, large) defined relative to the font's cap height.[^hig-sf-symbols] |

# What it says

An icon **grid** is a fixed square canvas. The **trim area** is the whole 24 × 24 dp file. The
**live area** is the inner 20 × 20 dp where content belongs. The 2 dp **padding** around it is for
extra visual weight only. Nothing goes past the trim.[^m3-designing-icons]

**Keyline shapes** are guide outlines on the grid. A round icon fills the 20 dp circle. A boxy icon
fills the 18 dp square. Tall and wide icons use the 16 × 20 dp rectangles.[^m3-designing-icons]

Apple works from text, not a dp grid. A symbol takes the weight of the text next to it, and its
scale is set against the font's cap height. The size is in **points (pt)**, the same as the text.[^hig-sf-symbols]

# Why it works

Shapes with the same bounding box do not look the same size. A circle has less area than the square
that holds it, so it looks smaller. A square shows the most ink at its corners, so it looks bigger.
Material sizes for this: the circle spans the full **20 dp** live area and the square only
**18 dp**.[^m3-designing-icons] The rectangles give up width or height for the same reason. This is
**optical sizing** (sizing by how big a shape looks, not by its measurements), and it is why a row of
mixed icons looks even.

A fixed stroke and corner radius do the same job for line weight. Material uses 2 dp strokes and
2 dp outer corners. Inner corners stay square in the outlined style.[^m3-designing-icons] Material
Symbols adds an **optical size** axis (`opsz`, 20–48 dp). It changes stroke thickness with display
size so the icon looks the same weight when bigger or smaller.[^material-symbols]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** payment method row (cash, card, mobile wallet) at 48 dp | Circle coin icon drawn to 18 dp, square card icon drawn to 20 dp — coin looks tiny, card looks heavy | Coin on the 20 dp circle keyline, card on the 20 × 16 dp landscape rectangle, all scaled ×2 on the 48 dp grid with `opsz` 48 | A customer at ~5 ft reads the three choices as equal options; nothing looks "recommended" by accident |
| **Mobile app** bottom navigation (Android) | Mixed icon packs: one at 22 dp live area, another at 18 dp, strokes 1.5 vs 2 dp | All from Material Symbols, 24 dp, weight 400, 2 dp stroke | Tabs look like one set; no tab looks selected when it isn't |
| **Website** toolbar | SVGs exported from different tools, some filling the full 24 px viewBox | Custom icons redrawn on the 24 dp keyline template, content inside 20 × 20 | Even rhythm, aligned baselines |
| **iOS app** list with SF Symbols next to body text | Symbol forced to a fixed 24 pt frame, weight regular next to semibold text | Symbol uses text style + matching weight, scale `.medium` | Icon and label look like one unit at every Dynamic Type size |
| **Car UI / dashboard** at 48 dp | 24 dp icon scaled up ×2 (strokes 4 dp, looks bold) | `opsz` 48 variant, thinner relative strokes | Same perceived weight as the small icons |

# Visual

```
 24 dp trim, 20 dp live area, 2 dp padding (Material 3)

 ┌────────────────────────┐   circle ⌀20      square 18×18
 │ ┌────────────────────┐ │     .-""-.          ┌──────┐
 │ │                    │ │    /      \         │      │
 │ │   live 20 × 20     │ │   |        |        │      │
 │ │                    │ │    \      /         └──────┘
 │ └────────────────────┘ │     '-..-'
 └────────────────────────┘   portrait 16w×20h   landscape 20w×16h
   ↑2 dp padding each side
```

# How to apply

- Start custom icons from Material's 24 dp keyline template. Snap points "on pixel".[^m3-designing-icons]
- Pick one keyline per icon from its main form. Do not fill the 24 dp trim.
- Keep stroke 2 dp and corner 2 dp across a set. Don't round strokes ≤ 2 dp wide.[^m3-designing-icons]
- For bigger icons (40/48 dp), use the matching optical size, not a scaled 24 dp file.[^material-symbols]
- On Apple platforms, size symbols by text style and match the text weight. Use the scale, not
  a frame, to change emphasis.[^hig-sf-symbols]
- The touch target is separate. A 24 dp icon on a kiosk still sits in a much larger button.

# Common mistakes

- Older sources disagree on padding. The 2014 page says "20dp x 20dp live area, with 4dp of
  padding" in one place and "4px of empty space" in another.[^m1-system-icons] 24 − 20 = 4 dp in
  total, so 2 dp per side. Material 3 says 2 dp.[^m3-designing-icons]
- Treating keylines as a cage. They are guides. Content may go into the padding when it needs the
  extra weight.[^m3-designing-icons]
- Mixing styles (outlined, rounded, sharp) in one set. Corner rules differ per style.[^m3-designing-icons]
- Applying dp keyline numbers to SF Symbols. Apple publishes no such grid; follow text metrics.[^hig-sf-symbols]

# Related

- [Optical Alignment and Spacing](/spacing/optical-alignment.md) — same idea for placement.
- [Consistent Radius Family](/shape/consistent-radius-family.md) — the 2 dp icon corner is part of the family.
- [Touch Target Size](/spacing/touch-target-size.md) — icon size ≠ target size.
- [Law of Similarity](/laws/law-of-similarity.md) — consistent keylines make a set read as one.

[^m3-designing-icons]: Material Design 3, Icons → Designing icons (retrieved 2026-10-01).
[^m1-system-icons]: Material Design (2014), Style → Icons, "System icons" section.
[^material-symbols]: Google Fonts, Material Symbols guide, `opsz` 20–48 dp, `wght` 100–700.
[^hig-sf-symbols]: Apple HIG, SF Symbols — weights and scales.
