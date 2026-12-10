---
type: Accessibility Rule
title: "Keyboard Access (WCAG 2.1.1, 2.1.2)"
description: "Every function works from a keyboard, focus moves in a sensible order, is always visible, and never gets stuck."
tags: [accessibility, interaction, navigation, desktop]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "every function can be reached and operated using only Tab, Shift+Tab, arrows, Enter, Space and Escape; focus is visible throughout" }
platforms: [web, desktop, android, ios]
sources:
  - id: wcag22-211
    resource: https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html
    title: "Understanding Success Criterion 2.1.1: Keyboard (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-212
    resource: https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html
    title: "Understanding Success Criterion 2.1.2: No Keyboard Trap (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-243
    resource: https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html
    title: "Understanding Success Criterion 2.4.3: Focus Order (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-247
    resource: https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html
    title: "Understanding Success Criterion 2.4.7: Focus Visible (WCAG 2.2)"
    author: team:w3c-wai
---

> **Rule:** unplug the mouse: every function must still work, in a sensible order, with focus always visible and never trapped.

| | |
|---|---|
| **Category** | Accessibility: operating controls |
| **Origin** | WCAG 2.2 SC 2.1.1, 2.1.2, 2.4.3 and 2.4.7 |
| **Keyboard (A)** | all functionality is operable through a keyboard interface "without requiring specific timings for individual keystrokes"[^wcag22-211] |
| **Exception** | functions that depend on the path of the movement, such as freehand drawing[^wcag22-211] |
| **No keyboard trap (A)** | focus can always be moved away using only the keyboard; if that needs more than arrow or Tab keys, the user is told how[^wcag22-212] |
| **Focus order (A)** | components receive focus "in an order that preserves meaning and operability"[^wcag22-243] |
| **Focus visible (AA)** | there is a mode of operation where the keyboard focus indicator is visible[^wcag22-247] |
| **Key numbers** | none in these criteria. Focus ring size and contrast live in [Focus Indicator Shape](/shape/focus-indicator-shape.md) |

# What it says

A **keyboard interface** means any device that sends keystrokes: a physical keyboard, a switch, voice control, or a screen reader's commands. So this rule serves far more people than "keyboard users".

Four things must hold. Everything works by keys.[^wcag22-211] Focus can always leave a component.[^wcag22-212] Focus moves in an order that matches the meaning of the page.[^wcag22-243] The focused item is visibly marked.[^wcag22-247]

A dialog may hold focus inside itself while open, as long as the user knows how to leave it.[^wcag22-212]

# Why it works

People who cannot use a pointer rely on keystrokes for everything: people with tremor or paralysis, blind people, and people with a temporary injury. Power users also choose the keyboard because it is faster for repeated work, the expert path in the [Paradox of the Active User](/laws/paradox-of-the-active-user.md). One trap or one mouse-only control ends the task for all of them.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** menu | Sub-menu opens only on mouse hover | Opens on Enter or arrow keys; Escape closes it[^wcag22-211] | Keyboard users reach every page |
| **Website** dialog | Focus stays behind the dialog, or cannot leave an embedded widget | Focus moves into the dialog and can always leave it by keyboard[^wcag22-212]; Escape closes it and focus returns to the opener | No one gets stuck or lost |
| **Desktop app** form | Tab order jumps left column, footer, right column | Tab order follows reading order[^wcag22-243] | Fields are filled in the order they make sense |
| **Mobile app** with external keyboard | Custom buttons ignore Enter and Space | Custom controls respond to the same keys as standard ones | Tablet-with-keyboard users can finish the task |
| **Shared public terminal** with keypad | Some actions exist only on the touchscreen | Every function reachable from the tactile keys | Blind users can complete the whole task |

# Visual

```
Tab order

❌  [1 Name]      [4 City]           ✅  [1 Name]      [2 City]
    [2 Email]     [5 Zip]                [3 Email]     [4 Zip]
    [3 Footer link]                      [5 Submit]
    [6 Submit]

Dialog:  open → focus moves in → Tab cycles inside → Esc → focus back on opener
```

# How to apply

- Use native controls first. They come with keyboard behaviour.
- For custom controls, add the standard keys: Enter and Space to activate, arrows to move within a group, Escape to close.
- Keep the focus order the same as the visual reading order.
- Never remove the focus outline without replacing it.
- When a dialog opens, move focus in. When it closes, return focus to the control that opened it.
- Test every flow with the pointer put away.

# Common mistakes

- **Hover-only menus and tooltips.** Nothing happens on focus.
- **Removing the outline for looks.** Focus becomes invisible.
- **Click handlers on plain containers** that cannot take focus.
- **Positive tab-index values** to "fix" order. They usually make it worse; fix the document order.
- **Timed key sequences.** The criterion forbids needing specific timings.[^wcag22-211]

# Slop tell

Custom-drawn dropdowns, toggles and cards built from plain containers that respond only to a click, with the focus outline switched off. Any control that is not a native element needs a stated reason and a keyboard test.

# Related

- [Focus Indicator Shape](/shape/focus-indicator-shape.md) — how the focus ring should look.
- [WCAG 2.2 New Success Criteria](/accessibility/wcag-2-2-new-criteria.md) — focus must not be hidden under sticky content.
- [Screen Reader Semantics](/accessibility/screen-reader-semantics.md) — focus is useless if the control has no name.
- [Input Mode Adaptation](/layout/input-mode-adaptation.md) — keyboards on tablets and other form factors.
- [Paradox of the Active User](/laws/paradox-of-the-active-user.md) — keyboard paths also serve experts.

[^wcag22-211]: W3C WAI, Understanding SC 2.1.1 Keyboard, WCAG 2.2.
[^wcag22-212]: W3C WAI, Understanding SC 2.1.2 No Keyboard Trap, WCAG 2.2.
[^wcag22-243]: W3C WAI, Understanding SC 2.4.3 Focus Order, WCAG 2.2.
[^wcag22-247]: W3C WAI, Understanding SC 2.4.7 Focus Visible, WCAG 2.2.
