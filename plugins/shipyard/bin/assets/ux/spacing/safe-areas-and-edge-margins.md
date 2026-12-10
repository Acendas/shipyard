---
type: Spacing Rule
title: Safe Areas and Edge Margins
description: Keep content and controls inside the region nothing covers — system bars, notches, gesture zones, TV overscan, and on a kiosk the cabinet bezel and the customer's reach.
tags: [spacing, layout, touch, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:02:25Z }
sources:
  - id: android-compose-insets
    resource: https://developer.android.com/develop/ui/compose/system/insets
    title: "Android Developers — About window insets (Jetpack Compose)"
    author: team:android-developers
  - id: apple-uikit-safe-area
    resource: https://developer.apple.com/documentation/uikit/uiview/safearealayoutguide
    title: "Apple Developer Documentation — UIView.safeAreaLayoutGuide"
    author: team:apple-developer
  - id: apple-hig-layout
    resource: https://developer.apple.com/design/human-interface-guidelines/layout
    title: "Apple Human Interface Guidelines — Layout (safe areas; tvOS screen margins)"
    author: team:apple-design
  - id: android-tv-layouts
    resource: https://developer.android.com/design/ui/tv/guides/styles/layouts
    title: "Android Developers — Design for TV: Layouts (overscan, 5% margin)"
    author: team:android-developers
  - id: ada-308
    resource: https://www.access-board.gov/ada/#ada-308
    title: "U.S. Access Board — 2010 ADA Standards for Accessible Design, §308 Reach Ranges"
    author: team:us-access-board
---

> **Rule:** draw the background to every edge, but keep text and controls inside the safe area — and on hardware the OS can't see (a kiosk cabinet), define that safe area yourself.

| | |
|---|---|
| **Category** | Spacing and layout |
| **Origin** | Apple safe-area layout guide[^apple-uikit-safe-area]; Android window insets and edge-to-edge[^android-compose-insets]; TV overscan margins[^android-tv-layouts][^apple-hig-layout] |
| **Key numbers** | **Android:** edge-to-edge "is enforced on Android 15 and higher once your app targets SDK 35"; insets are four pixel values (top, left, right, bottom).[^android-compose-insets] **tvOS (pt):** inset primary content **60 pt** top/bottom and **80 pt** left/right.[^apple-hig-layout] **Android TV (dp):** 5% margin = **48 dp** left/right and **27 dp** top/bottom of a 960 × 540 dp layout — the same page elsewhere says 58 dp / 28 dp, so it contradicts itself; 48/27 is the one that matches its 5% arithmetic.[^android-tv-layouts] **US ADA reach (kiosk):** operable parts **15–48 in (380–1220 mm)** above the floor for forward and side reach.[^ada-308] **kiosk bezel overlap:** device-specific, measure per cabinet (unverified — no published standard value). |

# What it says

A **safe area** is the part of a window that nothing covers. Apple: "the area within a window that
isn't covered on the edge by a hardware feature or another view within the window, like a toolbar,
tab bar, or status bar".[^apple-hig-layout] On Android the same idea comes as **window insets** —
how far system UI reaches in from each side. Compose offers three "safe" sets:[^android-compose-insets]

| Inset set (Compose) | Protects against |
|---|---|
| `WindowInsets.safeDrawing` | Content drawn under any system UI (bars, cutout, keyboard) |
| `WindowInsets.safeGestures` | App gestures clashing with system gestures (bottom sheets, carousels) |
| `WindowInsets.safeContent` | Both — no visual and no gesture overlap |

**Edge margin** is the extra space you add *inside* the safe area so content does not touch the edge.

# Why it works

Hardware and system UI take bites out of the rectangle: notches, the Dynamic Island, rounded
corners, status and navigation bars, gesture zones. TVs historically cropped the picture
(**overscan**), so TV guidance adds a margin "regardless of TV compatibility settings or overscan
cropping".[^apple-hig-layout] Apple notes that on tvOS "the safe area reflects the area not covered
[by] the screen's bezel" — the bezel is a safe-area concern, not just a looks issue.[^apple-uikit-safe-area]

**The kiosk gap.** A kiosk panel is mounted behind a cabinet frame that can overlap the edge of the
active display. The OS does not know the frame exists. In lock task mode with system bars hidden,
`safeDrawing` can report little or nothing — the status bar inset only stays non-zero in the
`…IgnoringVisibility` variants.[^android-compose-insets] So the app must add its own
**enclosure inset**, set per cabinet model. The other kiosk edge is the customer's body: on a tall
portrait screen a control can be on-screen yet above 48 in (1220 mm) or below 15 in (380 mm) from
the floor — outside ADA reach.[^ada-308]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** top banner | *Help* button placed 0 dp from the top edge; the cabinet frame covers its upper third | `safeDrawing` + a configured enclosure inset (per cabinet) + an edge margin | The customer sees and taps the whole button; no half-hidden labels |
| **Kiosk** tall portrait screen | *Pay* button in the top band, ~55 in above the floor | Primary actions kept in the 15–48 in band; top band holds read-only info | A wheelchair user can reach every operable control[^ada-308] |
| **Mobile app** (Android 15, targetSdk 35) | Bottom *Checkout* bar drawn under the 3-button navigation bar | `Scaffold` / `Modifier.safeDrawingPadding()`; background still extends behind the bar | Button is fully tappable; app still looks edge-to-edge |
| **Mobile app** (iOS) | Header text placed at y = 0 under the Dynamic Island | Content pinned to `safeAreaLayoutGuide`, background to the view edges | Nothing hidden by hardware; no letter-boxing |
| **Website** (iPhone landscape) | Fixed side nav flush against the screen edge, clipped by the notch | `env(safe-area-inset-left)` padding with `viewport-fit=cover` | Nav fully visible in landscape |
| **TV app** | Menu text at 20 dp from the edge on an old TV that overscans | 48 dp / 27 dp (Android TV) or 80 pt / 60 pt (tvOS) margins[^android-tv-layouts][^apple-hig-layout] | Labels not cropped on any TV |

# Visual

```
Kiosk panel inside its cabinet (not to scale)

┌───────── cabinet frame ──────────┐
│▓▓▓▓▓▓▓ bezel overlap (OS-blind) ▓▓│  ← enclosure inset: measure per cabinet
│▓ ┌────────────────────────────┐ ▓│
│▓ │ edge margin                │ ▓│
│▓ │  ┌──────────────────────┐  │ ▓│  ← above 48 in: info only
│▓ │  │  content + controls  │  │ ▓│  ← 15–48 in: all operable parts
│▓ │  └──────────────────────┘  │ ▓│
│▓ └────────────────────────────┘ ▓│
└──────────────────────────────────┘
background art may run under the frame; text and controls may not
```

# How to apply

- Draw backgrounds full-bleed; inset only content and controls.
- Android: let `Scaffold` handle insets, or apply `safeDrawingPadding()` / `windowInsetsPadding(...)`; use `safeGestures` for swipeable content.[^android-compose-insets]
- iOS: constrain content to `safeAreaLayoutGuide`, not the view edges.[^apple-uikit-safe-area]
- TV: add the overscan margins on top of the safe area.[^apple-hig-layout][^android-tv-layouts]
- Kiosk: make the enclosure inset a per-cabinet config value (top, left, right, bottom), measured on real hardware; add it to the system insets, never replace them.
- Kiosk: map screen rows to floor height and keep operable parts within 15–48 in.[^ada-308]
- Add an edge margin from the spacing scale inside the safe area — see [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md).

# Common mistakes

- **Padding the background.** Insetting the whole screen gives grey bars; inset content only.
- **Hard-coding a status-bar height.** Insets vary by device, orientation and mode — read them.
- **Trusting `safeDrawing` on a kiosk.** It knows the OS's UI, not your cabinet.
- **Relying on screen edges for touch.** Edges help a mouse, not a finger, and the bezel blocks edge taps — see [Fitts's Law](/laws/fitts-law.md).
- **Treating "on-screen" as "reachable".** On a kiosk the floor-height band matters as much as the pixel bounds.[^ada-308]

# Related

- [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md) — margins that sit inside the safe area.
- [Concentric Corners with the Device](/shape/concentric-corners-hardware.md) — matching rounded screen corners.
- [Touch Target Size](/spacing/touch-target-size.md) — edge targets still need full size.
- [Fitts's Law](/laws/fitts-law.md) — why screen edges help pointers but not fingers.
- [Content Clipping in Rounded Containers](/shape/content-clipping-in-rounded-containers.md) — the same clipping problem one level down.

[^android-compose-insets]: Android Developers, "About window insets" (Compose), section on edge-to-edge and inset types.
[^apple-uikit-safe-area]: Apple Developer Documentation, `UIView.safeAreaLayoutGuide`.
[^apple-hig-layout]: Apple, Human Interface Guidelines, "Layout" — safe areas; tvOS platform considerations.
[^android-tv-layouts]: Android Developers, "Design for TV — Layouts", overscan section (internally inconsistent: 48/27 dp vs 58/28 dp).
[^ada-308]: U.S. Access Board, 2010 ADA Standards, §308.2.1 and §308.3.1 (unobstructed forward and side reach).
