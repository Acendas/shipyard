---
type: UX Law
title: Fitts's Law
description: The time to hit a target grows with its distance and shrinks with its size — big, close targets are fast; small, far ones are slow and error-prone.
tags: [motor, touch, accessibility, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:45Z }
sources:
  - id: fitts-1954
    resource: https://doi.org/10.1037/h0055392
    title: "Fitts (1954) The information capacity of the human motor system in controlling the amplitude of movement. Journal of Experimental Psychology 47(6):381–391"
    author: human:paul-fitts
  - id: mackenzie-1992
    resource: https://doi.org/10.1207/s15327051hci0701_3
    title: "MacKenzie (1992) Fitts' law as a research and design tool in human–computer interaction. Human–Computer Interaction 7(1):91–139"
    author: human:i-scott-mackenzie
  - id: mackenzie-2018
    resource: https://www.yorku.ca/mack/hhci2018.html
    title: "MacKenzie (2018) Fitts' law. In Norman & Kirakowski (Eds.), Handbook of Human-Computer Interaction, pp. 349–370, Wiley"
    author: human:i-scott-mackenzie
---

> **Rule:** make important targets big and put them close to where the hand already is.

| | |
|---|---|
| **Category** | Motor effort |
| **Origin** | Paul Fitts, 1954[^fitts-1954]; Shannon formulation by I. Scott MacKenzie, 1992[^mackenzie-1992] |
| **Formulation used here** | **Shannon formulation (MacKenzie 1992)**: `MT = a + b · log₂(A/W + 1)`[^mackenzie-1992] |
| **Key numbers** | Fitts's original index of difficulty: `ID = log₂(2A/W)`[^fitts-1954]. Shannon form `ID = log₂(A/W + 1)` fits data better and can never go negative.[^mackenzie-2018] Effective width `Wₑ = 4.133 × SDₓ` (spread of real hits). ISO 9241-9, now ISO 9241-411 (2012), standardises throughput testing on this model.[^mackenzie-2018] *a*, *b* are fitted per device and user. |

# What it says

Movement time (*MT*) to point at a target depends on the **amplitude** *A* (distance to the
target's centre) and the target **width** *W* measured along the direction of movement. Halving
the distance or doubling the width lowers the index of difficulty by about one bit and cuts time by a
fixed step *b*.[^fitts-1954]

This page uses the **Shannon formulation** that MacKenzie proposed in 1992 and that HCI standards
adopted, not Fitts's original `log₂(2A/W)`. The two give similar values for hard targets; they
diverge for very easy ones (large *W*, small *A*), where Fitts's form can produce a negative,
meaningless difficulty.[^mackenzie-2018]

# Why it works

Fast aimed movements are a ballistic launch plus small visually guided corrections. Each correction
shrinks the remaining error by a roughly constant ratio, so the number of corrections — and the time —
grows with the log of distance-over-precision. Fitts framed it as the motor system's
**information capacity** in bits per second.[^fitts-1954]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** pay screen | *Pay* is a small button in the top-right corner, far from the item list a customer just tapped at chest height | Full-width *Pay* bar directly under the cart, near the card reader | A customer standing ~5 ft tall, gloved, or in a wheelchair hits it first time; fewer mis-taps on *Cancel* |
| **Mobile app** | Primary action in the top app bar of a 6.7" phone held one-handed | Primary action in a bottom-anchored button within thumb reach | Less grip shifting; faster confirm |
| **Website** | Tiny 16 px close "×" on a modal, 900 px from the cursor's likely position | Large *Close* button plus click-outside and Esc | Escape is quick for mouse and keyboard users |
| **Desktop OS** | Menu bar floating inside each window | Menu bar on the screen edge — the edge stops the pointer, so the target is effectively infinitely deep | Users can "throw" the mouse at it without aiming |

# Visual

```
ID = log₂(A/W + 1)

❌ small + far                          ✅ big + near
start ●──────────────── A=800 ────▶ [x] W=20   ID = log₂(41) ≈ 5.4 bits
start ●── A=200 ──▶ [   PAY   ] W=200            ID = log₂(2)  = 1.0 bit
```

# How to apply

- Size targets for the worst realistic pointer — finger, glove, tremor. See [Touch Target Size](/spacing/touch-target-size.md).
- Put the next likely action next to the last one; keep primary actions on a consistent edge.
- Use screen edges and corners where the platform supports them (pointer stops there).
- Leave gaps between adjacent targets so a near-miss does not trigger the wrong action — see [Touch Target Spacing](/spacing/touch-target-spacing.md).
- Make the whole row or card tappable, not just the text label.
- Keep destructive actions small and far; keep the main path big and near.

# Common mistakes

- **Width means only visible size.** It is the *hit area* along the movement; padding counts.
- **Assuming edges help on touch.** Infinite edges work for mice; on a touchscreen fingers do not stop at the bezel, and edge zones may clash with system gestures.
- **Mixing formulations.** Quoting throughput from studies that used different ID forms gives numbers that can't be compared; state which one you used.[^mackenzie-1992]
- **Ignoring the decision.** Fitts covers reach time only; [Hick's Law](/laws/hicks-law.md) covers deciding which target.

# Related

- [Steering Law](/laws/steering-law.md) — the version for moving through a tunnel (menus, sliders).
- [Hick's Law](/laws/hicks-law.md) — time to choose before time to reach.
- [Touch Target Size](/spacing/touch-target-size.md) — the concrete minimum sizes.
- [Touch Target Spacing](/spacing/touch-target-spacing.md) — keeping misses harmless.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — where edges are and are not usable.

[^fitts-1954]: Fitts (1954), Journal of Experimental Psychology 47(6):381–391.
[^mackenzie-1992]: MacKenzie (1992), Human–Computer Interaction 7(1):91–139.
[^mackenzie-2018]: MacKenzie (2018), "Fitts' law", Handbook of Human-Computer Interaction, Wiley, pp. 349–370.
