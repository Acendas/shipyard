---
type: Colour Rule
title: "Computed Colour (Measured, Not Picked by Eye)"
description: "Colour and design system practice: generate colour ramps in the OKLCH perceptual space, measure every pair against a stated threshold, repair failures by moving lightness the least, and check themes, transitions and colour-blind views."
tags: [colour, contrast, accessibility, consistency]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: computed-style, deterministic: true, how: "each listed foreground and background pair reaches its stated contrast ratio in every theme" }
platforms: [all]
sources:
  - id: css-color-4
    resource: https://www.w3.org/TR/css-color-4/
    title: "CSS Color Module Level 4 (W3C)"
    author: team:w3c-css
  - id: wcag22-143
    resource: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
    title: "Understanding Success Criterion 1.4.3: Contrast (Minimum) (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-1411
    resource: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
    title: "Understanding Success Criterion 1.4.11: Non-text Contrast (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-141
    resource: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
    title: "Understanding Success Criterion 1.4.1: Use of Color (WCAG 2.2)"
    author: team:w3c-wai
numbers:
  - { name: "text contrast", value: "4.5:1", source: wcag22-143 }
  - { name: "non-text contrast", value: "3:1", source: wcag22-1411 }
---

> **Rule:** colours are generated from a few seeds and measured by a script; a colour that fails is repaired by calculation, not nudged by eye.

| | |
|---|---|
| **Category** | Colour: method |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study. The thresholds below are WCAG's |
| **Colour space** | OKLCH (lightness, chroma, hue), built on Oklab, which CSS Color 4 calls "more perceptually uniform than CIE Lab"[^css-color-4] |
| **Why not HSL** | "The hue angle in HSL is not perceptually uniform"[^css-color-4] |
| **Text** | contrast of at least **4.5:1**[^wcag22-143] |
| **Icons, bars, control parts** | contrast of at least **3:1**[^wcag22-1411] |
| **Colour alone** | colour "is not used as the only visual means of conveying information"[^wcag22-141] |
| **Repair** | keep hue and chroma; move lightness the smallest step that passes |
| **Where to measure** | every theme, and points part-way through any transition between themes |

# What it says

**OKLCH** describes a colour by lightness, chroma (how vivid) and hue. It is a perceptual space: equal steps in the numbers look like roughly equal steps to the eye.[^css-color-4]

The method:

1. **Seeds.** Pick a hue and chroma for each role: brand, positive, negative, surface.
2. **Ramps.** Generate each ramp at fixed lightness steps. If a step falls outside what the screen can show, lower its chroma until it fits.
3. **Pairs.** List every foreground and background pair that occurs, with the ratio it must reach.
4. **Measure.** A script computes every pair in every theme.
5. **Repair.** For a failing pair, keep hue and chroma and move lightness the least amount that passes. The colour stays recognisably itself.

Two places are easy to miss. A product that fades between themes, such as light to dark, passes through blends; measure a few points along the way. And two colours that must be told apart, such as "good" and "bad", should be measured under simulated colour-vision deficiency, then confirmed with a real person: show staged screens, ask which is which, and set the pass mark before the test.

Thresholds beyond WCAG's, such as how far apart two status colours must be, are first proposals. Tune them on the real screen.

# Why it works

Eyes adapt, screens differ, and "looks fine to me" cannot be repeated. A measured rule gives the same answer for everyone and catches the pair nobody thought to look at. Repair by lightness works because contrast is mostly a lightness difference, so hue and chroma, which carry the brand, can stay.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** link colour | Brand blue used for links on a tinted panel; nobody measured it | The pair is in the list; the script reports the ratio and the nearest passing blue | Links are readable on every surface |
| **Mobile app** status colours | Red and green chosen by eye; alike under red-green colour-blindness | Distance measured under simulation, a shape or icon added, then a tester confirms[^wcag22-141] | Status reads without relying on hue |
| **Dashboard** chart palette | Ten hues from a colour picker; some look far brighter than others | A ramp at equal lightness steps in OKLCH[^css-color-4] | No series shouts by accident |
| **Desktop app** theme change | Light and dark pass; the fade between them is unreadable for a moment | Pairs measured at points along the fade | Text stays readable throughout |
| **Shared public terminal** failing grey | Hint text darkened by guesswork until it "looks right" | Lightness moved the least amount that reaches the ratio[^wcag22-143] | The fix is minimal and repeatable |

# Visual

```
seed (hue, chroma)
   │ fixed lightness steps
   ▼
 ramp  ░ ░ ▒ ▒ ▓ ▓ █          pairs list           script
                              text on panel  4.5   ✔ 7.2
                              icon on panel  3     ✔ 3.4
                              hint on panel  4.5   ✘ 3.9 → nearest passing lightness

measure in:  theme A · blend points · theme B · colour-blind simulation
```

# How to apply

- Define colours as seeds and ramps, not as a list of picked values.
- Keep the list of pairs and thresholds in the token file.
- Run the measurement in the normal test run.
- Repair with the script. Do not nudge by eye.
- Measure every theme and several points in any transition.
- Pair colour with shape, icon or text for every state.
- Simulate colour-vision deficiency, then test with a person.
- Treat your own thresholds as proposals until tried on the real screen.

# Common mistakes

- **Checking only the pairs you remember.**
- **Ramps in HSL,** where equal steps do not look equal.[^css-color-4]
- **Fixing contrast by changing hue.**
- **Trusting a simulation alone.**

# Slop tell

A palette picked in a colour picker and "checked" on one monitor. Any colour with no measured pair behind it needs a stated reason.

# Related

- [Colour Contrast](/accessibility/colour-contrast.md) — the ratios themselves.
- [Shape Signals State](/shape/shape-signals-state.md) — never colour alone.
- [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md) — where seeds and pairs live.
- [Prove a Check Can Fail](/design-systems/prove-a-check-can-fail.md) — keep a known-bad pair.

[^css-color-4]: W3C, CSS Color Module Level 4.
[^wcag22-143]: W3C WAI, Understanding SC 1.4.3 Contrast (Minimum), WCAG 2.2.
[^wcag22-1411]: W3C WAI, Understanding SC 1.4.11 Non-text Contrast, WCAG 2.2.
[^wcag22-141]: W3C WAI, Understanding SC 1.4.1 Use of Color, WCAG 2.2.
