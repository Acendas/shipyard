---
type: Layout Rule
title: "Adapt Navigation by Width"
description: "Adaptive navigation for mobile and tablet: use a bottom navigation bar in compact windows and a side navigation rail in wider ones; keep the same destinations in the same order when the component changes."
tags: [layout, navigation, android, platform-material, components]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "navigation component matches the window size class and destinations keep their order across classes" }
platforms: [android]
sources:
  - id: android-adaptive-nav
    resource: https://developer.android.com/develop/ui/compose/layouts/adaptive/build-adaptive-navigation
    title: "Build adaptive navigation (Android Developers)"
    author: team:google-android
---

> **Rule:** bottom bar when the window is compact, side rail when it is wider; the destinations and their order never change.

| | |
|---|---|
| **Category** | Layout: navigation |
| **Origin** | Android adaptive navigation guidance[^android-adaptive-nav] |
| **Compact window** | destinations "typically displayed in a navigation bar at the bottom of the window"[^android-adaptive-nav] |
| **Expanded window** | "a navigation rail alongside the app is usually a better choice"[^android-adaptive-nav] |
| **Platform default** | navigation bar if the width or height is compact, or in tabletop posture; navigation rail for everything else[^android-adaptive-nav] |
| **Drawer** | a permanent navigation drawer is given as an option for expanded windows[^android-adaptive-nav] |
| **Key numbers** | none here. The width boundaries are in [Window Size Classes](/layout/window-size-classes.md) |

# What it says

A **navigation bar** is the row of destinations along the bottom. A **navigation rail** is a narrow column of the same destinations along the side.

Android's guidance ties the choice to the window size class. Compact gets the bottom bar. Wider windows get the rail.[^android-adaptive-nav] The switch happens while the app runs, for example when a foldable opens.

What must not change is the set of destinations, their order, their icons and their labels.

# Why it works

In a compact, tall window, width is scarce and the bottom edge is closest to the thumb. In a wide window, height is scarce and a bottom bar stretches destinations far apart, which costs pointer travel: see [Fitts's Law](/laws/fitts-law.md). Keeping the same order means people find each destination where they learned it: see [Jakob's Law](/laws/jakobs-law.md).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Mobile app** on a phone | Side rail takes a strip of a narrow screen | Bottom navigation bar[^android-adaptive-nav] | Content gets the full width; tabs sit by the thumb |
| **Mobile app** on a tablet, full screen | Bottom bar with destinations spread across the whole width | Navigation rail on the side[^android-adaptive-nav] | Short travel between destinations; more height for content |
| **Mobile app** on a foldable | Unfolding keeps the bottom bar; rotating reorders items | Bar becomes rail on unfold; same order and icons | People find the same destination in the same sequence |
| **Mobile app** on a phone in landscape | Rail and bars both shown in a short window | Compact height handled as compact: one bar[^android-adaptive-nav] | Content is not squeezed from two sides |
| **Desktop** windowed app | Hidden menu button on a very wide window | Rail, or a permanent drawer with labels[^android-adaptive-nav] | Destinations are visible without an extra click |

# Visual

```
compact                       expanded
┌──────────────┐              ┌──┬───────────────────────┐
│              │              │⌂ │                       │
│   content    │              │★ │       content         │
│              │              │⚙ │                       │
├──────────────┤              │  │                       │
│  ⌂   ★   ⚙   │              └──┴───────────────────────┘
└──────────────┘              same destinations, same order
```

# How to apply

- Define one list of destinations. Render it as a bar or a rail from the window size class.
- Keep order, icons and labels identical in both.
- Switch at run time when the class changes.
- Keep the current destination selected through the switch.
- On the web, apply the same idea at your content-based breakpoints: see [Responsive Breakpoints](/layout/responsive-breakpoints.md).

# Common mistakes

- **Different destinations on different sizes.** People cannot find what was there before.
- **A hidden menu on large screens** that have room to show the destinations.
- **Choosing by device type** in place of window size.
- **Showing bar and rail together.**

# Slop tell

A bottom bar stretched across a wide screen, or a menu button hiding navigation where there is room to show it. Either needs a stated reason.

# Related

- [Window Size Classes](/layout/window-size-classes.md) — the width boundaries that trigger the switch.
- [Fitts's Law](/laws/fitts-law.md) — travel distance to navigation targets.
- [Serial Position Effect](/laws/serial-position-effect.md) — which positions in a list are remembered best.
- [Jakob's Law](/laws/jakobs-law.md) — use the navigation pattern the platform has taught.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — bars and rails must clear system insets.

[^android-adaptive-nav]: Android Developers, Build adaptive navigation.
