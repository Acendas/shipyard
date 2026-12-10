---
type: UX Law
title: Law of Proximity
description: Things placed close together are seen as one group, so spacing alone tells users what belongs with what.
tags: [perception, gestalt, spacing, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:53:06Z }
sources:
  - id: wertheimer-1923
    resource: https://doi.org/10.1007/BF00410640
    title: "Wertheimer (1923) Untersuchungen zur Lehre von der Gestalt. II. Psychologische Forschung 4, 301–350"
    author: human:max-wertheimer
  - id: wagemans-2012a
    resource: https://doi.org/10.1037/a0029333
    title: "Wagemans et al. (2012) A century of Gestalt psychology in visual perception: I. Perceptual grouping and figure–ground organization. Psychological Bulletin 138(6), 1172–1217"
    author: human:johan-wagemans
  - id: nng-proximity
    resource: https://www.nngroup.com/articles/gestalt-proximity/
    title: "Proximity Principle in Visual Design (Nielsen Norman Group, 2020)"
    author: human:aurora-harley
  - id: wcag-1-3-1
    resource: https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html
    title: "Understanding WCAG 2.2 SC 1.3.1: Info and Relationships"
    author: org:w3c
---

> **Rule:** Put related things close together and unrelated things further apart. The gap is the label.

| | |
|---|---|
| **Category** | Perception & grouping (Gestalt) |
| **Origin** | Max Wertheimer, 1923[^wertheimer-1923] |
| **Key numbers** | None fixed. Grouping strength falls off as an exponential function of *relative* distance (the "attraction function"), not absolute distance[^wagemans-2012a] |

# What it says

When some items sit closer to each other than to their neighbours, people see the close ones as a
group[^wertheimer-1923]. Wertheimer showed it with a row of evenly spaced dots: move some dots closer
and they pair up at once[^wagemans-2012a]. In UI terms, users read nearby elements as sharing a
function or a subject[^nng-proximity].

# Why it works

The visual system groups by *relative* distance. In dot-lattice studies, which grouping people report
depends only on the ratio of the competing distances, and the odds fall off exponentially as that ratio
grows (Kubovy and colleagues, reviewed in[^wagemans-2012a]). So a 16 dp gap means nothing on its own.
It means "separate" only next to a smaller gap.

**Which cue wins is not fixed.** Nielsen Norman Group says proximity "can overpower competing visual
cues such as similarity of color or shape"[^nng-proximity]. The later quantitative work found that
proximity and similarity *add up* (parallel indifference curves, Kubovy & van den Berg 2008)[^wagemans-2012a].
The stronger cue in a given layout wins. In typical UI spacing that is often proximity, but not always.
A boundary ([Law of Common Region](/laws/law-of-common-region.md)) can override both.

# Examples

Gap values below are illustrative inputs, not a sourced standard.

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item screen: "Latte $2.75" label and its **+ / −** quantity stepper | Label on the left edge, stepper on the right edge of a 1080 px wide row, with the same gap above and below each row | Label, price and stepper packed in one block (8 dp inside); 32 dp between item rows | A customer at arm's length taps the stepper of the item they meant, not the row below. |
| **Kiosk** payment step: "Insert cash" and "Tap card" with Cancel | Cancel sits 8 dp from "Tap card" and looks like a third payment method | Cancel moved apart into its own zone at the bottom, far from the payment options | A customer no longer cancels when they meant to pay by card. |
| **Mobile app** checkout: card number, expiry, CVC, then a "Promo code" field | All 4 fields evenly spaced, so the promo field looks required for the card | Card fields grouped tightly; a larger gap, then the promo field | The user knows the promo code is a separate, optional step. |
| **Website** footer: 20 links in one long evenly spaced block | One list, same gap everywhere | 4 columns (Company, Help, Legal, Social) with a wide gutter between columns | A visitor scans to "Help" and finds "Refunds" without reading every link. |
| **Form** (any platform): 12 fields | One flat stack | 3 sections of 4 fields with a larger gap between sections | Nielsen Norman Group notes this kind of sectioning makes a long form feel less overwhelming[^nng-proximity]. |

# Visual

```
BAD: equal gaps, nothing groups           GOOD: tight inside, wide between

Latte        $2.75     [-] 0 [+]          Latte   $2.75   [-] 0 [+]
                                          
Scone        $1.00     [-] 0 [+]          
                                          Scone   $1.00   [-] 0 [+]
Muffin       $1.35     [-] 0 [+]          
                                          
                                          Muffin  $1.35   [-] 0 [+]
```

# How to apply

- Set the gap *inside* a group smaller than the gap *between* groups. See
  [Internal ≤ External Spacing Rule](/spacing/internal-external-spacing-rule.md).
- Pull spacing from a token scale ([Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md)) so
  "inside" and "between" gaps stay the same on every screen.
- Put a button next to the thing it acts on. An "Add" button among Next, Save and Cancel is easy to
  miss[^nng-proximity].
- On a kiosk, keep destructive actions (Cancel, Start over) clearly apart from the commit action (Pay),
  and also mind [Touch Target Spacing](/spacing/touch-target-spacing.md).
- **Groups must exist in code too.** Screen-reader, audio and keypad (ADA) users on a kiosk cannot see
  gaps. WCAG 1.3.1 requires that relationships shown visually can be programmatically determined; one
  sufficient technique is `fieldset`/`legend` for form groups (H71)[^wcag-1-3-1]. On Android, use the
  semantic grouping and focus order, so the audio reads "Latte, $2.75, quantity 0" as one unit.
- Check responsive breakpoints. A gap that groups on a wide screen can split or merge when the layout
  reflows[^nng-proximity].

# Common mistakes

- **Equal spacing everywhere.** It looks tidy but carries no grouping information.
- **Labels closer to the wrong field.** A label exactly halfway between two inputs belongs to neither.
- **Thinking absolute size matters.** Only the ratio between gaps groups things[^wagemans-2012a].
- **Adding borders to fix bad spacing.** Try spacing first. Boxes add clutter
  ([Law of Common Region](/laws/law-of-common-region.md)).
- **Relying on spacing for meaning that only sighted users get.** Mirror every visual group in the
  semantic structure[^wcag-1-3-1].

# Related

- [Law of Common Region](/laws/law-of-common-region.md): a boundary can override proximity.
- [Law of Similarity](/laws/law-of-similarity.md): a competing cue that adds to or fights proximity.
- [Law of Uniform Connectedness](/laws/law-of-uniform-connectedness.md): connected items group even when far apart.
- [Law of Prägnanz](/laws/law-of-pragnanz.md): the umbrella "simplest grouping" idea.
- [Chunking](/laws/chunking.md): spatial groups make chunks you can see.
- [Whitespace: Macro and Micro](/spacing/whitespace-macro-micro.md): whitespace is the tool proximity works through.

[^wertheimer-1923]: Wertheimer (1923), Psychologische Forschung 4, 301–350. The original dot-row demonstrations of grouping by proximity.
[^wagemans-2012a]: Wagemans et al. (2012), Psychological Bulletin 138(6). Section 3 reviews the attraction function and additive proximity + similarity (Kubovy & van den Berg 2008).
[^nng-proximity]: Harley (2020), Nielsen Norman Group. UI examples, form sectioning, responsive caveat.
[^wcag-1-3-1]: W3C, Understanding SC 1.3.1 (Level A), incl. sufficient technique H71.
