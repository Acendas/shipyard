---
type: Layout Rule
title: "Input Mode Adaptation: Touch, Pointer, Keyboard"
description: "On a phone, tablet or desktop, screen size does not tell you how people point: detect coarse or fine pointers and hover support, never hide anything behind hover alone, and give every gesture and drag a simple alternative."
tags: [layout, interaction, touch, web, desktop]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "every function works with touch only, with mouse only and with keyboard only" }
platforms: [all]
sources:
  - id: mdn-pointer
    resource: https://developer.mozilla.org/en-US/docs/Web/CSS/@media/pointer
    title: "pointer media feature (MDN Web Docs)"
    author: team:mdn
  - id: mdn-hover
    resource: https://developer.mozilla.org/en-US/docs/Web/CSS/@media/hover
    title: "hover media feature (MDN Web Docs)"
    author: team:mdn
  - id: wcag22-251
    resource: https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures.html
    title: "Understanding Success Criterion 2.5.1: Pointer Gestures (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-257
    resource: https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html
    title: "Understanding Success Criterion 2.5.7: Dragging Movements (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-1413
    resource: https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html
    title: "Understanding Success Criterion 1.4.13: Content on Hover or Focus (WCAG 2.2)"
    author: team:w3c-wai
  - id: android-ls-quality
    resource: https://developer.android.com/docs/quality-guidelines/large-screen-app-quality
    title: "Adaptive app quality guidelines (Android Developers)"
    author: team:google-android
---

> **Rule:** design for every way of pointing at once: nothing hover-only, nothing gesture-only, nothing drag-only, and bigger targets when the pointer is coarse.

| | |
|---|---|
| **Category** | Layout: input |
| **Origin** | CSS `pointer` and `hover` media features; WCAG 2.2 SC 2.5.1, 2.5.7 and 1.4.13; Android adaptive quality guidelines |
| **`pointer`** | `none`, `coarse` (limited accuracy, such as a finger on a touchscreen) or `fine` (accurate, such as a mouse), for the primary input[^mdn-pointer] |
| **`hover`** | `none` (cannot hover, or not conveniently) or `hover`, for the primary input[^mdn-hover] |
| **Gestures (A)** | functions that use multipoint or path-based gestures also work "with a single pointer without a path-based gesture", unless essential[^wcag22-251] |
| **Dragging (AA)** | dragging has a single-pointer alternative, unless essential[^wcag22-257] |
| **Hover content (AA)** | content shown on hover or focus is dismissible, hoverable and persistent[^wcag22-1413] |
| **Android basic tier** | basic support for external input devices: keyboard, mouse, trackpad and stylus[^android-ls-quality] |
| **Key numbers** | none here. Target sizes are in [Touch Target Size](/spacing/touch-target-size.md) |

# What it says

People point in different ways: finger, mouse, trackpad, stylus, keyboard, switch. The device does not settle it. A tablet may have a keyboard and mouse attached; a laptop may have a touchscreen.

On the web, two media features describe the **primary** input: how accurate it is (`pointer`) and whether it can hover (`hover`).[^mdn-pointer][^mdn-hover] Use them, not the screen width, to decide target size and whether hover effects make sense.

WCAG then sets three floors. A pinch or swipe needs a simple tap alternative.[^wcag22-251] A drag needs one too.[^wcag22-257] Content that appears on hover or focus must stay while the pointer moves onto it, be dismissible, and remain until it is dismissed or no longer valid.[^wcag22-1413] Show it on keyboard focus as well, so keyboard users get it: see [Keyboard Access](/accessibility/keyboard-access.md).

# Why it works

A finger is less precise than a mouse and cannot hover: see [Fitts's Law](/laws/fitts-law.md). A design that hides actions behind hover simply has no such actions on touch. A design that needs a two-finger gesture excludes people with one usable finger, a stylus or a head pointer. Supporting all modes at once also covers the common mixed case, where one person switches between touch and keyboard in a single session.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** table rows | Edit and delete buttons appear only on mouse hover | Buttons always visible, or shown on focus and in a row menu | Touch and keyboard users can edit |
| **Mobile app** map | Zoom only by pinch | Pinch plus "+" and "−" buttons[^wcag22-251] | One-finger and stylus users can zoom |
| **Mobile app** on a tablet with keyboard | Tab key does nothing; no pointer hover feedback | Keyboard navigation and pointer states work[^android-ls-quality] | The tablet works like a laptop when used like one |
| **Desktop app** on a touchscreen laptop | Dense controls sized for a mouse only | Larger targets when the primary pointer is coarse[^mdn-pointer] | Touch taps land |
| **Website** tooltip | Tooltip vanishes when the pointer moves toward it; cannot be dismissed | Stays while hovered and can be dismissed[^wcag22-1413]; also shown on focus | Magnifier and keyboard users can read it |
| **Shared public terminal** | Scroll by swipe only | Visible up and down buttons as well | People unfamiliar with gestures, or wearing gloves, can scroll |

# Visual

```
              can hover?
              no              yes
pointer
coarse    phone, tablet    (rare)
          → big targets,
            no hover-only

fine      stylus           mouse, trackpad
          → no hover-only  → hover as an extra, never the only path
```

# How to apply

- Never put an action or information behind hover alone.
- Give every multi-finger or path gesture a single-tap alternative.
- Give every drag a tap or click alternative.
- On the web, size targets with the `pointer` media feature, not with screen width.
- Show hover content on focus as well. Make it dismissible and hoverable.
- Test three passes: touch only, mouse only, keyboard only.

# Common mistakes

- **"Small screen means touch, big screen means mouse."**
- **Hover-reveal actions** to keep a table tidy.
- **Treating swipe actions as discoverable.** They are invisible; add a visible control.
- **Testing only the primary pointer.** Devices can have several at once.

# Slop tell

Actions that appear only on hover and features reachable only by swipe, used to make the screen look clean. Each needs a visible, single-tap path.

# Related

- [Touch Target Size](/spacing/touch-target-size.md) — how big targets must be for a coarse pointer.
- [Keyboard Access](/accessibility/keyboard-access.md) — the keyboard-only pass.
- [Fitts's Law](/laws/fitts-law.md) — precision and target size.
- [WCAG 2.2 New Success Criteria](/accessibility/wcag-2-2-new-criteria.md) — the dragging criterion.
- [Window Size Classes](/layout/window-size-classes.md) — size and input are separate questions.

[^mdn-pointer]: MDN Web Docs, pointer media feature.
[^mdn-hover]: MDN Web Docs, hover media feature.
[^wcag22-251]: W3C WAI, Understanding SC 2.5.1 Pointer Gestures, WCAG 2.2.
[^wcag22-257]: W3C WAI, Understanding SC 2.5.7 Dragging Movements, WCAG 2.2.
[^wcag22-1413]: W3C WAI, Understanding SC 1.4.13 Content on Hover or Focus, WCAG 2.2.
[^android-ls-quality]: Android Developers, adaptive (large screen) app quality guidelines, Tiers 1 to 3.
