---
type: Spacing Rule
title: Information Density
description: How much content fits in a given space — raise it for expert, data-heavy, pointer-driven work; lower it for touch-first, glanceable, walk-up UIs; never below the platform's minimum target size.
tags: [spacing, layout, touch, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:02:25Z }
sources:
  - id: mdc-density
    resource: https://github.com/material-components/material-components-web/blob/master/packages/mdc-density/README.md
    title: "Material Components for the Web — Density subsystem README (@material/density)"
    author: team:google-material-design
  - id: androidx-interactive-size
    resource: https://github.com/androidx/androidx/blob/1209fce99d3e46f6b74ca64c3d43d352881d8140/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/InteractiveComponentSize.kt
    title: "Jetpack Compose Material 3 — InteractiveComponentSize.kt (minimumInteractiveComponentSize; androidx-main @ 1209fce99d)"
    author: team:android-jetpack
  - id: apple-hig-accessibility
    resource: https://developer.apple.com/design/human-interface-guidelines/accessibility
    title: "Apple Human Interface Guidelines — Accessibility (control sizes and padding)"
    author: team:apple-design
  - id: nielsen-2011
    resource: https://www.nngroup.com/articles/utilize-available-screen-space/
    title: "Nielsen (2011) Utilize Available Screen Space. Nielsen Norman Group, 8 May 2011"
    author: human:jakob-nielsen
  - id: wcag-258
    resource: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
    title: "Understanding WCAG 2.2 SC 2.5.8 Target Size (Minimum)"
    author: team:w3c-wai
---

> **Rule:** set density by the task and the pointer — dense for experts with a mouse, roomy for first-time users with a finger — and never let density shrink a target below the platform floor.

| | |
|---|---|
| **Category** | Spacing and layout |
| **Origin** | Material density subsystem[^mdc-density]; Nielsen on spending screen space[^nielsen-2011] |
| **Key numbers** | **Material (web, CSS px):** density steps of **4 px**; `height = base + 4px × scale`, e.g. button `36px + 4px × (−3) = 24px`; touch targets are switched off when density mixins are applied.[^mdc-density] **Android Compose M3 (dp):** interactive elements reserve at least **48 × 48 dp**; `LocalMinimumInteractiveComponentSize = 0.dp` turns this off.[^androidx-interactive-size] **Apple (pt):** iOS/iPadOS default control **44 × 44 pt**, minimum **28 × 28 pt**; macOS 28/20 pt; tvOS 66/56 pt; about **12 pt** padding around bezeled controls, **24 pt** around borderless ones.[^apple-hig-accessibility] **Web (WCAG 2.2 AA, CSS px):** target ≥ **24 × 24**, or spaced so 24 px circles don't overlap.[^wcag-258] |

# What it says

**Information density** is how much content sits in a given area. You change it two ways:

- **Layout density** — margins, gaps and padding (see [Whitespace: Macro and Micro](/spacing/whitespace-macro-micro.md)).
- **Component density** — the height of rows, buttons and fields. Material's web components shrink
  in fixed 4 px steps from the default (scale 0) to negative scales; "the exact density scale range
  depends on the component".[^mdc-density]

Material "uses low-density space by default but offers high-density space when it improves the user
experience"; lists, tables and long forms benefit most.[^mdc-density]

# Why it works

Denser screens show more at once: "Higher information density = less need to move around and higher
likelihood that you see what you want."[^nielsen-2011] That helps comparison and pattern-spotting.
The cost is precision and attention: smaller targets take longer to hit and are missed more (see
[Fitts's Law](/laws/fitts-law.md)), and more items on screen means more to scan and choose from
(see [Hick's Law](/laws/hicks-law.md)). A mouse pointer is precise; a fingertip is not — which is
why Apple's control floor is 20 pt on macOS but 28 pt on iOS and 56 pt on tvOS.[^apple-hig-accessibility]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item selection | Desktop-dense list: 12 items in 40 dp rows, 8 dp apart | 4–6 items per screen, rows ≥ 48 dp plus spacing, "More items" page for the rest | A first-time customer in gloves taps the right item; a wheelchair user can reach and hit every row |
| **Kiosk** maintenance screen (technician) | Same roomy layout as the customer screens — cash-box counts spread over 4 pages | Denser table on one screen, still ≥ 48 dp per control | A trained technician sees every cassette count at once and finishes faster |
| **Mobile app** (Android) | Icon buttons drawn 32 dp and `LocalMinimumInteractiveComponentSize` set to `0.dp` to fit a toolbar | Keep 48 × 48 dp reserved; move overflow actions into a menu[^androidx-interactive-size] | Fewer mis-taps on the wrong icon |
| **Website** admin data table | Default-density rows show only a handful of records; users scroll and lose context | Material density −2 (2 × 4 px = 8 px shorter rows[^mdc-density]) with targets still ≥ 24 × 24 CSS px[^wcag-258] | More rows in view; comparison is easier for desk users |
| **TV app** (tvOS) | Phone-sized 44 pt buttons | 66 pt default focus targets[^apple-hig-accessibility] | Readable and selectable from the couch |

# Visual

```
Same area, three densities (Material web, button height, CSS px)

scale  0 │ [  Button 36  ]          roomy  — touch-first, walk-up
scale -2 │ [ Button 28 ]            denser — desk, mouse
scale -3 │ [Button 24]              dense  — data tables only
            └─ each step = 4 px ─┘

Kiosk rule: no scale below the touch floor, whatever the content.
```

# How to apply

- Decide density per **screen and audience**, not per app: the customer path and the technician path on the same kiosk can differ.
- Increase density with layout first (smaller macro gaps), component density second.
- Keep the touch floor: 48 × 48 dp on Android[^androidx-interactive-size], 44 × 44 pt default on iOS[^apple-hig-accessibility], 24 × 24 CSS px minimum on the web[^wcag-258] — larger on a kiosk, see [Touch Target Size](/spacing/touch-target-size.md).
- When a dense component drops below the floor, add spacing so neighbours don't collide — [Touch Target Spacing](/spacing/touch-target-spacing.md).
- Offer density as a user setting where the platform supports it (desktop apps, admin web), default to roomy on touch.
- Re-test with large font sizes; dense rows clip text first.

# Common mistakes

- **Density by shrinking text.** Cut whitespace and chrome before reducing type size.
- **Turning off the touch-target floor to "fit".** MDC disables touch targets under density mixins because dense mode is meant to be opt-in for precise pointers.[^mdc-density] On touch that is a bug, not a style.
- **Wasting space as minimalism.** Empty space with little content raises scrolling for no gain.[^nielsen-2011]
- **One density for all users.** Novices need room; experts need overview.
- **Mixing units across platforms.** Android dp, Apple pt and CSS px are different units with different floors (48 dp vs 44 pt vs 24 px); always say which platform a number comes from.

# Related

- [Whitespace: Macro and Micro](/spacing/whitespace-macro-micro.md) — the space density trades away.
- [Touch Target Size](/spacing/touch-target-size.md) — the floor density cannot cross.
- [Touch Target Spacing](/spacing/touch-target-spacing.md) — what to do when targets get small.
- [Fitts's Law](/laws/fitts-law.md) — why smaller targets cost time and errors.
- [Hick's Law](/laws/hicks-law.md) — more items visible means more to choose from.
- [Cognitive Load](/laws/cognitive-load.md) — dense screens demand more working memory.

[^mdc-density]: Material Components for the Web, `packages/mdc-density/README.md`.
[^androidx-interactive-size]: AOSP, `compose/material3/.../InteractiveComponentSize.kt`, androidx-main at commit 1209fce99d.
[^apple-hig-accessibility]: Apple, Human Interface Guidelines, "Accessibility" — control-size table and padding guidance.
[^nielsen-2011]: Nielsen, "Utilize Available Screen Space", NN/g, 8 May 2011.
[^wcag-258]: W3C WAI, Understanding SC 2.5.8 Target Size (Minimum), Level AA.
