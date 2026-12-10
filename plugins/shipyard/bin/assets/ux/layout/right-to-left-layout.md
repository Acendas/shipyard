---
type: Layout Rule
title: "Right-to-Left Layout (RTL and Bidirectional Text)"
description: "Internationalization and localization (i18n): for right-to-left (RTL) languages such as Arabic and Hebrew, mirror the layout with start and end in place of left and right, and know what must not be mirrored."
tags: [layout, patterns, web, android, platform-material]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:08:50Z }
basis: standard
check: { method: manual, deterministic: false, how: "in an RTL locale or the RTL pseudolocale, layout and direction icons are mirrored and numbers, clocks and media controls are not" }
platforms: [all]
sources:
  - id: w3c-html-dir
    resource: https://www.w3.org/International/questions/qa-html-dir
    title: "Structural markup and right-to-left text in HTML (W3C Internationalization)"
    author: team:w3c-i18n
  - id: android-rtl
    resource: https://developer.android.com/training/basics/supporting-devices/languages
    title: "Support different languages and cultures (Android Developers)"
    author: team:google-android
  - id: material-bidi
    resource: https://m2.material.io/design/usability/bidirectionality.html
    title: "Bidirectionality (Material Design 2)"
    author: team:google-material
  - id: mdn-logical
    resource: https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_logical_properties_and_values
    title: "CSS logical properties and values (MDN Web Docs)"
    author: team:mdn
  - id: android-pseudolocales
    resource: https://developer.android.com/guide/topics/resources/pseudolocales
    title: "Test your app with pseudolocales (Android Developers)"
    author: team:google-android
numbers:
  - { name: "Android API level for RTL mirroring", value: "17", source: android-rtl }
---

> **Rule:** build with "start" and "end", never "left" and "right", so the whole layout mirrors for right-to-left languages; then keep the few things that must not flip.

| | |
|---|---|
| **Category** | Internationalization: layout |
| **Origin** | W3C Internationalization on text direction[^w3c-html-dir]; Android RTL guidance[^android-rtl]; Material Design 2, Bidirectionality[^material-bidi] |
| **Web: set direction** | add `dir="rtl"` to the html tag; "Never use CSS to apply the base direction"[^w3c-html-dir] |
| **Start and end** | "use 'start' and 'end', rather than 'left' or 'right'"[^w3c-html-dir]; logical properties describe layout by the flow of text, not by physical side[^mdn-logical] |
| **User-entered text** | set `dir` to `auto` "on forms and inserted text" so direction is detected at run time[^w3c-html-dir] |
| **Android** | `android:supportsRtl="true"`; mirroring needs Android 4.2 (API level **17**) or higher[^android-rtl] |
| **Mirrored** | layout; "Icons that communicate direction, like arrows"; back and forward buttons; anything showing linear time[^material-bidi] |
| **Not mirrored** | "Numbers, such as those on a clock and phone numbers"; clocks and circular progress; media playback buttons and progress bar; slashes; pictures of physical objects[^material-bidi] |
| **How to test** | the AR (XB) pseudolocale sets left-to-right text "to the right-to-left direction" and shows "elements not being mirrored"[^android-pseudolocales] |

# What it says

**RTL** means right-to-left: scripts such as Arabic and Hebrew start each line at the right. **Bidirectional** (bidi) text mixes both directions, for example an Arabic sentence that contains a Latin product code.

Material says "An RTL layout is the mirror image of an LTR layout, and it affects layout, text, and graphics."[^material-bidi] The back arrow points right. Text aligns right. A checkbox sits to the right of its label.[^material-bidi]

You get this almost free if nothing in the layout says "left" or "right". Use start and end.[^w3c-html-dir][^android-rtl]

Not everything flips. Material's logic: linear time flips, so "forward points to the left". Circular time does not: "Clocks still turn clockwise". Media controls do not, because they follow "the direction of tape being played, not the direction of time".[^material-bidi] Numbers keep their own order.[^material-bidi]

Language and direction are separate settings. W3C: "do not make the mistake of assuming that language declarations indicate directionality, or vice versa!"[^w3c-html-dir]

# Why it works

Reading direction sets where the eye starts and which way "next" points. A layout left in left-to-right order puts the most important thing where a right-to-left reader looks last, and arrows point the wrong way. Mirroring keeps the same visual logic the left-to-right design had. See [Jakob's Law](/laws/jakobs-law.md): people expect the direction they meet everywhere else.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** page shell | `margin-left` and `text-align: left` throughout; the Arabic page is a patchwork | Logical properties and `dir="rtl"` on the root element[^w3c-html-dir][^mdn-logical] | The whole page mirrors in one step |
| **Mobile app** back button | Arrow still points left in an RTL language | Direction icons mirrored; a simple drawable can use `autoMirrored`[^android-rtl][^material-bidi] | "Back" points the way the reader expects |
| **Mobile app** media player | Play button and progress bar flipped | Playback controls left as they are[^material-bidi] | Controls match every other player |
| **Dashboard** comment box | A right-to-left comment typed into a left-to-right page shows with punctuation at the wrong end | `dir="auto"` on the input and on the displayed comment[^w3c-html-dir] | Each comment reads in its own direction |
| **Desktop app** message with an inserted name | A Latin name inside an RTL sentence scrambles the word order | Inserted text isolated from the sentence around it[^w3c-html-dir][^android-rtl] | The sentence keeps its order |
| **Shared public terminal** step indicator | Steps 1 to 4 still run left to right in an RTL language | Steps run right to left; the digits themselves are not reversed[^material-bidi] | Progress reads in the natural direction |

# Visual

```
LTR                                  RTL (mirrored)

┌──────────────────────────┐         ┌──────────────────────────┐
│ ←  Title            ⋮    │         │    ⋮            Title  → │
│ ☐ Label                  │         │                  Label ☐ │
│ [Cancel]        [ OK ]   │         │   [ OK ]        [Cancel] │
└──────────────────────────┘         └──────────────────────────┘

stays the same in both:   ▶ ⏸ ━━━●──   12:45   🕒   +44 808 157 0192
```

# How to apply

- Use start and end (logical properties) for margin, padding, alignment and position.
- Set direction once at the root. On the web use the `dir` attribute, not CSS.
- Mirror icons that show direction or linear progress.
- Do not mirror numbers, clocks, media controls, slashes or pictures of physical objects.
- Set `dir="auto"` on fields and on any text users typed.
- Isolate inserted names, codes and numbers from the surrounding sentence.
- Localise digit shapes where the language uses its own numerals.[^material-bidi]
- Test every screen in the RTL pseudolocale before the real translation arrives.[^android-pseudolocales]

# Common mistakes

- **Flipping everything,** including logos, media controls and clocks.
- **Flipping nothing but the text alignment.**
- **Deriving direction from the language code.**
- **Leaving animation direction unmirrored,** so a "next" screen slides in from the wrong side (unverified: not stated in the sources read).

# Slop tell

`left` and `right` in layout code, and arrow icons that never mirror. Any physical-side value needs a stated reason, such as a media control.

# Related

- [Text Expansion in Translation](/layout/text-expansion-in-translation.md) — the other big layout change.
- [Language of Page and Parts](/accessibility/language-of-page-and-parts.md) — language is declared separately from direction.
- [Translatable Strings](/copy/translatable-strings.md) — placeholders inside right-to-left sentences.
- [Jakob's Law](/laws/jakobs-law.md) — readers expect their own direction.

[^w3c-html-dir]: W3C Internationalization, Structural markup and right-to-left text in HTML.
[^android-rtl]: Android Developers, Support different languages and cultures.
[^material-bidi]: Material Design 2, Bidirectionality (the older Material 2 site; read in a browser 2026-12-08).
[^mdn-logical]: MDN Web Docs, CSS logical properties and values.
[^android-pseudolocales]: Android Developers, Test your app with pseudolocales.
