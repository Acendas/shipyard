---
type: Spacing Rule
title: Touch Target Spacing
description: Leave enough gap between tappable things that a near-miss lands on nothing — WCAG's 24 CSS px circle test, Material's 8 dp gap, Apple's 12–24 pt padding.
tags: [touch, spacing, accessibility, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:58:14Z }
sources:
  - id: wcag22-2-5-8
    resource: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
    title: "Understanding Success Criterion 2.5.8: Target Size (Minimum) — WCAG 2.2"
    author: team:w3c-wai
  - id: m3-structure
    resource: https://m3.material.io/foundations/designing/structure
    title: "Material Design 3 — Accessibility designing: Structure (touch targets)"
    author: team:google-material
  - id: apple-hig-accessibility
    resource: https://developer.apple.com/design/human-interface-guidelines/accessibility
    title: "Apple Human Interface Guidelines — Accessibility (Mobility: spacing between controls)"
    author: team:apple
  - id: nngroup-touch-targets
    resource: https://www.nngroup.com/articles/touch-target-size/
    title: "Harley (2019) Touch Targets on Touchscreens — Nielsen Norman Group"
    author: human:aurora-harley
---

> **Rule:** put enough empty space between targets that a slightly-off tap hits nothing, not the wrong thing.

| | |
|---|---|
| **Category** | Touch and motor |
| **Origin** | WCAG 2.2 SC 2.5.8 *Spacing* exception[^wcag22-2-5-8]; Material and Apple platform guidance |
| **WCAG 2.5.8 spacing test** | a **24 CSS px diameter circle** centred on each undersized target must not intersect another target or another undersized target's circle[^wcag22-2-5-8] |
| **Material (Android)** | targets separated by **8 dp** or more[^m3-structure] |
| **Apple** | about **12 pt** padding around bezeled elements, about **24 pt** around elements without a bezel[^apple-hig-accessibility] |
| **NN/g** | targets must be "big enough, and then also spaced well enough"[^nngroup-touch-targets] |

# What it says

Size and spacing work together. WCAG 2.5.8 lets a target be smaller than 24×24 CSS px **only if** it
is spaced out: draw a 24 CSS px circle centred on the target's bounding box; if that circle does not
touch any other target, or the circle of another undersized target, the target passes.[^wcag22-2-5-8]
In effect each target "owns" a 24 px zone, either through its own size or through the empty space
around it.

Platform guides give a plain gap instead. Material: "targets separated by 8dp of space or more"
promote balanced information density and usability.[^m3-structure] Apple: "Consider spacing between
controls as important as size" — about 12 pt of padding for bezeled elements, about 24 pt for
elements without a bezel.[^apple-hig-accessibility]

# Why it works

A miss is rarely far; it lands just beside the intended target. If that neighbouring zone is empty,
the miss does nothing and the user tries again. If it holds another control, the miss fires the wrong
action — worse than no action, especially when that action is destructive or costs money. Spacing
also helps grouping: a clear gap tells the eye which controls belong together (see
[Law of Proximity](/laws/law-of-proximity.md)).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** pay screen | *Cancel* and *Pay $5.50* buttons touching edge to edge | 48 dp-or-more buttons with a clear gap, *Cancel* placed away from *Pay* | A customer in glare or wearing gloves who taps slightly off does not cancel a paid order |
| **Mobile app** (Android) | Toolbar of 40 dp icon buttons with 0 dp between them | 48 dp targets with 8 dp gaps[^m3-structure] | Thumb taps reach the intended icon |
| **Website** | 16×16 CSS px pagination links 4 px apart | Same 16 px links set at least 24 px apart centre-to-centre so the 24 px circles do not overlap | Passes SC 2.5.8 via the Spacing exception without enlarging the links |
| **iOS settings** | Borderless text buttons stacked with 4 pt between | About 24 pt padding around borderless elements[^apple-hig-accessibility] | Fewer wrong-row taps |
| **Numeric keypad** on any touchscreen | Keys drawn with hairline gaps | Keys with a visible gutter, each key a full target | Fewer wrong-digit PIN entries |

# Visual

```
WCAG 2.5.8 spacing test (undersized 16 px targets, 24 px circles)

❌ fails — circles overlap         ✅ passes — circles only touch or are apart
   ( [a] )( [b] )                    (  [a]  )(  [b]  )
      ╰──╯ overlap                  centres ≥ 24 px apart

Material: [ 48 dp ]  8 dp  [ 48 dp ]  8 dp  [ 48 dp ]
```

# How to apply

- Start with full-size targets (see [Touch Target Size](/spacing/touch-target-size.md)); use spacing to
  rescue small ones, not as an excuse for them.
- Android: keep at least 8 dp between touch targets.[^m3-structure]
- Apple: about 12 pt padding for bezeled controls, about 24 pt for borderless ones.[^apple-hig-accessibility]
- Web: for any target under 24×24 CSS px, check the 24 px circle test.[^wcag22-2-5-8]
- Separate opposite actions (*Pay* / *Cancel*, *Delete* / *Save*) more than similar ones.
- Make the gap genuinely inert — no hidden hit areas from parent containers.

# Common mistakes

- **Counting visual gap only.** Two buttons can look apart while their padded hit areas overlap.
- **Thinking spacing replaces size.** The WCAG exception is a minimum fallback; small targets still
  slow people down.
- **Uniform tight grids for mixed actions.** A destructive action next to a common one needs more room.
- **Measuring circles from the edge.** The WCAG circle is centred on the target's bounding box.[^wcag22-2-5-8]

# Related

- [Touch Target Size](/spacing/touch-target-size.md) — the size half of the same problem.
- [Fitts's Law](/laws/fitts-law.md) — why misses cluster near the target.
- [Law of Proximity](/laws/law-of-proximity.md) — gaps also signal grouping.
- [Internal ≤ External Spacing Rule](/spacing/internal-external-spacing-rule.md) — gap inside a control vs between controls.
- [Information Density](/spacing/information-density.md) — the space budget spacing competes for.

[^wcag22-2-5-8]: W3C WAI, Understanding SC 2.5.8 Target Size (Minimum), WCAG 2.2 — Spacing exception.
[^m3-structure]: Google, Material Design 3, Accessibility designing — Structure.
[^apple-hig-accessibility]: Apple, Human Interface Guidelines — Accessibility, Mobility section.
[^nngroup-touch-targets]: Harley (2019), Nielsen Norman Group.
