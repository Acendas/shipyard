---
type: UX Law
title: Occam's Razor
description: Among options that do the job equally well, pick the one with the fewest assumptions and parts — add nothing that isn't needed.
tags: [decisions, heuristics, layout]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:45Z }
sources:
  - id: sep-ockham
    resource: https://plato.stanford.edu/entries/ockham/
    title: "William of Ockham — Stanford Encyclopedia of Philosophy"
  - id: wiki-occam
    resource: https://en.wikipedia.org/wiki/Occam%27s_razor
    title: "Occam's razor (Wikipedia, pointer to Ockham's Sentences commentary and John Punch 1639)"
  - id: lawsofux-occam
    resource: https://lawsofux.com/occams-razor/
    title: "Laws of UX — Occam's Razor"
    author: human:jon-yablonski
  - id: uxdi-laws-2024
    resource: https://www.uxdesigninstitute.com/blog/laws-of-ux
    title: "Stevens (2024) What are the laws of UX? All 21 laws explained. UX Design Institute blog (secondary, cites no sources)"
    author: human:emily-stevens
---

> **Rule:** if two designs work equally well, ship the simpler one — and remove parts until removing more would hurt.

| | |
|---|---|
| **Category** | Decisions & effort |
| **Origin** | Attributed to William of Ockham (c. 1287–1347), English Franciscan philosopher[^wiki-occam] |
| **What Ockham wrote** | *"Numquam ponenda est pluralitas sine necessitate"* — plurality must never be posited without necessity (commentary on Peter Lombard's *Sentences*)[^wiki-occam] |
| **Myth to avoid** | *"Entia non sunt multiplicanda praeter necessitatem"* is **not** in Ockham's texts;[^sep-ockham] it is traced to John Punch's 1639 commentary on Duns Scotus.[^wiki-occam] |
| **Key numbers** | None — a reasoning principle, not a measured effect. |

# What it says

Among competing hypotheses that predict equally well, choose the one with the **fewest
assumptions**.[^lawsofux-occam] In design: among solutions that let users succeed equally well,
choose the one with the fewest elements, steps and concepts. The test is *equally well* — simplicity
breaks ties; it does not beat effectiveness.

It is sometimes compared to the **KISS principle**: both say to keep the solution simple.[^uxdi-laws-2024]

# Why it works

For Ockham it was a **cautionary method**, not a proof: don't posit more entities than you need,
unless reason, experience or authority gives a positive reason.[^sep-ockham] The design version
follows the same logic. Every element on screen costs attention, learning, testing and maintenance;
an element that adds no value only adds cost. So the burden of proof is on *adding*, not on removing.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** payment step | Separate screens for *Choose payment type* → *Confirm type* → *Insert card* | One screen: *"Tap, insert card, or insert cash"*; the kiosk detects which happened | Two fewer screens; customers under time pressure pay faster with the same success rate |
| **Kiosk** idle screen | Animated banner, weather, clock, ads, language flags and *Start* competing | *Touch to start* plus language choice | Nothing to decode before the first tap |
| **Mobile app** sign-up | 9 fields including fax, title and "how did you hear about us" | Email + password; the rest asked later only if needed | Same accounts created, fewer drop-offs |
| **Website** hero | Carousel of 5 rotating messages | One message and one action | One thing to read; no waiting for the right slide |
| **Settings screen** | Three toggles that together encode one choice | One three-option control | One concept instead of three interacting ones |

# Visual

```
❌ more parts, same outcome          ✅ fewest parts that still work
[Pay type?] → [Confirm] → [Insert]    [ Tap · Insert card · Insert cash ]
     3 screens, 2 extra decisions          1 screen, the device decides
```

# How to apply

- For each element, ask: *what fails if I remove it?* If nothing, remove it.[^lawsofux-occam]
- Stop when the next removal would hurt the task — that point is the target.[^lawsofux-occam]
- Compare designs on outcome first (task success, errors), then pick the simpler among equals.
- Prefer one general concept over several special cases.
- Re-run the check whenever features are added; complexity creeps in one "small" option at a time.

# Common mistakes

- **Simplicity over function.** Removing a needed control just pushes complexity onto the user — see [Tesler's Law](/laws/teslers-law.md).
- **Minimal look ≠ simple use.** Hiding labels behind icons reduces visual parts but adds guessing.
- **Treating it as proof.** The simpler design isn't automatically right; it wins only when the evidence ties.[^sep-ockham]
- **Quoting the "entities" line as Ockham's words.** It isn't his.[^sep-ockham]

# Related

- [Tesler's Law](/laws/teslers-law.md) — the limit: essential complexity can't be removed, only moved.
- [Hick's Law](/laws/hicks-law.md) — fewer options, faster decisions.
- [Aesthetic-Usability Effect](/laws/aesthetic-usability-effect.md) — a clean look can mask usability problems.
- [Cognitive Load](/laws/cognitive-load.md) — every extra element is something to process.
- [Law of Prägnanz](/laws/law-of-pragnanz.md) — people read the simplest possible form.

[^sep-ockham]: Stanford Encyclopedia of Philosophy, "William of Ockham" — section on Ockham's Razor.
[^wiki-occam]: Wikipedia, "Occam's razor" — cites Ockham, *Quaestiones et decisiones in quattuor libros Sententiarum*, i, dist. 27, qu. 2, K; and John Punch (1639).
[^lawsofux-occam]: Yablonski, Laws of UX, "Occam's Razor".
[^uxdi-laws-2024]: Stevens (2024), UX Design Institute blog. Secondary source with no citations; used for a practical tip only.
