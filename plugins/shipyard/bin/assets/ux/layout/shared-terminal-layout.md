---
type: Layout Rule
title: "Shared Public Terminal Layout"
description: "On a public self-service machine, keep every operable part between 15 and 48 inches above the floor, leave a 30 by 48 inch clear floor space, and make the screen visible from 40 inches high (US ADA Standards and Section 508, where they apply)."
tags: [layout, self-service, accessibility, touch]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "physical height of every operable part, clear floor space and activation force are measured on the installed machine" }
platforms: [shared-terminal]
sources:
  - id: ada-ch3
    resource: https://www.access-board.gov/ada/chapter/ch03/
    title: "ADA Accessibility Standards, Chapter 3: Building Blocks (305, 308, 309)"
    author: team:us-access-board
  - id: ada-ch7
    resource: https://www.access-board.gov/ada/chapter/ch07/
    title: "ADA Accessibility Standards, Chapter 7: Communication Elements and Features (section 707)"
    author: team:us-access-board
  - id: 508-ict
    resource: https://www.access-board.gov/ict/
    title: "Information and Communication Technology: Revised 508 Standards and 255 Guidelines"
    author: team:us-access-board
---

> **Rule:** lay out the screen and the cabinet together: everything a person must touch sits between 15 and 48 inches above the floor, and the screen can be read from a seated position.

| | |
|---|---|
| **Category** | Layout: public self-service machines (United States) |
| **Origin** | ADA Accessibility Standards sections 305, 308, 309 and 707[^ada-ch3][^ada-ch7]; Revised 508 Standards 407 and 408[^508-ict] |
| **Scope** | ADA section 707 applies only to the machine types named in its title (automatic teller machines and one other); the 508 hardware rules apply to US federal agencies. For any other machine these are a reference target, not a stated legal duty: get legal confirmation[^ada-ch7][^508-ict] |
| **Reach, unobstructed** | high reach **48 in (1220 mm)** maximum; low reach **15 in (380 mm)** minimum, forward or side[^ada-ch3] |
| **Forward reach over an obstruction** | **48 in (1220 mm)** maximum where reach depth is **20 in (510 mm)** maximum; **44 in (1120 mm)** maximum where depth is over that, up to **25 in (635 mm)**[^ada-ch3] |
| **Side reach over an obstruction** | obstruction **34 in (865 mm)** high and **24 in (610 mm)** deep maximum; reach **48 in (1220 mm)** for depth up to **10 in (255 mm)**, **46 in (1170 mm)** for depth up to **24 in (610 mm)**[^ada-ch3] |
| **Clear floor space** | **30 in (760 mm)** by **48 in (1220 mm)** minimum[^ada-ch3] |
| **Operation** | one hand, no tight grasping, pinching or twisting of the wrist; force **5 pounds (22.2 N)** maximum[^ada-ch3] |
| **Screen visibility** | visible from a point **40 in (1015 mm)** above the centre of the clear floor space[^ada-ch7] |
| **On-screen target size** | not set by these standards: see [Touch Target Size](/spacing/touch-target-size.md) |

# What it says

On a phone, the layout ends at the screen edge. On a **shared public terminal** the layout includes the cabinet: card reader, keypad, dispenser, headset jack and the screen's height off the floor.

The US standards give physical dimensions. **Reach range** is the height band a seated person can reach. **Clear floor space** is the empty floor a wheelchair needs in front of the machine.[^ada-ch3] The 508 hardware rules repeat the same reach band and the same 40 inch viewing point.[^508-ict]

For software, the consequence is simple: on a tall screen, part of the display may be above 48 inches. Controls placed there cannot be reached by everyone. Whether these standards apply to a given machine is a legal question: see [ADA and Section 508](/accessibility/ada-and-section-508.md).

# Why it works

A person in a wheelchair reaches from a lower, fixed position and cannot lean far over a shelf. A standing person at arm's length uses the whole arm, not the thumb, so far targets cost more: see [Fitts's Law](/laws/fitts-law.md). Fixing the reach band first tells the screen designer which part of the display is safe for controls and which is for information only.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Shared public terminal**, tall portrait screen | "Back" and "Help" at the top edge, above 48 in | All controls in the lower part of the screen, inside the reach band; the top shows information only[^ada-ch3] | A seated user can reach every control |
| **Shared public terminal**, shelf in front | Deep shelf, and controls at the back of it at full height | Shelf depth and control height kept within the obstructed-reach limits[^ada-ch3] | Controls are reachable over the shelf |
| **Shared public terminal**, placement | Bin and sign stand in front of the machine | 30 by 48 in of clear floor kept free[^ada-ch3] | A wheelchair can get into position |
| **Shared public terminal**, screen angle | Screen tilted for a standing adult; glare and a steep angle from below | Screen readable from 40 in above the floor[^ada-ch7] | Seated users can read it |
| **Shared public terminal**, card slot | Stiff slot that needs a pinch and a twist | One-hand operation within the 5 pound limit[^ada-ch3] | People with limited grip can pay |

# Visual

```
side view                              front of screen

      ┌────┐  ─ above 48 in:           ┌───────────────┐
      │    │    information only       │  info only    │
      │scr │                           │               │
48 in ┼────┼  ─────────────────────    ├───────────────┤ 48 in
      │    │                           │  controls     │
      │keys│   reach band              │  go here      │
15 in ┼────┼  ─────────────────────    └───────────────┘ 
      │    │
──────┴────┴── floor   [ 30 × 48 in clear ]
```

# How to apply

- Get the installed height of the screen and every device from the hardware drawing.
- Mark the 15 to 48 inch band on the screen layout. Put every control inside it.
- Use the area above the band for status and information only.
- Check obstructed reach if a shelf or ledge sits in front of the controls.
- Keep the clear floor space free in the site plan.
- Check the screen from a seated eye height for glare and angle.
- Measure on the installed machine, not on the drawing.
- For speech, tactile keys and text size, see [Shared Public Terminal Accessibility](/accessibility/shared-terminal-accessibility.md).

# Common mistakes

- **Designing the screens before the cabinet height is known.**
- **Reusing a phone layout** with controls along the top edge.
- **Reading 48 inches as the screen centre.** It is the highest operable part.
- **Looking for a pixel size in the ADA Standards.** They give physical reach and force, not on-screen sizes.
- **Forgetting the floor.** Clear space is part of the layout.

# Slop tell

A phone or tablet layout dropped onto a tall public screen, with navigation at the top because that is where apps put it. Any control above the reach band needs a stated reason and a reachable duplicate.

# Related

- [Shared Public Terminal Accessibility](/accessibility/shared-terminal-accessibility.md) — speech, tactile input, privacy and text size.
- [ADA and Section 508 (US)](/accessibility/ada-and-section-508.md) — which law applies.
- [Touch Target Size](/spacing/touch-target-size.md) — on-screen target sizes.
- [Safe Areas and Edge Margins](/spacing/safe-areas-and-edge-margins.md) — bezel and edge margins on fixed hardware.
- [Fitts's Law](/laws/fitts-law.md) — arm-length reach makes far targets slow.

[^ada-ch3]: U.S. Access Board, ADA Accessibility Standards, Chapter 3 (305 Clear Floor or Ground Space, 308 Reach Ranges, 309 Operable Parts).
[^ada-ch7]: U.S. Access Board, ADA Accessibility Standards, Chapter 7, section 707.
[^508-ict]: U.S. Access Board, Revised 508 Standards (E101, E201, E205.4, 702.10.1, Chapter 4 Hardware: 402, 405, 407, 408).
