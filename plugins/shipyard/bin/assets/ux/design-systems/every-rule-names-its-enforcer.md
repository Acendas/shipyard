---
type: Design System Rule
title: "Every Rule Names Its Enforcer"
description: "Design system practice: keep a registry in which each rule has an id and names the check that enforces it, and report how many rules are only reviewed by hand."
tags: [consistency, patterns, heuristics]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "every rule in the registry lists a check, a planned check or the word manual; ids are unique" }
platforms: [all]
---

> **Rule:** a rule with no check is a wish: give each rule an id, say what enforces it, and count the ones that only a person checks.

| | |
|---|---|
| **Category** | Design systems: enforcement |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **Registry** | a data file: rule id, the rule in one sentence, and "enforced by" |
| **Three states** | enforced now (a script or test), planned (a named check not yet built), manual (review only) |
| **Coverage report** | one command prints the count in each state and lists every rule with its state |
| **Honesty rule** | manual counts against coverage; a planned check is not an enforced one |
| **Key numbers** | none |

# What it says

Most design rules live in a document and depend on people remembering them. This rule turns the document into a list that can be counted.

Each rule gets a short id, so a review, a commit or a failing check can point at it. Each rule says what enforces it. That is the name of a script, a test or a build step. Where no check exists, the entry says **manual**, and the coverage report shows it.

The report is the point. It tells you which rules the build protects, which are promised, and which rest on a reviewer. It also makes the choice visible: write the check, or accept that the rule is advice.

This bundle's own `check` field does the same job for one page: it says how the rule is measured and whether a script can decide.

# Why it works

People follow rules that fail loudly. A rule that only appears in prose is applied on good days and skipped under deadline. Naming the enforcer forces the question "how would we know this was broken?" at the time the rule is written, when it is cheapest to answer.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** contrast rule | "Text must be readable" in a style guide | Rule id, the ratio from the standard, and the script that measures every text and background pair | A failing colour is caught before release |
| **Mobile app** touch targets | A minimum size stated in a wiki | Rule entry pointing at the layout test that measures targets | Small targets fail the build |
| **Dashboard** density rule | "Do not repeat information" with no check | Entry marked manual; it shows in the coverage count | The team knows this rule depends on review |
| **Desktop app** planned check | A rule described as "enforced" because someone intends to write a test | Entry marked planned, with the name of the future check | Nobody trusts protection that does not exist yet |
| **Shared public terminal** review | A reviewer writes "spacing looks off" | The review cites the rule id and the measured value | The author knows exactly what to fix |

# Visual

```
rule registry
┌────────┬──────────────────────────────┬──────────────────────┐
│ id     │ rule                         │ enforced by          │
├────────┼──────────────────────────────┼──────────────────────┤
│ COL-1  │ body text meets contrast     │ contrast script      │
│ LAY-3  │ equal left and right margin  │ layout check         │
│ DENS-2 │ say each thing once          │ manual               │
│ FX-4   │ no large flashes             │ planned: flash test  │
└────────┴──────────────────────────────┴──────────────────────┘
coverage:  enforced 2 | planned 1 | manual 1
```

# How to apply

- Give every rule a stable id with a short prefix for its area.
- Write the rule as one testable sentence.
- Name the script, test or build step that enforces it.
- Use "planned" for a check that is not built, and "manual" for review only.
- Print the coverage counts in the normal test run.
- Cite the id in reviews, commits and failure messages.
- When a manual rule is broken twice, write its check.

# Common mistakes

- **Counting planned checks as enforced.**
- **Rules too vague to test,** such as "feels balanced".
- **Ids that change** when the list is reordered.
- **A check with no rule entry,** so nobody knows why it exists.

# Slop tell

A long style guide with no ids and no checks. Any rule without a named enforcer needs a stated reason, and the reason is usually "manual".

# Related

- [Prove a Check Can Fail](/design-systems/prove-a-check-can-fail.md) — a check must also be shown to work.
- [Separate Change and Review Procedures](/design-systems/change-and-review-procedures.md) — how manual rules are reviewed.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — a rule set that is manual by nature.
- [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md) — checks read the token file.


