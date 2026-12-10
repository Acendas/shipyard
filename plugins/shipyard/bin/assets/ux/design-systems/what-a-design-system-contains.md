---
type: Design System Rule
title: "What a Design System Contains"
description: "Design system deliverable: foundations and tokens, components and patterns, delivered as design assets, a code library and a documentation site, plus the governance and support that keep it alive."
tags: [consistency, components, patterns]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:48:18Z }
basis: convention
check: { method: manual, deterministic: false, how: "the system has foundations, components, all three delivery channels, and named owners for governance and support" }
platforms: [all]
sources:
  - id: nng-ds101
    resource: https://www.nngroup.com/articles/design-systems-101/
    title: "Design Systems 101 (Nielsen Norman Group)"
    author: team:nngroup
  - id: carbon-contrib
    resource: https://carbondesignsystem.com/contributing/overview/
    title: "Contributing overview (Carbon Design System)"
    author: team:ibm-carbon
  - id: dtcg-format
    resource: https://www.designtokens.org/TR/2025.10/format/
    title: "Design Tokens Format Module 2025.10 (Design Tokens Community Group)"
    author: team:design-tokens-community-group
  - id: figma-ds102
    resource: https://www.figma.com/blog/design-systems-102-how-to-build-your-design-system/
    title: "How to Build a Design System: Design Systems 102 (Figma Blog)"
    author: team:figma
---

> **Rule:** a design system is not a component library: it is foundations, components, three ways of delivering them, and the people and process that keep them current.

| | |
|---|---|
| **Category** | Design systems: the deliverable |
| **Origin** | Nielsen Norman Group, "Design Systems 101"[^nng-ds101]; IBM Carbon contribution guidance[^carbon-contrib] |
| **Definition** | "a living collection of assets and standards"[^nng-ds101] |
| **Foundations** | "Styles, tokens, usage guidelines, and standards"[^nng-ds101] |
| **Components and patterns** | "UI components and patterns built upon those foundations"[^nng-ds101] |
| **Three delivery channels** | design assets, a code library, a documentation site[^nng-ds101] |
| **Per component docs** | Carbon requires "usage, style, code, and accessibility guidance" for every component and pattern[^carbon-contrib] |
| **Governance** | the processes and roles that decide "who makes decisions about a design system and how it changes over time"[^nng-ds101] |
| **Support** | "Onboarding, office hours, release notes, and feedback loops"[^nng-ds101] |
| **Interactive section** | always included (this bundle's rule): every component live, with controls to switch its variants, states and properties, as a design-tool library does. Figma: "You can define which parts of a component others can change by tying them to specific design properties."[^figma-ds102] |
| **Key numbers** | none |

# What it says

People often say "design system" and mean a set of buttons. NN/g's description has more parts.[^nng-ds101]

| Part | What it holds |
|---|---|
| Foundations | Colour, type, spacing, tokens and the rules for using them |
| Components | Single UI elements: button, field, menu |
| Patterns | How elements combine into larger groupings and layouts |
| Design assets | The library designers draw with |
| Code library | The same components, built and importable |
| Documentation site | When and how to use each piece |
| Governance | Who approves a change and how it ships |
| Support | How teams learn it, ask questions and hear about releases |

A **token** is a named design value. The Design Tokens specification defines it as "information associated with a human readable name, at minimum a name/value pair".[^dtcg-format]

**The interactive section.** This bundle requires one in every deliverable; the sources expect it but do not all demand it. It is the place where a person can open any component, switch its variants and states, change its properties, and drag it into a screen, the way a component library works in a design tool. Figma describes the mechanism: "You can define which parts of a component others can change by tying them to specific design properties."[^figma-ds102] Static pictures of components do not count.

| It must let you | Example |
|---|---|
| See every component live | A button that reacts to hover, focus and press |
| Switch variants and states | Primary to secondary; default to disabled to error |
| Change properties | Label text, icon on or off, size |
| Switch theme or mode, if the system has them | Light to dark |
| Compose | Place components together to build a screen |

The same component exists three times: drawn, coded and documented. Most of the work in a design system is keeping those three the same.

NN/g also names the smallest team that can do this: an interaction designer, a visual designer and a developer, with researchers, content writers and accessibility specialists helping part-time.[^nng-ds101]

# Why it works

Each missing part fails in a known way. Components without foundations drift in colour and spacing. Code without documentation is used wrongly. A system without governance stops changing, or changes without warning. NN/g's caution is that poorly maintained systems "can become unwieldy collections of components and code".[^nng-ds101]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** "design system" that is a UI kit | A design-tool file of components and nothing else | The kit, the coded components and usage guidance, kept in step | Designers and developers build the same thing |
| **Mobile app** undocumented component | A date picker exists in code; nobody knows when to use it | Usage, style, code and accessibility guidance for it[^carbon-contrib] | Teams pick the right component the first time |
| **Dashboard** change with no owner | A colour is changed by whoever needs it | A named owner and a stated way to propose and release changes[^nng-ds101] | Changes arrive with notice |
| **Desktop app** silent release | A component changes; teams find out when layouts break | Release notes and a place to ask questions[^nng-ds101] | Teams can plan for updates |
| **Shared public terminal** one-off product | A full system built for a single small product | NN/g: best "when the company foresees years of future, replicable design work"[^nng-ds101] | Effort matches the need |

# Visual

```
            ┌──────────── governance + support ────────────┐
            │                                               │
foundations │  tokens · colour · type · spacing · rules     │
     ▼      │                                               │
components  │  button · field · menu …                      │
     ▼      │                                               │
patterns    │  forms · navigation · page layouts            │
            └───────┬──────────────┬──────────────┬─────────┘
                    ▼              ▼              ▼
              design assets   code library   documentation
```

# How to apply

- List what you have under each of the eight parts. Mark the empty ones.
- Start with foundations; components depend on them.
- Deliver every component in all three channels before calling it done.
- Build the interactive section and put every component in it.
- Write the four kinds of guidance for each component.
- Name who decides changes and how teams hear about them.
- Decide early whether to adopt, adapt or build: see [Building a Design System](/design-systems/building-a-design-system-phases.md).

# Common mistakes

- **Calling a UI kit a design system.**
- **Screenshots in place of live components.**
- **Design assets and code maintained by different people with no check between them.**
- **No support channel,** so teams fork the components.
- **Building a custom system for one small product.**

# Slop tell

A component gallery with no usage rules, no owner and no release notes, presented as a design system. A missing part needs a stated reason.

# Related

- [Design System Playbook: Questions, Steps and Outputs](/design-systems/design-system-playbook.md) — start here: the questions and the order of work.
- [Building a Design System: Phases and Checkpoints](/design-systems/building-a-design-system-phases.md) — the order of work.
- [Component Definition of Done](/design-systems/component-definition-of-done.md) — when one component is finished.
- [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md) — how foundations reach code.
- [Docs Checked Against Code](/design-systems/docs-checked-against-code.md) — keeping the three channels the same.

[^nng-ds101]: Nielsen Norman Group, Design Systems 101, by Therese Fessenden.
[^carbon-contrib]: IBM Carbon Design System, Contributing overview.
[^dtcg-format]: Design Tokens Community Group, Design Tokens Format Module 2025.10, Final Community Group Report, 28 October 2025.
[^figma-ds102]: Figma Blog, Design Systems 102: How to build your design system (read in a browser 2026-12-08).
