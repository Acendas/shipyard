---
type: Spacing Rule
title: Text Spacing (WCAG 1.4.12)
description: Layouts must survive a user raising line height to 1.5×, paragraph spacing to 2×, letter spacing to 0.12× and word spacing to 0.16× the font size, with nothing clipped or overlapped.
tags: [typography, accessibility, spacing]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:58:14Z }
sources:
  - id: wcag21-1-4-12
    resource: https://www.w3.org/WAI/WCAG21/Understanding/text-spacing.html
    title: "Understanding Success Criterion 1.4.12: Text Spacing — WCAG 2.1"
    author: team:w3c-wai
  - id: wcag21-rec
    resource: https://www.w3.org/TR/WCAG21/
    title: "Web Content Accessibility Guidelines (WCAG) 2.1 — W3C Recommendation (New Features in WCAG 2.1)"
    author: team:w3c-agwg
  - id: mcleish-2007
    resource: https://doi.org/10.1177/0264619607075995
    title: "McLeish (2007) A study of the effect of letter spacing on the reading speed of young readers with low vision. British Journal of Visual Impairment 25(2):133–143"
    author: human:eve-mcleish
  - id: wcag-f104
    resource: https://www.w3.org/WAI/WCAG21/Techniques/failures/F104
    title: "F104: Failure of Success Criterion 1.4.12 due to clipped or overlapped content when text spacing is adjusted"
    author: team:w3c-wai
---

> **Rule:** when a user widens the spacing of your text, nothing may be cut off, overlap, or disappear.

| | |
|---|---|
| **Category** | Accessibility / typography |
| **Origin** | WCAG 2.1, SC 1.4.12, level **AA** — new in WCAG 2.1[^wcag21-rec] |
| **Line height** | at least **1.5×** the font size[^wcag21-1-4-12] |
| **Spacing after paragraphs** | at least **2×** the font size[^wcag21-1-4-12] |
| **Letter spacing** | at least **0.12×** the font size[^wcag21-1-4-12] |
| **Word spacing** | at least **0.16×** the font size[^wcag21-1-4-12] |
| **Research basis** | McLeish (2007): reading speed rose with letter spacing up to 0.25 em but flattened from about 0.20 em[^mcleish-2007][^wcag21-1-4-12] |

# What it says

SC 1.4.12 is a **robustness** test, not a style rule. In content built with markup that supports these
properties, "no loss of content or functionality occurs" when a user sets all four values at once and
changes nothing else.[^wcag21-1-4-12] You do not have to ship these values; you have to keep working when
someone applies them — for example with a bookmarklet, a user stylesheet or a browser extension.

An exception covers languages and scripts that do not use one of the properties; they conform using only
the properties that exist for them.[^wcag21-1-4-12]

# Why it works

Readers with low vision or dyslexia often read faster with more space between letters, words and lines.
The W3C based the numbers on McLeish's study of letter spacing in young low-vision readers, which tested
spacing from 0.04 to 0.25 em; Wayne E. Dick, Ph.D. analysed the study and recommended the metrics the
Working Group adopted.[^wcag21-1-4-12][^mcleish-2007] If the layout breaks under these settings, those
readers cannot use the adjustment that helps them.

# Examples

Scenario: font size 20 px → line height ≥ 30 px, space after paragraph ≥ 40 px, letter spacing ≥ 2.4 px,
word spacing ≥ 3.2 px.

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item button (web-based UI) | *Large Latte $2.75* in a fixed-height, fixed-width button; with 0.12× letter spacing the price is clipped | Button sizes to its content; the label wraps and the button grows | A low-vision customer with a spacing stylesheet still sees the price before paying |
| **Mobile app** (web view help pages) | Card with `height: 120px; overflow: hidden` cuts the last line | `min-height` instead of `height`; no `overflow: hidden` on text | All help text stays visible |
| **Website** navigation | Side-by-side headings overlap each other when word spacing grows | Flexible layout that wraps headings | Passes 1.4.12; no overlapped text (failure F104 avoided)[^wcag-f104] |
| **Form** error message | Inline error in a fixed-height row overlaps the next field | Row grows with the message | The user can read the error and the field below |

# Visual

```
User applies the 1.4.12 values

❌ fixed-size box                 ✅ box grows with content
┌────────────────┐                ┌──────────────────────┐
│L a r g e   L a │← "tte $2.75"   │L a r g e   L a t t e │
└────────────────┘   clipped      │$ 2 . 7 5             │
                                  └──────────────────────┘
```

# How to apply

- Avoid fixed heights on text containers; use min-height and let content grow.
- Avoid `overflow: hidden` and text truncation on containers holding real content.
- Size buttons and chips from their content plus padding, not from a fixed box.
- Test with a text-spacing bookmarklet or user stylesheet that applies all four values at once.
- Check the three failure shapes the W3C shows: vertical cut-off, horizontal truncation, overlapping
  text.[^wcag21-1-4-12][^wcag-f104]
- Native Android or iOS screens are not markup; still design them to grow, and follow
  [Line Height](/spacing/line-height.md) and platform Dynamic Type / font-scale support.

# Common mistakes

- **Shipping 1.5× as the default and calling it done.** The test is about user overrides; a fixed box
  can still clip at those values.
- **Testing one property at a time.** The criterion sets all four together.[^wcag21-1-4-12]
- **Confusing with 1.4.8.** 1.4.8 (AAA) asks you to provide good spacing; 1.4.12 (AA) asks you to
  survive the user's spacing.
- **Saying it is new in WCAG 2.2.** It was added in WCAG 2.1 and carried into 2.2.[^wcag21-rec]

# Related

- [Line Height](/spacing/line-height.md) — your default leading.
- [Line Length (Measure)](/spacing/line-length.md) — wider spacing means fewer characters per line.
- [Vertical Rhythm](/spacing/vertical-rhythm.md) — rhythm must flex when paragraphs grow.
- [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md) — another way text gets cut off.
- [Information Density](/spacing/information-density.md) — dense layouts break first.

[^wcag21-1-4-12]: W3C WAI, Understanding SC 1.4.12 Text Spacing, WCAG 2.1.
[^wcag21-rec]: W3C, WCAG 2.1 Recommendation, "New Features in WCAG 2.1".
[^mcleish-2007]: McLeish (2007), British Journal of Visual Impairment 25(2):133–143.
[^wcag-f104]: W3C WAI, Failure F104.
