---
type: UX Law
title: Chunking
description: Group many small items into a few meaningful units so people can scan, read and remember them more easily.
tags: [memory, perception, gestalt, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:54Z }
sources:
  - id: miller-1956
    resource: https://doi.org/10.1037/h0043158
    title: "Miller (1956) The magical number seven, plus or minus two: Some limits on our capacity for processing information. Psychological Review 63(2):81–97"
    author: human:george-a-miller
  - id: chase-simon-1973
    resource: https://doi.org/10.1016/0010-0285(73)90004-2
    title: "Chase & Simon (1973) Perception in chess. Cognitive Psychology 4(1):55–81"
    author: human:william-g-chase
  - id: cowan-2001
    resource: https://doi.org/10.1017/S0140525X01003922
    title: "Cowan (2001) The magical number 4 in short-term memory: A reconsideration of mental storage capacity. Behavioral and Brain Sciences 24(1):87–114"
    author: human:nelson-cowan
  - id: nngroup-chunking
    resource: https://www.nngroup.com/articles/chunking/
    title: "Moran (2016) How Chunking Helps Content Processing (NN/g)"
    author: human:kate-moran
---

> **Rule:** break content into small, meaningful groups. A few chunks are easier to scan and hold than many loose items.

| | |
|---|---|
| **Category** | Memory & perception |
| **Origin** | George A. Miller introduced the chunk as the unit of short-term memory, 1956[^miller-1956] |
| **Key evidence** | Chess masters recall real game positions far better than novices but lose that edge on random boards: they see bigger chunks, not more memory[^chase-simon-1973] |
| **Key number** | Short-term capacity is about **4 chunks**[^cowan-2001]; how much fits in a chunk depends on what the person already knows |

# What it says

A **chunk** is a group of items that the mind treats as one unit, like `FBI` instead of `F`, `B`,
`I`. Miller showed that memory span is limited in chunks, not raw items, so recoding many items
into fewer chunks raises what people can hold.[^miller-1956] In UX, chunking means "breaking up
content into small, distinct units of information": short paragraphs, grouped fields, formatted
numbers.[^nngroup-chunking]

# Why it works

Working memory holds about four chunks.[^cowan-2001] A chunk can be small (a digit) or large (a
familiar word or pattern), so grouping lets the same few slots carry more. Chase and Simon found
expert chess players have ordinary memory limits but perceive the board in larger, familiar
patterns.[^chase-simon-1973] The design lesson: groups must be **meaningful** to the user. Visual
grouping uses the Gestalt laws ([Proximity](/laws/law-of-proximity.md),
[Common Region](/laws/law-of-common-region.md)) to make the chunks visible.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** item confirmation code | `4829173605` shown as one string for the customer to type on a phone | `4829 1736 05`, in large monospace | Customer reads it in three glances instead of losing their place |
| **Kiosk** item screen | 12 item buttons in one undivided grid | Three labelled groups: *Single items* · *Combos* · *Discounted items*, separated by space | Customer skips straight to their group; an ADA customer hears 3 group names first, then 4 options |
| **Mobile app** card entry | `4111111111111111` in one run | `4111 1111 1111 1111`, auto-spaced as typed[^nngroup-chunking] | Users spot a wrong digit by group |
| **Website** article | 600-word wall of text | Short paragraphs, subheads, bullet lists[^nngroup-chunking] | Readers scan to the part they need |
| **Phone number display** | `65555555555` | `+65-5555-5555`[^nngroup-chunking] | Easier to read aloud and dial |

# Visual

```
❌ One run                        ✅ Chunked
[Latte][Promo][Member][Duo]       Single items      Combos           Discounted items
[Trio][Party][Muffin][Lunch]      [Latte][Muffin]   [Duo][Trio]      [Promo][Member]
[Deal][Student][Salad][Bagel]     [Bagel][Salad]    [Party][Lunch]   [Student][Deal]
 12 items to scan                  3 groups → then ~4 items each
```

# How to apply

- Format long numbers (codes, cards, phones) in groups of 3–4 digits.
- Group form fields under headed sections (Contact · Delivery · Payment).
- Split text into short paragraphs with clear subheads.
- Use spacing and containers so groups are visible, not just logical.
- Make the groups match how users think (by task), not how the database is organised.
- In audio UIs, announce the groups first, then the items inside the chosen one.

# Common mistakes

- **Chunking only to hit a number.** Grouping into exactly 7 because of "Miller" misses the point; meaning matters, not count.[^nngroup-chunking]
- **Arbitrary chunks.** Groups that mean nothing to the user add work instead of saving it.
- **Breaking copy-paste.** Spaces in a displayed code must not end up in what's pasted or typed.
- **Visual groups that contradict logical ones.** Spacing that puts *Promo* next to *Trio* hides the real grouping.

# Related

- [Miller's Law](/laws/millers-law.md) — where the chunk idea comes from.
- [Working Memory](/laws/working-memory.md) — the ~4 slots chunks fill.
- [Law of Proximity](/laws/law-of-proximity.md) — spacing makes chunks visible.
- [Law of Common Region](/laws/law-of-common-region.md) — containers make chunks visible.
- [Hick's Law](/laws/hicks-law.md) — grouped choices are faster to pick from.

[^miller-1956]: G. A. Miller, Psychological Review, 1956.
[^chase-simon-1973]: W. G. Chase and H. A. Simon, Cognitive Psychology, 1973.
[^cowan-2001]: N. Cowan, Behavioral and Brain Sciences, 2001.
[^nngroup-chunking]: K. Moran, Nielsen Norman Group, 20 Mar 2016.
