---
type: UX Law
title: Working Memory
description: The small, short-lived mental scratchpad people use while doing a task; designs should keep needed information on screen instead of in their heads.
tags: [memory, attention, accessibility, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:54Z }
sources:
  - id: baddeley-hitch-1974
    resource: https://doi.org/10.1016/S0079-7421(08)60452-1
    title: "Baddeley & Hitch (1974) Working memory. Psychology of Learning and Motivation 8:47–89"
    author: human:alan-baddeley
  - id: baddeley-2000
    resource: https://doi.org/10.1016/S1364-6613(00)01538-2
    title: "Baddeley (2000) The episodic buffer: a new component of working memory? Trends in Cognitive Sciences 4(11):417–423"
    author: human:alan-baddeley
  - id: cowan-2001
    resource: https://doi.org/10.1017/S0140525X01003922
    title: "Cowan (2001) The magical number 4 in short-term memory: A reconsideration of mental storage capacity. Behavioral and Brain Sciences 24(1):87–114"
    author: human:nelson-cowan
  - id: nngroup-wm
    resource: https://www.nngroup.com/articles/working-memory-external-memory/
    title: "Budiu (2018) Working Memory and External Memory (NN/g)"
    author: human:raluca-budiu
  - id: wcag-337
    resource: https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html
    title: "W3C WCAG 2.2 Understanding SC 3.3.7: Redundant Entry (Level A)"
    author: team:w3c-wai
---

> **Rule:** the mind's scratchpad is tiny and leaky, so the screen should remember for the user.

| | |
|---|---|
| **Category** | Memory |
| **Origin** | Baddeley & Hitch's multi-component model, 1974[^baddeley-hitch-1974]; episodic buffer added 2000[^baddeley-2000] |
| **Capacity** | About **4 chunks** (3–5)[^cowan-2001]; varies with age, education and expertise[^nngroup-wm] |
| **Duration** | Seconds without rehearsal. The often-quoted "fades in 20–30 s" figure is `(unverified)` as a design constant |
| **Accessibility hook** | WCAG 2.2 SC 3.3.7 Redundant Entry (Level A): don't make users re-enter what they already gave in the same process[^wcag-337] |

# What it says

**Working memory** is the system that holds and works on information during a task, such as the
item you just saw or the step you are on. Baddeley and Hitch split it into a central executive
(attention control), a phonological loop (sounds and words) and a visuospatial sketchpad (images
and layout).[^baddeley-hitch-1974] Baddeley later added an **episodic buffer** that binds these
with long-term memory into one episode.[^baddeley-2000]

It is small: about four chunks of new material at once.[^cowan-2001] NN/g compares it to an egg
carton with few slots, and recommends **external memory**: UI features that hold task information
for the user, like carts, comparison tables and visible history.[^nngroup-wm]

# Why it works

Every item the user must hold takes a slot, and so does the task itself (where am I, what's next).
Stress, noise, a second language, age or a cognitive disability all shrink the free slots.
WCAG notes that having to remember earlier input is "a significant barrier to users with cognitive
or memory difficulties."[^wcag-337] Information on screen costs no slots; it can be re-read.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** multi-item purchase | Customer picks 2 lattes + 1 scone; the payment screen shows only "Total $7.50" | A running cart stays visible: "2 × Latte $2.75, 1 × Scone $2.00 = $7.50" | Customer checks the order by looking, not recalling, while others wait behind them |
| **Kiosk** ADA audio mode | Speech reads the full summary once, then waits | Summary is repeatable on a key, and each step re-states where the customer is ("Step 3 of 4, payment") | A blind customer doesn't hold the whole flow in their head |
| **Mobile app** checkout | Shipping address typed again on the billing step | "Same as shipping" pre-checked (WCAG 3.3.7)[^wcag-337] | No re-typing, no recall errors |
| **Website** product compare | Specs only on each product page; user flips between tabs | Comparison table with chosen products side by side[^nngroup-wm] | Comparison happens on screen |
| **Support dashboard** | Agent copies a customer ID from one tool into another by memory | ID stays in a pinned header across tools | Fewer transposed digits |

# Visual

```
Working memory: ~4 slots
❌ [order?][price?][step?][ref no.?]  + new prompt → something drops out
✅ [current step]  [ ]  [ ]  [ ]      cart, price, ref no. live on screen
```

# How to apply

- Keep anything needed for a decision on the same screen as the decision.
- Show progress ("Step 2 of 4") and a running summary on multi-step flows.
- Pre-fill or offer to reuse anything entered earlier (WCAG 3.3.7).[^wcag-337]
- Prefer recognition (pick from a list) over recall (type from memory).
- In audio and voice UIs, let people repeat the last prompt at any time.
- Design for a stressed, distracted user, not for the team who built it.[^nngroup-wm]

# Common mistakes

- Treating capacity as a fixed 7 for everyone; it varies widely between people.[^nngroup-wm]
- Clearing the screen between steps "for cleanliness" and losing the context users needed.
- Putting key facts in a toast or tooltip that disappears.
- Quoting a precise decay time ("20 seconds") as if it were a design spec.

# Related

- [Miller's Law](/laws/millers-law.md) — the capacity number and its misuse.
- [Cognitive Load](/laws/cognitive-load.md) — the total demand placed on working memory.
- [Chunking](/laws/chunking.md) — fitting more into each slot.
- [Zeigarnik Effect](/laws/zeigarnik-effect.md) — unfinished tasks hold on to working memory.
- [Selective Attention](/laws/selective-attention.md) — the executive decides what gets a slot.

[^baddeley-hitch-1974]: A. D. Baddeley and G. Hitch, 1974.
[^baddeley-2000]: A. Baddeley, Trends in Cognitive Sciences, 2000.
[^cowan-2001]: N. Cowan, Behavioral and Brain Sciences, 2001.
[^nngroup-wm]: R. Budiu, Nielsen Norman Group, 29 Apr 2018.
[^wcag-337]: W3C, Understanding WCAG 2.2 Success Criterion 3.3.7.
