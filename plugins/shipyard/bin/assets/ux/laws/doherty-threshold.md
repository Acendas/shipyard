---
type: UX Law
title: Doherty Threshold
description: People stay productive and engaged when the system answers fast enough that neither side waits on the other; the popular cut-off is 400 ms.
tags: [time, attention, behaviour, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:40Z }
sources:
  - id: doherty-thadani-1982
    resource: https://jlelliotton.blogspot.com/p/the-economic-value-of-rapid-response.html
    title: "The Economic Value of Rapid Response Time (IBM publication GE20-0752-0, Nov 1982; authorised reprint)"
    author: human:walter-j-doherty
  - id: thadhani-1981
    resource: https://doi.org/10.1147/sj.204.0407
    title: "Interactive user productivity, IBM Systems Journal 20(4):407–423 (1981)"
    author: human:arvind-j-thadhani
  - id: nielsen-response-times
    resource: https://www.nngroup.com/articles/response-times-3-important-limits/
    title: "Response Times: The 3 Important Limits"
    author: human:jakob-nielsen
  - id: miller-1968
    resource: https://doi.org/10.1145/1476589.1476628
    title: "Response time in man-computer conversational transactions (AFIPS Fall Joint Computer Conference, 1968)"
    author: human:robert-b-miller
  - id: lawsofux-doherty
    resource: https://lawsofux.com/doherty-threshold/
    title: "Laws of UX: Doherty Threshold"
    author: human:jon-yablonski
---

> **Rule:** Answer every tap fast enough that the user never waits on the machine. If the work can't finish fast, show feedback fast.

| | |
|---|---|
| **Category** | Time & responsiveness |
| **Origin** | Walter J. Doherty and Ahrvind J. Thadani, IBM, November 1982[^doherty-thadani-1982], building on Thadhani's 1981 *IBM Systems Journal* study[^thadhani-1981] |
| **Key numbers** | 400 ms is the cut-off popularly attributed to the 1982 paper[^lawsofux-doherty], but it is **not stated in the 1982 text** — that text says "sub-second" (400 ms: (unverified) against a primary source). Measured: 3 s response → ~180 transactions/hour; 0.3 s → 371/hour, +106 %[^doherty-thadani-1982]. Nielsen's limits: 0.1 s feels instant, 1 s keeps flow of thought, 10 s keeps attention[^nielsen-response-times]. |

# What it says

Before 1982 the working rule was that a response of up to **2 seconds** was fine, because the
user was "thinking about the next task" while waiting. That 2 s figure traces to Robert B. Miller's
work at IBM[^miller-1968][^doherty-thadani-1982]. Doherty and Thadani argued the opposite: every
second of system delay adds user delay on top, and productivity "rises dramatically once system
response time falls below one second"[^doherty-thadani-1982].

**On the 400 ms number.** Laws of UX and most design blogs say the paper "set the requirement" at
400 ms and that it ran in *IBM Systems Journal*[^lawsofux-doherty]. The reprinted 1982 text carries
an IBM publication number (GE20-0752-0) and talks of "sub-second" response; the journal paper on
this topic is Thadhani's 1981 "Interactive user productivity"[^thadhani-1981]. Treat 400 ms as a
useful rule of thumb with a weak paper trail, not a measured threshold. (The co-author's name is
spelled *Thadani* on the 1982 byline and *Thadhani* in the 1981 paper and the 1982 body text.)

# Why it works

A slow reply breaks the user's train of thought: they forget the next step, start re-reading, or
tap again. Nielsen's three limits explain where it breaks[^nielsen-response-times]:

| Delay | What the user feels | What to show |
|---|---|---|
| ≤ 0.1 s | Instant: "I caused this" | Nothing extra — just the result |
| ≤ 1 s | Notices the delay, keeps flow of thought | No spinner needed; a pressed state helps |
| ≤ 10 s | Keeps attention, but feels at the mercy of the machine | Progress indicator |
| > 10 s | Attention leaves; starts doing something else | Percent-done bar plus an estimate |

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk**: customer taps "1 Large Meal Box" | Screen stays unchanged for 1.5 s while the price is looked up on a server; customer taps again → 2 boxes in cart | Button shows a pressed state in < 0.1 s; cart updates from a local price table | One tap, one box, no double-add |
| **Kiosk**: card approval that takes 12 s | Static "Please wait" for the whole time | "Approving your card…" with a progress bar and "Do not remove card" | Customer keeps the card in; no aborted sales |
| **Mobile app**: pull to refresh a voucher wallet | Blank list for 3 s | Cached vouchers shown at once, a thin bar while it syncs | Voucher is visible at the counter even on weak signal |
| **Website**: search box | Results only after pressing Enter and a full page load | Suggestions appear as the user types | User finds the location by the third letter |
| **Form**: address validation | Error shown 4 s after "Submit" | Inline check as the field loses focus | Fix happens while the user still remembers the field |

# Visual

```
❌ tap ──────────── 1.5 s silence ────────────▶ result   (user taps again)
✅ tap ─▶ pressed state (<0.1 s) ─▶ progress ─▶ result   (user waits calmly)
```

# How to apply

- Acknowledge every touch within 0.1 s — pressed state, sound or haptic[^nielsen-response-times].
- Keep screen-to-screen transitions well under 1 s; pre-load the next screen during dwell time.
- Anything that can exceed 1 s (card auth, printing, network) gets a progress indicator; over 10 s,
  show percent-done and what to do meanwhile[^nielsen-response-times].
- Make the slow part local: cache products, pricing and translations on the kiosk so a cart change
  needs no round trip.
- Disable or debounce a button after the first tap so slow responses can't cause duplicates.
- Measure on the slowest real device and network, not the developer emulator.

# Common mistakes

- Quoting "400 ms, IBM Systems Journal 1982" as settled fact — see the note above.
- Adding a spinner instead of making the action faster. Feedback buys patience, not speed.
- Fake delays to "feel premium" on actions that should be instant.
- Animations longer than the wait they cover — the animation becomes the delay.

# Related

- [Goal-Gradient Effect](/laws/goal-gradient-effect.md) — a progress bar makes the remaining wait feel shorter.
- [Flow](/laws/flow.md) — sub-second replies keep users in an uninterrupted state.
- [Peak-End Rule](/laws/peak-end-rule.md) — a slow final step (receipt print) colours the whole visit.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — #1, visibility of system status.
- [Working Memory](/laws/working-memory.md) — long waits let the user's next step decay from memory.

[^doherty-thadani-1982]: Doherty, W. J. & Thadani, A. J. (1982). *The Economic Value of Rapid Response Time*. IBM GE20-0752-0. Reprinted with IBM permission.
[^thadhani-1981]: Thadhani, A. J. (1981). Interactive user productivity. *IBM Systems Journal*, 20(4), 407–423.
[^nielsen-response-times]: Nielsen, J. (1993). Response Times: The 3 Important Limits. Nielsen Norman Group; from *Usability Engineering*, based on Miller (1968) and Card et al. (1991).
[^miller-1968]: Miller, R. B. (1968). Response time in man-computer conversational transactions. *AFIPS Fall Joint Computer Conference*, 267 ff.
[^lawsofux-doherty]: Yablonski, J. Laws of UX — Doherty Threshold. Source of the popular 400 ms / *IBM Systems Journal* attribution.
