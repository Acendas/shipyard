---
type: Layout Rule
title: "Orientation Support (WCAG 1.3.4)"
description: "Content works in both portrait and landscape unless one orientation is essential; do not lock the screen for layout convenience."
tags: [layout, accessibility, android, web]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "every screen is displayed and operable in both portrait and landscape" }
platforms: [web, ios, android]
sources:
  - id: wcag22-134
    resource: https://www.w3.org/WAI/WCAG22/Understanding/orientation.html
    title: "Understanding Success Criterion 1.3.4: Orientation (WCAG 2.2)"
    author: team:w3c-wai
  - id: android-ls-quality
    resource: https://developer.android.com/docs/quality-guidelines/large-screen-app-quality
    title: "Adaptive app quality guidelines (Android Developers)"
    author: team:google-android
---

> **Rule:** support portrait and landscape; lock orientation only when the task truly cannot work the other way.

| | |
|---|---|
| **Category** | Layout × accessibility |
| **Origin** | WCAG 2.2 SC 1.3.4 Orientation, Level AA[^wcag22-134] |
| **Requirement** | content "does not restrict its view and operation to a single display orientation", unless a specific orientation is essential[^wcag22-134] |
| **Essential** | removing it "would fundamentally change the information or functionality", and there is no other conforming way[^wcag22-134] |
| **Android quality** | the basic tier requires the app to run full screen or full window on all devices, not letterboxed[^android-ls-quality] |
| **Key numbers** | none |

# What it says

Some people cannot rotate their device. It may be fixed to a wheelchair mount, a stand or a desk. If an app only works in portrait, they see it sideways.

So the rule is: do not restrict the view to one orientation. The only way out is when one orientation is **essential**, meaning the task would be fundamentally different without it.[^wcag22-134]

Android's quality guidelines point the same way: at the basic tier an app fills the available window on every device and does not run letterboxed in compatibility mode.[^android-ls-quality]

# Why it works

A fixed mount is the clearest case, but rotation also changes the window: a landscape phone has very little height, a portrait tablet has a lot. Handling both orientations is the same work as handling window sizes in general, so it pays for itself on foldables and resizable windows: see [Window Size Classes](/layout/window-size-classes.md).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Mobile app** forms | Locked to portrait "because the design was drawn that way" | Both orientations; the form scrolls in landscape[^wcag22-134] | A user with a mounted tablet can fill it in |
| **Mobile app** on a tablet | Portrait-only app shown letterboxed with black bars | App fills the window and is not letterboxed[^android-ls-quality] | The full screen is usable |
| **Website** video page | Message "Please rotate your device" blocks the page | Page works in both; the video can go full screen | No one is locked out |
| **Mobile app** for a task that needs one orientation | — | Locked, with the reason documented as essential[^wcag22-134] | The exception is deliberate, not a shortcut |
| **Shared public terminal** | Software assumes landscape; a portrait cabinet shows a rotated or clipped screen | Layout follows the window it is given | One build serves both cabinet types |

# Visual

```
device fixed in landscape mount

❌ app locked to portrait          ✅ app adapts
┌───────────────────────┐          ┌───────────────────────┐
│ ▓▓▓ ┌─────┐ ▓▓▓       │          │ nav │   content       │
│ ▓▓▓ │side-│ ▓▓▓       │          │     │                 │
│ ▓▓▓ │ways │ ▓▓▓       │          │     │                 │
└───────────────────────┘          └───────────────────────┘
```

# How to apply

- Do not set an orientation lock by default.
- Design the landscape phone case: little height, so reduce fixed bars.
- Keep state through rotation: scroll position, typed text, open dialogs.
- If you lock, write down why it is essential.
- Never show a "please rotate" wall.
- Test every screen in both orientations.

# Common mistakes

- **Locking to save design time.** That is not "essential".
- **Losing form input on rotation.**
- **Supporting rotation only on tablets.** Phone users have mounts too.
- **Detecting orientation to pick a layout.** Use the window size.

# Slop tell

Portrait lock switched on project-wide because only portrait frames were designed. Any orientation lock needs a stated reason that meets the "essential" test.

# Related

- [Window Size Classes](/layout/window-size-classes.md) — rotation changes width and height class.
- [Content Reflow](/layout/content-reflow.md) — content must fit the new width.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — insets move when the device rotates.
- [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md) — where this criterion sits.

[^wcag22-134]: W3C WAI, Understanding SC 1.3.4 Orientation, WCAG 2.2.
[^android-ls-quality]: Android Developers, adaptive (large screen) app quality guidelines, Tiers 1 to 3.
