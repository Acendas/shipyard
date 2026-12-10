---
type: Accessibility Rule
title: "WCAG 2.2 Overview"
description: "WCAG 2.2 is the W3C standard for accessible content: four principles, 13 guidelines and testable success criteria at levels A, AA and AAA; AA is the usual working target."
tags: [accessibility, web, heuristics]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: rubric, deterministic: false, how: "each applicable Level A and AA success criterion is tested and recorded as pass or fail" }
platforms: [all]
sources:
  - id: wcag22-new
    resource: https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
    title: "What's New in WCAG 2.2"
    author: team:w3c-wai
  - id: wcag22-rec
    resource: https://www.w3.org/TR/WCAG22/
    title: "Web Content Accessibility Guidelines (WCAG) 2.2, W3C Recommendation"
    author: team:w3c
  - id: wcag-overview
    resource: https://www.w3.org/WAI/standards-guidelines/wcag/
    title: "WCAG 2 Overview (W3C WAI)"
    author: team:w3c-wai
---

> **Rule:** build and test against the WCAG 2.2 success criteria, Level A and AA, and record each one as pass or fail.

| | |
|---|---|
| **Category** | Accessibility: the standard |
| **Origin** | W3C. First published as a Recommendation on 5 October 2023[^wcag22-new]; the current version is dated 12 December 2024[^wcag22-rec] |
| **Principles** | 4: perceivable, operable, understandable, robust[^wcag22-rec] |
| **Guidelines** | 13[^wcag22-rec] |
| **Levels** | 3: A (lowest), AA, AAA (highest)[^wcag22-rec] |
| **New in 2.2** | 9 success criteria added; 4.1.1 Parsing is obsolete and removed[^wcag22-new] |
| **Growth by version** | 2.1 added 1 guideline and 17 success criteria; 2.2 added 9 success criteria. No total is stated in the sources read[^wcag-overview] |
| **Backward compatible** | "content that conforms to WCAG 2.2 also conforms to WCAG 2.1 and WCAG 2.0"[^wcag-overview] |

# What it says

WCAG (Web Content Accessibility Guidelines) is a list of testable statements called **success criteria**. Each one has a number, a name and a level. They sit under 13 guidelines, which sit under four principles.[^wcag22-rec]

| Principle | Plain meaning | Pages in this bundle |
|---|---|---|
| Perceivable | People can see or hear the content | [Colour Contrast](/accessibility/colour-contrast.md), [Text Resize](/accessibility/text-resize-and-scaling.md), [Content Reflow](/layout/content-reflow.md), [Text Spacing](/spacing/text-spacing-wcag.md) |
| Operable | People can work every control | [Keyboard Access](/accessibility/keyboard-access.md), [Touch Target Size](/spacing/touch-target-size.md), [Reduced Motion](/accessibility/reduced-motion.md), [Focus Indicator Shape](/shape/focus-indicator-shape.md) |
| Understandable | Content and behaviour are predictable | [New Success Criteria](/accessibility/wcag-2-2-new-criteria.md) (help, redundant entry, sign-in) |
| Robust | Assistive technology can read it | [Screen Reader Semantics](/accessibility/screen-reader-semantics.md) |

The levels stack: A is the lowest, AAA the highest.[^wcag22-rec] The criteria from 2.0 and 2.1 are "essentially the same in 2.2", with one removed, so work done for 2.1 carries over.[^wcag22-new]

WCAG is a standard, not a law. Which version a law points to differs by law: see [ADA and Section 508](/accessibility/ada-and-section-508.md).

# Why it works

A shared, numbered list turns "is this accessible?" into separate questions that can each be tested and fixed. It also gives designers, developers, testers and procurement one vocabulary. The criteria are written to be technology-neutral, which is why they are also applied to mobile apps and other software.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** release | "We ran an automatic scanner, zero errors, so it is accessible" | Scanner results plus a manual pass per criterion (keyboard, zoom, screen reader) | Problems a scanner cannot see are found before users find them |
| **Mobile app** brief | Brief says "make it accessible" | Brief says "WCAG 2.2 Level AA" and lists the criteria that apply | Everyone tests the same thing |
| **Desktop app** bug list | Accessibility bugs logged as "a11y issue" | Each bug names its criterion, such as 2.1.1 Keyboard | Bugs can be ranked, tracked and re-tested |
| **Shared public terminal** project | Team applies only WCAG and stops | WCAG for the screens, plus hardware rules for reach, speech and tactile input | Software and cabinet are both covered: see [Shared Public Terminal Accessibility](/accessibility/shared-terminal-accessibility.md) |

# Visual

```
WCAG 2.2
├─ 4 principles      perceivable · operable · understandable · robust
│  └─ 13 guidelines
│     └─ success criteria      each: number + name + level
│                                 │
│                                 ├─ A    lowest
│                                 ├─ AA   usual target
│                                 └─ AAA  highest
```

# How to apply

- State the target in the project brief: version and level.
- Use the Level A and AA criteria as the test checklist. Record a pass or fail for each.
- Test with a keyboard only, at 200% text size, at a 320 CSS px width and with a screen reader. Scanners do not cover these.
- Name the criterion in every accessibility bug.
- Start with the nine criteria added in 2.2 if the product already met 2.1: see [WCAG 2.2 New Success Criteria](/accessibility/wcag-2-2-new-criteria.md).

# Common mistakes

- **"An automated scan passed, so we conform."** Many criteria need a person to judge.
- **Treating AAA as the target for everything.** AAA criteria are stricter and not all content can meet them; pick them one by one.
- **Assuming a law requires 2.2.** Check which version the law names.
- **Still testing 4.1.1 Parsing.** It is removed in 2.2.[^wcag22-new]
- **Reading only the short criterion text.** The exceptions and definitions decide many real cases.

# Slop tell

"Accessible" or "WCAG compliant" claimed with no version, no level and no test record. Any conformance claim needs a stated version and level and a per-criterion result.

# Related

- [WCAG 2.2 New Success Criteria](/accessibility/wcag-2-2-new-criteria.md) — the nine criteria added in 2.2.
- [ADA and Section 508 (US)](/accessibility/ada-and-section-508.md) — which WCAG version US rules name.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — usability review; WCAG is the accessibility review.
- [Colour Contrast](/accessibility/colour-contrast.md) — the most-failed perceivable criteria.

[^wcag22-new]: W3C WAI, What's New in WCAG 2.2.
[^wcag22-rec]: W3C, Web Content Accessibility Guidelines (WCAG) 2.2, W3C Recommendation (version dated 12 December 2024).
[^wcag-overview]: W3C WAI, WCAG 2 Overview.
