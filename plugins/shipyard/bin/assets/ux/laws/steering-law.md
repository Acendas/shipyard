---
type: UX Law
title: Steering Law
description: The time to move a pointer or finger through a bounded path grows with the path's length and shrinks with its width.
tags: [motor, touch, layout, decisions]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:36:46Z }
sources:
  - id: accot-zhai-1997
    resource: https://doi.org/10.1145/258549.258760
    title: "Accot & Zhai (1997) Beyond Fitts' law: models for trajectory-based HCI tasks. Proceedings of ACM CHI '97, pp. 295–302"
    author: human:johnny-accot
  - id: nngroup-steering
    resource: https://www.nngroup.com/articles/steering-law/
    title: "Accot-Zhai Steering Law: Implications for UI Design (Nielsen Norman Group, 2019)"
    author: team:nielsen-norman-group
---

> **Rule:** long, narrow paths are slow and error-prone — make the path short, wide, or unnecessary.

| | |
|---|---|
| **Category** | Decisions & effort |
| **Origin** | Johnny Accot & Shumin Zhai, CHI 1997 (derived from Fitts's law)[^accot-zhai-1997] |
| **Key numbers** | Straight tunnel: `T = a + b · (A / W)`, *A* = path length, *W* = path width, *a*, *b* fitted per device[^accot-zhai-1997]. General path: `T = a + b · ∫ ds / W(s)` — sum length over width along the path[^accot-zhai-1997]. Slider knobs on touch: at least 1 cm × 1 cm[^nngroup-steering]. |

# What it says

When a user must **steer** — keep a pointer or finger inside a tunnel while moving along it — time
grows linearly with the ratio of length to width.[^accot-zhai-1997] Double the length, or halve the
width, and the steering part of the time roughly doubles. "The longer and the narrower the tunnel,
the more time will be required to successfully steer through it."[^nngroup-steering]

It differs from [Fitts's Law](/laws/fitts-law.md): Fitts models jumping to a target (log of distance
over size); steering models staying inside a path the whole way (linear in length over width).

# Why it works

Accot and Zhai modelled a tunnel as an endless row of small goals to pass through, one after
another. Summing Fitts-style costs over that row gives a linear, not logarithmic, cost.[^accot-zhai-1997]
Physically, a narrow path forces slow, corrected movement; any wobble that leaves the path is an
error (a submenu closes, a slider jumps).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item quantity | A thin horizontal slider (1–10 items) the customer must drag with a gloved finger in glare | Large − / + buttons with the count between, or a number pad | No precise drag at arm's length; a shaky finger can't land on "7" by accident |
| **Kiosk** confirm action | "Swipe right to pay" along a narrow track | One large *Pay $7.50* button | Customers with tremor or limited reach (ADA) don't fail the swipe; keypad users can activate it too |
| **Website** cascading menu | Hover menu: move along a 24 px-high row, then sideways into a submenu that closes if the pointer slips | Mega menu (free 2D space) or a short hover delay / diagonal tolerance zone[^nngroup-steering] | Users stop "losing" the submenu halfway |
| **Mobile app** video scrubber | 2 px seek bar; finger must track it precisely | Tall touch zone around the bar, plus ±10 s tap buttons | Seeking works one-handed while walking |
| **Desktop** drag-and-drop | Drag a file through a narrow tree to a deep folder | Wide drop zones, or *Move to…* dialog | Fewer misdrops |

# Visual

```
❌ long + narrow (high A/W)            ✅ short + wide (low A/W) — or no steering at all
Menu ▸ Items ▸──────────────▸ Meal    ┌──────────────────────────┐
       ║ 24 px tunnel  ║ slip = close │  Items     │  Combos     │  mega menu:
                                      │  Coffee    │  Meal       │  move freely
Slider ○━━━━━━━━━━━━━━━━━━━  (thin)   │  Tea       │  Snack      │
                                      └──────────────────────────┘
                                      [ − ]   2 items   [ + ]
```

# How to apply

- Avoid nested hover menus; if needed, add a short open/close delay or a diagonal "safe triangle".[^nngroup-steering]
- Prefer taps over drags. Where a slider is needed, make the knob ≥ 1 cm and give a numeric input as a backup.[^nngroup-steering]
- Widen the tolerance zone around thin controls (seek bars, sliders) beyond their visual width.
- Keep required paths short: fewer menu levels, shorter dropdowns.
- On a kiosk, every action should work with a single tap and with the ADA keypad — no gesture-only paths.

# Common mistakes

- **Using Fitts's Law for menus.** The cost of reaching a submenu is the steering, not the final click.
- **Gesture-only actions** (swipe to confirm) on public touchscreens — they fail for tremor, gloves and keypad users.
- **Visual width = hit width.** A 2 px line can have a much taller touch zone; draw thin, hit wide.
- **Tuning constants and claiming exact times.** *a* and *b* depend on device and user; use the law for comparisons.

# Related

- [Fitts's Law](/laws/fitts-law.md) — the pointing model steering was derived from.
- [Touch Target Size](/spacing/touch-target-size.md) — minimum hit areas for fingers.
- [Touch Target Spacing](/spacing/touch-target-spacing.md) — gaps that stop slips becoming wrong taps.
- [Hick's Law](/laws/hicks-law.md) — shorter menus also cut decision time.
- [Law of Continuity](/laws/law-of-continuity.md) — the eye follows paths; the hand has to steer them.

[^accot-zhai-1997]: Accot & Zhai (1997), Proceedings of ACM CHI '97, pp. 295–302.
[^nngroup-steering]: Nielsen Norman Group (2019), "Accot-Zhai Steering Law: Implications for UI Design".
