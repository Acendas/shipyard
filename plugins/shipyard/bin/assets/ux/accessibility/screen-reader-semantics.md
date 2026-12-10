---
type: Accessibility Rule
title: "Screen Reader Semantics (Name, Role, Value)"
description: "Every control tells assistive technology its name, its role and its state; images have text alternatives; structure and status changes are exposed in code, not just in pixels."
tags: [accessibility, components, copy, forms]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: a11y-tree, deterministic: true, how: "every interactive node in the accessibility tree has a non-empty name and a role; images have a text alternative or are marked decorative" }
platforms: [all]
sources:
  - id: wcag22-412
    resource: https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html
    title: "Understanding Success Criterion 4.1.2: Name, Role, Value (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-111
    resource: https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html
    title: "Understanding Success Criterion 1.1.1: Non-text Content (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-131
    resource: https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html
    title: "Understanding Success Criterion 1.3.1: Info and Relationships (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-253
    resource: https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html
    title: "Understanding Success Criterion 2.5.3: Label in Name (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-413
    resource: https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html
    title: "Understanding Success Criterion 4.1.3: Status Messages (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-135
    resource: https://www.w3.org/WAI/WCAG22/Understanding/identify-input-purpose.html
    title: "Understanding Success Criterion 1.3.5: Identify Input Purpose (WCAG 2.2)"
    author: team:w3c-wai
  - id: android-semantics
    resource: https://developer.android.com/develop/ui/compose/accessibility/semantics
    title: "Semantics in Compose (Android Developers)"
    author: team:google-android
---

> **Rule:** if a sighted user can see what something is, what it is called and what state it is in, the code must say the same three things.

| | |
|---|---|
| **Category** | Accessibility: assistive technology |
| **Origin** | WCAG 2.2 SC 4.1.2, 1.1.1, 1.3.1, 2.5.3, 4.1.3 and 1.3.5 |
| **Name, Role, Value (A)** | for every component "the name and role can be programmatically determined"; states and values can be set and changes are announced[^wcag22-412] |
| **Non-text Content (A)** | non-text content "has a text alternative that serves the equivalent purpose"; pure decoration can be ignored by assistive technology[^wcag22-111] |
| **Info and Relationships (A)** | structure shown visually (headings, lists, table headers, labels) is in the code or in text[^wcag22-131] |
| **Label in Name (A)** | the accessible name "contains the text that is presented visually"[^wcag22-253] |
| **Status Messages (AA)** | status messages are exposed through role or properties so they are announced without moving focus[^wcag22-413] |
| **Identify Input Purpose (AA)** | the purpose of fields collecting information about the user can be determined in code[^wcag22-135] |
| **Key numbers** | none |

# What it says

A **screen reader** turns the screen into speech or braille. It does not look at pixels. It reads the **accessibility tree**: a list of items, each with a name ("Search"), a role ("button") and a state ("disabled").

Native controls fill this in for you. On Android, Material and Compose components "come with built-in semantics", but for custom low-level components "you have to manually provide" them.[^android-semantics] The same holds on the web and on other platforms.

Icons need a name that says what they do, not what they look like: a camera icon means "Take a photo".[^android-semantics] Voice-control users speak the visible label, so the name must contain it.[^wcag22-253]

# Why it works

Blind and low-vision people, and people who use voice control or switches, operate the product entirely through this layer. An unnamed button is announced as "button", or skipped. Structure matters as much as names: headings and labels let a listener jump around a page the way a sighted reader scans it.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Mobile app** icon button | Icon with no description; announced as "button" | Description "Take a photo"[^android-semantics] | The user knows what the button does |
| **Website** form | Placeholder text as the only label; errors shown in red only | Visible label tied to the field; the error is text linked to the field | Fields and errors are announced |
| **Website** search | Result count updates silently | "5 results" exposed as a status message[^wcag22-413] | The user hears that the search worked |
| **Dashboard** table | Grid built from plain boxes | Real table with header cells[^wcag22-131] | Each value is read with its column name |
| **Desktop app** custom toggle | Drawn switch with no role or state | Role "switch", state on or off, name from its label[^wcag22-412] | The user knows what it is and whether it is on |
| **Shared public terminal** speech mode | Speech reads "button, button, button" | Each control has a spoken name and state | The task can be done by listening |

# Visual

```
what the eye sees          what the code must expose

 ┌────────────┐            name:  "Take a photo"
 │    📷      │      →     role:  button
 └────────────┘            state: enabled

 ❌ announced: "button"     ✅ announced: "Take a photo, button"
```

# How to apply

- Use native components first.
- Give every icon-only control a name that states the action.
- Tie every field to a visible label. Do not use the placeholder as the label.
- Mark headings, lists and table headers as such in code.
- Mark purely decorative images so they are skipped.
- Expose toasts, result counts and inline errors as status messages.
- Make the accessible name start with or contain the visible label.
- Test by listening: turn on the platform screen reader and complete the task without looking.

# Common mistakes

- **Describing the picture, not the action.** "Magnifying glass" where "Search" is meant.
- **Adding roles on top of native elements.** It often overrides correct built-in behaviour.
- **A name that differs from the visible label.** Voice control then fails.
- **Hiding the focusable control and showing a styled copy** that has no semantics.
- **Announcing everything.** Decorative images and repeated icons add noise.

# Slop tell

Icon-only buttons with no name, placeholder-only fields and custom controls built from plain containers. Each needs a name, a role and a state before it ships.

# Related

- [Keyboard Access](/accessibility/keyboard-access.md) — the control must be reachable as well as named.
- [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md) — the "robust" principle.
- [Mental Model](/laws/mental-model.md) — names should match the words users already use.
- [Shared Public Terminal Accessibility](/accessibility/shared-terminal-accessibility.md) — speech output on machines.

[^wcag22-412]: W3C WAI, Understanding SC 4.1.2 Name, Role, Value, WCAG 2.2.
[^wcag22-111]: W3C WAI, Understanding SC 1.1.1 Non-text Content, WCAG 2.2.
[^wcag22-131]: W3C WAI, Understanding SC 1.3.1 Info and Relationships, WCAG 2.2.
[^wcag22-253]: W3C WAI, Understanding SC 2.5.3 Label in Name, WCAG 2.2.
[^wcag22-413]: W3C WAI, Understanding SC 4.1.3 Status Messages, WCAG 2.2.
[^wcag22-135]: W3C WAI, Understanding SC 1.3.5 Identify Input Purpose, WCAG 2.2.
[^android-semantics]: Android Developers, Semantics (Compose accessibility).
