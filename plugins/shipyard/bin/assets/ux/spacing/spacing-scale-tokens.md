---
type: Spacing Rule
title: Spacing Scale and Tokens
description: Use a short, named set of spacing values (tokens) instead of raw numbers, so spacing stays consistent and can adapt to density and screen size in one place.
tags: [spacing, consistency, platform-material, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:54:01Z }
sources:
  - id: m3-spacing-tokens
    resource: https://m3.material.io/styles/spacing/tokens
    title: "Material Design 3 — Spacing: Tokens"
    author: team:google-material
  - id: m3-applying-spacing
    resource: https://m3.material.io/styles/spacing/applying-spacing
    title: "Material Design 3 — Spacing: Applying spacing"
    author: team:google-material
  - id: carbon-spacing
    resource: https://www.carbondesignsystem.com/building-blocks/foundations/spacing/overview
    title: "IBM Carbon Design System — Spacing"
    author: team:ibm-carbon
  - id: m3-spacing-overview
    resource: https://m3.material.io/styles/spacing/overview
    title: "Material Design 3 — Spacing: Overview"
    author: team:google-material
---

> **Rule:** Pick spacing from a small named scale (`space200`, `$spacing-05`), never from a
> free-typed number — and change the token, not the screens, when spacing must adapt.

| | |
|---|---|
| **Category** | Spacing & consistency |
| **Origin** | Design-token practice in design systems; Material 3 system spacing tokens[^m3-spacing-tokens], IBM Carbon spacing scale[^carbon-spacing] |
| **Key numbers** | **Material 3 (Android, Jetpack Compose only):** `space100` = **8 dp**; 18 steps from 0 to 72 dp[^m3-spacing-tokens]. **IBM Carbon (web, px/rem):** 13 steps from 2 px to 160 px[^carbon-spacing]. |

# What it says

A **spacing scale** is a fixed list of allowed distances. A **design token** is a named variable
that holds one of them (`md.sys.measurement.space200` → 16 dp). Components point at tokens, tokens
resolve to values: change the token once and every screen follows[^m3-applying-spacing].

## Material 3 system spacing tokens (dp)

Source: m3.material.io, which notes "the spacing system tokens are only used on Jetpack
Compose"[^m3-spacing-tokens].

| Token | dp | | Token | dp |
|---|---|---|---|---|
| space0 | 0 | | space250 | 20 |
| space25 | 2 | | space300 | 24 |
| space50 | 4 | | space400 | 32 |
| space75 | 6 | | space450 | 36 |
| space100 | 8 | | space500 | 40 |
| space125 | 10 | | space600 | 48 |
| space150 | 12 | | space700 | 56 |
| space175 | 14 | | space800 | 64 |
| space200 | 16 | | space900 | 72 |

The number is a multiplier of 8 dp × 100 (space150 = 1.5 × 8 = 12 dp). Custom steps follow the same
pattern: "space225 = 18dp (8dp x 2.25)"[^m3-applying-spacing].

## IBM Carbon spacing scale (web, px)

`$spacing-01`…`$spacing-13` = **2, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96, 160 px** (0.125–10
rem), built on "multiples of two, four, and eight"[^carbon-spacing]. Carbon tokens do **not** change
with screen size; at breakpoints you "jump a step" on the scale instead[^carbon-spacing].

# Why it works

- **Consistency for free.** Fewer allowed values → fewer mismatches between teams.
- **Steps that grow.** Both scales get coarser as values grow (2-dp steps at the small end, 8–16 at
  the large end), matching how we perceive differences: 4 vs 8 is obvious, 64 vs 68 is not.
- **One place to adapt.** Material maps component spacing to system tokens so products can remap
  for "form factor or density"[^m3-applying-spacing].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** (Compose) cart screen | `Modifier.padding(18.dp)` here, `20.dp` there, `22.dp` in the ADA layout | Custom `kioskContentPadding` = space300 (24 dp); ADA layout remaps it to space400 (32 dp) | Every screen shifts together when the ADA layout is on; no screen is left cramped for a wheelchair user reaching up |
| **Mobile app** button customisation | Designers hand-edit 40 screens to make buttons taller | Remap "button top padding" from space125 to space200 — Material's own example[^m3-applying-spacing] | Taller buttons everywhere in one release |
| **Website** (Carbon) data table at 768 px | Ad-hoc `padding-right: 13px` media query | `$spacing-05` (16 px) at 1440 px → `$spacing-03` (8 px) at 768 px, jumping steps per Carbon FAQ[^carbon-spacing] | Table stays readable on a tablet without new magic numbers |
| **Design hand-off** | Redline says "17 px" | Redline says `space200` | Developer types the token; QA checks the token, not the pixel |
| **Dense admin dashboard** | Separate stylesheet with its own numbers | Same tokens, compact density remaps vertical padding only[^m3-applying-spacing] | Power users get density, layouts stay aligned |

# Visual

```
 component attr        system token        value
 ┌──────────────────┐   ┌────────────┐   ┌───────┐
 │ button.topPadding│──▶│ space125   │──▶│ 10 dp │   default
 └──────────────────┘   └────────────┘   └───────┘
            remap ──▶   │ space200   │──▶│ 16 dp │   taller buttons, one change
```

# How to apply

- Adopt your platform's scale first (M3 on Android Compose, Carbon or similar on web); add
  custom steps only with a named reason.
- Name tokens by role on top of the scale (`cardPadding` → `space200`) for patterns you repeat[^m3-applying-spacing].
- Use padding and gap tokens on parents, margins rarely ("Material rarely uses margins in
  components")[^m3-spacing-overview].
- Keep spacing fixed when text scales up; M3 says the same spacing "should be preserved" at 200 %
  text[^m3-applying-spacing].
- Lint for raw numbers (`.dp`, `px`) outside the token file.
- **Say what each step is for.** Beside the scale, write the job of each step (outlines, gaps inside a group, screen margin, row height), so a new gap has one obvious choice. See [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md).

# Common mistakes

- **Too many steps.** A 40-value scale is no scale. M3 defines "only the most recommended" units[^m3-spacing-tokens].
- **Naming by value** (`spacing16`). Then 16 can never change. Name by step or role.
- **Token per screen.** `homeScreenTopPadding` that nobody else uses is a magic number with a name.
- **Assuming M3 tokens exist in Views or web.** m3.material.io marks them Compose-only[^m3-spacing-tokens].

# Related

- [8-Point Grid](/spacing/eight-point-grid.md) — the base unit the scale multiplies.
- [Internal ≤ External](/spacing/internal-external-spacing-rule.md) — how to choose between steps.
- [Information Density](/spacing/information-density.md) — remapping tokens for density.
- [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md) — page-level values.

[^m3-spacing-tokens]: Material Design 3, Spacing — Tokens.
[^m3-applying-spacing]: Material Design 3, Spacing — Applying spacing.
[^carbon-spacing]: IBM Carbon Design System, Spacing.
[^m3-spacing-overview]: Material Design 3, Spacing — Overview.
