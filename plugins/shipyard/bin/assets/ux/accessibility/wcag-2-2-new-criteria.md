---
type: Accessibility Rule
title: "WCAG 2.2 New Success Criteria"
description: "The nine success criteria WCAG 2.2 added: focus not hidden, focus appearance, a non-drag alternative, 24 px targets, consistent help, no redundant entry and sign-in without memory tests."
tags: [accessibility, web, interaction, forms]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "each of the six new Level A and AA criteria is tested on every flow" }
platforms: [all]
sources:
  - id: wcag22-new
    resource: https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/
    title: "What's New in WCAG 2.2"
    author: team:w3c-wai
  - id: wcag22-2411
    resource: https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html
    title: "Understanding Success Criterion 2.4.11: Focus Not Obscured (Minimum) (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-257
    resource: https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html
    title: "Understanding Success Criterion 2.5.7: Dragging Movements (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-326
    resource: https://www.w3.org/WAI/WCAG22/Understanding/consistent-help.html
    title: "Understanding Success Criterion 3.2.6: Consistent Help (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-337
    resource: https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html
    title: "Understanding Success Criterion 3.3.7: Redundant Entry (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-338
    resource: https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html
    title: "Understanding Success Criterion 3.3.8: Accessible Authentication (Minimum) (WCAG 2.2)"
    author: team:w3c-wai
---

> **Rule:** if you already met WCAG 2.1 AA, six new Level A and AA criteria stand between you and 2.2 AA: test those first.

| | |
|---|---|
| **Category** | Accessibility: the standard |
| **Origin** | WCAG 2.2 added 9 success criteria and removed 4.1.1 Parsing[^wcag22-new] |
| **2.4.11 Focus Not Obscured (Minimum), AA** | the focused component is "not entirely hidden due to author-created content"[^wcag22-2411] |
| **2.5.7 Dragging Movements, AA** | anything done by dragging can be done "by a single pointer without dragging", unless dragging is essential[^wcag22-257] |
| **2.5.8 Target Size (Minimum), AA** | targets at least **24 by 24 CSS pixels**, with five exceptions[^wcag22-new] |
| **3.2.6 Consistent Help, A** | help mechanisms repeated across pages appear "in the same order relative to other page content"[^wcag22-326] |
| **3.3.7 Redundant Entry, A** | information already entered in the same process is "auto-populated, or available for the user to select"[^wcag22-337] |
| **3.3.8 Accessible Authentication (Minimum), AA** | no cognitive function test in a sign-in step unless an alternative or help mechanism exists[^wcag22-338] |
| **AAA additions** | 2.4.12 Focus Not Obscured (Enhanced); 2.4.13 Focus Appearance (**2 CSS pixel** perimeter, **3:1**); 3.3.9 Accessible Authentication (Enhanced)[^wcag22-new] |

# What it says

A **cognitive function test** is a step that makes people remember, transcribe or solve something, such as recalling a password or retyping a code.

**Focus not obscured.** When a control gets keyboard focus, sticky headers, cookie bars and chat bubbles must not cover it completely.[^wcag22-2411]

**Dragging.** Sliders, sortable lists and map panning need a path that is a plain tap or click, such as arrow buttons. The exceptions are essential dragging and behaviour the browser provides unchanged.[^wcag22-257]

**Target size.** See [Touch Target Size](/spacing/touch-target-size.md) and [Touch Target Spacing](/spacing/touch-target-spacing.md), which own these numbers.

**Consistent help.** If contact details, a contact form, a self-help link or a chatbot appear on several pages, they stay in the same relative place. The criterion does not require you to offer help.[^wcag22-326]

**Redundant entry.** Do not ask twice for the same thing in one process. Exceptions: when re-entry is essential, when security needs it, or when the earlier value is no longer valid.[^wcag22-337]

**Accessible authentication.** A sign-in step may use a cognitive test only if there is another method, a mechanism that helps, or the test is recognising objects or the user's own content.[^wcag22-338] In practice the helping mechanism is usually letting paste and password managers work.

# Why it works

The 2.2 additions target people with low vision, limited hand movement and cognitive or memory limits. A hidden focus ring strands a keyboard user. A drag needs fine, sustained motor control. Re-typing and memorising load [working memory](/laws/working-memory.md), which is exactly what some users have least of.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** with sticky header | Tabbing backwards puts focus under the header, fully hidden | Page scrolls so the focused link is at least partly visible[^wcag22-2411] | Keyboard users always know where they are |
| **Mobile app** list | Reorder only by long-press and drag | Drag still works, plus "Move up" and "Move down" actions[^wcag22-257] | People with tremor or a switch device can reorder |
| **Website** checkout | Billing address typed again after shipping address | "Same as shipping" option, or the fields pre-filled[^wcag22-337] | Less typing and fewer mismatches |
| **Desktop app** sign-in | Password field blocks paste; a puzzle must be solved | A sign-in method with no memory test is offered[^wcag22-338]; paste and password managers work | People who cannot memorise or transcribe can still sign in |
| **Shared public terminal** help | "Help" sits top-right on one screen and bottom-left on the next | Help stays in one corner on every screen[^wcag22-326] | People find help without searching each screen |

# Visual

```
2.4.11 focus not obscured          2.5.7 dragging alternative

❌ ┌─ sticky header ─────┐          ❌  ≡ Item A   (drag only)
   │ [focused link here] │ hidden
   └─────────────────────┘          ✅  ≡ Item A   [▲] [▼]
✅ ┌─ sticky header ─────┐
   └─────────────────────┘
     [focused link]  visible
```

# How to apply

- Tab through every page forwards and backwards with sticky bars showing. No focused control may be fully covered.
- List every drag interaction. Give each a single-pointer alternative.
- Check target size against [Touch Target Size](/spacing/touch-target-size.md).
- Put help in one fixed place in the layout.
- In multi-step flows, carry earlier answers forward or offer them to select.
- Allow paste and password managers in every sign-in field. Offer a method with no memory or transcription step.

# Common mistakes

- **Reading 2.4.11 as "fully visible".** AA only forbids *entirely* hidden; fully visible is the AAA version.[^wcag22-new]
- **Thinking 3.2.6 forces you to add help.** It only fixes the position of help you already offer.[^wcag22-326]
- **Blocking paste "for security".** It removes the mechanism that makes a password field pass.
- **Counting keyboard support as the dragging alternative.** The criterion asks for a single-pointer path.[^wcag22-257]

# Slop tell

Drag-only reordering, sticky bars stacked over content and sign-in fields that block paste, added because they are common patterns. Each needs a stated reason and a tested alternative.

# Related

- [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md) — the structure these criteria sit in.
- [Touch Target Size](/spacing/touch-target-size.md) — owns the 2.5.8 numbers.
- [Focus Indicator Shape](/shape/focus-indicator-shape.md) — owns the 2.4.13 focus appearance numbers.
- [Working Memory](/laws/working-memory.md) — why redundant entry and memory tests hurt.
- [Keyboard Access](/accessibility/keyboard-access.md) — focus must be reachable before it can be visible.

[^wcag22-new]: W3C WAI, What's New in WCAG 2.2.
[^wcag22-2411]: W3C WAI, Understanding SC 2.4.11 Focus Not Obscured (Minimum), WCAG 2.2.
[^wcag22-257]: W3C WAI, Understanding SC 2.5.7 Dragging Movements, WCAG 2.2.
[^wcag22-326]: W3C WAI, Understanding SC 3.2.6 Consistent Help, WCAG 2.2.
[^wcag22-337]: W3C WAI, Understanding SC 3.3.7 Redundant Entry, WCAG 2.2.
[^wcag22-338]: W3C WAI, Understanding SC 3.3.8 Accessible Authentication (Minimum), WCAG 2.2.
