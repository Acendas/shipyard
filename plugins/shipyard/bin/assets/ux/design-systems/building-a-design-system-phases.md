---
type: Design System Rule
title: "Building a Design System: Phases and Checkpoints"
description: "Design system process: inventory what exists, set foundations, build components, launch, then govern and version; with the tasks, checkpoints and research milestones for each phase."
tags: [consistency, components, patterns, heuristics]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:48:18Z }
basis: convention
check: { method: manual, deterministic: false, how: "each phase has its checkpoint met before the next starts: inventory presented, foundations agreed, components at a stated status, launch announced, governance questions answered" }
platforms: [all]
sources:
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
  - id: carbon-lifecycle
    resource: https://carbondesignsystem.com/getting-started/contributing/product-development-lifecycle
    title: "Product Development Lifecycle (Carbon Design System)"
    author: team:ibm-carbon
  - id: sparkbox-maturity
    resource: https://sparkbox.com/foundry/design_system_maturity_model
    title: "Design Systems Maturity Model (Sparkbox)"
    author: team:sparkbox
  - id: semver
    resource: https://semver.org/
    title: "Semantic Versioning 2.0.0"
    author: team:semver
  - id: figma-ds102
    resource: https://www.figma.com/blog/design-systems-102-how-to-build-your-design-system/
    title: "How to Build a Design System: Design Systems 102 (Figma Blog)"
    author: team:figma
numbers:
  - { name: "screenshot exercise first pass, minutes", value: "30 and 90", source: frost-ch4 }
  - { name: "early stakeholder teams (Carbon, per new component)", value: "5–8", source: carbon-lifecycle }
---

> **Rule:** inventory first, foundations second, components third; then launch it like a product and govern it like one.

| | |
|---|---|
| **Category** | Design systems: process |
| **Origin** | Brad Frost, *Atomic Design*, chapters 4 and 5[^frost-ch4][^frost-ch5]; NN/g[^nng-ds101]; IBM Carbon lifecycle[^carbon-lifecycle]; Sparkbox maturity model[^sparkbox-maturity]. The five-phase order is this bundle's merge. Figma's guide gives three numbered steps (groundwork, foundations, building in its tool)[^figma-ds102] and stops before launch and upkeep |
| **Phase 1 checkpoint** | the interface inventory is presented to every discipline; it "establishes a scope of work"[^frost-ch4] |
| **Screenshot exercise** | the screenshot step alone: "between 30 and 90 minutes to be sufficient for a first pass"[^frost-ch4] |
| **Three starting choices** | adopt an existing system, adapt one, or create your own[^nng-ds101] |
| **Early adopters** | Carbon, for one new component: "Identify 5–8 stakeholder teams for early usage and feedback"[^carbon-lifecycle] |
| **Launch** | Carbon, for one new component: "a communication plan in place to raise awareness of the new work"[^carbon-lifecycle] |
| **Versioning** | MAJOR for incompatible changes, MINOR for compatible additions, PATCH for compatible fixes[^semver] |
| **Adoption measures** | usage, adherence, trust[^nng-ds101] |

# What it says

**Phase 1: Groundwork.** Run an **interface inventory**: "a comprehensive collection of the bits and pieces that make up your user interface".[^frost-ch4] Everyone screenshots "one instance of each unique UI pattern", by category: buttons, forms, navigation, colours and so on. The group then asks "Which patterns should stay, which should go, and which can be merged together?"[^frost-ch4] Figma adds: "Don't forget to inventory your codebase as well."[^figma-ds102] Decide here whether to adopt, adapt or build.[^nng-ds101]

**Phase 2: Foundations.** Agree the base elements before any component. Figma lists them as "accessibility, color, typography, iconography, illustration, and dimensions".[^figma-ds102] See [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md).

**Phase 3: Components.** Build each one to a stated definition of done, with a status that tells teams how far to trust it. See [Component Definition of Done](/design-systems/component-definition-of-done.md).

**Phase 4: Launch.** Treat it as a release: early teams, a communication plan, a place to ask questions. Carbon asks this of each new component;[^carbon-lifecycle] applying it to the launch of the whole system is this bundle's reading.

**Phase 5: Maintain.** Frost's sequence is "Make a thing", "Show that it's useful", "Make it official".[^frost-ch5] Official means answering five questions:[^frost-ch5]

| Governance question |
|---|
| "Who approves changes to the design system?" |
| "Who is responsible for keeping documentation up to date?" |
| "How are design system changes deployed to live applications?" |
| "How will people find out about changes?" |
| "How are old patterns retired?" |

Sparkbox names four stages a system passes through: "Building Version One", "Growing Adoption", "Surviving the Teenage Years" and "Evolving a Healthy Product".[^sparkbox-maturity]

# Why it works

The inventory comes first because it shows the real size of the problem and gets every discipline to see the same inconsistency at once. Foundations come before components because every component uses them. Governance comes last in time but decides survival: Frost quotes the warning that "The biggest existential threat to any system is neglect."[^frost-ch5]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** starting with components | A team builds a button library before looking at what exists | An inventory first: every button variant on one page[^frost-ch4] | The scope and the duplicates are visible to everyone |
| **Mobile app** custom build by default | A custom system started for a small team | The adopt, adapt or create choice made on purpose[^nng-ds101] | Effort goes where the product is actually different |
| **Dashboard** launch by link | The system is "launched" by posting a link once | Early teams chosen and a communication plan[^carbon-lifecycle] | Teams know it exists and how to start |
| **Desktop app** breaking change | A component's inputs change in a routine update | A MAJOR version for an incompatible change[^semver] | Teams can see the risk from the version number |
| **Shared public terminal** system with no owner | Nobody can say who approves a change | Frost's five questions answered in writing[^frost-ch5] | The system keeps changing in an orderly way |

# Visual

```
1 Groundwork ─▶ 2 Foundations ─▶ 3 Components ─▶ 4 Launch ─▶ 5 Maintain
  inventory       tokens           spec, code,     early       governance,
  adopt/adapt/    colour, type,    test, docs      teams,      versions,
  create          spacing                          comms       retirement

checkpoint:     checkpoint:      checkpoint:      checkpoint:  checkpoint:
inventory       foundations      status per       announced    five questions
presented       agreed           component                     answered
```

# How to apply

- Run the inventory with every discipline in the room.
- Record the adopt, adapt or create decision and why.
- Agree foundations before the first component.
- Give every component a status.
- Pick early teams before launch and plan how others will hear.
- Version releases and write release notes.
- Answer the five governance questions in writing.
- Measure adoption, not just the number of components.

# Common mistakes

- **Skipping the inventory.**
- **Treating launch as the end.**
- **No retirement path,** so old patterns live forever.
- **Counting components as progress** when no team uses them.

# Slop tell

A design system project plan that is a list of components to build. A plan with no inventory, launch or governance step needs a stated reason.

# Related

- [Design System Playbook: Questions, Steps and Outputs](/design-systems/design-system-playbook.md) — start here: the questions and the order of work.
- [What a Design System Contains](/design-systems/what-a-design-system-contains.md) — the parts being built.
- [Component Definition of Done](/design-systems/component-definition-of-done.md) — phase 3 in detail.
- [Short Rules File and a Separate Decision Log](/design-systems/short-rules-file-and-decision-log.md) — where decisions are kept.
- [Every Rule Names Its Enforcer](/design-systems/every-rule-names-its-enforcer.md) — making the rules stick.

[^frost-ch4]: Brad Frost, Atomic Design, Chapter 4: The Atomic Workflow.
[^frost-ch5]: Brad Frost, Atomic Design, Chapter 5: Maintaining Design Systems.
[^nng-ds101]: Nielsen Norman Group, Design Systems 101, by Therese Fessenden.
[^carbon-lifecycle]: IBM Carbon Design System, Product Development Lifecycle.
[^sparkbox-maturity]: Sparkbox, Design Systems Maturity Model, by Ben Callahan.
[^semver]: Semantic Versioning 2.0.0.
[^figma-ds102]: Figma Blog, Design Systems 102: How to build your design system (read in a browser 2026-12-08).
