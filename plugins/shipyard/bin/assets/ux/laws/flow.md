---
type: UX Law
title: Flow
description: People reach full, enjoyable focus when the challenge matches their skill, goals are clear and feedback is immediate.
tags: [attention, motivation, emotion, time]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:36:46Z }
sources:
  - id: nakamura-2002
    resource: https://nuovoeutile.it/wp-content/uploads/2015/12/2002-Flow.pdf
    title: "Nakamura & Csikszentmihalyi (2002) The concept of flow. In Snyder & Lopez (eds.), Handbook of Positive Psychology, Oxford University Press"
    author: human:mihaly-csikszentmihalyi
  - id: lawsofux-flow
    resource: https://lawsofux.com/flow/
    title: "Laws of UX — Flow"
    author: human:jon-yablonski
  - id: nielsen-response-times
    resource: https://www.nngroup.com/articles/response-times-3-important-limits/
    title: "Nielsen, Response Times: The 3 Important Limits. Nielsen Norman Group"
    author: human:jakob-nielsen
---

> **Rule:** keep the next step clear, answer every action at once, and match the difficulty to the user — then they stay absorbed.

| | |
|---|---|
| **Category** | Time, motivation and feeling |
| **Origin** | Mihály Csíkszentmihályi, from 1975[^lawsofux-flow]; conditions summarised in Nakamura & Csikszentmihalyi, 2002[^nakamura-2002] |
| **Key numbers** | Three conditions: challenge that stretches but doesn't exceed skill; clear near-term goals; immediate feedback on progress[^nakamura-2002]. Response-time limits that protect it: 0.1 s feels instant; 1 s keeps the user's flow of thought uninterrupted; 10 s is the limit for keeping attention on the dialogue[^nielsen-response-times]. |

# What it says

Flow is a state of "energized focus, full involvement, and enjoyment in the process".[^lawsofux-flow]
It appears when three things hold: the task stretches the person's skill without overwhelming it,
the next goal is clear, and feedback on progress is immediate.[^nakamura-2002] Challenge above skill
→ anxiety. Skill above challenge → boredom.[^nakamura-2002]

# Why it works

Attention is limited. When goals are clear and feedback is instant, no attention is spent on "what now?"
or "did that work?", so all of it goes to the task.[^nakamura-2002] A delay or surprise forces a
switch of attention, and the state breaks. Nielsen's limits give the system-side budget: under 1 s
the user's thought keeps going; past 10 s they want to do something else while waiting.[^nielsen-response-times]

For a kiosk the goal is not deep immersion — it is a short, unbroken run from "I need an item"
to "item in hand" with no moment of doubt.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** cash payment | Customer inserts a $5 note; screen shows nothing for 3 s while the note is validated | "Checking note…" appears at once, then "Paid $5.00 of $7.50 — insert $2.50 more" | The customer keeps feeding money without stopping to wonder if the first note was taken |
| **Kiosk** ADA audio mode | Speech reads every label on every screen before input is allowed | Short prompt first ("Press 1 for coffee, 2 for meal box"), details on request; keypad works mid-speech | Experienced audio users move at their own pace instead of waiting |
| **Mobile app** photo editor | Each filter applies after a 2 s spinner | Live preview within 0.1 s as the slider moves | User explores freely and stays in the task |
| **Website** onboarding | 15-field form before any value is shown | One question per step, each answer shapes the next | A clear next goal at every step; no wall of work |
| **Learning app** | Same difficulty for novices and experts | Difficulty adapts to recent success | Novices aren't overwhelmed; experts aren't bored |

# Visual

```
 challenge
   high │  anxiety      ╱
        │             ╱  ← flow channel: challenge ≈ skill
        │           ╱
        │         ╱      boredom
    low └───────────────────────▶ skill
            low            high
 ✅ clear goal → act → feedback < 1 s → next goal …  (loop never stalls)
```

# How to apply

- Show one clear next action per screen; the goal for *this* step should be readable in a glance.
- Acknowledge every input within 0.1 s, even if the real work takes longer; show progress past 1 s.[^nielsen-response-times]
- Offer shortcuts for experts and guidance for novices, so both stay in the channel.
- Remove interruptions mid-task: pop-ups, forced tours, rating prompts.
- On a kiosk, keep hardware waits (card reader, printer) visible with status text so the customer never wonders.

# Common mistakes

- **Equating flow with "addictive".** Endless feeds hold attention but are not the goal; aim for task completion.
- **Removing all challenge.** For skilled users a too-simple flow becomes tedious; add shortcuts, not more steps.
- **Hiding system status to look clean.** A silent wait breaks flow faster than a visible spinner.

# Related

- [Doherty Threshold](/laws/doherty-threshold.md) — fast system response is a precondition for flow.
- [Goal-Gradient Effect](/laws/goal-gradient-effect.md) — visible progress feeds the feedback loop.
- [Cognitive Load](/laws/cognitive-load.md) — overload pushes users out of the channel into anxiety.
- [Selective Attention](/laws/selective-attention.md) — flow is attention locked on the task.
- [Parkinson's Law](/laws/parkinsons-law.md) — clear, short goals keep the pace up.

[^nakamura-2002]: Nakamura & Csikszentmihalyi (2002), "The concept of flow", Handbook of Positive Psychology.
[^lawsofux-flow]: Yablonski, Laws of UX, "Flow".
[^nielsen-response-times]: Nielsen, Nielsen Norman Group, "Response Times: The 3 Important Limits".
