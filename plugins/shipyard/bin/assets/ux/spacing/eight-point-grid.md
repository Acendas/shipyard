---
type: Spacing Rule
title: 8-Point Grid
description: Size and space UI elements in multiples of 8 (8, 16, 24, 32…) so layouts stay consistent and render on whole pixels at common screen densities.
tags: [spacing, grid, consistency, platform-material, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:54:01Z }
sources:
  - id: spec-fm-8pt
    resource: https://spec.fm/specifics/8-pt-grid
    title: "The 8-Point Grid (Spec.fm)"
    author: human:bryn-jackson
  - id: tanzu-8pt-intro
    resource: https://blogs.vmware.com/tanzu/intro-to-the-8-point-grid-system-2
    title: "Intro to the 8-Point Grid System (VMware Tanzu blog, 14 Dec 2016)"
    author: team:vmware-tanzu
  - id: m3-spacing-tokens
    resource: https://m3.material.io/styles/spacing/tokens
    title: "Material Design 3 — Spacing: Tokens"
    author: team:google-material
  - id: m2-spacing-methods
    resource: https://m2.material.io/design/layout/spacing-methods.html
    title: "Material Design 2 — Spacing methods (baseline grid, padding, keylines)"
    author: team:google-material
  - id: apple-layout-margins
    resource: https://developer.apple.com/documentation/uikit/uiview/directionallayoutmargins
    title: "UIKit — UIView.directionalLayoutMargins"
    author: team:apple
---

> **Rule:** Make every size, padding, gap and margin a multiple of 8 — 8, 16, 24, 32, 48… — and
> drop to 4 (or 2) only for small inner details.

| | |
|---|---|
| **Category** | Spacing & rhythm |
| **Origin** | Named and popularised by Bryn Jackson's Spec.fm article "The 8-Point Grid"[^spec-fm-8pt] (publication year (unverified): sources disagree between 2014 and 2015) |
| **Key numbers** | **Android / Material 3:** base unit `space100` = **8 dp**; main units are multiples of 8 dp, with nested units 2, 4, 6, 10 dp[^m3-spacing-tokens]. **Material 2:** "All components align to an 8dp square baseline grid"; icons and type may use 4 dp[^m2-spacing-methods]. **iOS UIKit:** default subview layout margins are **8 pt** per side[^apple-layout-margins]. |

# What it says

Pick one base unit — 8 — and build every measurement from it. A button is 48 tall, not 45; the
gap between cards is 16, not 15; a section break is 32, not 30. Units: **dp** (Android
density-independent pixel), **pt** (Apple point) and CSS **px** are all "1× logical" units, so the
same 8-step works on each platform.

Material 3 writes this down as tokens: `md.sys.measurement.space100` is 8 dp, and the scale runs
from `space0` (0) to `space900` (72 dp)[^m3-spacing-tokens]. See
[Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) for the full list.

# Why it works

- **Fewer choices.** Designers and developers pick from a short list instead of debating 13 vs 14.
  "Fewer decisions = less time"[^spec-fm-8pt].
- **Whole pixels.** On a 1.5× screen an odd value lands on a half pixel — "Scaling 5px by 1.5x will
  result in a half pixel offset"[^tanzu-8pt-intro]. 8 × 1.5 = 12, 8 × 0.75 = 6: still whole.
- **Screens divide by 8.** "Most popular screen sizes are divisible by 8 on at least one
  axis"[^spec-fm-8pt].
- **Visible rhythm.** Repeated 8-steps make alignment errors easy to spot and keep components
  from different teams fitting together.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** product list, customer standing ~5 ft away | Tiles 90 dp tall, 10 dp gaps, 18 dp side padding chosen by eye | Tiles 96 dp tall, 16 dp gaps, 24 dp side padding | Rows line up with the Pay button below; the screen reads as one ordered list, even with outdoor glare washing out borders |
| **Mobile app** settings list (Android) | Row 50 dp, icon inset 15 dp | Row 56 dp, icon inset 16 dp — Material 2 shows 56 dp app bar and 8 dp-aligned heights[^m2-spacing-methods] | Icons and text form a straight column; no 1 px shimmer on a 1.5× phone |
| **Website** pricing cards (CSS px) | `padding: 13px 22px; gap: 30px` | `padding: 16px 24px; gap: 32px` | Cards align with the header grid; edits stay consistent across pages |
| **iOS app** form (pt) | Custom 7 pt margins on text fields | Keep UIKit's 8 pt default margins[^apple-layout-margins] | Fields line up with system controls and table cells |
| **Dashboard** on a desktop monitor | Widget gutters of 20, 22 and 25 px | 24 px gutters everywhere | Columns scan cleanly; no "almost aligned" edges |

# Visual

```
 ❌ by eye                         ✅ 8-point
 ┌──────────────┐ 10              ┌──────────────┐ 16
 │  Drip coffee │                 │  Drip coffee │
 └──────────────┘ 13              └──────────────┘ 16
 ┌──────────────┐                 ┌──────────────┐
 │  Meal box    │ 90 tall         │  Meal box    │ 96 tall (12 × 8)
 └──────────────┘                 └──────────────┘
 18 ← side pad                    24 ← side pad (3 × 8)
```

# How to apply

- Set the base unit to 8 in your design tool's nudge and layout grid.
- Use spacing tokens, not raw numbers (Compose: M3 spacing tokens are Compose-only per
  m3.material.io[^m3-spacing-tokens]).
- Allow 4 dp / 4 pt for icon padding, small chips and type baselines — see
  [4-Point Baseline Grid](/spacing/four-point-baseline-grid.md).
- Size **containers** to the grid; let text inside centre itself (Material 2 allows type off-grid
  when centred in a component[^m2-spacing-methods]).
- Pair it with [Internal ≤ External](/spacing/internal-external-spacing-rule.md) to decide *which*
  multiple goes where.

# Common mistakes

- **Forcing 8 on everything.** A 1 px divider or 2 dp focus offset is fine. Material itself defines
  2, 4, 6 and 10 dp nested units[^m3-spacing-tokens].
- **Grid without hierarchy.** Using 16 everywhere is "on grid" but flat — vary the multiple to
  group things.
- **Confusing units.** 8 dp ≠ 8 physical px on a 3× phone (it is 24 px). Spec in dp/pt, not
  device px.
- **Ignoring text growth.** Fixed 8-multiple heights can clip text at large font scales; keep the
  8-step padding and let the container's height grow with the text.

# Related

- [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) — the named steps built on 8.
- [4-Point Baseline Grid](/spacing/four-point-baseline-grid.md) — the half-step for type and icons.
- [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md) — the page-level grid.
- [Vertical Rhythm](/spacing/vertical-rhythm.md) — consistent vertical steps.
- [Touch Target Size](/spacing/touch-target-size.md) — 48 dp targets fall on the grid.

[^spec-fm-8pt]: Bryn Jackson, "The 8-Point Grid", Spec.fm.
[^tanzu-8pt-intro]: VMware Tanzu, "Intro to the 8-Point Grid System" (2016).
[^m3-spacing-tokens]: Material Design 3, Spacing — Tokens.
[^m2-spacing-methods]: Material Design 2, Spacing methods.
[^apple-layout-margins]: Apple, UIKit `directionalLayoutMargins`.
