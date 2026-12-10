---
type: Spacing Rule
title: Vertical Rhythm
description: Keep line heights and vertical gaps on one small repeating step so text and blocks stack at a steady, predictable beat down the screen.
tags: [spacing, typography, grid, consistency, platform-material]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:02:25Z }
sources:
  - id: material-1-metrics
    resource: https://m1.material.io/layout/metrics-keylines.html
    title: "Material Design 1 — Metrics & keylines (baseline grids). Google (no longer maintained)"
    author: team:google-material-design
  - id: androidx-type-scale-tokens
    resource: https://github.com/androidx/androidx/blob/1209fce99d3e46f6b74ca64c3d43d352881d8140/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/tokens/TypeScaleTokens.kt
    title: "Jetpack Compose Material 3 — TypeScaleTokens.kt (androidx-main @ 1209fce99d)"
    author: team:android-jetpack
  - id: apple-hig-typography
    resource: https://developer.apple.com/design/human-interface-guidelines/typography
    title: "Apple Human Interface Guidelines — Typography (Dynamic Type sizes)"
    author: team:apple-design
  - id: w3c-css-inline-3
    resource: https://www.w3.org/TR/css-inline-3/
    title: "CSS Inline Layout Module Level 3 — W3C Working Draft, 18 December 2024 (text-box-trim, text-box-edge)"
    author: team:w3c-csswg
  - id: wcag-1412
    resource: https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html
    title: "Understanding WCAG 2.2 SC 1.4.12 Text Spacing"
    author: team:w3c-wai
---

> **Rule:** pick one small vertical step (usually 4 dp/pt/px) and make every line height and every vertical gap a whole multiple of it.

| | |
|---|---|
| **Category** | Spacing and typography |
| **Origin** | Print baseline grids; on screens, Material Design 1 fixed it as "Type aligns to a 4dp baseline grid" and "All components align to an 8dp square baseline grid"[^material-1-metrics] |
| **Key numbers** | **Android / Material 3:** every M3 type-scale line height is a multiple of 4 sp — e.g. Body Large 16/24 sp, Body Medium 14/20 sp, Title Large 22/28 sp, Headline Large 32/40 sp, Display Large 57/64 sp.[^androidx-type-scale-tokens] **Apple iOS:** the default (Large) Dynamic Type ramp is *not* on a 4 pt step — Body 17/22 pt, Title 3 20/25 pt, Large Title 34/41 pt.[^apple-hig-typography] **Web accessibility:** content must survive a user override to line height 1.5× and paragraph spacing 2× font size (WCAG 1.4.12, AA).[^wcag-1412] |

# What it says

**Vertical rhythm** is the even beat you see when every line of text and every gap between blocks
is a multiple of the same base unit. The base unit is usually 4 (Material's type baseline) inside a
coarser 8 grid for components.[^material-1-metrics] Headings, body text, list rows and section gaps
then all land on the same invisible ruled lines, so the page reads as one system rather than a pile
of parts.

# Why it works

A steady step makes spacing predictable: the eye learns the beat and spots breaks in it as meaning
("new section") rather than noise. It also makes design tokens simple — one scale (4, 8, 12, 16, 24…)
covers both type and layout. The catch is that a text box is taller than the letters in it: line
height adds half-leading above and below, and font ascent/descent add more room for accents. CSS now
names this directly — "all this extra spacing interferes with visual alignment and with control over
effective (visually-apparent) spacing" — and adds `text-box-trim` / `text-box-edge` (`cap`,
`alphabetic`, `ex`, `text`) to trim it.[^w3c-css-inline-3]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item list | Rows use 22 dp, 30 dp, 18 dp gaps picked by eye; headline is 32 sp on a 37 sp line | Headline 32/40 sp, rows 16/24 sp body, gaps 16 dp and 24 dp only | A customer scanning six items from ~5 ft away sees evenly spaced rows and does not misread which price belongs to which item |
| **Mobile app** (Android, Compose) | Custom `lineHeight = 1.3.em` on every text; card padding 13 dp | Use `MaterialTheme.typography` tokens (all 4 sp multiples) and 8/16 dp padding | Cards line up across the list; scrolling feels calm |
| **Mobile app** (iOS) | Forcing iOS Body 17 pt onto a 24 pt line "to hit the 4 pt grid" | Keep Apple's 17/22 pt Dynamic Type leading; put the rhythm into the gaps between blocks (8, 16, 24 pt) | Text keeps Apple's tuned spacing and still scales with Dynamic Type |
| **Website** article | `margin-top: 1.1em` on h2, `0.9em` on p, `line-height: 1.35` | Body 16/24 px, h2 24/32 px, block gaps 24/48 px; `text-box-trim` on headings so the visible cap height sits on the step | Paragraphs and headings stack evenly; a user's 1.5× line-height override (WCAG 1.4.12) does not overlap or clip text |
| **Receipt / dashboard** | Mixed 7 px and 11 px row gaps in a totals table | Every row 20 px, every group gap 8 px | Totals columns line up; the eye tracks across rows |

# Visual

```
4-unit baseline (each ─ is 4)

❌ ad-hoc                            ✅ on rhythm
─────────────────────               ─────────────────────
Headline 32/37                      Headline 32/40   (10 × 4)
 (gap 13)                           ─────── gap 16 ── (4 × 4)
Body 16/22                          Body 16/24       (6 × 4)
 (gap 9)                            ─────── gap 8 ─── (2 × 4)
Body 16/22                          Body 16/24
```

# How to apply

- Choose the step: 4 for type, 8 for component sizes and gaps (Material's split).[^material-1-metrics]
- Take line heights from the platform ramp — on Android the M3 tokens are already 4 sp multiples.[^androidx-type-scale-tokens]
- On iOS do not fight Dynamic Type leading; keep the rhythm in block spacing instead.[^apple-hig-typography]
- Space blocks in multiples of the step (8, 16, 24, 32, 48) — see [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md).
- Trim the text box where the platform allows it: CSS `text-box-trim`[^w3c-css-inline-3]; in Compose, `LineHeightStyle(trim = …)` trims the extra line-height space at the first line's top and last line's bottom.
- Check at large text sizes and with a 1.5× line-height override; rhythm may bend, content must not break.[^wcag-1412]
- On a kiosk, test from standing distance — rhythm errors that look minor on a monitor are obvious on a large panel.

# Common mistakes

- **Expecting the grid to survive font scaling.** M3 line heights are in sp, layout is in dp. At a 1.3× font scale a 24 sp line becomes 31.2 dp (24 × 1.3) — no longer a 4 dp multiple. Treat rhythm as a default, not a law; never clip text to keep it.
- **Measuring the box, not the ink.** Two blocks 16 dp apart can *look* 24 dp apart because of half-leading. Trim or compensate.
- **Forcing Apple text onto a 4 pt ramp.** Apple's own leading (17/22 pt) ignores it.[^apple-hig-typography]
- **Rhythm over hierarchy.** A larger gap before a new section is a deliberate break in the beat — that is the point, see [Law of Proximity](/laws/law-of-proximity.md).
- **Confusing this with the baseline grid.** The [4-Point Baseline Grid](/spacing/four-point-baseline-grid.md) is the tool; vertical rhythm is the result you see.

# Related

- [4-Point Baseline Grid](/spacing/four-point-baseline-grid.md) — the grid most rhythms sit on.
- [8-Point Grid](/spacing/eight-point-grid.md) — the coarser step for components and gaps.
- [Line Height](/spacing/line-height.md) — choosing the line height before snapping it.
- [Text Spacing (WCAG 1.4.12)](/spacing/text-spacing-wcag.md) — the user override your rhythm must tolerate.
- [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) — encoding the step as tokens.
- [Law of Proximity](/laws/law-of-proximity.md) — why section gaps must be bigger than line gaps.

[^material-1-metrics]: Google, Material Design 1, "Metrics & keylines — Baseline grids" (archived guidance, no longer maintained).
[^androidx-type-scale-tokens]: AOSP, `compose/material3/.../tokens/TypeScaleTokens.kt`, androidx-main at commit 1209fce99d.
[^apple-hig-typography]: Apple, Human Interface Guidelines, "Typography" — iOS/iPadOS Dynamic Type sizes, Large (default) table.
[^w3c-css-inline-3]: W3C, CSS Inline Layout Module Level 3, Working Draft 18 December 2024, §text-box-trim / text-box-edge.
[^wcag-1412]: W3C WAI, Understanding SC 1.4.12 Text Spacing (Level AA).
