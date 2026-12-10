---
type: Spacing Rule
title: 4-Point Baseline Grid
description: Set line heights and text positions in multiples of 4 so type sits on a shared baseline rhythm inside an 8-point layout.
tags: [spacing, grid, typography, platform-material, accessibility]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:54:01Z }
sources:
  - id: m2-spacing-methods
    resource: https://m2.material.io/design/layout/spacing-methods.html
    title: "Material Design 2 — Spacing methods (8dp and 4dp baseline grids)"
    author: team:google-material
  - id: m3-type-scale-tokens
    resource: https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/tokens/TypeScaleTokens.kt
    title: "Jetpack Compose Material 3 TypeScaleTokens.kt (generated from M3 tokens, v0_103)"
    author: team:android-jetpack
  - id: spec-fm-8pt
    resource: https://spec.fm/specifics/8-pt-grid
    title: "The 8-Point Grid (Spec.fm)"
    author: human:bryn-jackson
  - id: wcag-1412
    resource: https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html
    title: "Understanding SC 1.4.12: Text Spacing (WCAG 2.2, Level AA)"
    author: team:w3c-wai
---

> **Rule:** Give every text style a line height that is a multiple of 4, so lines of text step down
> the screen in 4-unit beats that also fit the 8-point layout.

| | |
|---|---|
| **Category** | Spacing & rhythm (typography) |
| **Origin** | Print baseline grids, carried into UI by Material Design ("Type aligns to the 4dp baseline grid")[^m2-spacing-methods] and the 8 pt grid practice ("combine my 8pt UI grid with a 4pt baseline grid")[^spec-fm-8pt] |
| **Key numbers** | **Android / Material:** icons, type and some inner elements align to a **4 dp** grid; components to **8 dp**[^m2-spacing-methods]. **M3 line heights (sp):** 16, 20, 24, 28, 32, 36, 40, 44, 52, 64 — all multiples of 4[^m3-type-scale-tokens]. **WCAG 1.4.12 (AA):** content must survive line height ≥ 1.5 × font size and paragraph spacing ≥ 2 × font size[^wcag-1412]. |

# What it says

A **baseline** is the invisible line letters sit on. A **baseline grid** is a set of horizontal
lines every N units; text baselines snap to them. With N = 4, a 16 sp body style gets a 24 sp line
height (6 × 4), a 22 sp title gets 28 sp (7 × 4)[^m3-type-scale-tokens].

Four is used for type (not 8) because 8 is too coarse: 14 sp text would jump from 16 to 24 line
height with nothing in between. Four gives 20.

# Why it works

- Blocks of text in neighbouring columns line up across the gutter, which the eye reads as order.
- Because 4 divides 8, text blocks still end on the 8-point layout grid after an even number of
  lines (two 20 sp lines = 40).
- Designers stop nudging text by 1–3 units; heights become predictable for developers.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** order summary, two columns ("Latte × 2" / "$5.50") | Left column 18 sp text on 25 sp lines, right on 22 sp | Both columns use 24 sp text on a 32 sp line height (8 × 4)[^m3-type-scale-tokens] | Each label lines up with its price; a customer scanning at arm's length doesn't pair "Latte" with the wrong amount |
| **Mobile app** chat bubble (Android) | 14 sp text on 19 sp lines | Body Medium: 14 sp on 20 sp[^m3-type-scale-tokens] | Bubble heights fall on even steps; timestamps align with message lines |
| **Website** article with a sidebar (CSS) | Body `line-height: 1.4` on 15 px → 21 px | 16 px on 24 px; sidebar 14 px on 20 px | Paragraphs in main and sidebar share baselines every 120 px (LCM of 24 and 20) |
| **Receipt printout** from the kiosk | Lines spaced by the printer default | Line pitch fixed to a 4-multiple of the printer's dot row (unverified for any specific printer) | Totals line up with item rows on the paper |
| **Accessibility override** (any web UI) | Text locked into a fixed-height 40 px row | Row height grows when a user sets line height to 1.5×[^wcag-1412] | No clipped or overlapping text for low-vision users |

# Visual

```
 4-unit lines ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─
 ─────────────────────────────────────────  baseline 1   (24 = 6×4)
 Drip coffee                    $2.75
 ─────────────────────────────────────────  baseline 2   (48)
 Meal box                       $7.00
 ─────────────────────────────────────────  baseline 3   (72)
 ❌ 25-unit lines drift: 25 → 50 → 75 → off the 8-grid after 1 line
```

# How to apply

- Use your platform's type scale as-is; Material 3 line heights are already 4-multiples[^m3-type-scale-tokens].
- Custom style? Pick line height = font size × ~1.2–1.5, then round **up** to the next 4.
- Put padding between text blocks in 8s (layout grid), line heights in 4s (baseline grid).
- Centred text in a button or list row may sit off the 4 grid; Material 2 explicitly allows this[^m2-spacing-methods].
- Test with WCAG 1.4.12 spacing overrides: containers must grow, not clip[^wcag-1412].

# Common mistakes

- **Treating the grid as a cage.** A strict baseline grid breaks when the user changes text spacing
  or font scale. The grid is the default, not a lock; WCAG 1.4.12 wins[^wcag-1412].
- **Confusing line height with baseline.** Snapping text-box tops to 4 is not the same as snapping
  baselines; fonts with different ascenders shift.
- **Mixing grids.** A 5 pt baseline beside an 8 pt layout never re-aligns cleanly.
- **Assuming 1.5 line height is required in design.** WCAG requires content to *survive* a 1.5 user
  override, not that you author 1.5 (M3 Body Medium is 20/14 ≈ 1.43)[^m3-type-scale-tokens].

# Related

- [8-Point Grid](/spacing/eight-point-grid.md) — the layout grid this half-step nests in.
- [Line Height](/spacing/line-height.md) — choosing the ratio before rounding to 4.
- [Vertical Rhythm](/spacing/vertical-rhythm.md) — the effect a baseline grid creates.
- [Text Spacing (WCAG 1.4.12)](/spacing/text-spacing-wcag.md) — the override the grid must survive.

[^m2-spacing-methods]: Material Design 2, Spacing methods — baseline grid.
[^m3-type-scale-tokens]: Jetpack Compose Material 3 `TypeScaleTokens.kt`.
[^spec-fm-8pt]: Bryn Jackson, "The 8-Point Grid", Spec.fm.
[^wcag-1412]: W3C, Understanding SC 1.4.12 Text Spacing.
