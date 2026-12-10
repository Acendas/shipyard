---
type: Spacing Rule
title: Line Length (Measure)
description: Keep lines of body text to roughly 45–75 characters (Bringhurst) and never more than 80 (WCAG 1.4.8 AAA) so readers can find the start of the next line.
tags: [typography, layout, accessibility]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:58:14Z }
sources:
  - id: bringhurst-1992
    resource: https://archive.org/details/elementsoftypogr0000brin_z4a6
    title: "Bringhurst (1992) The Elements of Typographic Style, ch. 2 'Rhythm & Proportion' (§2.1.2), Hartley & Marks"
    author: human:robert-bringhurst
  - id: wcag22-1-4-8
    resource: https://www.w3.org/WAI/WCAG22/Understanding/visual-presentation.html
    title: "Understanding Success Criterion 1.4.8: Visual Presentation — WCAG 2.2"
    author: team:w3c-wai
  - id: dyson-haselgrove-2001
    resource: https://doi.org/10.1006/ijhc.2001.0458
    title: "Dyson & Haselgrove (2001) The influence of reading speed and line length on the effectiveness of reading from screen. International Journal of Human-Computer Studies 54(4):585–612"
    author: human:mary-c-dyson
  - id: ling-van-schaik-2006
    resource: https://doi.org/10.1016/j.ijhcs.2005.08.015
    title: "Ling & van Schaik (2006) The influence of font type and line length on visual search and information retrieval in web pages. International Journal of Human-Computer Studies 64(5):395–404"
    author: human:jonathan-ling
---

> **Rule:** keep a line of body text to about 45–75 characters; never let it run past 80.

| | |
|---|---|
| **Category** | Typography and layout |
| **Also called** | measure, line width, characters per line (cpl) |
| **Print guideline** | 45–75 characters "widely regarded as a satisfactory length of line"; 66 characters (letters and spaces) "widely regarded as ideal"; 40–50 for multi-column text[^bringhurst-1992] |
| **WCAG 1.4.8 (AAA)** | a mechanism so that width is "no more than 80 characters or glyphs (40 if CJK)"[^wcag22-1-4-8] |
| **Screen study** | 55 cpl gave better comprehension than 100 cpl[^dyson-haselgrove-2001] |

**Source note.** The 45–75 and 66 figures come from Bringhurst's *The Elements of Typographic
Style* (1992), §2.1.2. The wording above matches how the passage is widely reproduced; the book's
text and page number were not inspected for this page (unverified). Bringhurst framed it for "a
single-column page set in a serifed text face in a text size" — print, not screens.[^bringhurst-1992]

# What it says

**Measure** is the length of a line of text, counted in characters including spaces. Too long, and
the eye loses its place on the jump back to the next line. Too short, and reading breaks into many
small jumps and awkward hyphenation. The traditional sweet spot is 45–75 characters, with 66 as the
textbook ideal.[^bringhurst-1992]

WCAG 1.4.8 (AAA) sets an accessibility ceiling: users must be able to get blocks of text no wider than
80 characters, or 40 for Chinese, Japanese and Korean, whose glyphs are about twice as wide.[^wcag22-1-4-8]

# Why it works

The W3C explains that people with reading disabilities lose their place on long lines, and narrow
blocks help them continue to the next line.[^wcag22-1-4-8] On screen, the evidence is mixed: Dyson and
Haselgrove found 55 characters per line gave better comprehension than 100.[^dyson-haselgrove-2001]
Ling and van Schaik found longer lines helped quick scanning of web pages, while shorter lines suited
thorough reading.[^ling-van-schaik-2006] So the claim of one "best" measure for screens is contested:
it depends on whether people read or skim.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** service-notice screen | One paragraph spans the full landscape screen, about 120 characters per line | Text column capped at about 60 characters, rest of the width for the action buttons | A standing customer reads the notice without losing their line, and the buttons stay big |
| **Mobile app** | Tablet layout reuses the phone's full-width text, 110+ characters per line in landscape | Text column capped (for example `widthIn(max = …)` in Compose) at about 65 characters | Long help text stays readable on tablets |
| **Website** article | Body text at 100% of a 1920 px window | `max-width: 66ch` on the article column | Matches Bringhurst's ideal; meets WCAG 1.4.8's 80-character cap[^wcag22-1-4-8] |
| **Email** newsletter | 900 px single column of 14 px text | 600 px column, about 60–70 characters | Fewer readers skim-and-quit |
| **Dashboard** card | Narrow 20-character columns forcing every label to wrap | Card wide enough for about 40–50 characters per line | Labels stay on one line in multi-column layouts[^bringhurst-1992] |

# Visual

```
❌ ~110 characters per line — the eye has a long way back
|Buy a combo for unlimited refills until the end of service today, or choose a single cup below.|

✅ ~60 characters per line
|Buy a combo for unlimited refills until the  |
|end of service today, or choose a single     |
|cup below.                                   |
```

# How to apply

- Cap text columns, not screens: set a max width on the text block and let the rest of the layout breathe.
- On the web, use `max-width` in `ch` (for example `66ch`) so the cap follows the font size.
- Target 45–75 characters for body copy; 40–50 in multi-column layouts.[^bringhurst-1992]
- Never exceed 80 characters (40 for CJK) if you aim for WCAG AAA.[^wcag22-1-4-8]
- Re-check the measure when the user enlarges text — the character count changes.
- Pair a longer measure with more [Line Height](/spacing/line-height.md).

# Common mistakes

- **Counting words or pixels.** The rule is characters, including spaces.
- **Applying print numbers to scanning UIs.** Search results and tables are skimmed; the measure rule
  is about continuous reading.[^ling-van-schaik-2006]
- **Treating 66 as exact.** Bringhurst gives a range; 66 is a centre point, not a pass/fail line.
- **Shrinking text to fit a wide column.** Narrow the column instead.

# Related

- [Line Height](/spacing/line-height.md) — leading and measure trade off.
- [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md) — where the cap lives.
- [Text Spacing (WCAG 1.4.12)](/spacing/text-spacing-wcag.md) — extra spacing changes characters per line.
- [Whitespace: Macro and Micro](/spacing/whitespace-macro-micro.md) — using the space a short measure frees.
- [Cognitive Load](/laws/cognitive-load.md) — losing your line is wasted effort.

[^bringhurst-1992]: Bringhurst (1992), The Elements of Typographic Style, §2.1.2 (quoted wording via secondary reproductions).
[^wcag22-1-4-8]: W3C WAI, Understanding SC 1.4.8 Visual Presentation, WCAG 2.2.
[^dyson-haselgrove-2001]: Dyson & Haselgrove (2001), International Journal of Human-Computer Studies 54(4):585–612. Checked against the abstract or secondary summaries, not the full text.
[^ling-van-schaik-2006]: Ling & van Schaik (2006), International Journal of Human-Computer Studies 64(5):395–404. Checked against the abstract or secondary summaries, not the full text.
