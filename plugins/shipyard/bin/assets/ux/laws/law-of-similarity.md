---
type: UX Law
title: Law of Similarity
description: Elements that look alike (color, shape, size, type style) are seen as related and expected to behave alike, even when far apart.
tags: [perception, gestalt, consistency, accessibility]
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
  - id: nng-similarity
    resource: https://www.nngroup.com/articles/gestalt-similarity/
    title: "Similarity Principle in Visual Design (Nielsen Norman Group, 2020)"
    author: human:aurora-harley
  - id: wcag-1-4-1
    resource: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
    title: "Understanding WCAG 2.2 SC 1.4.1: Use of Color"
    author: org:w3c
---

> **Rule:** Make things that do the same job look the same, and things that do different jobs look different.

| | |
|---|---|
| **Category** | Perception & grouping (Gestalt) |
| **Origin** | Max Wertheimer, 1923[^wertheimer-1923] |
| **Key numbers** | None in the law itself. Related: WCAG sufficient technique G183 uses a 3:1 contrast ratio to tell inline links from body text when color is the cue[^wcag-1-4-1] |

# What it says

All else being equal, the most similar elements group together. Similarity can come from color, size
or orientation[^wagemans-2012a]. In a UI, items that share a visual trait (color, shape, size, font
treatment) are read as related and as likely to work the same way[^nng-similarity]. Unlike
proximity, similarity can link items that are spread across the screen[^nng-similarity].

# Why it works

Seeing a shared feature is a fast, low-effort cue that items "go together". Proximity and similarity
are not either/or. Dot-lattice experiments show their effects **add up**, so a strong similarity
cue can beat weak spacing and the other way round (Kubovy & van den Berg 2008, reviewed in[^wagemans-2012a]).
Nielsen Norman Group notes similarity is often overpowered by proximity or common region, but calls
it "the most resilient" because it works across distance[^nng-similarity].

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item menu: 6 item buttons plus a "Help" button | "Help" uses the same blue, size and shape as the item buttons | Item buttons share one style; Help is an outlined secondary button with an icon and the word "Help" | A customer no longer taps Help thinking it is an item type. |
| **Kiosk** status in glare: "Card reader unavailable" | The unavailable payment option shown only by turning its button grey | Grey **plus** a strike-through icon **plus** the text "Card unavailable – use cash" | Customers in sun glare, and color-blind customers, still see which option is off. WCAG 1.4.1 forbids color as the only cue[^wcag-1-4-1]. |
| **Mobile app** list: some rows tappable, some just info | Tappable and static rows look the same | Every tappable row has the same chevron and text style; static rows have neither | Users stop tapping dead rows. |
| **Website** body text with links | Links blue, but keywords and decorative icons also blue | One link color, used only for links[^nng-similarity] | Visitors trust that "blue = clickable" everywhere. |
| **E-commerce product grid** | A sponsored card styled exactly like the organic products | Sponsored card with a clear "Ad" label and a different treatment | Shoppers can tell promotions from regular listings[^nng-similarity]. |

# Visual

```
BAD: one action looks like the rest        GOOD: same job = same look

[ Latte ] [ Scone ] [ Muffin ]             [ Latte ] [ Scone ] [ Muffin ]
[ Tea   ] [ Soup  ] [ Help   ]             [ Tea   ] [ Soup  ]  ( ? Help )
  ^ all identical, Help reads as an item      ^ items match; Help differs in shape + icon
```

# How to apply

- Decide what each visual style **means** (primary action, secondary action, link, status) and keep
  that mapping on every screen. See [Consistent Radius Family](/shape/consistent-radius-family.md)
  and [Shape Signals State and Meaning](/shape/shape-signals-state.md).
- Give the primary call to action its own color so it stands out from secondary buttons[^nng-similarity].
- Don't reuse a near-identical shape for different categories. It suggests a link that is not
  there[^nng-similarity].
- **Never use color alone.** Pair it with shape, icon, text or underline. WCAG 1.4.1 (Level A) says
  color must not be the only visual means of conveying information or indicating an action[^wcag-1-4-1].
- On a kiosk, assume outdoor glare will flatten color differences. Make "same/different" readable from
  shape and text too.
- For audio and keypad ADA users, similarity must also live in the spoken role ("button", "link") and
  label patterns, not only in the look.

# Common mistakes

- **Accidental similarity.** Decorative elements styled like controls invite taps.
- **Too many styles.** Five button looks for three meanings means no pattern can be learned.
- **Color as the only cue.** It fails color-blind users, glare conditions and screen readers[^wcag-1-4-1].
- **Assuming similarity always wins.** A tight spacing group or a card can override it[^nng-similarity].

# Related

- [Law of Proximity](/laws/law-of-proximity.md): adds to or fights similarity.
- [Law of Common Region](/laws/law-of-common-region.md): usually stronger than similarity.
- [Von Restorff Effect](/laws/von-restorff-effect.md): the flip side, where the one *dissimilar* item stands out.
- [Jakob's Law](/laws/jakobs-law.md): users carry style meanings from other products.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md): consistency and standards.
- [Shape Personality: Sharp vs Round](/shape/shape-personality-and-context.md): shape is one similarity channel.

[^wertheimer-1923]: Wertheimer (1923), Psychologische Forschung 4, 301–350. Original statement of grouping by similarity.
[^wagemans-2012a]: Wagemans et al. (2012), Psychological Bulletin 138(6). Similarity by color, size, orientation; additive combination with proximity.
[^nng-similarity]: Harley (2020), Nielsen Norman Group. Link color, CTA color, shapes, promotions, "most resilient".
[^wcag-1-4-1]: W3C, Understanding SC 1.4.1 (Level A), incl. sufficient technique G183 (3:1 link contrast).
