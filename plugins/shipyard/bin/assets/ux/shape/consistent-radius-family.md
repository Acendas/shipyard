---
type: Shape Rule
title: Consistent Radius Family
description: Use a small, named set of corner-radius tokens everywhere, map each component to one token, and change the token — not the screen — when the look must change.
tags: [shape, corners, consistency, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:46Z }
sources:
  - id: m3-corner-scale
    resource: https://m3.material.io/styles/shape/corner-radius-scale
    title: "Material Design 3 — Shape: Corner radius scale"
    author: team:google-material-design
  - id: fluent2-shapes
    resource: https://fluent2.microsoft.design/shapes
    title: "Microsoft Fluent 2 Design System — Shapes (corner radius tokens)"
    author: team:microsoft-fluent
  - id: apple-hig-buttons
    resource: https://developer.apple.com/design/human-interface-guidelines/buttons
    title: "Apple Human Interface Guidelines — Buttons"
    author: team:apple
  - id: apple-concentric-rectangle
    resource: https://developer.apple.com/documentation/swiftui/concentricrectangle
    title: "Apple Developer Documentation — SwiftUI ConcentricRectangle (iOS 26.0+)"
    author: team:apple
---

> **Rule:** pick a handful of radius tokens, give every component one of them, and never type a raw radius on a screen.

| | |
|---|---|
| **Category** | Consistency |
| **Origin** | Design-token practice in major design systems[^m3-corner-scale][^fluent2-shapes] |
| **Material 3 (Android, dp)** | 10 steps: none 0, extra-small 4, small 8, medium 12, large 16, large-increased 20, extra-large 28, extra-large-increased 32, extra-extra-large 48, full.[^m3-corner-scale] |
| **Fluent 2 (web, px)** | 6 tokens: none 0, small 2, medium 4, large 8, x-large 12, circle 50%.[^fluent2-shapes] |
| **Apple (iOS/macOS, pt)** | The HIG publishes **no numeric radius scale**; it relies on standard controls and container-relative (concentric) shapes.[^apple-hig-buttons][^apple-concentric-rectangle] |

# What it says

A **radius family** is the closed set of corner values a product may use, each with a name
(a **token** — a named design value like `shape.corner.medium`). Components point at a token, not a
number. M3 says products should "generally" use its shape styles consistently, and that changing a
style (say, medium) changes every component mapped to it, such as cards and small FABs.[^m3-corner-scale]

Apple reaches the same goal differently: standard controls share geometry ("flexible-height buttons
… use the same corner radius and content padding … so they look consistent"),[^apple-hig-buttons] and
`ConcentricRectangle` derives a view's corners from its container instead of a hand-typed number.[^apple-concentric-rectangle]

# Why it works

Matching shapes read as one system — the [Law of Similarity](/laws/law-of-similarity.md) groups
look-alike items, and a radius that drifts (11, 12, 14 dp) looks like a mistake rather than a choice.
Tokens also make change cheap: one edit re-skins every component that uses the token.[^m3-corner-scale]

| System | Steps | Unit | Named by |
|---|---|---|---|
| Material 3 | 10 | dp | amount of roundness[^m3-corner-scale] |
| Fluent 2 | 6 | px | size/usage (e.g. medium = buttons)[^fluent2-shapes] |
| Apple HIG | — | pt | control type and container[^apple-concentric-rectangle] |

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** (Android Compose, dp) | Item tiles at 14 dp, cart card at 10 dp, pay button at 22 dp — three teams, three numbers | Tiles and cart use `medium` (12 dp); pay button uses `full`; a theme change edits only the token | Customer sees one coherent machine; a client theme can soften all corners in one config change |
| **Mobile app** (iOS, pt) | Custom sheet with a fixed 20 pt radius that doesn't match the device corner | `ConcentricRectangle` sheet whose bottom corners follow the device[^apple-concentric-rectangle] | Sheet looks built-in, not bolted on |
| **Website** (Fluent 2, px) | Buttons at 4 px, dropdowns at 6 px, inputs at 3 px | Buttons and dropdowns both on `medium` (4 px)[^fluent2-shapes] | Form controls look like one set |
| **Design handoff** | Spec says "radius: 13" | Spec says `corner.medium` | Engineers can't drift; audits are a grep |

# Visual

```
❌ ad-hoc radii                         ✅ token family
[btn r=6] [field r=3] [card r=14]      [btn md] [field md] [card lg]
 three shapes, no system                 md=12dp  lg=16dp  full=pill
```

# How to apply

- Start from your platform's scale (M3 on Android, Fluent on web, system controls on Apple).
- Keep the set small; add a step only when an existing one clearly fails.
- Map **components** to tokens in one place (theme), not per screen.
- Remap a component to another step rather than inventing a value — M3 shows buttons remapped from `full` to `small` or `medium`.[^m3-corner-scale]
- Let nested shapes derive their radius — see [Nested Corner Radius](/shape/nested-corner-radius.md).
- Add a lint or review check that flags raw radius literals.

# Common mistakes

- **Tokens named by value** (`radius12`) — renaming is then a lie when the value changes.
- **Too many steps.** A 15-step scale is no constraint at all.
- **Consistency over fit.** One token for chips and dialogs ignores size — see [Radius Proportional to Size](/shape/radius-proportional-to-size.md).
- **Rounding at the screen edge.** Fluent says components reaching the screen edge don't need rounded corners.[^fluent2-shapes]

# Related

- [Material 3 Shape Scale](/shape/material-3-shape-scale.md) — the M3 token steps in detail.
- [Radius Proportional to Size](/shape/radius-proportional-to-size.md) — which step a component gets.
- [Concentric Corners with the Device](/shape/concentric-corners-hardware.md) — Apple's container-relative approach.
- [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) — same token idea for spacing.
- [Law of Similarity](/laws/law-of-similarity.md) — why matching shapes group.

[^m3-corner-scale]: Material Design 3, "Corner radius scale", m3.material.io.
[^fluent2-shapes]: Microsoft Fluent 2, "Shapes", fluent2.microsoft.design.
[^apple-hig-buttons]: Apple HIG, "Buttons", developer.apple.com.
[^apple-concentric-rectangle]: Apple Developer Documentation, "ConcentricRectangle", SwiftUI, available iOS 26.0+.
