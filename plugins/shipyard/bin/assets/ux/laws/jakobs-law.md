---
type: UX Law
title: Jakob's Law
description: Users spend most of their time on other products, so they expect yours to work the same way as the ones they already know.
tags: [expectations, consistency, behaviour, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:38:08Z }
sources:
  - id: nielsen-2000
    resource: https://www.nngroup.com/articles/end-of-web-design/
    title: "Nielsen (2000) Jakob's Law of the Internet User Experience (End of Web Design)"
    author: human:jakob-nielsen
  - id: nielsen-2023
    resource: https://www.uxtigers.com/post/jakobs-law
    title: "Nielsen (2023) Jakob's Law of the Internet User Experience — UX Tigers"
    author: human:jakob-nielsen
  - id: nng-mental-models
    resource: https://www.nngroup.com/articles/mental-models/
    title: "Nielsen Norman Group — Mental Models and User Experience Design"
    author: org:nielsen-norman-group
---

> **Rule:** copy the conventions users already know. Innovate on what you offer, not on where the
> buttons go.

| | |
|---|---|
| **Category** | Expectations |
| **Origin** | Jakob Nielsen, 2000[^nielsen-2000] |
| **Key numbers** | None measured. The law is a heuristic, not an experimental result. |

# What it says

"Users spend most of their time on *other* sites. This means that users prefer your site to work
the same way as all the other sites they already know."[^nielsen-2000] Nielsen later said it holds
anywhere users meet many designs, mobile apps included.[^nielsen-2023]

# Why it works

Nielsen gives three drivers: users spread their time across many services, so any one product
gets a small share; the common patterns across all of them become what users expect; and users
apply that combined mental model to every new product.[^nielsen-2023] A *mental model* is what the
user believes about how a system works, and it resists change even when it is
outdated.[^nng-mental-models] Matching it means zero learning; breaking it means errors.

For a kiosk this cuts two ways. Customers bring habits from phones, ATMs, self-checkouts and other
kiosks. Many use a kiosk rarely, so they never build product-specific habits — the borrowed ones are
all they have.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** card payment | Card reader asks to "swipe" while the screen shows a tap icon, and the PIN pad layout is 7-8-9 on top (calculator) | Tap/insert prompts and a phone-style PIN pad (1-2-3 on top), as on the customer's bank terminal | Customer enters PIN without looking twice; fewer wrong-PIN declines |
| **Kiosk** cancel / back | Cancel sits bottom-right where most screens put "Next" | Back/Cancel bottom-left, primary action bottom-right, consistent on every screen | Customer doesn't cancel a sale by reflex |
| **Mobile app** navigation | Custom gesture to open settings, no visible menu | Platform bottom bar or standard settings entry | First-time user finds settings without a tutorial |
| **Website** e-commerce | Cart icon top-left labelled "Bag of goods" | Cart icon top-right with an item count | Shopper finds the cart in the place every other store uses |
| **Form** date of birth | Free-text box with an unstated format | Standard day / month / year fields for the locale | No format errors on submit |

# Visual

```
 ❌ novel layout                    ✅ familiar layout
 ┌──────────────────────┐           ┌──────────────────────┐
 │ [Next]   Title  [≡]  │           │ [≡]  Title    [🛒 2] │
 │                      │           │                      │
 │ [Pay]       [Cancel] │           │ [Cancel]       [Pay] │
 └──────────────────────┘           └──────────────────────┘
```

# How to apply

- List the products your users use most (phones, banking apps, ATMs, self-checkouts) and match their patterns.
- Follow the host platform's guidelines (Material, Apple HIG) for controls and navigation.
- Keep placements identical across every screen of your own flow.
- When you must change a familiar design, change it gradually and let users keep the old way for a while.[^nng-mental-models]
- Break a convention only when the new way is clearly better, and test it with first-time users.[^nielsen-2023]

# Common mistakes

- **Treating it as "never innovate".** It is about interaction patterns, not content or service.
- **Copying one competitor's quirk.** Match the *common* pattern across many products, not one outlier.
- **Ignoring the customer's other devices.** On a kiosk, a phone-style PIN pad is the convention that counts.
- **Redesigning for novelty.** A fresh look that moves controls costs every returning user.

# Related

- [Mental Model](/laws/mental-model.md) — the belief Jakob's Law asks you to match.
- [Paradox of the Active User](/laws/paradox-of-the-active-user.md) — users won't read a manual to learn your new way.
- [Selective Attention](/laws/selective-attention.md) — users look where other products taught them to look.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — consistency and standards.
- [Tesler's Law](/laws/teslers-law.md) — familiar patterns move complexity off the user.

[^nielsen-2000]: Nielsen (2000), Nielsen Norman Group, 22 July 2000.
[^nielsen-2023]: Nielsen (2023), UX Tigers.
[^nng-mental-models]: Nielsen Norman Group, "Mental Models and User Experience Design".
