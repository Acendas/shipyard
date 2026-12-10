---
type: Design System Rule
title: "Design System Playbook: Questions, Steps and Outputs"
description: "Start here to produce a design system deliverable: the questions to ask first, the phases in order, what to do and produce in each, the per-component loop, and what an agent must ask for instead of inventing."
tags: [components, consistency, patterns]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:48:18Z }
basis: convention
check: { method: manual, deterministic: false, how: "every intake question has a recorded answer or a recorded \"not decided\", and each phase has its output before the next starts" }
platforms: [all]
sources:
  - id: figma-ds102
    resource: https://www.figma.com/blog/design-systems-102-how-to-build-your-design-system/
    title: "How to Build a Design System: Design Systems 102 (Figma Blog)"
    author: team:figma
  - id: frost-ch4
    resource: https://atomicdesign.bradfrost.com/chapter-4/
    title: "Atomic Design, Chapter 4: The Atomic Workflow (Brad Frost)"
    author: person:brad-frost
  - id: frost-ch5
    resource: https://atomicdesign.bradfrost.com/chapter-5/
    title: "Atomic Design, Chapter 5: Maintaining Design Systems (Brad Frost)"
    author: person:brad-frost
  - id: nng-ds101
    resource: https://www.nngroup.com/articles/design-systems-101/
    title: "Design Systems 101 (Nielsen Norman Group)"
    author: team:nngroup
  - id: devto-kelly
    resource: https://dev.to/kellycodeschaos/ux-engineering-for-design-systems-274d
    title: "UX Engineering for Design Systems (Kelly Harrop, DEV Community)"
    author: person:kelly-harrop
  - id: govuk-criteria
    resource: https://design-system.service.gov.uk/community/contribution-criteria/
    title: "Contribution criteria (GOV.UK Design System)"
    author: team:govuk-design-system
  - id: carbon-lifecycle
    resource: https://carbondesignsystem.com/getting-started/contributing/product-development-lifecycle
    title: "Product Development Lifecycle (Carbon Design System)"
    author: team:ibm-carbon
  - id: carbon-contrib
    resource: https://carbondesignsystem.com/contributing/overview/
    title: "Contributing overview (Carbon Design System)"
    author: team:ibm-carbon
---

> **Rule:** ask before you build: get the goals, the existing interface, the starting choice, the platforms, the brand inputs and the owners; then work the phases in order and never invent an input that belongs to someone else.

| | |
|---|---|
| **Category** | Design systems: start here |
| **Origin** | This bundle's merge of Figma's build guide,[^figma-ds102] Brad Frost,[^frost-ch4][^frost-ch5] NN/g,[^nng-ds101] and the UX engineer duties.[^devto-kelly] The questions marked "own" are this bundle's. Not yet tried on a real job |
| **Ask 1: goals** | why a system, what problems it solves, how success will be known[^figma-ds102] |
| **Ask 2: what exists** | screens on every platform, with states; and the components already in code[^figma-ds102] |
| **Ask 3: starting choice** | adopt an existing system, adapt one, or create your own[^nng-ds101] |
| **Ask 4: platforms and stack** | which platforms, which front-end framework, which themes or modes (own) |
| **Ask 5: brand and research inputs** | brand colour, type and voice; user research: get them, do not write them (own) |
| **Ask 6: owners** | who approves changes, who keeps docs current, how changes ship, how teams hear, how patterns retire[^frost-ch5] |
| **Ask 7: the bar** | accessibility target, test thresholds, which status labels (own) |
| **Order** | 0 ask → 1 groundwork (inventory, decide) → 2 foundations → 3 components (loop) → 4 launch → 5 maintain |
| **Component loop** | spec → blueprint → build → accessibility → performance → test → demo and docs → review → status |
| **Always deliver** | an interactive section: every component live, with switchable variants, states and properties (own) |
| **Never invent** | goals, research, brand values, owners, thresholds. Ask; if no answer, record "not decided" |

# What it says

# 1. Questions to ask first

Ask these before any design or code. One question at a time, with a recommendation.

| Ask | # | Question | Why it matters | Source |
|---|---|---|---|---|
| 1 Goals | 1.1 | "Why do you want a design system?"[^figma-ds102] | Sets the scope | Figma |
| 1 Goals | 1.2 | "What specific problems will it solve?"[^figma-ds102] | Picks what to build first | Figma |
| 1 Goals | 1.3 | "How will you know if it's successfully solving those problems?"[^figma-ds102] | Sets the measure | Figma |
| 1 Goals | 1.4 | Is there stakeholder support and budget for upkeep? | "Design systems require ongoing investment, so it's important to secure stakeholder support early on."[^figma-ds102] | Figma |
| 2 What exists | 2.1 | Where is the existing interface: screens, design files, code? | The inventory needs all three[^figma-ds102] | Figma, Frost |
| 2 What exists | 2.2 | Which naming conventions does the code already use?[^figma-ds102] | Names must match between design and code | Figma |
| 3 Starting choice | 3.1 | Adopt, adapt or create?[^nng-ds101] | Decides how much is built from nothing | NN/g |
| 3 Starting choice | 3.2 | Is a full system warranted, or a small kit? | Systems "exist on a spectrum"[^figma-ds102] | Figma |
| 4 Platforms and stack | 4.1 | Which platforms, framework, and themes or modes? | Decides the code library and token format | own |
| 4 Platforms and stack | 4.2 | In which channels is it delivered: design assets, code, documentation?[^nng-ds101] | Sets the deliverable | NN/g |
| 4 Platforms and stack | 4.3 | Where will the interactive section live: a design-tool library, a coded playground, or both? | Every deliverable has one; this decides the tool | own |
| 5 Brand and research inputs | 5.1 | What brand colour, type and voice are already decided, and where are they written down? | Foundations come from these | own |
| 5 Brand and research inputs | 5.2 | What existing material can the principles draw on? Figma names "brand standards, voice and tone guides, or engineering best practices".[^figma-ds102] | Principles should come from what the team already holds | Figma |
| 5 Brand and research inputs | 5.3 | What user research exists, and who owns it? | GOV.UK asks for evidence before a component is added[^govuk-criteria] | own, after GOV.UK |
| 6 Owners | 6.1 | Who approves changes, and the other four governance questions?[^frost-ch5] | The system needs owners | Frost |
| 6 Owners | 6.2 | Which teams will use it first? | Early feedback. Carbon asks for early teams for each new component;[^carbon-lifecycle] using that for a whole system is this bundle's reading | own, after Carbon |
| 7 The bar | 7.1 | What is the accessibility target and the test bar? | Sets the definition of done | own |
| 7 The bar | 7.2 | Which status labels will components carry? | Tells teams how far to trust each one | own |

# 2. Phases: do, produce, done when

| Phase | Do | Produce | Done when |
|---|---|---|---|
| 0 Ask | The questions above | An answers record, with gaps marked "not decided" | Asks 1 to 4 are answered. Asks 5 to 7 are answered, or recorded as "not decided" with a named person to ask |
| 1 Groundwork | Inventory: screenshot each unique pattern and audit the code: "Don't forget to inventory your codebase as well."[^figma-ds102] Then decide: adopt, adapt or create; scope; first components | An inventory by category; a decision record | Each pattern is marked keep, drop or merge;[^frost-ch4] the choice and its reason are written down |
| 2 Foundations | Draft principles; define colour, type, spacing, elevation, icons as tokens | Principles; a token file; foundation docs | Foundations are agreed by design and engineering |
| 3 Components | Run the component loop for each one | Spec, code, tests, demo, docs, status; the interactive section | Each meets the definition of done and is live in the interactive section |
| 4 Launch | Pick first teams; announce; open a support channel. Carbon asks this for each new component;[^carbon-lifecycle] using it for the whole system is this bundle's reading | Release, release notes, onboarding guide | The first teams are using it |
| 5 Maintain | Version, review contributions, retire old patterns, measure adoption | Releases; a decision log | The five governance questions have written answers |

Figma's guide covers phases 0 to 3 as three steps: "Step 1: Lay the groundwork", "Step 2: Define your foundations" and a third step for building in its own tool.[^figma-ds102] It maps design elements to code early: "Start by mapping your design elements to existing code components wherever possible."[^figma-ds102] Launch and upkeep come from Frost and Carbon.[^frost-ch5][^carbon-lifecycle]

Phases 1 to 5 carry the same numbers as on [Building a Design System](/design-systems/building-a-design-system-phases.md). Phase 0 is added in front of them.

# 3. The component loop

| Step | Do | Output | Source |
|---|---|---|---|
| Spec | Agree anatomy, states, variants, configurations and defaults | A spec designers and engineers both accept | Harrop[^devto-kelly] |
| Blueprint | Decide relationships between components; "Determining if a variant is a separate component or defined through a prop"[^devto-kelly] | The component's inputs and what is exposed | Harrop |
| Build | Code it from tokens; name by purpose: "choose names that reflect their function, rather than how they look or how they're coded"[^figma-ds102] | The coded component | Figma |
| Accessibility | Keyboard use, accessible names, reduced motion, high contrast | Behaviour built into the component | Harrop[^devto-kelly] |
| Performance | Check size and load cost; Harrop lists bundle size and asynchronous loading | A component that is cheap to use | Harrop[^devto-kelly] |
| Test | Check it renders, and that the render matches the spec | Passing tests | Harrop[^devto-kelly] |
| Demo and docs | Add it to the interactive section with controls for every variant, state and property; usage, style, code and accessibility guidance[^carbon-contrib] | A documentation page | Carbon |
| Review | Share early; collect comments in one place | Resolved comments | Harrop[^devto-kelly] |
| Status | Label it honestly | Draft, preview or stable | [Component Definition of Done](/design-systems/component-definition-of-done.md) |

# 4. What an agent must not invent

This list is this bundle's own. Each item belongs to a person. Ask for it. If nobody answers, write "not decided" and carry on with the parts that do not depend on it.

| Input | Ask whom | If missing |
|---|---|---|
| Goals and success measure | Whoever asked for the system | Stop at phase 0 |
| User research | Research owner | Mark components "no research evidence"; do not call them stable |
| Brand colour, type, voice | Brand or design owner | Use clearly labelled placeholder tokens |
| Governance owners | Team lead | Leave the five answers blank and flag it |
| Thresholds and targets | Team lead | State the default you used and its source |
| Numbers | A source | Write "(unverified)" |

# 5. The finished deliverable

Check the result against [What a Design System Contains](/design-systems/what-a-design-system-contains.md): foundations, components, patterns, the three delivery channels, governance and support. The person doing this work is described in [The UX Engineer Role](/design-systems/ux-engineer-role.md).

# Why it works

Most of the work in a design system is deciding, and the decisions belong to other people. A builder who skips the questions fills the gaps with guesses, and the guesses become tokens and components that look finished. Asking first is cheaper than rebuilding. Working in order matters because each phase uses the one before it: components use foundations, and foundations use the inventory.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** build first, ask later | An agent generates a colour palette and forty components from one sentence | Goals, inventory and brand inputs are asked for first[^figma-ds102] | The system fits the product it is for |
| **Mobile app** unknown stack | Components are coded for a framework the team does not use | Platforms and framework are asked in Ask 4 | The library can be imported |
| **Dashboard** invented research | The docs claim users prefer a pattern; nobody tested it | The component is marked as having no research evidence[^govuk-criteria] | Readers know how far to trust it |
| **Desktop app** no owner | A complete library is handed over with nobody named to approve changes | The five governance questions are raised and the blanks flagged[^frost-ch5] | The gap is visible on day one |
| **Shared public terminal** skipped inventory | New components duplicate ones already in the code | The codebase is inventoried before anything is built[^figma-ds102] | Existing work is reused |

# Visual

```
 0 Ask ─▶ 1 Groundwork ─▶ 2 Foundations ─▶ 3 Components ─▶ 4 Launch ─▶ 5 Maintain
 answers   inventory,     principles,      │ per component     first       versions,
 record    keep/drop/     tokens           ▼                   teams,      owners,
           merge;                    spec → blueprint          notes       retirement
           adopt/adapt/              → build → accessibility
           create                    → performance → test
                                     → demo and docs
                                     → review → status
```

# How to apply

- Ask the intake questions and record every answer.
- Mark unanswered questions "not decided"; do not fill them in.
- Inventory screens and code before proposing anything.
- Write down the adopt, adapt or create decision.
- Agree foundations before the first component.
- Run the component loop one component at a time.
- Give every component a status.
- Hand over with the governance answers, filled or flagged.

# Common mistakes

- **Generating a full system from a one-line request.**
- **Skipping the code inventory,** so design and code drift from the start.
- **Presenting placeholder brand values as decisions.**
- **Stopping at components,** with no launch or owner.

# Slop tell

A complete-looking design system produced with no recorded questions, no inventory and no named owners. A skipped phase needs a stated reason.

# Related

- [The UX Engineer Role](/design-systems/ux-engineer-role.md) — who does this work and what they own.
- [Building a Design System: Phases and Checkpoints](/design-systems/building-a-design-system-phases.md) — the phases in more detail.
- [Component Definition of Done](/design-systems/component-definition-of-done.md) — the bar for one component.
- [What a Design System Contains](/design-systems/what-a-design-system-contains.md) — the deliverable to check against.
- [Claude Design and Artifacts](/tooling/claude-design-and-artifacts.md) — one tool for drawing and sharing.

[^figma-ds102]: Figma Blog, Design Systems 102: How to build your design system (read in a browser 2026-12-08).
[^frost-ch4]: Brad Frost, Atomic Design, Chapter 4: The Atomic Workflow.
[^frost-ch5]: Brad Frost, Atomic Design, Chapter 5: Maintaining Design Systems.
[^nng-ds101]: Nielsen Norman Group, Design Systems 101, by Therese Fessenden.
[^devto-kelly]: Kelly Harrop, UX Engineering for Design Systems, DEV Community, first published 2021. One practitioner's view.
[^govuk-criteria]: GOV.UK Design System, Contribution criteria.
[^carbon-lifecycle]: IBM Carbon Design System, Product Development Lifecycle.
[^carbon-contrib]: IBM Carbon Design System, Contributing overview.
