---
type: Spacing Rule
title: Optical Alignment and Spacing
description: Align and space by what the eye sees, not by bounding boxes — round shapes overshoot, asymmetric icons get nudged, and icon-side padding is trimmed.
tags: [spacing, perception, typography, platform-material, platform-apple]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T17:02:25Z }
sources:
  - id: apple-hig-icons
    resource: https://developer.apple.com/design/human-interface-guidelines/icons
    title: "Apple Human Interface Guidelines — Icons (optical centering of interface icons)"
    author: team:apple-design
  - id: apple-hig-sf-symbols
    resource: https://developer.apple.com/design/human-interface-guidelines/sf-symbols
    title: "Apple Human Interface Guidelines — SF Symbols (negative side margins for optical alignment)"
    author: team:apple-design
  - id: fontforge-glossary
    resource: https://fontforge.org/docs/glossary.html
    title: "FontForge documentation — Glossary, \"Overshoot\" (relaying Karow, Digital Formats for Typefaces, p. 26)"
    author: human:george-williams
  - id: material-1-icons
    resource: https://m1.material.io/style/icons.html
    title: "Material Design 1 — Icons: system icon grid, live area and keyline shapes. Google (no longer maintained)"
    author: team:google-material-design
  - id: androidx-button
    resource: https://github.com/androidx/androidx/blob/1209fce99d3e46f6b74ca64c3d43d352881d8140/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/Button.kt
    title: "Jetpack Compose Material 3 — Button.kt, ButtonDefaults (androidx-main @ 1209fce99d)"
    author: team:android-jetpack
---

> **Rule:** when maths and the eye disagree, trust the eye — then bake the correction into the asset or token so it stays consistent.

| | |
|---|---|
| **Category** | Spacing and perception |
| **Origin** | Type design (overshoot); codified for UI icons by Material and Apple[^material-1-icons][^apple-hig-icons] |
| **Key numbers** | **Overshoot (type):** round "O" exceeds cap height / baseline by about **3%**, pointed "A" by perhaps **5%** (Karow, via FontForge).[^fontforge-glossary] **Material system icons (Android, dp):** 24 dp canvas, 20 × 20 dp live area; keyline **circle 20 dp diameter vs square 18 × 18 dp** — the circle is drawn bigger so both look the same size.[^material-1-icons] **Compose M3 button with leading icon:** start padding **16 dp** vs end padding **24 dp**, icon–label gap **8 dp**.[^androidx-button] **Play triangle:** centroid sits **w/6** left of its bounding-box centre (geometry, derived below). |

# What it says

**Mathematical alignment** lines up bounding boxes. **Optical alignment** lines up what people
perceive — mass, edges and centres of the visible ink. They differ whenever a shape is round, pointed,
or lopsided:

- **Overshoot** — curves and points must poke slightly past a line to *look* level with flat shapes.[^fontforge-glossary]
- **Optical centring** — an asymmetric icon, centred by its box, looks off-centre; Apple's example is a download icon that "has more visual weight on the bottom", so it looks too low until nudged up.[^apple-hig-icons]
- **Optical edge alignment** — a badge or glyph with built-in side space breaks a left edge; SF Symbols supports "negative side margins to aid optical horizontal alignment".[^apple-hig-sf-symbols]
- **Optical padding** — an icon's box carries its own empty margin, so the same numeric padding next to an icon looks bigger than next to text.

# Why it works

The eye judges size by area and judges position by the centre of mass, not by the rectangle around
a shape. A circle and a square of the same width look different in size, which is why Material's
circle keyline is 20 dp against an 18 dp square.[^material-1-icons] Overshoot exists "based on the
way the eye works and the optical illusions it generates".[^fontforge-glossary]

**Play icon, worked out.** A right-pointing triangle of width *w* has its flat side on the left. Its
centroid (centre of mass) is *w*/3 from the flat side; its bounding-box centre is *w*/2. So the mass
sits *w*/2 − *w*/3 = **_w_/6** left of the box centre. Box-centred in a round button, it looks shifted
left. For an 18 dp-wide triangle that is up to 3 dp. How much of that shift to apply is a judgement
call — common practice nudges by less than the full centroid offset (unverified); check by eye.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** audio-help (ADA) button | ▶ triangle box-centred in a 96 dp circle — looks pushed left | Triangle shifted right toward its centroid, offset baked into the icon asset padding | The button looks deliberate; low-vision customers read it as a single clear "play" symbol |
| **Kiosk** "Pay with card" button | Card icon + label with 24 dp padding on both sides | 16 dp before the icon, 24 dp after the label, 8 dp between (M3 icon-button padding)[^androidx-button] | Content looks centred in the button instead of drifting right |
| **Mobile app** icon row (iOS) | Plain folder and badged folder symbols left-aligned by box — badged one juts out | Use SF Symbols' negative side margins so the folders' bodies align[^apple-hig-sf-symbols] | The list edge reads as one straight line |
| **Website** logo + heading | Round "O"-shaped logo the same pixel height as the cap height of the heading | Logo drawn ~3% taller so its curve overshoots top and bottom | Logo and heading look equal height |
| **Toolbar** (desktop) | Download icon box-centred in a toolbar button | Asset padded so the arrow sits slightly higher, then the asset is box-centred[^apple-hig-icons] | All toolbar icons look vertically even |

# Visual

```
Play icon in a round button (w = triangle width)

❌ box-centred                 ✅ optically centred
   ┌───────────┐                 ┌───────────┐
   │  ▶        │                 │    ▶      │
   │ |←w/2→|   │ box centre      │  shift → toward centroid
   │ |w/3|     │ centroid        │  (up to w/6)
   └───────────┘                 └───────────┘

Icon + label button padding (Compose M3, dp)
❌ |24|[icon]|8|Label|24|   looks right-heavy
✅ |16|[icon]|8|Label|24|
```

# How to apply

- Put the correction **in the asset**: pad the icon so geometric centring gives optical centring ("including the pixels in padding simplifies centering").[^apple-hig-icons]
- Use the platform's icon grids and keylines (circle larger than square) when drawing custom icons.[^material-1-icons]
- For buttons with a leading icon, use the platform token (`ButtonDefaults.ButtonWithIconContentPadding` in Compose), not equal padding.[^androidx-button]
- Let round and pointed shapes overshoot lines and grid edges slightly; 3%/5% is a starting point, not a spec.[^fontforge-glossary]
- Align text blocks by the ink edge, not the text box — see [Vertical Rhythm](/spacing/vertical-rhythm.md) for trimming the box.
- Check at real size and distance — on a kiosk, from ~5 ft standing height, not zoomed in a design tool.

# Common mistakes

- **Fixing by eye in each screen.** One-off nudges drift; fix once in the asset or token.
- **Over-correcting.** Apple notes adjustments "are typically very small"; big nudges look wrong too.[^apple-hig-icons]
- **Mixing optical fixes with grid breakage.** Optical tweaks are a few dp inside a component, not an excuse to leave the [8-Point Grid](/spacing/eight-point-grid.md) for layout.
- **Forgetting the touch target.** The visible icon moves; the 48 dp hit area should stay centred — see [Touch Target Size](/spacing/touch-target-size.md).
- **Treating Button.kt's 18 dp `IconSize` as the spec.** The code has a TODO noting the baseline token is 20 dp; check which your design system ships.[^androidx-button]

# Related

- [Icon Keyline Shapes](/shape/icon-keyline-shapes.md) — the keyline grid that encodes optical size.
- [Vertical Rhythm](/spacing/vertical-rhythm.md) — text-box trimming for ink-based alignment.
- [Law of Prägnanz](/laws/law-of-pragnanz.md) — the eye reads the simplest, balanced form.
- [Internal ≤ External Spacing Rule](/spacing/internal-external-spacing-rule.md) — padding that looks right inside a control.
- [Aesthetic-Usability Effect](/laws/aesthetic-usability-effect.md) — why small optical errors erode trust.

[^apple-hig-icons]: Apple, Human Interface Guidelines, "Icons" — optical centering of interface icons.
[^apple-hig-sf-symbols]: Apple, Human Interface Guidelines, "SF Symbols" — negative side margins.
[^fontforge-glossary]: FontForge documentation, Glossary, "Overshoot", citing Peter Karow, *Digital Formats for Typefaces*, p. 26.
[^material-1-icons]: Google, Material Design 1, "Icons" — system icon grid and keyline shapes (archived guidance).
[^androidx-button]: AOSP, `compose/material3/.../Button.kt`, `ButtonDefaults`, androidx-main at commit 1209fce99d; values from `BaselineButtonTokens` / `ButtonSmallTokens`.
