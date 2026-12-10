---
type: UX Law
title: Serial Position Effect
description: People remember the first and last items in a sequence best and the middle worst, so put key items at the ends.
tags: [memory, attention, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:54Z }
sources:
  - id: murdock-1962
    resource: https://doi.org/10.1037/h0045106
    title: "Murdock (1962) The serial position effect of free recall. Journal of Experimental Psychology 64(5):482–488"
    author: human:bennet-b-murdock
  - id: glanzer-cunitz-1966
    resource: https://doi.org/10.1016/S0022-5371(66)80044-0
    title: "Glanzer & Cunitz (1966) Two storage mechanisms in free recall. Journal of Verbal Learning and Verbal Behavior 5:351–360"
    author: human:murray-glanzer
  - id: lawsofux-serial
    resource: https://lawsofux.com/serial-position-effect/
    title: "Laws of UX: Serial Position Effect"
    author: human:jon-yablonski
---

> **Rule:** the first and last items in a list stick; the middle gets lost. Put what matters at the ends.

| | |
|---|---|
| **Category** | Memory |
| **Origin** | Term credited to Hermann Ebbinghaus by Laws of UX[^lawsofux-serial]; the curve was measured by Murdock, 1962[^murdock-1962] |
| **Primacy** | Better recall of the first items: in Murdock's free-recall lists it spanned about the **first 3–4 words**[^murdock-1962] |
| **Recency** | Better recall of the last items: it spanned about the **last 8 words**[^murdock-1962] |
| **Two stores** | A 30-second distractor task before recall wiped out recency but left primacy intact[^glanzer-cunitz-1966] |

# What it says

When people see or hear a list and later recall it, recall plotted by position makes a U-shape.
Early items are recalled well (**primacy**), late items are recalled well (**recency**), and the
middle sags.[^murdock-1962] In UX: users best remember the first and last items in a series, and
the middle is forgotten more easily.[^lawsofux-serial]

# Why it works

Glanzer and Cunitz showed the two ends have different causes. Delaying recall with a 30-second
distractor task removed the recency effect but kept primacy.[^glanzer-cunitz-1966] So recency comes
from items still held in short-term memory, which a distraction flushes. Primacy comes from early
items getting more rehearsal, which moves them into long-term memory.

Design consequence: **recency is fragile**. If anything happens between the list and the decision
(a pop-up, a payment step, a public announcement), the last items lose their edge, while the first
items keep theirs.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** audio menu (ADA mode) | Speech reads 8 items with the most-bought *Single item* in 5th place | *Single item* first, *More options* last, rarer items in between | Blind customers hear the common choice first and the escape route last |
| **Kiosk** pre-payment summary | "Card fee applies" buried mid-list of 6 notes | Fee stated first, total stated last, next to *Pay* | Customer remembers the two facts that affect what they pay |
| **Mobile app** bottom nav | *Home* in the middle, *Settings* at an end | Most-used tabs at the ends (e.g. *Home* left, *Profile* right)[^lawsofux-serial] | Key tabs are easier to remember and find |
| **Website** pricing page | Recommended plan is the 3rd of 5 cards | Lead with the key benefit; end with a clear call to action | Visitors recall the value claim and the next step |
| **Onboarding tips** | 7 tips shown on 7 carousel cards, key tip on card 4 | Key tip first; recap on the last card | The middle tips matter least, and that's fine |

# Visual

```
Recall by position (U-curve)

high │█                         █
     │██                       ██
     │███                    ███
low  │   █████████████████████
     └─────────────────────────────
      first      middle       last
      primacy                 recency (lost after a distraction)
```

# How to apply

- Put the most important option or fact first.
- Put the main action, or the most-used item after the first, at the end.[^lawsofux-serial]
- Keep low-priority items in the middle.
- Don't rely on recency if anything interrupts before the decision; repeat key items next to the action.
- In audio-only menus, read the common choice first and "repeat" / "back" last.

# Common mistakes

- **Treating it as a layout law.** It is about recall of sequences. On a screen people can see all items at once, so position effects are weaker than in audio or one-at-a-time content.
- **Burying a required fact in the middle**, such as a fee or a cut-off time.
- **Counting on recency after a step change.** A distraction removes it.[^glanzer-cunitz-1966]
- **Making every list "first and last".** If everything is emphasised, nothing is.

# Related

- [Von Restorff Effect](/laws/von-restorff-effect.md) — rescue an important middle item by making it look different.
- [Working Memory](/laws/working-memory.md) — where recency items live.
- [Miller's Law](/laws/millers-law.md) — why long sequences lose their middle.
- [Peak-End Rule](/laws/peak-end-rule.md) — endings dominate memory of an experience, too.
- [Chunking](/laws/chunking.md) — shorter groups mean more "ends".

[^murdock-1962]: B. B. Murdock, Journal of Experimental Psychology, 1962.
[^glanzer-cunitz-1966]: M. Glanzer and A. R. Cunitz, Journal of Verbal Learning and Verbal Behavior, 1966. Checked against a teaching summary, not the paper.
[^lawsofux-serial]: Jon Yablonski, Laws of UX.
