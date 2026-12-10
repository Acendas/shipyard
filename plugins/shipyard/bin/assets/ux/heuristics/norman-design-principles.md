---
type: Usability Heuristic Set
title: Norman's Design Principles
description: Don Norman's principles from The Design of Everyday Things (revised 2013) — discoverability, feedback, conceptual model, affordances, signifiers, mapping and constraints.
tags: [heuristics, perception, expectations, behaviour, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:35:39Z }
sources:
  - id: norman-doet-2013
    resource: https://jnd.org/books/the-design-of-everyday-things-revised-and-expanded-edition/
    title: "The Design of Everyday Things, Revised and Expanded Edition (Basic Books, 2013)"
    author: human:don-norman
  - id: norman-1999-affordance
    resource: https://doi.org/10.1145/301153.301168
    title: "Norman (1999) Affordance, conventions, and design. interactions 6(3), 38–43"
    author: human:don-norman
  - id: norman-2008-signifiers
    resource: https://doi.org/10.1145/1409040.1409044
    title: "Norman (2008) Signifiers, not affordances. interactions 15(6), 18–19"
    author: human:don-norman
---

> **Rule:** People should be able to see what they can do, how to do it, and what happened — through affordances, signifiers, mapping, constraints, feedback and a clear conceptual model.

| | |
|---|---|
| **Category** | Heuristics (design principles) |
| **Origin** | Don Norman, *The Psychology of Everyday Things* (1988), revised and expanded as *The Design of Everyday Things* 25 years later, in 2013[^norman-doet-2013] |
| **Key numbers** | Seven fundamental principles in the 2013 edition[^norman-doet-2013]; "signifiers" is the one scientific addition in 2013[^norman-doet-2013]. Four constraint types: physical, cultural, semantic, logical[^norman-doet-2013]. |

**Discoverability** means a person can work out what actions are possible and the device's current
state. The principles below are the tools for achieving it[^norman-doet-2013]. Norman frames failures as
two gaps: the **gulf of execution** (how do I do it?) and the **gulf of evaluation** (did it work?)[^norman-doet-2013].

# 1. Affordances

An affordance is a relationship between an object and a person: what actions are possible. Norman
split *real* from *perceived* affordances; on screens, what matters is the perceived
one[^norman-1999-affordance].

- **Kiosk:** a physical bill slot affords inserting a note; a coin cup affords taking change.
- **Mobile/web:** a raised, shadowed card affords tapping; flat body text does not.

# 2. Signifiers

A signifier is any perceivable cue that tells people *where* and *how* to act. Norman later argued
designers mostly design signifiers, not affordances[^norman-2008-signifiers].

- **Kiosk:** a lit green ring and arrow around the card reader, plus "Tap card here", signal where to tap. Without it, customers tap the screen.
- **Mobile/web:** a chevron ">" on a list row signals it opens a detail page.

# 3. Mapping

The relationship between controls and their results should be obvious, helped by spatial layout and
timing[^norman-doet-2013].

- **Kiosk:** on-screen "Insert cash ↓" sits directly above the physical bill slot; the "Collect receipt" arrow points at the real tray.
- **Mobile/web:** a volume slider moves left = quieter, right = louder; a stove-style grid of 4 toggles matches 4 burners.

# 4. Constraints

Limit the possible actions so the wrong one is hard or impossible. Four kinds: physical, cultural,
semantic, logical[^norman-doet-2013]. Norman notes that conventions are cultural constraints
that are learned[^norman-1999-affordance].

- **Kiosk:** a card reader slot only fits a card one way up (physical); "Pay" stays disabled until an item is chosen (logical).
- **Mobile/web:** a USB-C port that fits either way removes the constraint problem; a red button means "stop" (cultural).

# 5. Feedback

Communicate the result of every action, immediately and clearly; too much or vague feedback is as bad
as none[^norman-doet-2013].

- **Kiosk:** bill inserted → beep, total updates "Paid $5.00 of $5.50" within a fraction of a second. An ADA user hears "Five dollars received, fifty cents to go."
- **Mobile/web:** a "Save" button turns into "Saved ✓" instead of silently doing nothing.

# 6. Conceptual model

The design should let people build a simple, correct explanation of how the system works, which gives
understanding and a feeling of control[^norman-doet-2013]. See [Mental Model](/laws/mental-model.md).

- **Kiosk:** the flow reads like a shop counter — choose → pay → collect — with a cart that holds items until payment.
- **Mobile/web:** a cloud folder shows a sync icon per file, so users understand "local copy vs server copy".

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** – customer must pay by card | Reader hidden under a flat panel, no cue (no signifier) | Lit, framed reader with "Tap card here" and arrow from the screen (signifier + mapping) | Customer taps the right spot first time, no screen-tapping |
| **Mobile app** – swipe-to-delete row | No visible hint that the row swipes (no signifier) | Partial reveal of a red "Delete" on first use | Users discover the gesture |
| **Website** – form submit button | Flat grey text "Submit" looks disabled (wrong perceived affordance) | Filled, high-contrast button; greys out only while truly disabled | Users know they can press it |
| **Building** – door with a pull handle you must push | Handle signals "pull" (signifier contradicts action) | Flat push plate on the push side | No one pulls a push door |

# Visual

```
❌ Poor mapping                      ✅ Good mapping
+--------------------+              +--------------------+
| Insert cash        |              |                    |
|   (text top-left)  |              |   Insert cash      |
|                    |              |        ↓           |
+--------------------+              +--------------------+
   [card]   [bills]                         [bills]
 user looks left                     cue sits right above the slot
```

# How to apply

- For every action, name its signifier. If you cannot, add one.
- Place on-screen cues next to (or pointing at) the hardware they refer to.
- Use logical constraints (disable invalid choices) before error messages.
- Give feedback for every input within a fraction of a second, both visual and, for ADA, audio.
- Check the gulfs: can a first-time customer tell what to do, and tell that it worked?

# Common mistakes

- Saying "affordance" when you mean "signifier". The button's visual cue is a signifier[^norman-2008-signifiers].
- Assuming conventions are universal. They are learned and cultural[^norman-1999-affordance].
- Over-constraining: blocking legitimate actions with no explanation.
- Feedback noise: beeping on every touch until customers ignore it.

# Related

- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — visibility of status and error prevention echo feedback and constraints.
- [Shneiderman's 8 Golden Rules](/heuristics/shneiderman-8-golden-rules.md) — informative feedback and error prevention.
- [Mental Model](/laws/mental-model.md) — the user side of the conceptual model.
- [Jakob's Law](/laws/jakobs-law.md) — learned conventions as cultural constraints.
- [Law of Figure–Ground](/laws/law-of-figure-ground.md) — signifiers must stand out from the background.

[^norman-doet-2013]: Norman, *The Design of Everyday Things*, revised and expanded ed. (Basic Books, 2013), via jnd.org. jnd.org confirms the edition only; the principle lists are checked against secondary summaries, not the book text.
[^norman-1999-affordance]: Norman (1999), "Affordance, conventions, and design", ACM interactions 6(3).
[^norman-2008-signifiers]: Norman (2008), "Signifiers, not affordances", ACM interactions 15(6).
