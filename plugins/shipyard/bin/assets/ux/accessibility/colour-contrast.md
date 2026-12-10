---
type: Accessibility Rule
title: "Colour Contrast (WCAG 1.4.3, 1.4.11)"
description: "Body text needs 4.5:1 against its background, large text 3:1, and the parts of controls and graphics people must see need 3:1; never use colour as the only signal."
tags: [accessibility, contrast, colour, typography]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: computed-style, deterministic: true, how: "contrast ratio of text and of control boundaries against adjacent colours meets the WCAG ratio" }
platforms: [all]
sources:
  - id: wcag22-143
    resource: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
    title: "Understanding Success Criterion 1.4.3: Contrast (Minimum) (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-146
    resource: https://www.w3.org/WAI/WCAG22/Understanding/contrast-enhanced.html
    title: "Understanding Success Criterion 1.4.6: Contrast (Enhanced) (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-1411
    resource: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
    title: "Understanding Success Criterion 1.4.11: Non-text Contrast (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-141
    resource: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
    title: "Understanding Success Criterion 1.4.1: Use of Color (WCAG 2.2)"
    author: team:w3c-wai
---

> **Rule:** text must reach **4.5:1** against its background (3:1 if large), control outlines and meaningful graphics **3:1**, and colour is never the only cue.

| | |
|---|---|
| **Category** | Accessibility: seeing and reading |
| **Origin** | WCAG 2.2 SC 1.4.3, 1.4.6, 1.4.11 and 1.4.1 |
| **Text (AA)** | contrast ratio of at least **4.5:1**; large-scale text at least **3:1**[^wcag22-143] |
| **Text (AAA)** | at least **7:1**; large-scale text at least **4.5:1**[^wcag22-146] |
| **Large-scale text** | at least **18 point**, or **14 point bold**; about 24 px and 18.5 px in CSS[^wcag22-143] |
| **Controls and graphics (AA)** | at least **3:1** against adjacent colours for the visual information needed to identify a component, its states, and the meaningful parts of graphics[^wcag22-1411] |
| **Rounding** | none: 4.499:1 does not meet 4.5:1, and 2.999:1 does not meet 3:1[^wcag22-143][^wcag22-1411] |
| **Colour alone (A)** | colour must not be the only visual means of conveying information or distinguishing an element[^wcag22-141] |

# What it says

**Contrast ratio** compares how light two colours are, from 1:1 (same colour) upward. WCAG sets a floor for text and a separate floor for non-text parts.

Text and images of text need 4.5:1 at level AA. Large-scale text needs 3:1.[^wcag22-143] Two kinds of text are exempt: incidental text (inactive controls, pure decoration, text in a photo) and logotypes.[^wcag22-143]

For non-text parts, the 3:1 floor covers what a person needs to see to find a control and read its state, plus the parts of a chart or icon needed to understand it. Inactive components are exempt, and so are controls whose look the browser decides and the author did not change.[^wcag22-1411]

Separately, colour must not be the only way to tell things apart.[^wcag22-141]

# Why it works

People with low vision or reduced contrast sensitivity lose light-on-light text first. So does anyone reading a screen in bright light. A measured ratio gives a pass or fail a script can compute, in place of a designer's opinion on a good monitor. The colour-alone rule covers people who cannot tell certain hues apart: a second cue (text, icon, shape, underline) still reaches them. This is the measurable side of [Figure–Ground](/laws/law-of-figure-ground.md).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** body copy | Light grey text on white that measures below 4.5:1 | Darker grey that measures 4.5:1 or more[^wcag22-143] | Text stays readable outdoors and for low-vision readers |
| **Mobile app** form | Input fields marked only by a faint outline below 3:1 | Field boundary at 3:1 or more against the page[^wcag22-1411] | People can find where to tap and type |
| **Dashboard** status | "Good" and "failed" shown only as green and red dots | Each status has an icon and a word as well as a colour[^wcag22-141] | Colour-blind staff read the status correctly |
| **Desktop app** toolbar | Icon-only buttons in pale grey on a light bar | Icon strokes at 3:1 or more; the selected state has a second cue | Tools and the active tool are visible at a glance |
| **Shared public terminal** in sunlight | Thin, low-contrast labels chosen on an office monitor | Ratios checked with a margin above the floor and tested on the real screen | Labels survive glare and viewing from an angle |

# Visual

```
text on background                control boundary

❌  ░░ pale on white ░░   < 4.5:1      ❌  ┌┄┄┄┄┄┄┄┄┐  outline < 3:1
✅  ██ dark on white ██   ≥ 4.5:1      ✅  ┌────────┐  outline ≥ 3:1

status by colour only             status by colour + icon + word
❌  ●  ●  ●                        ✅  ✓ Done   ! Check   ✕ Failed
```

# How to apply

- Measure every text and background pair with a contrast tool. Do not judge by eye.
- Treat 4.5:1 as the floor for body text. Use the 3:1 allowance only for text that is truly large-scale.[^wcag22-143]
- Check text over images and gradients at the lightest and darkest spot behind it.
- Check each control state: default, hover, focus, pressed, selected. Each must stay identifiable at 3:1.[^wcag22-1411]
- Give every colour-coded meaning a second cue: text, icon, pattern or shape.[^wcag22-141]
- Do not round up. A pair at 4.49:1 fails.[^wcag22-143]
- For focus rings, see [Focus Indicator Shape](/shape/focus-indicator-shape.md).

# Common mistakes

- **Checking only the default state.** Hover, pressed and selected states often drop below 3:1.
- **Treating disabled as a loophole.** Inactive controls are exempt, but if people cannot read them they cannot learn why the control is off.
- **Counting placeholder text as decoration.** If it carries instructions, it is text and needs 4.5:1.
- **Using the large-text ratio for normal bold text.** Bold counts as large only from 14 point.[^wcag22-143]
- **Fixing contrast and still relying on colour alone.** They are two separate criteria.

# Slop tell

Pale grey text on white and hairline input borders, chosen because they look calm in a mockup. Any text below 4.5:1, or any control boundary below 3:1, needs a stated reason that matches a WCAG exemption.

# Related

- [Law of Figure–Ground](/laws/law-of-figure-ground.md) — why separation from the background matters at all.
- [Focus Indicator Shape](/shape/focus-indicator-shape.md) — the contrast and size of the focus ring.
- [Shape Signals State and Meaning](/shape/shape-signals-state.md) — a second cue besides colour.
- [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md) — where these criteria sit in the standard.
- [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md) — the other half of readable text.

[^wcag22-143]: W3C WAI, Understanding SC 1.4.3 Contrast (Minimum), WCAG 2.2.
[^wcag22-146]: W3C WAI, Understanding SC 1.4.6 Contrast (Enhanced), WCAG 2.2.
[^wcag22-1411]: W3C WAI, Understanding SC 1.4.11 Non-text Contrast, WCAG 2.2.
[^wcag22-141]: W3C WAI, Understanding SC 1.4.1 Use of Color, WCAG 2.2.
