---
type: UX Law
title: Miller's Law
description: Short-term memory holds only a few chunks; Miller's "7±2" is a rough 1956 estimate, later work puts it near 4, and it is not a rule for menu length.
tags: [memory, attention, decisions]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:54Z }
sources:
  - id: miller-1956
    resource: https://doi.org/10.1037/h0043158
    title: "Miller (1956) The magical number seven, plus or minus two: Some limits on our capacity for processing information. Psychological Review 63(2):81–97"
    author: human:george-a-miller
  - id: cowan-2001
    resource: https://doi.org/10.1017/S0140525X01003922
    title: "Cowan (2001) The magical number 4 in short-term memory: A reconsideration of mental storage capacity. Behavioral and Brain Sciences 24(1):87–114"
    author: human:nelson-cowan
  - id: nngroup-stm-menus
    resource: https://www.nngroup.com/articles/short-term-memory-and-web-usability/
    title: "Nielsen (2009) Short-Term Memory and Web Usability (NN/g)"
    author: human:jakob-nielsen
  - id: lawsofux-miller
    resource: https://lawsofux.com/millers-law/
    title: "Laws of UX: Miller's Law"
    author: human:jon-yablonski
---

> **Rule:** people can hold only a handful of new things in mind at once (about 4 chunks), so don't make them remember. This is **not** a rule that menus need 7 items.

| | |
|---|---|
| **Category** | Memory |
| **Origin** | George A. Miller, 1956[^miller-1956] |
| **Classic number** | 7 ± 2 items, which Miller offered as a rough estimate[^miller-1956] |
| **Current number** | About **4 chunks** (range 3–5) when rehearsal and grouping are blocked[^cowan-2001] |
| **Status** | The 7±2 figure is **contested**. Cowan calls it "a rough estimate and a rhetorical device" rather than a real capacity limit[^cowan-2001] |

# What it says

Miller noticed that across tasks like recalling digit strings and judging tones, people topped out
at around seven items. He also showed that the unit is the **chunk** (a meaningful group), not the
bit. Recoding many items into fewer chunks raises what people can hold.[^miller-1956]

Later work separated true storage from tricks like rehearsal and grouping. Cowan's 2001 review finds
"a single, central capacity limit averaging about four chunks."[^cowan-2001] Use **~4** when you
need a number.

# Why it works

Short-term memory is a small, fast scratchpad (see [Working Memory](/laws/working-memory.md)).
New items compete for a few slots. Anything that is not in a slot, on screen, or already familiar
has to be recalled from scratch, and that is where errors come from.

# The misuse: "menus must have 7 ± 2 items"

This is the most common misreading in design. Nielsen: "It's a common misconception that limited
short-term memory implies that menus should be similarly limited to 7 items."[^nngroup-stm-menus]
A menu on screen is **recognised**, not memorised. The person reads the options; nothing has to be
held in memory. Menu length is governed by scan time and decision time
([Hick's Law](/laws/hicks-law.md)), and by how well options are grouped, not by memory span.
Laws of UX gives the same warning: don't use the magical number seven to justify unnecessary design
limits.[^lawsofux-miller]

Where the law **does** apply: anything the person must carry **between** moments, like a code
read on one screen and typed on the next, or a price heard and compared later.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** refund flow | "Note your 10-digit reference, then enter it on the next screen" | Print it on the receipt and pre-fill it; show it on screen during the step that needs it | Customer standing in glare doesn't have to hold 10 digits while juggling a card and bags |
| **Kiosk** item menu | Designer cuts 9 item types to 7 "because of Miller" and hides the Soup item | Keep all 9, group them (Single · Combos · Discounts), with large labelled buttons | Every customer sees their item; grouping, not cutting, speeds the choice |
| **Mobile app** 2FA | SMS code shown in a notification that vanishes before the input screen opens | Auto-fill from SMS, or keep the code visible above the field | No recall of 6 digits across an app switch |
| **Website** comparison | Plan features listed on three separate pages | One side-by-side comparison table | Shopper compares by looking, not by remembering |
| **Phone IVR** | "Press 1 for… 2 for… … 9 for…" read aloud once | 3–4 options per level, with "press 0 to repeat" | Audio menus *are* recall: here the limit applies |

# Visual

```
Recall (limit applies)                 Recognition (limit mostly doesn't)
Screen 1: "Ref 4829 1736 05"           ┌ Single item ┐┌ Meal box ┐┌ Meal deal ┐
   ↓ (hold in head)                    ├ Small       ┤├ Medium   ┤├ Student   ┤
Screen 2: Enter ref: [________]        └ Extras      ┘└ Party    ┘└ Gifts     ┘
  → 4 chunks max, errors rise            → 9 visible options, nothing to memorise
```

# How to apply

- Find every place the user must carry information from one screen to another. Remove it, pre-fill it, or keep it visible.
- When users must hold something, keep it under about 4 chunks and chunk it ([Chunking](/laws/chunking.md)).
- Size menus by task and scan time, not by 7±2.
- Treat audio-only interfaces (IVR, kiosk screen-reader mode) as recall: fewer options per level, with a repeat key.

# Common mistakes

- Quoting 7±2 as a precise, settled limit. Use ~4 and cite Cowan.[^cowan-2001]
- Capping menus, tabs or carousels at 7 "because of Miller".[^nngroup-stm-menus]
- Forgetting that chunk size depends on the person: an expert sees one chunk where a novice sees five.

# Related

- [Working Memory](/laws/working-memory.md) — the system this limit describes.
- [Chunking](/laws/chunking.md) — the way around the limit.
- [Cognitive Load](/laws/cognitive-load.md) — what happens when the limit is exceeded.
- [Hick's Law](/laws/hicks-law.md) — what actually governs menu length.
- [Serial Position Effect](/laws/serial-position-effect.md) — which items in a list are remembered.

[^miller-1956]: G. A. Miller, Psychological Review, 1956.
[^cowan-2001]: N. Cowan, Behavioral and Brain Sciences, 2001.
[^nngroup-stm-menus]: J. Nielsen, Nielsen Norman Group, 6 Dec 2009.
[^lawsofux-miller]: Jon Yablonski, Laws of UX.
