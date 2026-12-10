---
type: Design System Rule
title: "Docs Checked Against Code"
description: "Design system practice: every value the documentation copies from the code is compared by a script, known gaps between target and shipped design are listed, and estimates are labelled as estimates."
tags: [consistency, patterns, components]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "a script compares each constant the docs copy with the code and fails on a mismatch; known gaps are printed, not hidden" }
platforms: [all]
sources:
  - id: storybook-tests
    resource: https://storybook.js.org/docs/writing-tests
    title: "How to test UIs with Storybook (Storybook docs)"
    author: team:storybook
---

> **Rule:** documentation that copies a value from the code must be checked against the code, and it must say where it describes a target and where it describes what shipped.

| | |
|---|---|
| **Category** | Design systems: source of truth |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **Strict values** | values that must match: screen size, grid, colours, text limits. A mismatch fails the build |
| **Notes** | known gaps where the docs show a target the build has not reached. Printed; never a failure |
| **Truth order** | the code is what exists; the handbook is the direction |
| **Status labels** | estimates, such as untested timings, are marked as estimates until measured |
| **Visual baselines** | snapshots compared with stored known-good images[^storybook-tests] |
| **Key numbers** | none |

# What it says

A design handbook, a prototype or a screen map is a second copy of facts that live in the code. Copies drift.

Three devices keep them honest.

**A constants check.** List each value the docs repeat. A script reads it from both places and fails when they differ. The fix is always to update one side on purpose.

**Target versus shipped.** A handbook may describe where the design is going. That is useful, if it says so. Gaps are listed as notes that the check prints on every run. They do not fail the build, and they cannot be forgotten.

**Baseline images.** The build renders each screen and compares it with a stored image. Storybook describes the idea as taking snapshots and comparing them "to baselines", the last known good snapshots.[^storybook-tests] A deliberate change updates the baseline in the same commit.

Alongside these, label what has not been measured. A timing chosen at a desk is an estimate until it has been tried on the real device, and the docs should say so in plain words.

# Why it works

People trust documentation in proportion to how often it has been right. One stale value teaches the team to ignore the handbook and read the code. A check keeps the cheap copy trustworthy, and an explicit gap list keeps ambition from being read as fact.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** component docs | The docs page shows a button height the code changed last quarter | A script compares the documented value with the code | Docs and product agree |
| **Mobile app** prototype | A clickable prototype uses its own copy of the colours | Prototype colours checked against the token file | The prototype looks like the app |
| **Dashboard** screen map | A navigation diagram drawn once and never updated | The map is checked against the routes in the code | New screens cannot be left off |
| **Desktop app** redesign handbook | The handbook shows the planned layout as if it had shipped | A "differences" list, printed by the check | Readers know what exists today |
| **Shared public terminal** timings | "Message stays for 3 seconds" stated as tested fact | "Design estimate, not yet tried on the device" | Nobody builds on an unmeasured number |

# Visual

```
code ──────────────┐
                   ├── compare ──▶ strict value differs  ──▶ FAIL
docs / prototype ──┘             ▶ known gap             ──▶ printed as a note

render screens ──▶ compare with stored baseline ──▶ differs ──▶ FAIL
                                                    (update the baseline only on purpose)
```

# How to apply

- List every value the docs repeat from the code.
- Compare them in the normal test run.
- Say which is the truth when they differ. Usually the code.
- Keep a printed list of gaps between target and shipped.
- Store baseline images and compare on every run.
- Mark estimates as estimates, and say what would confirm them.
- Generate docs pages from the same data files where you can.

# Common mistakes

- **A handbook with no check.**
- **Failing the build on aspirational values,** so people delete the aspiration.
- **Hiding gaps** to make the docs look finished.
- **Unmeasured numbers stated as fact.**

# Slop tell

A polished style guide site that no build ever reads. Any documented value with no check behind it needs a stated reason.

# Related

- [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md) — generate, so there is less to compare.
- [Prove a Check Can Fail](/design-systems/prove-a-check-can-fail.md) — the comparison needs a failing case.
- [Separate Change and Review Procedures](/design-systems/change-and-review-procedures.md) — when baselines are updated.

[^storybook-tests]: Storybook docs, How to test UIs with Storybook.
