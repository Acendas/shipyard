---
type: UX Law
title: Cognitive Load
description: The mental effort an interface demands; cut the effort that doesn't serve the task (extraneous load) so people can spend it on the task itself (intrinsic load).
tags: [memory, attention, accessibility, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:54Z }
sources:
  - id: sweller-1988
    resource: https://doi.org/10.1207/s15516709cog1202_4
    title: "Sweller (1988) Cognitive load during problem solving: Effects on learning. Cognitive Science 12(2):257–285"
    author: human:john-sweller
  - id: sweller-2019
    resource: https://doi.org/10.1007/s10648-019-09465-5
    title: "Sweller, van Merriënboer & Paas (2019) Cognitive architecture and instructional design: 20 years later. Educational Psychology Review 31:261–292"
    author: human:john-sweller
  - id: nngroup-cogload
    resource: https://www.nngroup.com/articles/minimize-cognitive-load/
    title: "Whitenton (2013) Minimize Cognitive Load to Maximize Usability (NN/g)"
    author: human:kathryn-whitenton
  - id: wcag-221
    resource: https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html
    title: "W3C WCAG 2.2 Understanding SC 2.2.1: Timing Adjustable (Level A)"
    author: team:w3c-wai
---

> **Rule:** every bit of effort spent decoding the interface is effort not spent on the task. Remove the decoding.

| | |
|---|---|
| **Category** | Memory & attention |
| **Origin** | Cognitive load theory, John Sweller, 1988[^sweller-1988] |
| **UX definition** | "The amount of mental resources that is required to operate the system"[^nngroup-cogload] |
| **Two loads that add up** | **Intrinsic** (the task's own complexity, set by the task and the person's knowledge) + **extraneous** (caused by how it is presented)[^sweller-2019] |
| **Revised in 2019** | **Germane** load is no longer counted as a third load. It now means redistributing resources from extraneous to intrinsic work[^sweller-2019] |
| **Accessibility hook** | Time limits: WCAG 2.2 SC 2.2.1 (Level A) requires a warning and at least **20 seconds** to extend with a simple action[^wcag-221] |

# What it says

Sweller showed that problem-solving methods which demand a lot of processing leave too little
capacity for learning.[^sweller-1988] The theory rests on a working memory that is limited in
capacity and duration for new information, and a long-term memory that is not.[^sweller-2019]

For interfaces, NN/g splits the load in two. **Intrinsic** load is the effort of the task itself,
like choosing an item or understanding a price. That effort is necessary. **Extraneous** load is
effort that doesn't help, like decoding meaningless font changes or hunting for the button.
Designers should cut extraneous load.[^nngroup-cogload]

# Why it works

Working memory has only a few slots (see [Working Memory](/laws/working-memory.md)). Intrinsic and
extraneous load draw from the same pool. When the total goes over capacity, people slow down, miss
details and make errors. Sweller's group notes intrinsic load changes only if the task changes or
the person gains expertise, while extraneous load changes with presentation, which is the part
designers control.[^sweller-2019]

Note that the 2019 revision is a real change to the 1998 model. Earlier writing treated germane
load as an additive third load; the authors now say it "redistributes working memory resources"
rather than "imposing a load in its own right."[^sweller-2019] Older UX articles listing three
additive loads are out of date.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** payment screen | Item, floor map, ad banner, 3 payment logos, a countdown and legal text, all in the same visual weight | Total in large type, two payment buttons (*Card* / *Cash*), everything else removed or collapsed | Customer in outdoor glare finds "how much" and "how to pay" in one look |
| **Kiosk** session timeout | Screen resets after 30 s of no input with no warning | "Need more time?" prompt with at least 20 s to tap *Yes* (WCAG 2.2.1)[^wcag-221] | A slower or ADA customer isn't thrown back to the start mid-purchase |
| **Mobile app** settings | 40 toggles in one list, jargon labels | Grouped sections, plain labels, smart defaults[^nngroup-cogload] | Users find the one setting without reading 40 |
| **Website** form | Field hints only in a placeholder that vanishes on typing | Persistent label and hint above the field | No need to delete text to reread the rule |
| **Dashboard** | 6 chart types, 9 colours with no legend logic | One chart type per metric family, consistent colours | Analysts compare numbers, not decode visuals |

# Visual

```
Capacity ████████████████████ (fixed)

❌ intrinsic ██████ + extraneous ██████████████████  → over capacity, errors
✅ intrinsic ██████ + extraneous ███                 → room to think
```

# How to apply

- Remove visual clutter: redundant links, decorative images, needless styles.[^nngroup-cogload]
- Reuse familiar patterns and labels so nothing has to be learned ([Jakob's Law](/laws/jakobs-law.md)).[^nngroup-cogload]
- Offload work: show previous entries, pre-fill, use smart defaults.[^nngroup-cogload]
- Put related information together, so users don't split attention between places.
- Give each screen one primary job.
- Don't add time pressure; when a timeout is needed, warn and allow extension (WCAG 2.2.1).[^wcag-221]

# Common mistakes

- **Cutting intrinsic content.** Hiding the price breakdown to "reduce load" removes what the user needs.
- **Equating fewer elements with lower load.** Icon-only buttons are fewer pixels but more decoding.
- **Quoting three additive loads** without noting the 2019 revision.[^sweller-2019]
- **Designing for experts.** Expertise lowers intrinsic load,[^sweller-2019] so the team that built it feels none of it.

# Related

- [Working Memory](/laws/working-memory.md) — the limited resource the load draws on.
- [Miller's Law](/laws/millers-law.md) — how small that resource is.
- [Hick's Law](/laws/hicks-law.md) — more choices, more decision load.
- [Tesler's Law](/laws/teslers-law.md) — move unavoidable complexity into the system.
- [Information Density](/spacing/information-density.md) — how much to show per screen.

[^sweller-1988]: J. Sweller, Cognitive Science, 1988.
[^sweller-2019]: J. Sweller, van Merriënboer and F. Paas, Educational Psychology Review, 2019.
[^nngroup-cogload]: K. Whitenton, Nielsen Norman Group, 22 Dec 2013.
[^wcag-221]: W3C, Understanding WCAG 2.2 Success Criterion 2.2.1.
