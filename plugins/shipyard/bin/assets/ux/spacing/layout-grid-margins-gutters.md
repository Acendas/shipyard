---
type: Spacing Rule
title: "Layout Grid: Columns, Margins, Gutters"
description: Pick the page's edge margins, the spacer (gutter) between panes and the number of panes from the window's width breakpoint, using Material 3's compact → extra-large values.
tags: [layout, grid, spacing, platform-material]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:54:01Z }
sources:
  - id: m3-breakpoints
    resource: https://m3.material.io/foundations/layout/breakpoints/overview
    title: "Material Design 3 — Breakpoints: Overview (previously window size classes)"
    author: team:google-material
  - id: m3-compact
    resource: https://m3.material.io/foundations/layout/breakpoints/compact
    title: "Material Design 3 — Breakpoints: Compact"
    author: team:google-material
  - id: m3-medium
    resource: https://m3.material.io/foundations/layout/breakpoints/medium
    title: "Material Design 3 — Breakpoints: Medium"
    author: team:google-material
  - id: m3-expanded
    resource: https://m3.material.io/foundations/layout/breakpoints/expanded
    title: "Material Design 3 — Breakpoints: Expanded"
    author: team:google-material
  - id: m3-large-xl
    resource: https://m3.material.io/foundations/layout/breakpoints/large-extra-large
    title: "Material Design 3 — Breakpoints: Large & extra-large"
    author: team:google-material
---

> **Rule:** Let the window's width class choose the edge margin, the space between panes and how
> many panes you show — don't hand-tune them per device.

| | |
|---|---|
| **Category** | Layout & grid |
| **Origin** | Material 3 breakpoints ("previously window size class"), for Android and web[^m3-breakpoints] |
| **Key numbers** | Margins **16 dp** in compact[^m3-compact]; **24 dp** margins and 24 dp spacer in medium[^m3-medium], expanded[^m3-expanded], large and extra-large[^m3-large-xl]. Fixed pane **360 dp** (expanded)[^m3-expanded], **412 dp** (large/XL)[^m3-large-xl]. |

# What it says

Three parts make up the page grid. **Margins** are the space between content and the window's
left/right edges. The **spacer** (Material 3's word for the gutter between panes) separates panes.
**Panes** are the main content regions. Material 3's breakpoint pages give margins, spacers and pane
counts; they do not list fixed column counts per breakpoint. Units are **dp** (Android density-independent pixels); on the web read
them as CSS px.

## Material 3 breakpoints (width, dp) — values from m3.material.io

| Breakpoint | Width | Margin | Spacer | Panes | Typical device |
|---|---|---|---|---|---|
| Compact | < 600 | 16[^m3-compact] | — (one pane) | 1[^m3-breakpoints] | Phone portrait |
| Medium | 600–839 | 24[^m3-medium] | 24[^m3-medium] | 1 (recommended) or 2[^m3-breakpoints] | Tablet / unfolded foldable, portrait |
| Expanded | 840–1199 | 24[^m3-expanded] | 24[^m3-expanded] | 1 or 2 (recommended)[^m3-breakpoints] | Phone/tablet landscape, desktop |
| Large | 1200–1599 | 24[^m3-large-xl] | 24[^m3-large-xl] | 1 or 2 (recommended)[^m3-breakpoints] | Desktop |
| Extra-large | ≥ 1600 | 24[^m3-large-xl] | 24[^m3-large-xl] | 1 to 3 (recommended)[^m3-breakpoints] | Desktop, ultra-wide |

In a fixed-and-flexible two-pane layout the fixed pane is 360 dp by default in expanded[^m3-expanded]
and 412 dp in large/extra-large (side sheets cap at 400 dp)[^m3-large-xl]. In a split-pane layout the
spacer is kept visually centred[^m3-expanded]. On Android, compact/medium/expanded classes also exist
for **height**, but layouts rarely need them because content scrolls vertically[^m3-breakpoints].

# Why it works

Wider windows leave more empty space, so bigger margins and a second pane use the room without
stretching lines past a readable length. Material asks you to adjust
margins and type so text stays at **40–60 characters per line** across breakpoints[^m3-breakpoints].
Designing per breakpoint, not per device, also copes with multi-window and foldables, where the
window size changes at runtime[^m3-breakpoints].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** in landscape, panel ≈ 1320 dp wide (→ Large, 1200–1599 dp) | One full-width list of items, 8 dp side margins, text running edge to edge | 24 dp margins[^m3-large-xl]; fixed 412 dp cart pane + flexible item pane, 24 dp spacer[^m3-large-xl] | Customer sees items and running total at once; nothing hugs the bezel where glare and the frame hide it |
| **Mobile app** inbox, phone portrait (360 dp → Compact) | 24 dp desktop-style margins, two panes squeezed | 16 dp margins, one pane[^m3-compact] | More width for message text; no cramped split view |
| **Website** docs at 1024 px (→ Expanded) | Single 1024 px text column (well over 60 characters a line) | Nav pane 360 px fixed + reading pane, 24 px margins and spacer[^m3-expanded] | Lines stay readable; navigation always visible |
| **Foldable** unfolding from 380 dp to 700 dp (Compact → Medium) | Layout keeps 16 dp margins and a stretched phone list | Margins switch to 24 dp; stays one pane unless content is low-density[^m3-medium][^m3-breakpoints] | Content re-flows in place; no stretched rows |
| **Ultra-wide monitor** at 1800 dp (→ Extra-large) | Two panes each 880 dp wide | Up to three panes, 24 dp spacers[^m3-large-xl][^m3-breakpoints] | List, detail and supporting info side by side |

# Visual

```
 Compact (<600)        Medium/Expanded (600–1199)       Large/XL (≥1200)
 ┌─────────────┐       ┌────────────────────────────┐   ┌─────────────────────────────────┐
 │16│ pane  │16│       │24│  pane  │24│  pane   │24│   │24│ fixed 412 │24│  flexible  │24│
 │  │       │  │       │  │        │sp│         │  │   │  │   pane    │sp│   pane     │  │
 └─────────────┘       └────────────────────────────┘   └─────────────────────────────────┘
  margin = 16           margin = spacer = 24              fixed pane 412 (360 in expanded)
```

# How to apply

- Compute the window size class at runtime (Compose `currentWindowAdaptiveInfo()`), not from the
  device model; foldables and multi-window change it.
- Margins: 16 dp compact, 24 dp everywhere above[^m3-compact][^m3-medium].
- Spacer between panes = 24 dp from medium up[^m3-medium][^m3-large-xl].
- Panes: 1 at compact; go to 2 at expanded and large; consider 3 at extra-large[^m3-breakpoints].
- Keep text measure in the 40–60 character range by growing margins or adding a pane[^m3-breakpoints].
- Put inner component spacing on the [spacing scale](/spacing/spacing-scale-tokens.md); keep the
  layout margin ≥ any card padding ([Internal ≤ External](/spacing/internal-external-spacing-rule.md)).

# Common mistakes

- **Using the old names as numbers.** "Window size class" and "breakpoint" are the same idea; M3
  renamed it[^m3-breakpoints].
- **Device-based layouts** ("tablet layout"). A phone in landscape is expanded; a tablet in split
  screen may be compact[^m3-breakpoints].
- **Two dense panes at medium.** Material warns against two panes for high-density content at
  medium[^m3-breakpoints].
- **Margins inside safe areas.** On a kiosk or phone, add margins *inside* bezels, notches and system
  bars — see [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md).

# Related

- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — what the margin is measured from.
- [Line Length (Measure)](/spacing/line-length.md) — why margins grow with width.
- [8-Point Grid](/spacing/eight-point-grid.md) — 16 and 24 dp are 8-multiples.
- [Information Density](/spacing/information-density.md) — when two panes help or hurt.

[^m3-breakpoints]: Material Design 3, Breakpoints — Overview.
[^m3-compact]: Material Design 3, Breakpoints — Compact.
[^m3-medium]: Material Design 3, Breakpoints — Medium.
[^m3-expanded]: Material Design 3, Breakpoints — Expanded.
[^m3-large-xl]: Material Design 3, Breakpoints — Large & extra-large.
