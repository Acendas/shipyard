---
type: UX Law
title: Cognitive Bias
description: People judge and decide using mental shortcuts that are usually good enough but err in predictable directions, and interfaces can trigger or soften those errors.
tags: [decisions, behaviour, expectations, memory]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:40Z }
sources:
  - id: kahneman-tversky-1972
    resource: https://doi.org/10.1016/0010-0285(72)90016-3
    title: "Subjective probability: A judgment of representativeness, Cognitive Psychology 3(3):430–454 (1972)"
    author: human:daniel-kahneman
  - id: tversky-kahneman-1974
    resource: https://doi.org/10.1126/science.185.4157.1124
    title: "Judgment under Uncertainty: Heuristics and Biases, Science 185(4157):1124–1131 (1974)"
    author: human:amos-tversky
  - id: gigerenzer-1996
    resource: https://doi.org/10.1037/0033-295X.103.3.592
    title: "On narrow norms and vague heuristics: A reply to Kahneman and Tversky, Psychological Review 103(3):592–596 (1996)"
    author: human:gerd-gigerenzer
  - id: lawsofux-cognitive-bias
    resource: https://lawsofux.com/cognitive-bias/
    title: "Laws of UX: Cognitive Bias"
    author: human:jon-yablonski
---

> **Rule:** Users don't weigh options like calculators. Know which shortcuts they use, design so the
> shortcut leads to the right choice, and never exploit it against them.

| | |
|---|---|
| **Category** | Decisions & judgement |
| **Origin** | Amos Tversky & Daniel Kahneman, 1972–1974[^kahneman-tversky-1972][^tversky-kahneman-1974] |
| **Key numbers** | Anchoring demo: a rigged wheel stopping at 10 vs 65 shifted median estimates of the share of African countries in the UN to 25 % vs 45 %[^tversky-kahneman-1974]. No agreed count of "how many biases" exists (unverified for any specific figure). |

# What it says

A **cognitive bias** is a systematic error in judgement — not random noise, but a lean in a
predictable direction[^lawsofux-cognitive-bias]. Tversky and Kahneman showed that people judge
probability with a few **heuristics** (mental shortcuts). These "are quite useful, but sometimes
they lead to severe and systematic errors"[^tversky-kahneman-1974]. Their 1974 paper names three:

| Heuristic | What people do | Typical error |
|---|---|---|
| Representativeness | Judge by how much A resembles B[^kahneman-tversky-1972] | Ignore base rates |
| Availability | Judge by how easily examples come to mind | Overrate vivid, recent events |
| Anchoring and adjustment | Start from a given number and adjust | Adjust too little from the anchor[^tversky-kahneman-1974] |

# Why it works

Shortcuts save time and effort when attention is short — exactly the condition at a busy platform
or on a phone. The cost is that the first number seen, the pre-selected option or the most vivid
example pulls the decision.

**Contested.** Gigerenzer argues the "bias" label often reflects narrow norms of what counts as
rational, and that heuristics are well adapted to real environments; he criticises the heuristics as
too vaguely defined to predict behaviour[^gigerenzer-1996]. Practical reading for design: shortcuts
are not defects to correct; they are how people decide, so shape the environment they act in.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk**: item choice (anchoring, defaults) | The first, pre-highlighted product is a $12 meal box; most customers only need a $2.75 coffee | List opens with the most-bought product for that location; prices side by side | Customers pay for what they need, fewer refund requests |
| **Kiosk**: "Cancel" vs "Pay" (framing) | "Cancel" in big red, "Pay" small grey — customer panics and cancels | Primary action largest and consistent across screens; Cancel clear but secondary | Fewer accidental cancels |
| **Mobile app**: purchase insurance add-on | Add-on pre-ticked at checkout (default exploited) | Unticked, with a one-line plain explanation | Users choose freely; trust stays intact |
| **Website**: plan pricing | Fake "was $99" strike-through to anchor | Honest comparison table, recommended plan explained | Decision based on real value |
| **Survey / feedback form** | "How great was your visit?" (leading wording) | "How was your visit?" with a balanced scale | Data reflects reality |

# Visual

```
❌  [ ★ MEAL BOX $12 ]   coffee $2.75   10-pack $24     ← anchor + default push
✅  [ COFFEE $2.75 ]     [ MEAL BOX $12 ]   [ 10-PACK $24 ]
       most bought here     best if 5+ items  best if 10+ cups this month
```

# How to apply

- Choose defaults deliberately: the default is the decision for most users.
- Order and label options so the first one seen is a fair anchor.
- Frame choices neutrally; show the consequence of each option in plain words.
- Use recognition and comparison (side-by-side prices) rather than memory of past items.
- Review flows for dark patterns: pre-ticked add-ons, fake scarcity, confirmshaming.
- Watch for your own biases in research — confirmation bias in reading test results.

# Common mistakes

- Using bias lists as a toolkit to manipulate users rather than to protect them.
- Assuming one famous lab effect holds the same size on a kiosk at peak hours — effects vary by context[^gigerenzer-1996].
- Quoting a precise "number of cognitive biases" as if it were measured.
- Forgetting that designers and stakeholders are biased too.

# Related

- [Hick's Law](/laws/hicks-law.md) — more options mean more time, and more reliance on shortcuts.
- [Choice Overload](/laws/choice-overload.md) — too many options push people to defaults or to quit.
- [Serial Position Effect](/laws/serial-position-effect.md) — first and last items are favoured.
- [Peak-End Rule](/laws/peak-end-rule.md) — memory of an experience is itself biased.
- [Aesthetic-Usability Effect](/laws/aesthetic-usability-effect.md) — a halo of attractiveness biases usability judgements.

[^kahneman-tversky-1972]: Kahneman, D. & Tversky, A. (1972). Subjective probability: A judgment of representativeness. *Cognitive Psychology*, 3(3), 430–454.
[^tversky-kahneman-1974]: Tversky, A. & Kahneman, D. (1974). Judgment under uncertainty: Heuristics and biases. *Science*, 185(4157), 1124–1131.
[^gigerenzer-1996]: Gigerenzer, G. (1996). On narrow norms and vague heuristics: A reply to Kahneman and Tversky. *Psychological Review*, 103(3), 592–596.
[^lawsofux-cognitive-bias]: Yablonski, J. Laws of UX — Cognitive Bias.
