---
type: Spacing Rule
title: "Whitespace: Macro and Micro"
description: Empty space is a design material — macro whitespace separates major regions, micro whitespace sets readability inside them; spend it on purpose, not by default.
tags: [spacing, layout, gestalt, typography, attention]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:02:25Z }
sources:
  - id: boulton-2007
    resource: https://alistapart.com/article/whitespace/
    title: "Boulton (2007) Whitespace. A List Apart, 9 January 2007"
    author: human:mark-boulton
  - id: chaparro-2004
    resource: https://web.archive.org/web/2010/http://psychology.wichita.edu/surl/usabilitynews/62/whitespace.htm
    title: "Chaparro, Baker, Shaikh, Hull & Brady (2004) Reading Online Text: A Comparison of Four White Space Layouts. Usability News 6(2), Software Usability Research Laboratory, Wichita State University"
    author: human:barbara-chaparro
  - id: myhill-2021
    resource: https://www.linkedin.com/pulse/lin-2004-did-discover-margins-white-space-increase-20-carl-myhill
    title: "Myhill (2021) No, Lin (2004) did not discover that margins and white space increase comprehension by 20% — The Dangers of Secondary Referencing"
    author: human:carl-myhill
  - id: moran-2015
    resource: https://www.nngroup.com/articles/characteristics-minimalism/
    title: "Moran (2015) The Characteristics of Minimalism in Web Design. Nielsen Norman Group, 12 July 2015"
    author: human:kate-moran
  - id: nielsen-2011
    resource: https://www.nngroup.com/articles/utilize-available-screen-space/
    title: "Nielsen (2011) Utilize Available Screen Space. Nielsen Norman Group, 8 May 2011"
    author: human:jakob-nielsen
---

> **Rule:** use big (macro) gaps to separate regions and small (micro) gaps to make text and controls readable — but every empty pixel must earn its place.

| | |
|---|---|
| **Category** | Spacing and layout |
| **Origin** | Macro/micro and active/passive whitespace: Mark Boulton, 2007[^boulton-2007] |
| **Key numbers** | Chaparro et al. 2004 (N = 19): 10 mm margins vs 2 mm margins — comprehension 5.17 and 5.06 of 8 with margins vs 4.28 and 4.58 without, main effect F(1,17) = 8.34, p = .01; reading was slower with margins, but only marginally (p = .07); leading (5 mm vs 4 mm) had no effect on performance.[^chaparro-2004] The widely quoted "**whitespace raises comprehension by almost 20% (Lin, 2004)**" is a **misattribution** — Lin's paper is not about whitespace.[^myhill-2021] |

# What it says

**Whitespace** (also *negative space*) is the empty area of an interface.[^moran-2015] Boulton splits
it two ways:[^boulton-2007]

- **Macro whitespace** — "the space between major elements in a composition": margins, gaps between
  sections, room around the hero.
- **Micro whitespace** — "the space between smaller elements: between list items, between a caption
  and an image, or between words and letters": padding, leading, letter spacing.
- **Active** whitespace is added on purpose to emphasise or structure; **passive** whitespace is the
  background breathing room of margins and line spacing.

# Why it works

Space is how people see grouping: things close together read as one unit, a bigger gap reads as a
boundary (see [Law of Proximity](/laws/law-of-proximity.md)). Micro space separates letters, words
and lines so the eye can fixate cleanly. The best direct evidence is small: in Chaparro et al.,
readers given wider margins read slightly slower but answered more comprehension questions
correctly, and liked the margin layouts more.[^chaparro-2004] It was 19 college students in a lab
newsletter study, not peer-reviewed — treat it as a direction, not a law.

Whitespace also has a price. Nielsen: "screen space shouldn't be hoarded, it should be spent", and
"Higher information density = less need to move around and higher likelihood that you see what you
want."[^nielsen-2011] Moran warns that negative space changes what lands at the top of the page and
can raise the **interaction cost** (effort to reach the information).[^moran-2015]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** payment screen | Total, tender options and *Cancel* packed edge to edge with 8 dp between them | 48 dp macro gap separating "What you're buying" from "How to pay"; 16 dp micro gaps inside each group | A customer in glare sees two zones, not one wall of buttons; fewer taps on *Cancel* by mistake |
| **Kiosk** idle/attract screen | Huge empty hero, the *Start order* button pushed to the bottom edge | Moderate macro space; *Start order* in the reach zone, large and centred | Whitespace frames the main action instead of hiding it |
| **Mobile app** settings | Every row 8 dp apart, section headers the same gap as rows | Rows 0–8 dp apart, 24–32 dp before each section header | Sections are visible without extra dividers |
| **Website** article | Text runs to the browser edge with 2 mm margins | Generous side margins and a readable line length | Matches the condition that scored higher on comprehension in Chaparro et al.[^chaparro-2004] |
| **Form** (checkout) | Label equidistant between two fields | Label 4 dp from its field, 24 dp from the previous field | No hesitation about which label belongs to which box |

# Visual

```
macro = between regions          micro = inside a region

❌ even spacing everywhere         ✅ macro ≫ micro
┌───────────────────────┐         ┌───────────────────────┐
│ Item: Latte    $2.75  │         │ Item: Latte    $2.75  │
│ Qty: 2                │         │ Qty: 2                │
│ Total          $5.50  │         │ Total          $5.50  │
│ [ Card ]              │         │                       │  ← 48 dp macro gap
│ [ Cash ]              │         │ [ Card ]              │
│ [ Cancel ]            │         │ [ Cash ]              │  ← 16 dp micro gaps
└───────────────────────┘         │                       │
                                  │ [ Cancel ]            │
                                  └───────────────────────┘
```

# How to apply

- Decide groups first, then assign space: gaps between groups clearly larger than gaps within them — see [Internal ≤ External Spacing Rule](/spacing/internal-external-spacing-rule.md).
- Take every gap from the spacing scale ([Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md)); macro values from the top of it, micro from the bottom.
- For reading, set margins, [Line Length](/spacing/line-length.md) and [Line Height](/spacing/line-height.md) before adding decoration.
- Ask Moran's questions: what does this space push down, and does it raise the effort to reach content?[^moran-2015]
- On a kiosk, check the primary action still sits in the reach zone after adding whitespace.
- In data-heavy screens, reduce macro space before shrinking type — see [Information Density](/spacing/information-density.md).

# Common mistakes

- **Citing "Lin 2004 — 20% better comprehension".** Galitz's 2007 textbook (p. 158) repeats it; Lin has said the paper "has nothing to do with whitespace".[^myhill-2021] Cite Chaparro et al. and report their raw scores instead.
- **More is always better.** Too much space hides content and adds scrolling.[^nielsen-2011]
- **Uniform gaps.** If every gap is equal, whitespace stops carrying structure.
- **Using whitespace to fix a crowded screen with too many options.** Remove options first — see [Hick's Law](/laws/hicks-law.md).
- **Ignoring micro space.** Generous margins around cramped leading still read badly.

# Related

- [Law of Proximity](/laws/law-of-proximity.md) — the perception rule whitespace exploits.
- [Internal ≤ External Spacing Rule](/spacing/internal-external-spacing-rule.md) — the quantitative form of macro ≫ micro.
- [Information Density](/spacing/information-density.md) — the opposite pull.
- [Aesthetic-Usability Effect](/laws/aesthetic-usability-effect.md) — why roomy layouts feel easier.
- [Line Height](/spacing/line-height.md) — the main micro-whitespace setting for text.

[^boulton-2007]: Boulton, "Whitespace", A List Apart, 9 January 2007.
[^chaparro-2004]: Chaparro et al., Usability News 6(2), SURL, Wichita State University, July 2004 — Table 1 means (SD).
[^myhill-2021]: Myhill, LinkedIn article, 30 July 2021, quoting correspondence with Prof. Lin about Lin (2004), Computers in Human Behavior 20(4).
[^moran-2015]: Moran, "The Characteristics of Minimalism in Web Design", NN/g, 12 July 2015.
[^nielsen-2011]: Nielsen, "Utilize Available Screen Space", NN/g, 8 May 2011.
