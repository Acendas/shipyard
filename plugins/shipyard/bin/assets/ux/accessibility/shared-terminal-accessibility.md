---
type: Accessibility Rule
title: "Shared Public Terminal Accessibility"
description: "Where the US ADA Standards (section 707) or Section 508 apply, a public self-service machine must speak, offer tactile input for every function, keep input private, warn before timing out and show large sans serif characters."
tags: [accessibility, self-service, touch, interaction]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "each function can be completed by speech output plus tactile input alone, with a time-out warning" }
platforms: [shared-terminal]
sources:
  - id: ada-ch7
    resource: https://www.access-board.gov/ada/chapter/ch07/
    title: "ADA Accessibility Standards, Chapter 7: Communication Elements and Features (section 707)"
    author: team:us-access-board
  - id: 508-ict
    resource: https://www.access-board.gov/ict/
    title: "Information and Communication Technology: Revised 508 Standards and 255 Guidelines"
    author: team:us-access-board
---

> **Rule:** where the US ADA Standards or Section 508 apply, and as good practice elsewhere: a person who cannot see the screen, or cannot use a touchscreen, must be able to finish every task on the machine alone: by speech, by touch-discernible keys, and in private.

| | |
|---|---|
| **Category** | Accessibility: public self-service machines (United States) |
| **Origin** | ADA Accessibility Standards section 707[^ada-ch7]; Revised 508 Standards, Chapter 4 Hardware[^508-ict] |
| **Scope** | ADA section 707 applies only to the machine types named in its title (automatic teller machines and one other); the 508 hardware rules apply to US federal agencies. For any other machine these are a reference target, not a stated legal duty: get legal confirmation[^ada-ch7][^508-ict] |
| **Speech** | "Machines shall be speech enabled"[^ada-ch7]; under 508, a device with a display screen is speech-output enabled "for full and independent use"[^508-ict] |
| **Volume** | where sound is not private, volume control with amplification up to at least **65 dB**[^508-ict] |
| **Tactile input** | "At least one tactilely discernible input control shall be provided for each function"[^ada-ch7] |
| **Numeric keys** | 12-key telephone layout, ascending or descending; the five key is tactilely distinct[^ada-ch7] |
| **Characters** | at least **3/16 inch (4.8 mm)** high, measured on the uppercase "I", in a sans serif font, light on dark or dark on light[^ada-ch7] |
| **Privacy** | the same degree of privacy of input and output for all individuals[^508-ict] |
| **Timed response** | the user is alerted visually and by touch or sound, and can ask for more time[^508-ict] |
| **Braille** | braille instructions for starting the speech mode[^ada-ch7] |
| **No add-ons** | usable without attaching assistive technology, other than a personal headset[^508-ict] |

# What it says

A **shared public terminal** is a self-service machine in a public place, used by strangers who cannot install or configure anything. That is called **closed functionality**: the user's own screen reader cannot be added.[^508-ict]

So the machine must carry the accessibility itself. The ADA Standards section 707 covers two named machine types in public facilities[^ada-ch7]; the Revised 508 Standards cover hardware bought or used by federal agencies.[^508-ict] Many of the numbers match. Whether either rule applies to a given machine is a legal question: see [ADA and Section 508](/accessibility/ada-and-section-508.md).

The 508 character-height rule applies where the device has no screen enlargement feature.[^508-ict] Reach heights, floor space and screen height are in [Shared Public Terminal Layout](/layout/shared-terminal-layout.md).

# Why it works

On a personal phone, people bring their own settings, screen reader and headphones. On a public machine they bring nothing, and there may be a queue behind them. A flat touchscreen gives a blind person no landmarks at all, which is why tactile keys and speech are required and a touchscreen alone is not enough. Privacy matters more in public: speech through a loudspeaker would read a person's details to everyone nearby.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Shared public terminal**, payment | Amount and PIN entered only on a flat touchscreen | Tactile keypad with a marked five key[^ada-ch7]; speech through a private headset | A blind user can pay alone and in private |
| **Shared public terminal**, time-out | Session silently resets after a pause | On-screen and spoken warning with a "More time" key[^508-ict] | Slower users are not thrown back to the start |
| **Shared public terminal**, speech mode | Speech exists but must be switched on from an on-screen menu | Braille label shows how to start speech[^ada-ch7]; a physical action, such as plugging in a headset, starts it | The people who need speech can turn it on |
| **Shared public terminal**, text | Thin serif text sized for a phone | Sans serif characters at least 3/16 inch high, strong contrast[^ada-ch7] | Text is readable from a standing or seated position |
| **Shared public terminal**, audio | Speech plays on the loudspeaker, including personal details | Private listening through a headset; personal details are never spoken on the loudspeaker | Others cannot overhear or read over the shoulder |

# Visual

```
┌─────────────────────────┐
│        screen           │  characters ≥ 3/16 in, sans serif
│                         │
├─────────────────────────┤
│  [1][2][3]   ◎ headset  │  tactile keys for every function
│  [4][5̇][6]   ⠿ braille  │  5 key marked; braille: how to start speech
│  [7][8][9]              │
│  [*][0][#]  [More time] │  warning before time-out
└─────────────────────────┘
```

# How to apply

- List every function. Check that each can be done with speech and tactile keys alone.
- Start speech by a physical action, such as plugging in a headset, and label it in braille.
- Read each screen, each choice and each error aloud. Repeat on request.
- Route private information to the headset only.
- Warn before every time-out, on screen and by sound, and offer more time.
- Size characters to at least 3/16 inch on the real screen. Measure with a ruler, not in pixels.
- Apply the on-screen rules too: [Colour Contrast](/accessibility/colour-contrast.md) and [Touch Target Size](/spacing/touch-target-size.md).

# Common mistakes

- **"It has a touchscreen with big buttons, so it is accessible."** A touchscreen has no tactile landmarks.
- **Speech that only reads the first screen.** Every step and error must be spoken.
- **Speech on a loudspeaker.** It breaks privacy.
- **Sizing text in pixels.** The rule is a physical height; pixel density varies by screen.
- **Assuming WCAG covers the cabinet.** WCAG covers content, not reach or keys.

# Slop tell

A tablet in a stand running a phone layout, with no keys, no speech and no time-out warning. A touch-only public machine needs a stated reason and a documented non-visual path for every function.

# Related

- [Shared Public Terminal Layout](/layout/shared-terminal-layout.md) — reach, floor space and screen height.
- [ADA and Section 508 (US)](/accessibility/ada-and-section-508.md) — which law applies.
- [Screen Reader Semantics](/accessibility/screen-reader-semantics.md) — names and states feed the speech output.
- [Touch Target Size](/spacing/touch-target-size.md) — on-screen target sizes.
- [Keyboard Access](/accessibility/keyboard-access.md) — every function from keys.

[^ada-ch7]: U.S. Access Board, ADA Accessibility Standards, Chapter 7, section 707.
[^508-ict]: U.S. Access Board, Revised 508 Standards (E101, E201, E205.4, 702.10.1, Chapter 4 Hardware: 402, 405, 407, 408).
