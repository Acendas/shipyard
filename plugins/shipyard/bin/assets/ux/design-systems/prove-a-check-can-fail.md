---
type: Design System Rule
title: "Prove a Check Can Fail"
description: "Design system practice: every automated design check ships with a self-test that feeds it a known-bad input and expects a failure, so a check that passes means something."
tags: [consistency, patterns, heuristics]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "each design check has at least one known-bad case that it is shown to reject, run in the normal test run" }
platforms: [all]
---

> **Rule:** a check that has never failed proves nothing: keep a known-bad input beside every check and run it every time.

| | |
|---|---|
| **Category** | Design systems: enforcement |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **Self-test** | a list of small cases, each with the answer the check should give: pass or fail |
| **Guard test** | a copy of real data with one deliberate fault; the check must reject it |
| **Real data** | never edited by the test; the fault goes into a copy |
| **When it runs** | in the same command as the check itself |
| **Key numbers** | none |

# What it says

Checks rot quietly. A pattern stops matching after a rename. A threshold is loosened. An exception grows until it swallows the rule. The check still prints "pass", because it now looks at nothing.

Two cheap defences.

A **self-test** is a table of tiny inputs with the expected verdict. Some must pass and some must fail. It runs before the real check.

A **guard test** takes the real input, makes a copy, breaks one thing in the copy, and expects the check to fail on it. It proves the check still sees the real data.

Both matter most when you add an exception. If a rule gets a carve-out, add a case showing the carve-out applies only where intended, and one showing the rule still fails elsewhere.

# Why it works

A passing check is evidence only if the check could have failed. Without a known-bad case you cannot tell "the design is correct" from "the check is broken".

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** contrast script | Passes on every run; nobody has seen it fail | Self-test includes a grey-on-grey pair that must fail | A broken colour parser is caught at once |
| **Mobile app** margin check | An exception for full-bleed images quietly exempts every screen | Cases show the exception applies to full-bleed zones only, and an uneven form still fails | The exception stays narrow |
| **Dashboard** palette limit | A file rename means the check reads an empty list | Guard test expects a real, non-empty input | Silence is treated as failure |
| **Desktop app** snapshot comparison | Baselines are regenerated on every run, so nothing can differ | A deliberately changed image must be reported | Visual changes are noticed |
| **Shared public terminal** flash-rate test | Threshold raised until the test passes | A known-bad animation stays in the test set and must fail | The limit cannot be moved without notice |

# Visual

```
check(real input)          ──▶ pass      meaningful only if ↓

check(good case)           ──▶ pass  ✔
check(bad case)            ──▶ FAIL  ✔   self-test
check(real copy + 1 fault) ──▶ FAIL  ✔   guard test

any of these wrong  ──▶  the check itself is broken
```

# How to apply

- Write at least one failing case for every check, on the day you write the check.
- Keep the cases in the check's own file or beside it.
- Run the self-test in the same command as the check.
- For checks on real assets, break a copy; never the original.
- When you add an exception, add a case on each side of it.
- Make the check fail on empty or missing input.
- Treat "the check could not run" as a failure, not a pass.

# Common mistakes

- **Only testing the happy path.**
- **Fixing a failing check by loosening it** with no new case.
- **A guard test that edits real files** and leaves them changed.
- **Self-tests that are run by hand,** and so are not run.

# Slop tell

A wall of green checks nobody has ever seen go red. Any design check without a failing example needs a stated reason.

# Related

- [Every Rule Names Its Enforcer](/design-systems/every-rule-names-its-enforcer.md) — which rules have checks at all.
- [Docs Checked Against Code](/design-systems/docs-checked-against-code.md) — checks that compare two copies.
- [Computed Colour](/colour/computed-colour.md) — colour checks that need known-bad pairs.


