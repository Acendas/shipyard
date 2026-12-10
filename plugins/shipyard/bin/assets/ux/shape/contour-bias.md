---
type: Shape Rule
title: Contour Bias (Preference for Curves)
description: On average people like curved contours a little more than sharp-angled ones; the effect is real and medium-sized but not universal, and it says nothing about usability.
tags: [shape, perception, emotion, corners]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:01:46Z }
sources:
  - id: bar-neta-2006
    resource: https://doi.org/10.1111/j.1467-9280.2006.01759.x
    title: "Bar & Neta (2006) Humans prefer curved visual objects. Psychological Science 17(8):645–648"
    author: human:moshe-bar
  - id: bar-neta-2007
    resource: https://doi.org/10.1016/j.neuropsychologia.2007.03.008
    title: "Bar & Neta (2007) Visual elements of subjective preference modulate amygdala activation. Neuropsychologia 45(10):2191–2200"
    author: human:moshe-bar
  - id: gomez-puerto-2016
    resource: https://doi.org/10.3389/fnhum.2015.00712
    title: "Gómez-Puerto, Munar & Nadal (2016) Preference for curvature: a historical and conceptual framework. Frontiers in Human Neuroscience 9:712"
    author: human:gerardo-gomez-puerto
  - id: bertamini-2016
    resource: https://doi.org/10.1111/bjop.12132
    title: "Bertamini, Palumbo, Gheorghes & Galatsidas (2016) Do observers like curvature or do they dislike angularity? British Journal of Psychology 107(1):154–178"
    author: human:marco-bertamini
  - id: chuquichambi-2022
    resource: https://doi.org/10.1111/nyas.14919
    title: "Chuquichambi et al. (2022) How universal is preference for visual curvature? A systematic review and meta-analysis. Annals of the New York Academy of Sciences 1518(1):151–165"
    author: human:erick-g-chuquichambi
---

> **Rule:** curves are liked a bit more than sharp corners on average — use that for tone, never as a reason to skip testing.

| | |
|---|---|
| **Category** | Perception and feeling |
| **Origin** | Moshe Bar & Maital Neta, 2006[^bar-neta-2006]; brain-imaging follow-up 2007[^bar-neta-2007] |
| **Key numbers** | 2006 study: 14 participants, each image shown for 84 ms, like/dislike choice; curved images liked more than neutral or sharp ones.[^gomez-puerto-2016] Meta-analysis: 61 studies, 106 samples, 309 effect sizes, overall Hedges' *g* = 0.39 (a medium effect).[^chuquichambi-2022] |
| **Contested?** | Yes, partly. The effect is "reliable but not universal"; presentation time, stimulus type, expertise and task change it.[^chuquichambi-2022] The original threat explanation is not fully supported.[^bertamini-2016] |

# What it says

When people judge everyday objects and abstract shapes quickly, those with a **curved contour** (the
outline of the shape) are liked more than versions with **sharp angles**.[^bar-neta-2006] The effect
held for both real objects (a sofa with sharp vs rounded corners) and meaningless shapes, so it comes
from the outline itself, not from what the object is.[^bar-neta-2007]

It is a preference effect — "I like it more". It is not a finding about speed, errors or task success.

# Why it works

Two explanations compete:

| Explanation | Claim | Evidence |
|---|---|---|
| **Threat** (Bar & Neta) | Sharp features hint at danger, so they get a small negative bias | The amygdala (a brain area tied to fear and arousal) was more active for sharp objects than curved twins.[^bar-neta-2007] |
| **Curves are pleasant in themselves** (Bertamini et al.) | People like curves; they don't particularly avoid angles | Curved lines beat both angular *and* straight lines; distance (closer = more "threat") made no difference; an approach/avoid task showed approach to curves but no avoidance of angles.[^bertamini-2016] |

A review of a century of studies also notes the field lacks shared definitions, and that some of the
effect looks learned (culture, era, expertise), not purely biological.[^gomez-puerto-2016]

# What it does and does not imply for UI

| ✅ Supported | ❌ Not supported |
|---|---|
| Rounded corners can make a surface feel slightly friendlier at first glance | "Rounded buttons are more usable" — no task-performance data here |
| The effect is strongest for quick, first-impression judgments; presentation time moderates it[^chuquichambi-2022] | "More radius = more liking, without limit" — studies compare curved vs angular, not radius steps |
| Experts may not share it: art experts in one study did not prefer circles to hexagons[^gomez-puerto-2016] | "Designers' taste predicts users' taste" — designers are experts |
| It is an average; some people and contexts reverse it[^chuquichambi-2022] | "Sharp corners feel dangerous" — the avoidance part did not replicate[^bertamini-2016] |

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** home screen | Designer rounds every item tile to a pill "because research says curves are better", and long item names now clip at the ends | Moderate rounding on tiles for a friendly feel; shape decisions checked with customers at the kiosk, in glare, at ~5 ft | Customer gets a warm first look *and* readable item names |
| **Mobile app** onboarding | Team argues that a sharp-cornered card "triggers threat" and blocks a brand redesign | Team treats curve preference as a small first-impression effect and A/B tests the card | Decision rests on measured sign-ups, not a stretched study |
| **Website** for a design-tool audience | Assumes all users prefer round; audience is mostly designers | Tests with real audience; experts may not prefer curves[^gomez-puerto-2016] | Visual style matches who actually uses it |
| **Car dashboard** | Rounds warning icons to look "calm" | Keeps warning glyphs sharp and high contrast; uses round for neutral controls | Warnings still read as urgent |

# Visual

```
Same object, same size, 84 ms glance (Bar & Neta 2006 setup)

   sharp                 curved
  ┌──────┐              ╭──────╮
  │ SOFA │   vs         │ SOFA │
  └──────┘              ╰──────╯
  liked less            liked more   (average, medium effect g≈0.39)
```

# How to apply

- Use curvature to set **tone** (friendly, calm), not to fix usability.
- Pick radii from a token scale — see [Consistent Radius Family](/shape/consistent-radius-family.md).
- Keep information-dense containers modestly rounded so content is not clipped — see [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md).
- Test first-impression appeal with your real users; the effect varies by person and task.[^chuquichambi-2022]
- Pair with [Shape Personality: Sharp vs Round](/shape/shape-personality-and-context.md) when choosing a brand's shape language.

# Common mistakes

- **Citing it as a usability law.** It measures liking, not performance.
- **Treating the threat story as settled.** Later work found approach to curves but no avoidance of angles.[^bertamini-2016]
- **Over-generalising.** "Reliable but not universal" is the meta-analysis verdict.[^chuquichambi-2022]
- **Extrapolating radius.** No study here shows that 24 dp beats 12 dp; any such ratio is (unverified).

# Related

- [Aesthetic-Usability Effect](/laws/aesthetic-usability-effect.md) — liked designs are *perceived* as easier, a separate effect.
- [Shape Personality: Sharp vs Round](/shape/shape-personality-and-context.md) — what round vs sharp communicates.
- [Pill Shape (Full Radius)](/shape/pill-shape-full-radius.md) — the most-curved end of the scale.
- [Continuous Corners (Squircle)](/shape/continuous-corners-squircle.md) — smoother curvature at the same radius.
- [Cognitive Bias](/laws/cognitive-bias.md) — first-impression judgments are fast and biased.

[^bar-neta-2006]: Bar & Neta (2006), Psychological Science 17(8):645–648.
[^bar-neta-2007]: Bar & Neta (2007), Neuropsychologia 45(10):2191–2200.
[^gomez-puerto-2016]: Gómez-Puerto, Munar & Nadal (2016), Frontiers in Human Neuroscience 9:712 (published 12 Jan 2016).
[^bertamini-2016]: Bertamini et al. (2016), British Journal of Psychology 107(1):154–178.
[^chuquichambi-2022]: Chuquichambi et al. (2022), Annals of the New York Academy of Sciences 1518(1):151–165.
