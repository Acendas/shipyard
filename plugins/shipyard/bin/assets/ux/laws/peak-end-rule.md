---
type: UX Law
title: Peak-End Rule
description: People remember an experience mostly by its most intense moment and its ending, not by its total length or average.
tags: [memory, emotion, time, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:36:46Z }
sources:
  - id: kahneman-1993
    resource: https://doi.org/10.1111/j.1467-9280.1993.tb00589.x
    title: "Kahneman, Fredrickson, Schreiber & Redelmeier (1993) When more pain is preferred to less: Adding a better end. Psychological Science 4(6):401–405"
    author: human:daniel-kahneman
  - id: redelmeier-2003
    resource: https://doi.org/10.1016/S0304-3959(03)00003-4
    title: "Redelmeier, Katz & Kahneman (2003) Memories of colonoscopy: a randomized trial. Pain 104:187–194"
    author: human:donald-redelmeier
  - id: alaybek-2022
    resource: https://doi.org/10.1016/j.obhdp.2022.104149
    title: "Alaybek et al. (2022) All's well that ends (and peaks) well? A meta-analysis of the peak-end rule and duration neglect. Organizational Behavior and Human Decision Processes 170:104149"
    author: human:balca-alaybek
  - id: lawsofux-peak-end
    resource: https://lawsofux.com/peak-end-rule/
    title: "Laws of UX — Peak-End Rule"
    author: human:jon-yablonski
---

> **Rule:** fix the worst moment and the last moment first — that is what users carry away.

| | |
|---|---|
| **Category** | Time, motivation and feeling |
| **Origin** | Kahneman, Fredrickson, Schreiber & Redelmeier, 1993[^kahneman-1993] |
| **Key numbers** | Cold-water study: 60 s at 14 °C vs the same 60 s plus 30 s while the water warmed to 15 °C; 69% chose to repeat the **longer** trial[^kahneman-1993]. Colonoscopy trial (n = 682): a gentler added ending cut end pain from 2.5 to 1.7 on a 10-point scale and raised later return for a repeat procedure (odds ratio 1.41)[^redelmeier-2003]. Meta-analysis of 174 effect sizes: peak-end effect r = 0.581[^alaybek-2022]. |

# What it says

When people look back on an experience, they don't add up every moment. Their summary is driven
by the **peak** (the most intense moment, good or bad) and the **end**.[^lawsofux-peak-end] Length
barely counts — this is called *duration neglect* (ignoring how long something lasted).
In the 1993 study most people chose to repeat a longer, objectively worse cold-water trial because
it ended a little less painfully.[^kahneman-1993]

# Why it works

Memory stores a few representative snapshots, not a full recording. The most intense moment and
the final moment are the snapshots that get kept, so the remembered judgement follows them.[^kahneman-1993]

**How strong is it?** A 2022 meta-analysis found the peak-end effect is large and robust, but the
plain **average** of all moments predicted overall ratings about as well.[^alaybek-2022] So the rule
is a strong bias, not a law that the middle doesn't matter. Treat it as "peaks and ends weigh
extra", not "only peaks and ends count".

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** end of a card sale | Receipt prints, screen jumps straight back to the home attract loop; receipt prompt is a 10 s timeout with no message | "Receipt printed — take it below ↓" with a big check mark, receipt offer, then a calm return to home | The customer walks away remembering "it worked" instead of "did it work?" |
| **Kiosk** worst moment | Card declined → red full-screen error "TRANSACTION FAILED 0x51" | "Card not accepted. Try another card or pay with cash" with both buttons ready | The peak negative moment becomes a recoverable detour, so the whole visit is remembered as OK |
| **Mobile app** checkout | Payment succeeds, then a sign-up wall and a 5-star rating pop-up | Order confirmed screen with delivery time and one clear "Track order" | The last screen is a reward, not a chore |
| **Website** support chat | Long wait, then the chat closes with "Session ended" | Agent summarises the fix and next steps before closing | Even a long chat is rated better because it ended with closure |
| **Form wizard** (tax return) | Hardest question (income details) is the last step | Hard step in the middle; last step is a friendly summary and "Submit" | The ending feels easy; effort is front-loaded |

# Visual

```
Felt quality over time
 good │                        ✅ end high
      │     ╭─╮               ╭──●
      │ ────╯ ╰───────────────╯
  bad │           ╰──●  ← peak (worst)     ❌ end low
      │                       ╰─────●
      └────────────────────────────────▶ time
 Memory ≈ f(peak, end) — the long flat middle barely registers
```

# How to apply

- Map the journey and mark the single worst moment (usually an error, a wait, or a payment step). Fix it first.
- Design the last screen on purpose: confirmation, what to do next, a clean exit.
- Turn errors into recovery steps with a way forward, so failures don't become the peak.
- Add small positive peaks where they are cheap (clear success animation, "You saved $2 with a meal box").
- Measure memory, not just task time: post-task rating and "would you use it again".

# Common mistakes

- **Ignoring the middle.** The average still matters about as much.[^alaybek-2022] Don't pad a bad flow with a nice ending.
- **Stretching a process to add a nice end.** The colonoscopy result is about an added *gentle* phase; on a
  kiosk, extra seconds cost the next customer in the queue. Keep endings short and clear.
- **Fake delight.** Confetti after a failed payment is a worse peak, not a better end.
- **Ending on an upsell** — survey, rating, sign-up — that becomes the last memory.

# Related

- [Goal-Gradient Effect](/laws/goal-gradient-effect.md) — effort rises near the end; make that stretch smooth.
- [Serial Position Effect](/laws/serial-position-effect.md) — the recency side of memory; last items stick.
- [Zeigarnik Effect](/laws/zeigarnik-effect.md) — unfinished tasks linger; a clear end closes them.
- [Doherty Threshold](/laws/doherty-threshold.md) — slow responses are a common negative peak.
- [Cognitive Bias](/laws/cognitive-bias.md) — peak-end is one of many memory biases.

[^kahneman-1993]: Kahneman, Fredrickson, Schreiber & Redelmeier (1993), Psychological Science 4(6):401–405.
[^redelmeier-2003]: Redelmeier, Katz & Kahneman (2003), Pain 104:187–194. Checked against the abstract or secondary summaries, not the full text.
[^alaybek-2022]: Alaybek et al. (2022), Organizational Behavior and Human Decision Processes 170:104149.
[^lawsofux-peak-end]: Yablonski, Laws of UX, "Peak-End Rule".
