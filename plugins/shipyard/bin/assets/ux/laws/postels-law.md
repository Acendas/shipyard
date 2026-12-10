---
type: UX Law
title: Postel's Law
description: Accept messy input from people, turn it into the clean form the system needs, and always show back what you understood.
tags: [behaviour, expectations, accessibility, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:37:54Z }
sources:
  - id: rfc-761
    resource: https://www.rfc-editor.org/rfc/rfc761
    title: "Postel (1980) RFC 761: DoD Standard Transmission Control Protocol, §2.10 Robustness Principle"
    author: human:jon-postel
  - id: rfc-9413
    resource: https://www.rfc-editor.org/rfc/rfc9413
    title: "Thomson & Schinazi (2023) RFC 9413: Maintaining Robust Protocols"
  - id: lawsofux-postel
    resource: https://lawsofux.com/postels-law/
    title: "Laws of UX: Postel's Law"
    author: human:jon-yablonski
  - id: wcag-333
    resource: https://www.w3.org/WAI/WCAG22/Understanding/error-suggestion.html
    title: "W3C WCAG 2.2 Understanding SC 3.3.3: Error Suggestion (Level AA)"
    author: team:w3c-wai
  - id: uxdi-laws-2024
    resource: https://www.uxdesigninstitute.com/blog/laws-of-ux
    title: "Stevens (2024) What are the laws of UX? All 21 laws explained. UX Design Institute blog (secondary, cites no sources)"
    author: human:emily-stevens
---

> **Rule:** take input in the forms people naturally give it, convert it to one strict form, and say back what you understood.

| | |
|---|---|
| **Category** | Expectations & robustness |
| **Origin** | Jon Postel, RFC 761 (TCP), January 1980, §2.10 "Robustness Principle"[^rfc-761] |
| **Original wording** | "be conservative in what you do, be liberal in what you accept from others"[^rfc-761] |
| **Popular UX form** | "Be liberal in what you accept, and conservative in what you send"[^lawsofux-postel] |
| **Status** | Contested in its home field: the IETF now warns that silent tolerance hides bugs[^rfc-9413] |

# What it says

Postel wrote the rule for network software: send data that follows the spec exactly, but cope with
data from others that bends it.[^rfc-761] UX borrowed it. Let people type a phone number with spaces,
dashes or brackets; let them type a date as `3/10` or `10 Mar`. The system does the work of turning
that into the one format it stores, and it gives clear feedback where input can't be used.[^lawsofux-postel]

# Why it works

People do not know your storage format and should not have to. Every "Invalid format" error makes
them guess a hidden rule. Accepting the common forms removes that guesswork. Sending one strict,
predictable output keeps the rest of the system simple.

# The catch: tolerance must be visible

RFC 9413 argues that tolerating bad input in protocols lets errors become entrenched: "Tolerating
unexpected input instead conceals problems, making it harder, if not possible, to fix them later."[^rfc-9413]
The UX lesson is to be liberal *and loud*. Accept the input, normalise it, then **show** the
normalised value so the person can catch a wrong guess. When input can't be used and a fix is known,
WCAG 2.2 SC 3.3.3 (Level AA) requires you to suggest it, e.g. "Do you mean 'December'?"[^wcag-333]

Never quietly reinterpret anything that moves money or identity.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** pick-up point search | Customer types `central st` → "No location found" because the list holds `Central Street` | Match case-, space- and abbreviation-insensitively; show `Central Street` as the top result to tap | Customer finds the pick-up point on the first try instead of retyping in a queue |
| **Kiosk** cash amount on a gift-card reload | Keypad entry `20` is silently read as `$0.20` | Show `$20.00` in large type and ask the customer to confirm before taking payment | Tolerant input, but no hidden guess on money |
| **Mobile app** phone field | `(555) 123-4567` is rejected: "digits only" | Strip spaces, dashes and brackets; store `5551234567`; display it formatted | No error loop on a small keyboard |
| **Website** date of birth | Text box demands `YYYY-MM-DD` | Accept `3/10/1990`, `10 Mar 1990`; echo back "10 March 1990". If ambiguous, ask which | People type naturally; ambiguity is surfaced, not guessed |
| **Card form** | Card number with spaces fails validation | Accept `4111 1111 1111 1111` and `4111111111111111` alike | Paste from a password manager just works |

# Visual

```
❌ Strict in, silent                  ✅ Liberal in, strict out, loud
┌──────────────────────┐             ┌──────────────────────────────┐
│ Phone: (555)123-4567 │             │ Phone: (555)123-4567         │
│ ⚠ Invalid format     │             │ ✓ Saved as 555-123-4567      │
└──────────────────────┘             └──────────────────────────────┘
 user guesses the rule                system does the work, shows result
```

# How to apply

- List the common forms people actually type for each field. Accept all of them.
- Ask only for what the task needs. Each extra field is one more thing to get wrong.[^uxdi-laws-2024]
- Normalise on the way in. Store one canonical form.
- Echo the normalised value back in the field or a confirmation line.
- When the input is ambiguous, ask. Don't guess silently.
- When input fails and a fix is known, suggest it (WCAG 3.3.3).[^wcag-333]
- Keep output strict: one date format, one currency format, everywhere.
- On a kiosk, confirm every amount and every item choice before charging.

# Common mistakes

- **Silent reinterpretation.** Guessing `20` means cents, or a 2-digit year means 1900s, without telling anyone.
- **Being liberal in output.** Showing three date formats across screens breaks
  [consistency](/heuristics/nielsen-10-usability-heuristics.md).
- **Accepting anything.** Tolerance is not "no validation". Bad input still needs a clear, specific message.
- **Using it to excuse a vague spec.** RFC 9413's point: fix the source of bad input when you can.[^rfc-9413]

# Related

- [Tesler's Law](/laws/teslers-law.md) — normalising input moves complexity from the user to the system.
- [Cognitive Load](/laws/cognitive-load.md) — hidden format rules are extraneous load.
- [Jakob's Law](/laws/jakobs-law.md) — accept the formats people learned on other sites.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — error prevention and recovery.
- [Mental Model](/laws/mental-model.md) — people type what they think a value looks like.

[^rfc-761]: J. Postel, RFC 761, January 1980, §2.10.
[^rfc-9413]: M. Thomson and D. Schinazi, RFC 9413 (IAB), 2023.
[^lawsofux-postel]: Jon Yablonski, Laws of UX.
[^wcag-333]: W3C, Understanding WCAG 2.2 Success Criterion 3.3.3.
[^uxdi-laws-2024]: Stevens (2024), UX Design Institute blog. Secondary source with no citations; used for a practical tip only.
