---
type: Layout Rule
title: "Text Expansion in Translation"
description: "Internationalization and localization (i18n): translated text is often much longer than the English, and short labels grow the most; let containers grow and wrap, and leave height for taller scripts."
tags: [layout, typography, copy, patterns]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:08:50Z }
basis: standard
check: { method: manual, deterministic: false, how: "with a pseudolocale or the longest translation, no label is clipped, truncated or overlapping" }
platforms: [all]
sources:
  - id: w3c-text-size
    resource: https://www.w3.org/International/articles/article-text-size
    title: "Text size in translation (W3C Internationalization)"
    author: team:w3c-i18n
  - id: android-pseudolocales
    resource: https://developer.android.com/guide/topics/resources/pseudolocales
    title: "Test your app with pseudolocales (Android Developers)"
    author: team:google-android
numbers:
  - { name: "expansion, up to 10 characters", value: "200–300%", source: w3c-text-size }
  - { name: "expansion, 11–20 characters", value: "180–200%", source: w3c-text-size }
  - { name: "expansion, 21–30 characters", value: "160–180%", source: w3c-text-size }
  - { name: "expansion, 31–50 characters", value: "140–160%", source: w3c-text-size }
  - { name: "expansion, 51–70 characters (as printed)", value: "151–170%", source: w3c-text-size }
  - { name: "expansion, over 70 characters", value: "130%", source: w3c-text-size }
---

> **Rule:** design every label to grow: translation can double or triple a short English word, so boxes sized to the English text will break.

| | |
|---|---|
| **Category** | Internationalization: layout |
| **Origin** | W3C Internationalization, "Text size in translation"[^w3c-text-size]. Its table is credited to IBM's "Guidelines to design global solutions"; the IBM original was not read |
| **Scope of the table** | "average expected expansion rates for text translated from English into European languages"[^w3c-text-size] |
| **Up to 10 characters** | **200–300%**[^w3c-text-size] |
| **11–20 characters** | **180–200%**[^w3c-text-size] |
| **21–30 characters** | **160–180%**[^w3c-text-size] |
| **31–50 characters** | **140–160%**[^w3c-text-size] |
| **51–70 characters** | **151–170%** (as printed on the page)[^w3c-text-size] |
| **Over 70 characters** | **130%**[^w3c-text-size] |
| **Taller scripts** | "It is very common for non-Latin text to have much taller characters than Latin text"; the page's Thai comparison image is described as taking "around 150% of the vertical space of the Latin text"[^w3c-text-size] |
| **How to test** | the English (XA) pseudolocale "adds Latin accents" and "expands the original text"[^android-pseudolocales] |

# What it says

**Text expansion** is the growth in length when text is translated.

The shorter the English, the bigger the growth. A one-word button can triple. A long paragraph grows far less.[^w3c-text-size] So buttons, tabs, table headers and menu items are the parts most at risk.

W3C gives one label as an example. Against the English "views", the Korean was 0.8 times as wide, the Chinese 1.2, the Portuguese and French 2.6, the German 2.8 and the Italian 3.[^w3c-text-size] Some text gets shorter, so do not assume growth either. And some does not change: "FAQ" stays "FAQ" in German and French but becomes "Perguntas freqüentes" in Portuguese.[^w3c-text-size]

Width is not the only change. Many scripts need more height per line than Latin letters.[^w3c-text-size]

W3C's advice: "Allow text to reflow and avoid small fixed-width containers or tight squeezes where possible."[^w3c-text-size]

# Why it works

Languages pack meaning differently. English uses many short words; other languages use longer words, compounds or extra particles. A layout tuned to the English length has no slack, so the first translation clips, wraps badly or overlaps. This is the same flexibility that [Content Reflow](/layout/content-reflow.md) and [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md) already demand.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** primary button | Fixed-width button sized to "Save"; the translation is cut off with "…" | Button grows with its label and may wrap to two lines[^w3c-text-size] | The full action is readable |
| **Mobile app** bottom tabs | Five tabs with one-word English labels fill the width exactly | Fewer tabs, or labels that can wrap under the icon | No tab label is cut in a longer language |
| **Dashboard** table header | Column width set to the English header | Headers wrap; columns size to content | Headers stay readable in every language |
| **Desktop app** dialog | Text abbreviated to fit a tight box | Box made larger; W3C says to "consider whether this is a good idea" before abbreviating[^w3c-text-size] | No cryptic short forms that translate badly |
| **Shared public terminal** large buttons | Line height tuned to Latin letters; a taller script is clipped at top and bottom | Line height and padding set with room for taller scripts[^w3c-text-size] | Every script shows whole |

# Visual

```
English          Portuguese, fixed box               flexible box

┌────────┐       ┌────────┐                          ┌──────────────────────┐
│  FAQ   │       │ Pergun…│  ❌ cut off              │ Perguntas freqüentes │ ✅
└────────┘       └────────┘                          └──────────────────────┘

shorter source text  →  bigger growth
```

# How to apply

- Never give text a fixed width or height. Let it grow and wrap.
- Budget the most room for the shortest labels.
- Decide for each label what happens when it is too long: wrap first, truncate last.
- Keep text out of images.
- Set line height so tall scripts are not clipped.
- Do not abbreviate to save space.
- Run a pseudolocale build on every screen before translation starts.[^android-pseudolocales]

# Common mistakes

- **Testing only in English.**
- **Assuming every language grows.** Some labels get shorter and leave gaps.
- **Treating the table as exact.** It is an average, for English into European languages.
- **Shrinking the font to fit.** It breaks [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md).

# Slop tell

Pixel-perfect buttons and tabs sized to English labels, with truncation as the fallback. A fixed-size text container needs a stated reason.

# Related

- [Content Reflow](/layout/content-reflow.md) — layouts that reflow absorb longer text.
- [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md) — the same flexibility, for larger text.
- [Translatable Strings](/copy/translatable-strings.md) — how the strings are written.
- [Right-to-Left Layout](/layout/right-to-left-layout.md) — the other big layout change.
- [Line Height](/spacing/line-height.md) — room for taller scripts.

[^w3c-text-size]: W3C Internationalization, Text size in translation; its table cites IBM, "Guidelines to design global solutions" (secondary citation, IBM original not read).
[^android-pseudolocales]: Android Developers, Test your app with pseudolocales.
