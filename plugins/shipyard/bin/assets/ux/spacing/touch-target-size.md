---
type: Spacing Rule
title: Touch Target Size
description: Make every tappable thing big enough for a finger — WCAG 24×24 CSS px is the legal floor, 44×44 CSS px (WCAG AAA), 48×48 dp (Material) and 44×44 pt (Apple default) are the working sizes.
tags: [touch, motor, accessibility, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:58:14Z }
sources:
  - id: wcag22-2-5-8
    resource: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
    title: "Understanding Success Criterion 2.5.8: Target Size (Minimum) — WCAG 2.2"
    author: team:w3c-wai
  - id: wcag22-2-5-5
    resource: https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html
    title: "Understanding Success Criterion 2.5.5: Target Size (Enhanced) — WCAG 2.2"
    author: team:w3c-wai
  - id: m3-structure
    resource: https://m3.material.io/foundations/designing/structure
    title: "Material Design 3 — Accessibility designing: Structure (touch targets)"
    author: team:google-material
  - id: apple-hig-accessibility
    resource: https://developer.apple.com/design/human-interface-guidelines/accessibility
    title: "Apple Human Interface Guidelines — Accessibility (Mobility: control sizes)"
    author: team:apple
  - id: ada-2010
    resource: https://www.access-board.gov/ada/
    title: "U.S. Access Board — 2010 ADA Standards for Accessible Design (§308 Reach Ranges, §707 ATMs and Fare Machines)"
    author: team:us-access-board
---

> **Rule:** every tappable thing gets a hit area of at least one fingertip — never less than 24×24 CSS px, aim for 44–48 units, and bigger on a kiosk.

| | |
|---|---|
| **Category** | Touch and motor |
| **Origin** | W3C WCAG 2.1 (SC 2.5.5) and WCAG 2.2 (SC 2.5.8); Material and Apple platform guidance |
| **WCAG 2.5.8 (AA)** | at least **24×24 CSS px**, with five exceptions (Spacing, Equivalent, Inline, User agent control, Essential)[^wcag22-2-5-8] |
| **WCAG 2.5.5 (AAA)** | at least **44×44 CSS px**, with four exceptions (Equivalent, Inline, User agent control, Essential)[^wcag22-2-5-5] |
| **Material (Android)** | **48×48 dp** touch target, even when the icon inside is 24×24 dp[^m3-structure] |
| **Apple (iOS, iPadOS)** | **44×44 pt** default control size; 28×28 pt minimum[^apple-hig-accessibility] |
| **ADA reach (US)** | operable parts between **15 in (380 mm)** and **48 in (1220 mm)** above the floor, forward or side reach[^ada-2010] |

# What it says

A **target** is the area that reacts to a tap or click — the *hit area*, not the visible shape. WCAG
2.2 SC 2.5.8 (level AA) sets the floor: "the size of the target for pointer inputs is at least 24 by
24 CSS pixels", unless an exception applies.[^wcag22-2-5-8] SC 2.5.5 (level AAA, added in WCAG 2.1)
asks for 44 by 44 CSS pixels.[^wcag22-2-5-5]

Each standard uses its own unit. Do not mix them up:

| Unit | Where it comes from | What it means |
|---|---|---|
| **CSS px** | W3C / WCAG | Density-independent reference pixel, "a visual angle of about 0.0213 degrees" — not a hardware pixel[^wcag22-2-5-8] |
| **dp** | Android / Material | Density-independent pixel; Material says 48×48 dp is "about 9 mm" physically[^m3-structure] |
| **pt** | Apple platforms | Apple's layout point; sizes differ per platform (iOS 44×44 pt default, visionOS 60×60 pt, tvOS 66×66 pt)[^apple-hig-accessibility] |

# Why it works

A fingertip is much larger and less precise than a mouse pointer; the W3C notes that touch is "an
input mechanism with coarse precision".[^wcag22-2-5-5] A target smaller than the finger's contact
patch hides under the finger, so the user cannot see where they are aiming. Bigger targets lower the
aiming cost described by [Fitts's Law](/laws/fitts-law.md) and help people with tremor, limited
dexterity, or gloves.

**ADA and kiosks.** The 2010 ADA Standards apply §707 to "automatic teller machines and fare machines".
They set reach ranges (15–48 in) and require at least one tactilely discernible input control for each
function — a touchscreen alone does not satisfy that.[^ada-2010] The ADA Standards give **no** pixel or
millimetre minimum for on-screen targets; that number comes from WCAG and platform guidance.
(unverified: no primary US federal source found that sets a touchscreen target size for self-service kiosks.)

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item quantity | `+` / `−` steppers drawn as 32×32 px icons with no padding, high on the screen | 48 dp-or-larger hit areas, placed inside the 15–48 in reach band, with a tactile keypad as the non-touch path | A ~5 ft standing customer or a seated wheelchair user changes quantity first time; a blind customer uses the keypad |
| **Mobile app** (Android) | 24×24 dp "close" icon with a 24×24 dp hit area | Same 24×24 dp icon inside a 48×48 dp touch target | Thumb taps land; the icon stays visually small |
| **Website** | 16×16 CSS px social icons in a tight row | Icons padded to 24×24 CSS px (AA) or 44×44 CSS px (AAA) | Passes SC 2.5.8; mobile visitors stop hitting the wrong icon |
| **iOS checkout** | 22×22 pt "remove item" glyph | 44×44 pt hit area (Apple default) around the glyph | Fewer accidental removals and undo trips |
| **Inline text link** | — | A link inside a sentence is exempt under the *Inline* exception | No need to inflate line height just for links[^wcag22-2-5-8] |

# Visual

```
visible icon  vs  hit area

❌ 24×24 icon, 24×24 target       ✅ 24×24 icon, 48×48 dp target
   ┌──┐                              ┌────────┐
   │✕ │  ← finger covers all of it   │  ┌──┐  │
   └──┘                              │  │✕ │  │  ← padding is part of the target
                                     │  └──┘  │
                                     └────────┘
```

# How to apply

- Pick the unit of your platform: CSS px on the web, dp on Android, pt on Apple platforms.
- Treat WCAG 24×24 CSS px as the legal floor, not the design target.
- Default to 48×48 dp (Android) or 44×44 pt (iOS) for every control; go larger on a kiosk where the
  user stands at arm's length.
- Grow the hit area with padding; keep the icon size you want.
- On a kiosk, place every operable part within 15–48 in of the floor and give each function a
  tactile, non-touch path.[^ada-2010]
- If a target must be small, apply the WCAG spacing exception — see
  [Touch Target Spacing](/spacing/touch-target-spacing.md).
- Measure the hit area in the running app (layout inspector, accessibility scanner), not in the mockup.

# Common mistakes

- **Measuring the icon, not the target.** The rule is about the clickable box.
- **Treating units as interchangeable.** 48 dp, 48 pt and 48 CSS px are different physical sizes on
  different devices.
- **Calling 44×44 the WCAG AA rule.** 44×44 CSS px is AAA (2.5.5); AA is 24×24 (2.5.8).
- **Calling 44×44 pt Apple's minimum.** Apple's current HIG lists 44×44 pt as the default and
  28×28 pt as the minimum for iOS and iPadOS.[^apple-hig-accessibility]
- **Assuming ADA gives a pixel number.** It gives reach heights and tactile controls, not on-screen sizes.

# Related

- [Fitts's Law](/laws/fitts-law.md) — why bigger, nearer targets are faster.
- [Touch Target Spacing](/spacing/touch-target-spacing.md) — the gap between targets.
- [8-Point Grid](/spacing/eight-point-grid.md) — 48 dp and 24 px both sit on the 8-point grid.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — targets near screen edges.
- [Information Density](/spacing/information-density.md) — the trade-off big targets force.

[^wcag22-2-5-8]: W3C WAI, Understanding SC 2.5.8 Target Size (Minimum), WCAG 2.2.
[^wcag22-2-5-5]: W3C WAI, Understanding SC 2.5.5 Target Size (Enhanced), WCAG 2.2.
[^m3-structure]: Google, Material Design 3, Accessibility designing — Structure.
[^apple-hig-accessibility]: Apple, Human Interface Guidelines — Accessibility, Mobility section.
[^ada-2010]: U.S. Access Board, 2010 ADA Standards, §308.2.1, §308.3.1, §707.1, §707.6.1.
