---
type: Accessibility Rule
title: "Text Resize and Scaling (WCAG 1.4.4)"
description: "Text must grow to 200% without losing content or function; honour the system text-size setting and let containers grow with the text."
tags: [accessibility, typography, layout]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: pixel-diff, deterministic: false, how: "at 200% text size no text is clipped, overlapped or hidden and every function still works" }
platforms: [all]
sources:
  - id: wcag22-144
    resource: https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html
    title: "Understanding Success Criterion 1.4.4: Resize Text (WCAG 2.2)"
    author: team:w3c-wai
  - id: android-14-fontscale
    resource: https://developer.android.com/about/versions/14/features#non-linear-font-scaling
    title: "Android 14 features: Non-linear font scaling to 200%"
    author: team:google-android
---

> **Rule:** when the user doubles the text size, nothing is cut off, nothing overlaps and everything still works.

| | |
|---|---|
| **Category** | Accessibility: seeing and reading |
| **Origin** | WCAG 2.2 SC 1.4.4 Resize Text, Level AA[^wcag22-144] |
| **Web** | text can be resized "up to **200 percent** without loss of content or functionality", without assistive technology[^wcag22-144] |
| **Exceptions** | captions and images of text[^wcag22-144] |
| **Android** | since Android 14 the system supports font scaling "up to **200%**", on a nonlinear curve so large text does not grow too far[^android-14-fontscale] |
| **Apple platforms** | Dynamic Type sizes (unverified: the Apple guideline page could not be read for this page) |

# What it says

People set a larger text size in their browser or in system settings. The product must follow that setting and stay usable up to double size.[^wcag22-144]

On Android the system scale now reaches 200%. Large text is scaled less than small text, so headings do not explode.[^android-14-fontscale]

Three things make this work: font sizes in units that follow the user setting, containers that grow with their text, and layouts that reflow when lines get longer. For the reflow part see [Content Reflow](/layout/content-reflow.md).

# Why it works

Many people with low vision do not use a screen reader or magnifier. They just make text bigger. A layout built from fixed-height boxes breaks at exactly that moment: text is clipped or runs over its neighbour. Spacing that follows the font size keeps the [vertical rhythm](/spacing/vertical-rhythm.md) intact as text grows.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** buttons | Fixed-height buttons clip the label at 200% | Height set by padding; the label wraps to two lines | The label stays readable |
| **Mobile app** list rows | Row height fixed; long titles cut with "…" at large sizes | Row grows; the title wraps | No information is lost at large text sizes |
| **Mobile app** tab bar | Five labels overlap at the largest setting | Labels wrap or the bar switches to icons with labels below | Tabs stay distinct and tappable |
| **Desktop app** table | Column widths fixed in pixels; values overlap | Columns in relative units; cells wrap | Numbers stay in their own columns |
| **Shared public terminal** | No personal settings, and small fixed text | A visible "larger text" control on the first screen | People who need large text get it without their own device |

# Visual

```
100%                      200%

┌──────────────┐          ❌ ┌──────────────┐   fixed height
│ Save changes │             │ Save chang   │   clipped
└──────────────┘             └──────────────┘

                          ✅ ┌──────────────┐   grows
                             │ Save         │
                             │ changes      │
                             └──────────────┘
```

# How to apply

- Use font units that follow the user setting: relative units on the web, scalable text units on mobile.
- Never set a fixed height on anything that holds text. Use padding and minimum height.
- Let text wrap. Truncate only where the full text is one tap away.
- Test at 200% in the browser and at the largest system text size on each mobile platform.
- Do not disable zoom in the viewport settings.
- Keep line height relative so it grows with the text: see [Line Height](/spacing/line-height.md).

# Common mistakes

- **Testing with page zoom only.** Also test the text-size setting; they behave differently.
- **Capping the font scale** so the layout survives. That defeats the setting.
- **Putting text in images.** Images of text are exempt from the criterion but still do not scale well.
- **Truncating everything with "…".** That is loss of content.

# Slop tell

Fixed-height cards and one-line truncated labels that look tidy at the default size. Any text container with a fixed height needs a stated reason and a check at 200%.

# Related

- [Content Reflow](/layout/content-reflow.md) — what the layout does once text is larger.
- [Text Spacing (WCAG 1.4.12)](/spacing/text-spacing-wcag.md) — the companion rule for spacing overrides.
- [Line Height](/spacing/line-height.md) — relative line height scales with text.
- [Line Length (Measure)](/spacing/line-length.md) — larger text means fewer characters per line.
- [Colour Contrast](/accessibility/colour-contrast.md) — the other half of readable text.

[^wcag22-144]: W3C WAI, Understanding SC 1.4.4 Resize Text, WCAG 2.2.
[^android-14-fontscale]: Android Developers, Android 14 features, "Non-linear font scaling to 200%".
