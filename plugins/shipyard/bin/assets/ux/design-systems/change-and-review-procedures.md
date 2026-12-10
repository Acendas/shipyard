---
type: Design System Rule
title: "Separate Change and Review Procedures"
description: "Design system practice: write one short procedure for changing a screen and a separate read-only one for reviewing it, with a pass or fail verdict per rule and a list of what a still image cannot judge."
tags: [consistency, patterns, heuristics]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "a review reports pass or fail per rule, cites the rule and the position, changes no files, and lists what it could not judge" }
platforms: [all]
---

> **Rule:** changing and reviewing are two jobs: the change procedure ends with evidence, and the review procedure never edits.

| | |
|---|---|
| **Category** | Design systems: process |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **Change procedure** | read the rules; name the template and budgets; change; look at the result; run the checks; update baselines and rules on purpose; report |
| **Review procedure** | read-only; per screen, pass or fail for each rule; cite the rule and where it breaks |
| **Scope of a review** | no redesign beyond the rule that failed |
| **Not judged** | every review ends with what could not be judged from a still image, such as timing and flashing |
| **Key numbers** | none |

# What it says

**The change procedure** is a short numbered list that anyone follows before touching a screen.

1. Read the rules.
2. Name the screen template and the text budgets the screen needs.
3. Make the change with token values only.
4. Render the screen and look at it.
5. Run the checks.
6. If the look changed on purpose, update the stored baseline images and review the difference in the same commit.
7. If the rule itself moved, update the rules.
8. Report what changed, what was verified, and what was not.

**The review procedure** is read-only. For each screen it gives a verdict per rule area: layout, text budgets, repetition, contrast, motion. Each fail cites the rule and the place on screen. It does not propose a redesign.

The last line of a review is the most useful one. It lists what the reviewer could not judge. A screenshot cannot show timing, flashing or how a transition feels, and a review that hides this claims more than it knows.

# Why it works

An author checking their own work sees what they meant. A reviewer who can edit drifts into redesign and the original question, "does this follow the rules?", is never answered. Fixed steps also make the work repeatable by someone new, or by a coding assistant.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** form change | Code changed, checks run, nobody opened the page | Step 4: the rendered page is looked at before the report | Overlaps that no test covers are seen |
| **Mobile app** review | "Looks good to me" | Pass or fail per rule; "text budget: fail, title clipped at the right edge" | The author gets a list to fix |
| **Dashboard** baseline images | Baselines regenerated as a habit to make tests pass | Baselines updated only for a deliberate change, with the image difference reviewed | Accidental visual changes are caught |
| **Desktop app** animation review from a screenshot | Review signs off on motion it never saw | "Not judged: timing, flashing" | Someone knows to check motion on the device |
| **Shared public terminal** reviewer with edit rights | Reviewer rewrites the layout while reviewing | Read-only review; changes go back through the change procedure | One accountable author per change |

# Visual

```
change                                   review (read-only)

rules → template + budgets → edit        screens → rules → verdict per rule
  → render and LOOK → checks                 PASS  layout
  → baselines (on purpose) → report          FAIL  text budget: title clipped, top right
                                             ----
                                             not judged from a still: timing, flashing
```

# How to apply

- Write both procedures down, and keep each short.
- Make "render it and look" a step, not an assumption.
- Store baseline images; update them only with a deliberate change.
- Give the reviewer no write access to the code under review.
- Report per rule, with the rule id and the position.
- End every review with what could not be judged.
- End every change report with what was not tried on a real device.

# Common mistakes

- **One procedure for both jobs.**
- **Reviews as prose opinion** with no rule cited.
- **Claiming motion was reviewed** from still images.
- **Updating baselines to silence a failure.**

# Slop tell

"LGTM" reviews and change reports that list only what was built. A review with no per-rule verdict needs a stated reason.

# Related

- [Every Rule Names Its Enforcer](/design-systems/every-rule-names-its-enforcer.md) — the ids a review cites.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — a rule set to review against.
- [Docs Checked Against Code](/design-systems/docs-checked-against-code.md) — baseline images and stated gaps.
- [Text Budgets per Slot](/copy/text-budgets-per-slot.md) — budgets named in step 2.


