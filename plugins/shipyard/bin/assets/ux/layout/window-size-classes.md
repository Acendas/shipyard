---
type: Layout Rule
title: "Window Size Classes"
description: "Android sorts the app window into width classes (compact under 600 dp, medium, expanded from 840 dp, large, extra-large) and height classes; choose the adaptive layout from the class, never from whether the device is a mobile phone or a tablet."
tags: [layout, android, platform-material, grid]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "the app is resized through each width class and the layout changes at the documented boundaries" }
platforms: [android]
sources:
  - id: android-wsc
    resource: https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes
    title: "Use window size classes (Android Developers)"
    author: team:google-android
---

> **Rule:** pick the layout from the window's size class, re-pick whenever the window changes, and never ask "is this a tablet?".

| | |
|---|---|
| **Category** | Layout: adaptive native apps |
| **Origin** | Android window size classes[^android-wsc] |
| **Compact width** | width < **600 dp**: 99.96% of phones in portrait[^android-wsc] |
| **Medium width** | **600 dp** ≤ width < **840 dp**: 93.73% of tablets in portrait[^android-wsc] |
| **Expanded width** | **840 dp** ≤ width < **1200 dp**: 97.22% of tablets in landscape[^android-wsc] |
| **Large width** | **1200 dp** ≤ width < **1600 dp**: large tablet displays[^android-wsc] |
| **Extra-large width** | width ≥ **1600 dp**: desktop displays[^android-wsc] |
| **Height classes** | compact < **480 dp**; medium **480 dp** to < **900 dp**; expanded ≥ **900 dp**[^android-wsc] |
| **Apple size classes** | regular and compact per device (unverified: the Apple guideline page could not be read for this page) |

# What it says

A **window size class** is a named range of window width or height. The app reads the class and picks a layout for it.

The class describes the **window**, not the device. Android says size classes "are explicitly not determined by the size of the device screen" and are "not intended for *isTablet*‑type logic".[^android-wsc] A tablet in split-screen can be compact; a phone unfolded can be expanded.

The class also changes while the app runs: on rotation, fold, split-screen or window resize. The layout must adapt each time.[^android-wsc] Width usually matters more than height, because most screens scroll vertically.[^android-wsc]

Margins and pane widths for each class are in [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md).

# Why it works

A small, fixed set of classes gives designers and developers shared names and a finite set of layouts to design and test. Tying them to the window keeps the app correct on foldables, in split-screen and in desktop windowing, where device type says nothing about available space.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Mobile app** on a tablet in split-screen | App checks "is tablet", shows two panes in half the screen | App reads compact width and shows one pane[^android-wsc] | Content is not crushed into two thin columns |
| **Mobile app** on a foldable | Layout fixed at launch; unfolding leaves a stretched phone layout | Class re-read on unfold; list and detail shown side by side | The larger screen is actually used |
| **Mobile app** on a phone in landscape | Tall header and bottom bar leave a thin strip of content | Compact height detected; chrome reduced | Content gets the limited height |
| **Desktop** windowed app | Phone layout stretched across a wide monitor | Large and extra-large classes get multi-pane layouts | Less scrolling and travel on wide screens |
| **Shared public terminal** build | Layout picked by a hard-coded device model | Layout picked from the window size class like any other screen | Swapping the display does not break the layout |

# Visual

```
window width (dp)

0        600        840        1200        1600
├─compact─┼──medium──┼─expanded─┼───large───┼─extra-large─▶
  phones     tablets    tablets    large       desktop
  portrait   portrait   landscape  tablets     displays

same tablet:  full screen = expanded   split-screen = compact
```

# How to apply

- Design one layout per width class you support, starting with compact.
- Read the class from the current window. Re-read it on every configuration change.
- Do not branch on device type, model or orientation.
- Use height classes for short windows, such as a phone in landscape.
- Test by resizing: split-screen, fold and unfold, rotate, free-form window.
- Pair with [Adapt Navigation by Width](/layout/adapt-navigation-by-width.md).

# Common mistakes

- **"Tablet layout" and "phone layout".** The window decides, not the device.
- **Reading the class once at start-up.**
- **Treating orientation as the signal.** A landscape phone and a portrait tablet can share a width class.
- **Mixing units.** These boundaries are in dp, not CSS px or pt.

# Slop tell

A phone layout stretched edge to edge on a large screen, or a single `isTablet` flag. Any layout decision based on device type needs a stated reason.

# Related

- [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md) — margins, spacers and pane widths per class.
- [Adapt Navigation by Width](/layout/adapt-navigation-by-width.md) — which navigation component each class gets.
- [Responsive Breakpoints](/layout/responsive-breakpoints.md) — the content-based approach used on the web.
- [Orientation Support](/layout/orientation-support.md) — rotation changes the class.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — insets inside the window.

[^android-wsc]: Android Developers, Use window size classes.
