---
type: Usability Heuristic Set
title: Nielsen's 10 Usability Heuristics
description: Ten broad rules of thumb for judging an interface, from status feedback to error recovery, used to run a heuristic evaluation.
tags: [heuristics, consistency, memory, expectations, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:39Z }
sources:
  - id: nngroup-10-heuristics
    resource: https://www.nngroup.com/articles/ten-usability-heuristics/
    title: "10 Usability Heuristics for User Interface Design"
    author: human:jakob-nielsen
  - id: nielsen-molich-1990
    resource: https://doi.org/10.1145/97243.97281
    title: "Nielsen & Molich (1990) Heuristic evaluation of user interfaces. Proc. CHI '90, 249–256"
    author: human:jakob-nielsen
  - id: nielsen-1994
    resource: https://doi.org/10.1145/191666.191729
    title: "Nielsen (1994) Enhancing the explanatory power of usability heuristics. Proc. CHI '94, 152–158"
    author: human:jakob-nielsen
  - id: nngroup-response-times
    resource: https://www.nngroup.com/articles/response-times-3-important-limits/
    title: "Response Times: The 3 Important Limits"
    author: human:jakob-nielsen
---

> **Rule:** Check every screen against ten broad rules: show status, speak the user's language, allow escape, stay consistent, prevent errors, show options, allow shortcuts, cut clutter, explain errors plainly, and give help.

| | |
|---|---|
| **Category** | Heuristics (expert review checklist) |
| **Origin** | Jakob Nielsen and Rolf Molich, 1990[^nielsen-molich-1990]; refined by Nielsen in 1994[^nielsen-1994] |
| **Key numbers** | Revised set came from a factor analysis of 249 usability problems[^nielsen-1994][^nngroup-10-heuristics]. Single evaluators found only 20–51% of problems; pooling 3–5 evaluators did "rather well"[^nielsen-molich-1990]. |

They are "heuristics" (rules of thumb), not exact guidelines[^nngroup-10-heuristics]. A **heuristic
evaluation** is a review where a few evaluators walk the interface and log every place it breaks one
of these rules[^nielsen-molich-1990].

# 1. Visibility of system status

Keep users informed about what is going on, with feedback in a reasonable time[^nngroup-10-heuristics].
Nielsen's response-time limits: 0.1 s feels instant, 1 s keeps the flow of thought, 10 s is the limit
for holding attention[^nngroup-response-times].

- **Kiosk:** customer taps card → screen shows "Approving… keep card on reader" with a spinner within 0.1 s, not a frozen screen for 8 s.
- **Mobile/web:** upload shows "3 of 5 photos sent" instead of an endless spinner.

# 2. Match between the system and the real world

Speak the user's language; use familiar words, not internal jargon[^nngroup-10-heuristics].

- **Kiosk:** "Insert bills" not "BNR escrow ready"; "Meal box" not "SKU 1042".
- **Mobile/web:** a banking app says "Money in / Money out", not "CR / DR".

# 3. User control and freedom

Give a clearly marked "emergency exit" for actions taken by mistake[^nngroup-10-heuristics].

- **Kiosk:** a large "Cancel – return my money" button on every payment step; tapping it returns inserted cash.
- **Mobile/web:** "Undo" toast after archiving an email.

# 4. Consistency and standards

Users should not wonder whether different words or actions mean the same thing; follow platform and
industry conventions[^nngroup-10-heuristics]. See [Jakob's Law](/laws/jakobs-law.md).

- **Kiosk:** "Back" is always bottom-left and "Continue" bottom-right on every screen.
- **Mobile/web:** the cart icon is top-right on every page, never "Basket" on one page and "Bag" on another.

# 5. Error prevention

The best designs prevent problems before they occur[^nngroup-10-heuristics].

- **Kiosk:** if the kiosk cannot give change, the $20 bill slot is disabled and the screen says "Exact amount or card only" before the customer inserts money.
- **Mobile/web:** a date picker greys out past dates for a flight search.

# 6. Recognition rather than recall

Minimise memory load: make elements, actions and options visible[^nngroup-10-heuristics].
See [Working Memory](/laws/working-memory.md).

- **Kiosk:** the cart summary ("2 × Small, 1 × Large, $7.50") stays on screen through payment.
- **Mobile/web:** search box shows recent searches when focused.

# 7. Flexibility and efficiency of use

Shortcuts, hidden from novices, speed up experts so one design serves both[^nngroup-10-heuristics].

- **Kiosk:** home screen shows "Buy again: Meal box" for a common purchase, while the full menu stays one tap away.
- **Mobile/web:** keyboard shortcut `Ctrl+K` opens search; the menu item still exists.

# 8. Aesthetic and minimalist design

Do not include irrelevant or rarely needed information[^nngroup-10-heuristics].
See [Cognitive Load](/laws/cognitive-load.md).

- **Kiosk:** the menu screen shows 4 common items; rare options sit behind "More items".
- **Mobile/web:** a checkout page drops the newsletter promo and footer links.

# 9. Help users recognize, diagnose, and recover from errors

Plain-language messages, no error codes, state the problem, suggest a fix[^nngroup-10-heuristics].

- **Kiosk:** "Card declined. Try another card or pay with cash." not "ERR 0x51 HOST".
- **Mobile/web:** "Password needs at least one number" shown next to the field.

# 10. Help and documentation

Best if no help is needed; when it is, make it easy to find and task-focused[^nngroup-10-heuristics].

- **Kiosk:** a "?" button opens a 3-step picture guide "How to pay by card"; an ADA user can press the audio key to hear it.
- **Mobile/web:** a contextual "What is CVV?" link beside the field.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** – customer inserts $20 for a $2.75 price, kiosk low on coins | Takes the bill, then shows "Unable to dispense change" (H5, H9) | Before payment: "Exact amount or card only – no change available" (H1, H5) | Customer keeps the $20 and pays by card instead of losing money |
| **Mobile app** – user deletes a playlist | Gone at once, no undo (H3) | "Playlist deleted · Undo" for 10 s (H3) | One-tap recovery from a slip |
| **Website** – checkout form | "Invalid input" on submit, field not marked (H9) | Inline: "ZIP must be 5 digits" next to the field (H9) | Fixes the field in seconds, no hunting |
| **Car infotainment** – navigation reroute | Map silently changes route (H1) | Banner: "Faster route found, saves 6 min – Accept?" (H1, H3) | Driver understands and stays in control |

# Visual

```
❌ Status hidden                      ✅ Status visible (H1) + exit (H3)
+---------------------------+        +---------------------------+
|                           |        |  Approving card…  (spin)  |
|        (blank screen)     |        |  Keep card on reader      |
|                           |        |                           |
|                           |        |  [ Cancel – return money ]|
+---------------------------+        +---------------------------+
```

# How to apply

- Run a heuristic evaluation with 3–5 evaluators working alone, then merge findings[^nielsen-molich-1990].
- Tag each finding with its heuristic number and a severity, then fix the money-path ones first on a kiosk.
- Show a status change within 0.1 s of any tap; show progress for anything over 1 s[^nngroup-response-times].
- Put Cancel/Back on every step of a multi-step flow.
- Rewrite every error string: what happened + what to do next, no codes.

# Common mistakes

- Treating the ten as a complete checklist. They are broad rules; they do not replace testing with real users.
- Using a single evaluator. One person finds only a fraction of the problems[^nielsen-molich-1990].
- Reading "minimalist" as "remove labels". Minimalism cuts irrelevant content, not the text people need.
- Hiding shortcuts so well that experts never find them, or showing them so loudly that novices are confused.

# Related

- [Shneiderman's 8 Golden Rules](/heuristics/shneiderman-8-golden-rules.md) — overlapping set; adds universal usability and closure.
- [Norman's Design Principles](/heuristics/norman-design-principles.md) — the theory behind feedback, mapping and constraints.
- [Jakob's Law](/laws/jakobs-law.md) — why consistency with other products matters (H4).
- [Doherty Threshold](/laws/doherty-threshold.md) — response speed and feedback (H1).
- [Cognitive Load](/laws/cognitive-load.md) — why minimalist design and recognition help (H6, H8).

[^nngroup-10-heuristics]: Nielsen, "10 Usability Heuristics for User Interface Design", NN/g (reviewed 2024).
[^nielsen-molich-1990]: Nielsen & Molich (1990), Proc. ACM CHI '90, 249–256.
[^nielsen-1994]: Nielsen (1994), Proc. ACM CHI '94, 152–158.
[^nngroup-response-times]: Nielsen, "Response Times: The 3 Important Limits", NN/g (citing Miller 1968; Card et al. 1991).
