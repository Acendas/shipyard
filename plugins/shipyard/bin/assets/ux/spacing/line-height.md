---
type: Spacing Rule
title: Line Height
description: Set body-text line height around 1.5× the font size so the eye can find the next line — WCAG asks for 1.5 at AAA and for layouts that survive 1.5 at AA.
tags: [typography, spacing, accessibility, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:58:14Z }
sources:
  - id: wcag22-1-4-8
    resource: https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html
    title: "Understanding Success Criterion 1.4.8: Visual Presentation — WCAG 2.2"
    author: team:w3c-wai
  - id: wcag21-1-4-12
    resource: https://www.w3.org/WAI/WCAG21/Understanding/text-spacing.html
    title: "Understanding Success Criterion 1.4.12: Text Spacing — WCAG 2.1"
    author: team:w3c-wai
  - id: m3-type-tokens
    resource: https://github.com/androidx/androidx/blob/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/tokens/TypeScaleTokens.kt
    title: "Jetpack Compose Material 3 — TypeScaleTokens.kt (Material 3 type scale values)"
    author: team:google-androidx
  - id: apple-hig-typography
    resource: https://developer.apple.com/design/human-interface-guidelines/typography
    title: "Apple Human Interface Guidelines — Typography (Dynamic Type sizes)"
    author: team:apple
---

> **Rule:** give body text a line height of about 1.5× its font size; headings can be tighter.

| | |
|---|---|
| **Category** | Typography spacing |
| **Also called** | leading (print), `line-height` (CSS), `lineHeight` (Compose) |
| **WCAG 1.4.8 (AAA)** | line spacing "at least space-and-a-half within paragraphs"; paragraph spacing at least 1.5× the line spacing[^wcag22-1-4-8] |
| **WCAG 1.4.12 (AA)** | no loss of content when the user sets line height to at least 1.5× the font size[^wcag21-1-4-12] |
| **Material 3 (Android)** | Body Large 16 sp / 24 sp line height (1.5×); Body Medium 14 sp / 20 sp (≈1.43×); Display Large 57 sp / 64 sp (≈1.12×)[^m3-type-tokens] |
| **Apple (iOS, Large default)** | Body 17 pt / 22 pt leading (≈1.29×); Large Title 34 pt / 41 pt (≈1.21×)[^apple-hig-typography] |

# What it says

**Line height** is the distance from one line of text to the next, usually given as a multiple of the
font size. WCAG's AAA criterion 1.4.8 asks for at least 1.5 within paragraphs.[^wcag22-1-4-8] The AA
criterion 1.4.12 does not set your default; it requires that the layout still works when a user
overrides line height to 1.5×.[^wcag21-1-4-12]

Platforms ship their own defaults. Material 3 body text sits at 1.5× (16/24 sp), while Apple's iOS
Body style is tighter at 17/22 pt.[^m3-type-tokens][^apple-hig-typography] Both tighten the ratio as
size grows: large display text needs less relative leading than small body text.

# Why it works

When lines are too tight, ascenders and descenders crowd each other and the eye can land on the wrong
line during the return sweep. People with reading disabilities or low vision have more trouble
tracking lines, which is why WCAG ties wider spacing to these users.[^wcag22-1-4-8] Too loose has the
opposite cost: lines stop reading as one paragraph and the block looks like a list. Line height and
[Line Length (Measure)](/spacing/line-length.md) trade off — common typographic practice gives longer
lines more leading so the eye can find the next line start (unverified: no primary source checked).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** price terms screen | 24 px text at 1.1× line height, read by a standing customer in outdoor glare | Same text at about 1.5× line height, short paragraphs | Customer can follow multi-line terms without losing their place |
| **Mobile app** (Android) | Custom body style 16 sp / 18 sp | Material Body Large 16 sp / 24 sp[^m3-type-tokens] | Long descriptions read comfortably |
| **Website** article | `line-height: 1.2` on 18 px body copy | `line-height: 1.5` (unitless) on body, about 1.2 on large headings | Meets WCAG 1.4.8 for body text; headings stay compact |
| **iOS app** | Hard-coded 17 pt text with 17 pt line height | System Body style (17/22 pt) that scales with Dynamic Type[^apple-hig-typography] | Leading grows with the user's text-size setting |
| **Button label** (two lines) | Fixed-height button clips the second line when the user raises line height | Button height grows with content | Passes 1.4.12 — no clipped labels[^wcag21-1-4-12] |

# Visual

```
❌ 1.1×                         ✅ 1.5×
Buy a large latte for         Buy a large latte for
today and refill once       
within 90 minutes.            today and refill once

                              within 90 minutes.
```

# How to apply

- Body text: start at about 1.5× the font size (web, Android); accept Apple's built-in text styles on iOS.
- Headings and display text: tighten toward about 1.1–1.25×, following the platform type scale.
- Use unitless `line-height` on the web so it scales with font size.
- Use the platform text styles (Material type scale, Apple Dynamic Type) rather than hand-set values.
- Never fix the height of text containers; let them grow when the user raises line height (WCAG 1.4.12).
- On a 4-point baseline grid, round line heights to multiples of 4 — see
  [4-Point Baseline Grid](/spacing/four-point-baseline-grid.md).

# Common mistakes

- **Reading 1.4.12 as a design default.** It is an override test; your default can differ, but the
  layout must survive 1.5×.[^wcag21-1-4-12]
- **One ratio for all sizes.** 1.5× on 57 sp display text looks broken; platforms use about 1.1× there.[^m3-type-tokens]
- **Mixing units.** Material line heights are in sp, Apple's in pt, CSS in px or unitless.
- **Fixed-height cards and buttons** that clip text when spacing grows.

# Related

- [Line Length (Measure)](/spacing/line-length.md) — longer lines need more leading.
- [Text Spacing (WCAG 1.4.12)](/spacing/text-spacing-wcag.md) — the full user-override test.
- [Vertical Rhythm](/spacing/vertical-rhythm.md) — line height as the base unit of rhythm.
- [4-Point Baseline Grid](/spacing/four-point-baseline-grid.md) — snapping line heights to a grid.
- [Information Density](/spacing/information-density.md) — leading as a density lever.

[^wcag22-1-4-8]: W3C WAI, Understanding SC 1.4.8 Visual Presentation, WCAG 2.2.
[^wcag21-1-4-12]: W3C WAI, Understanding SC 1.4.12 Text Spacing, WCAG 2.1.
[^m3-type-tokens]: androidx, Compose Material 3 `TypeScaleTokens.kt` (BodyLarge, BodyMedium, DisplayLarge).
[^apple-hig-typography]: Apple, Human Interface Guidelines — Typography, iOS/iPadOS Dynamic Type sizes, Large (default).
