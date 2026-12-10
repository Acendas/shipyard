---
type: Usability Heuristic Set
title: Shneiderman's 8 Golden Rules
description: Eight interface design rules from Shneiderman's textbook, covering consistency, universal usability, feedback, closure, error prevention, reversal, control and memory load.
tags: [heuristics, consistency, memory, accessibility, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:39Z }
sources:
  - id: shneiderman-golden-rules
    resource: https://www.cs.umd.edu/users/ben/goldenrules.html
    title: "The Eight Golden Rules of Interface Design (from Designing the User Interface, 6th ed., Pearson 2016)"
    author: human:ben-shneiderman
  - id: nngroup-response-times
    resource: https://www.nngroup.com/articles/response-times-3-important-limits/
    title: "Response Times: The 3 Important Limits"
    author: human:jakob-nielsen
  - id: nngroup-10-heuristics
    resource: https://www.nngroup.com/articles/ten-usability-heuristics/
    title: "10 Usability Heuristics for User Interface Design"
    author: human:jakob-nielsen
---

> **Rule:** Be consistent, design for everyone, answer every action, give flows a clear end, block serious errors, let people undo, keep them in charge, and don't make them remember.

| | |
|---|---|
| **Category** | Heuristics (design principles) |
| **Origin** | Ben Shneiderman; "the original list from 1985"[^shneiderman-golden-rules], published in *Designing the User Interface* (first edition 1986, unverified). Current text: 6th edition, 2016, with Plaisant, Cohen, Jacobs and Elmqvist[^shneiderman-golden-rules] |
| **Key numbers** | 8 rules[^shneiderman-golden-rules]. Rule 2 was once "Enable frequent users to use shortcuts" (unverified); the current rule 2 is "Seek universal usability" and names shortcuts for experts inside it[^shneiderman-golden-rules]. |

He says they are "applicable in most interactive systems" but "must be interpreted, refined, and extended for each environment"[^shneiderman-golden-rules].
They overlap heavily with [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md)[^nngroup-10-heuristics].

# 1. Strive for consistency

Same actions in similar situations; identical terms in prompts, menus and help; consistent colour,
layout, fonts[^shneiderman-golden-rules].

- **Kiosk:** "Pay" is always the green button bottom-right, on the menu, cart and checkout screens.
- **Mobile/web:** "Delete" always red and always asks the same way; never "Remove" in one place and "Trash" in another.

# 2. Seek universal usability

Design for novices and experts, all ages, disabilities, languages and technologies; add explanations
for novices and shortcuts for experts[^shneiderman-golden-rules].

- **Kiosk:** a 5 ft standing customer and a wheelchair user both reach every control; the ADA keypad and audio give a full non-visual path; language button on the first screen.
- **Mobile/web:** app respects the OS text-size setting up to 200% without clipping.

# 3. Offer informative feedback

Every user action gets feedback: modest for frequent/minor actions, substantial for rare/major
ones[^shneiderman-golden-rules]. Feedback within 0.1 s feels instant[^nngroup-response-times].

- **Kiosk:** each coin inserted updates "Paid $1.25 of $2.75" at once (minor); a completed sale shows a full "Receipt printed – take it below" screen with arrow and sound (major).
- **Mobile/web:** a "like" just fills the heart; a money transfer shows a full confirmation page.

# 4. Design dialogs to yield closure

Group action sequences into beginning, middle and end, with informative feedback at the end so users
know they are done[^shneiderman-golden-rules].

- **Kiosk:** steps "1 Choose · 2 Pay · 3 Collect" across the top; step 3 ends with "All done – have a good day" and returns to home.
- **Mobile/web:** checkout ends with "Order #4821 placed" and an email receipt.

# 5. Prevent errors

Design so users cannot make serious errors; if one happens, detect it and give simple, constructive
recovery[^shneiderman-golden-rules].

- **Kiosk:** quantity stepper stops at the per-sale maximum; the "+" button greys out instead of erroring after payment.
- **Mobile/web:** a phone-number field accepts digits only; no "invalid" message needed.

# 6. Permit easy reversal of actions

Make actions reversible; this relieves anxiety and encourages exploration[^shneiderman-golden-rules].

- **Kiosk:** before payment, "Remove" on each cart line; during cash payment, "Cancel" returns every bill and coin inserted.
- **Mobile/web:** edit history in a doc; "Undo send" for 5 s in email.

# 7. Keep users in control

Experienced users want to feel in charge; avoid surprises, tedious data entry and hard-to-get
information[^shneiderman-golden-rules].

- **Kiosk:** the idle timeout warns "Still there? 15 s" with a "Yes, I need more time" button, rather than wiping the cart silently.
- **Mobile/web:** a carousel does not auto-advance while the user is reading it.

# 8. Reduce short-term memory load

Don't make people carry information from one display to another; keep displays simple[^shneiderman-golden-rules].
See [Working Memory](/laws/working-memory.md).

- **Kiosk:** the payment screen repeats "2 × Meal box = $5.50", so the customer does not need to remember the total from the previous screen.
- **Mobile/web:** a 2FA screen offers "Paste code" from the SMS instead of making the user memorise 6 digits.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** – customer buys 3 items with cash | No running total; no end screen (R3, R4) | "Paid $4.00 of $8.25" after each bill; "Take your 3 items below" at the end | Customer knows how much more to insert and when to walk away |
| **Mobile app** – user changes a subscription plan | Plan switches on tap, no way back (R6) | Review screen + "Change back" within the billing cycle | User explores plans without fear |
| **Website** – multi-page form | Page 3 asks for the reference number shown on page 1 (R8) | Page 3 pre-fills it | No scribbling notes or going back |
| **Smart thermostat** – schedule edit | Settings icons differ between app and wall unit (R1) | Same icons and words on both | Learning one teaches the other |

# Visual

```
❌ No closure                          ✅ Closure (R4) + feedback (R3)
[Choose] -> [Pay] -> ???               (1 Choose)-(2 Pay)-(3 Collect)
                                        ======================●
 user unsure if done, waits            "All done. Take your receipt ↓"
```

# How to apply

- Write a terminology list and use it on every screen (R1).
- For each user action, decide its weight: minor → inline change; major → full confirmation (R3).
- Show a step indicator for any flow over two screens, and a clear final screen (R4).
- Make Cancel/Undo available until money or data is committed (R6).
- Warn before timeouts and let the user extend (R7).
- Carry totals and IDs forward instead of asking users to re-enter them (R8).

# Common mistakes

- Treating "universal usability" as only accessibility. It also covers language, age, expertise and device differences[^shneiderman-golden-rules].
- Giving every action the same heavy feedback, so major confirmations stop standing out.
- Confirmation dialogs instead of undo. Repeated "Are you sure?" trains people to click through.
- Quoting an old edition's rule 2 ("shortcuts") as the current list.

# Related

- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — overlapping set used for heuristic evaluation.
- [Norman's Design Principles](/heuristics/norman-design-principles.md) — feedback, constraints and conceptual models.
- [Goal-Gradient Effect](/laws/goal-gradient-effect.md) — progress indicators support closure (R4).
- [Working Memory](/laws/working-memory.md) — why R8 matters.
- [Doherty Threshold](/laws/doherty-threshold.md) — fast feedback (R3).

[^shneiderman-golden-rules]: Shneiderman et al., *Designing the User Interface*, 6th ed. (Pearson, 2016), via Shneiderman's UMD page.
[^nngroup-response-times]: Nielsen, "Response Times: The 3 Important Limits", NN/g.
[^nngroup-10-heuristics]: Nielsen, "10 Usability Heuristics for User Interface Design", NN/g.
