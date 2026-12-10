---
type: Shape Rule
title: Concentric Corners with the Device
description: UI that sits near a rounded screen corner should share that corner's centre — radius equals the display radius minus the inset — and a square-cornered panel needs no such match.
tags: [shape, corners, platform-apple, platform-material, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:00:25Z }
sources:
  - id: apple-wwdc25-356
    resource: https://developer.apple.com/videos/play/wwdc2025/356/
    title: "Get to know the new design system — WWDC25 session 356 (transcript)"
    author: team:apple
  - id: swiftui-concentricrectangle
    resource: https://developer.apple.com/documentation/swiftui/concentricrectangle
    title: "SwiftUI — ConcentricRectangle"
    author: team:apple
  - id: android-rounded-corners-guide
    resource: https://developer.android.com/develop/ui/views/layout/insets/rounded-corners
    title: "Android Developers — Rounded corners (insets guide)"
    author: team:android
  - id: android-roundedcorner-api
    resource: https://developer.android.com/reference/android/view/RoundedCorner
    title: "Android API reference — android.view.RoundedCorner"
    author: team:android
  - id: android-windowinsets-api
    resource: https://developer.android.com/reference/android/view/WindowInsets#getRoundedCorner(int)
    title: "Android API reference — WindowInsets.getRoundedCorner(int)"
    author: team:android
---

> **Rule:** near a rounded screen corner, give your UI corner the screen's radius minus your inset.
> Ask the platform for that radius; never hard-code it. No rounded screen corner → nothing to match.

| | |
|---|---|
| **Category** | Shape & corners |
| **Origin** | Apple WWDC25: "Apple's hardware features a consistent bezel and that same precision now guides the UI"[^apple-wwdc25-356]. Android 12 added a display-corner API[^android-rounded-corners-guide]. |
| **Key numbers** | `r = R_display − inset`. **Apple:** SwiftUI `ConcentricRectangle` computes it (iOS/iPadOS/macOS 26.0+)[^swiftui-concentricrectangle]. **Android:** `WindowInsets.getRoundedCorner(position)`, API level 31+[^android-windowinsets-api]; radius is an `int` in window **px** (see below). |

# What it says

Phones, tablets and watches have rounded glass. A sheet, card or button that runs close to that
corner looks right when its own corner curves around the same centre — the
[Nested Corner Radius](/shape/nested-corner-radius.md) rule with the device as the outer shape.
Apple: sheets and popovers do this automatically, and `ConcentricRectangle` lets custom views "match
a device's curved edges … without hard-coded values"[^swiftui-concentricrectangle].

**Where this lives on Apple:** the WWDC25 design-system session and the SwiftUI docs state it. In the
current HIG *Layout* page (updated 9 Sep 2026) we found safe-area guidance but no concentricity text,
so we do not quote the HIG for it.

# Why it works

The screen edge is the strongest outline in view. A UI corner with a different centre makes the gap
between glass and UI swell or pinch at the corner. Apple names the fix: if a shape near the device
edge feels off, "Its shape probably needs to be concentric"[^apple-wwdc25-356].

## Apple guidance (WWDC25)

| Context | Apple's advice[^apple-wwdc25-356] |
|---|---|
| Phone, control near screen edge | "use a capsule with extra margin to create space near the screen edge" |
| iPad and Mac | "use a concentric shape that aligns with the window edge" |
| Component used both nested and alone | "use a concentric shape with a fallback radius" |

## Android: reading the display corner

- `WindowInsets.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT | TOP_RIGHT | BOTTOM_RIGHT | BOTTOM_LEFT)`
  returns a `RoundedCorner`, or **null** "if there is none or the rounded corner area is not inside
  the application's bounds"[^android-windowinsets-api].
- `RoundedCorner.getRadius()` returns the radius of "a quarter circle approximation"; it "Returns 0
  if there is no rounded corner". `getCenter()` gives the circle's centre as a `Point`[^android-roundedcorner-api].
- **Units:** the reference only says `int`. The guide's samples compare it directly against
  `getLocationInWindow()` coordinates, so treat it as window **px**; convert with
  `dp = px ÷ density`[^android-rounded-corners-guide].
- The guide keeps content clear of the corner using the 45° point: `offset = radius·sin(45°)`,
  boundary = `center ± offset`[^android-rounded-corners-guide].

## Kiosks are usually square

Most kiosk touch panels are flat rectangular displays with square corners behind a cabinet bezel
(unverified — check each cabinet). On such a panel `getRoundedCorner` returns null, so there is no
hardware radius to match: square or small-radius full-bleed panels are correct. A rounded bezel
*cut-out* in the cabinet is invisible to the API; measure it if UI runs to the edge.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk**, square-cornered panel, full-width "Pay" bar at the bottom edge | Bar given a large 28 dp radius "to look like a phone" | `getRoundedCorner` → null; bar keeps square or small corners flush with the square bezel | Customer at ~5 ft sees a clean edge; no odd notches against the square frame |
| **Mobile app** (Android 12+), bottom sheet edge-to-edge | Sheet hard-coded to 16 dp on a phone whose screen corners are much rounder (radius varies by device) | Bottom corners: `getRadius()` − inset (px) → dp | Sheet follows the glass; no thick wedge of background at the corners |
| **Mobile app** (iOS 26, pt), floating button near the edge | Rounded-rect with a fixed 12 pt radius hugging the corner | Capsule with extra margin, per Apple[^apple-wwdc25-356] | Button looks deliberate, not squeezed into the curve |
| **Website** in a phone browser | CSS assumes a known screen radius | Leave screen corners to the browser; keep content inside the safe area | No clipped corner buttons on unknown devices |
| **Tablet app** (iPadOS, pt), sheet in a window | Sheet with its own radius, unrelated to the window | `ConcentricRectangle` aligned to the window edge[^swiftui-concentricrectangle] | Sheet and window read as one nested family |

# Visual

```
 rounded phone glass                     square kiosk panel
 ╭───────────────────╮                   ┌───────────────────┐
 │                   │                   │                   │
 │ ╭───────────────╮ │  r = R − inset    │ ┌───────────────┐ │  getRoundedCorner → null
 │ │   sheet       │ │                   │ │   Pay  $2.75  │ │  → square/small radius is right
 │ ╰───────────────╯ │                   │ └───────────────┘ │
 ╰───────────────────╯                   └───────────────────┘
```

# How to apply

- Apple: use system sheets/popovers, or `ConcentricRectangle` / `containerShape(_:)` for custom views.
- Android: read `getRoundedCorner` per position at layout time (it differs per corner and per
  rotation); handle null and 0.
- Convert px → dp before mixing with dp design tokens.
- Only match corners that sit **near** the screen corner; mid-screen cards use the normal scale.
- On a kiosk, verify on the actual panel; don't import phone-style corner radii.

# Common mistakes

- **Hard-coding one device's radius** — it is wrong on every other device.
- **Forgetting null** on square displays and in multi-window, where the corner is outside the app.
- **Mixing px and dp** — `getRadius()` is not a dp value.
- **Rounding everything on a square panel** to imitate phones.

# Related

- [Nested Corner Radius (Outer = Inner + Padding)](/shape/nested-corner-radius.md) — the formula behind this.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — keeping content clear of the corner.
- [Pill Shape (Full Radius)](/shape/pill-shape-full-radius.md) — Apple's phone-edge fallback.
- [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md) — what the corner cuts off.
- [Consistent Radius Family](/shape/consistent-radius-family.md) — hardware and UI as one family.

[^apple-wwdc25-356]: Apple, WWDC25 session 356 "Get to know the new design system", transcript.
[^swiftui-concentricrectangle]: Apple, SwiftUI `ConcentricRectangle` (26.0+).
[^android-rounded-corners-guide]: Android Developers, "Rounded corners" insets guide (Android 12 / API 31).
[^android-roundedcorner-api]: Android API reference, `android.view.RoundedCorner` (added API 31).
[^android-windowinsets-api]: Android API reference, `WindowInsets.getRoundedCorner(int)` (added API 31).
