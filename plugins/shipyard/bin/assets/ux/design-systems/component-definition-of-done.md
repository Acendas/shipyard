---
type: Design System Rule
title: "Component Definition of Done"
description: "Design system checklist: what a component needs before it is called stable (design spec, code, tests, design kit, docs), the status labels on the way, and the research evidence required."
tags: [components, consistency, accessibility, patterns]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:48:18Z }
basis: convention
check: { method: manual, deterministic: false, how: "a component marked stable has a design spec, code, tests, a published design-kit component and documentation, and evidence of user research" }
platforms: [all]
sources:
  - id: carbon-checklist
    resource: https://carbondesignsystem.com/getting-started/contributing/component-checklist
    title: "Component checklist (Carbon Design System)"
    author: team:ibm-carbon
  - id: carbon-lifecycle
    resource: https://carbondesignsystem.com/getting-started/contributing/product-development-lifecycle
    title: "Product Development Lifecycle (Carbon Design System)"
    author: team:ibm-carbon
  - id: govuk-criteria
    resource: https://design-system.service.gov.uk/community/contribution-criteria/
    title: "Contribution criteria (GOV.UK Design System)"
    author: team:govuk-design-system
numbers:
  - { name: "Carbon text contrast", value: "4.5:1", source: carbon-checklist }
  - { name: "Carbon non-text contrast", value: "3:1", source: carbon-checklist }
  - { name: "Carbon unit test coverage", value: "80%", source: carbon-checklist }
  - { name: "Carbon smallest width", value: "320px", source: carbon-checklist }
---

> **Rule:** a component is done when it is complete in design, code, tests, kit and docs, and its status says honestly how far along it is.

| | |
|---|---|
| **Category** | Design systems: components |
| **Origin** | IBM Carbon component checklist and lifecycle[^carbon-checklist][^carbon-lifecycle]; GOV.UK Design System contribution criteria[^govuk-criteria]. These are those systems' own requirements, not a standard |
| **Draft** | "Partially complete, ready for validation."[^carbon-checklist] |
| **Preview candidate** | "Partially complete, with measurable results, stakeholders, and clear business value."[^carbon-checklist] |
| **Preview** | "Mostly complete, changes possible based on feedback, available to use in production."[^carbon-checklist] |
| **Stable** | "Complete across code, kit, docs, design, and ready for production use."[^carbon-checklist] |
| **Carbon: contrast in the spec** | text **4.5:1**, interactive non-text elements **3:1**[^carbon-checklist] |
| **Carbon: unit tests** | coverage should "meet and exceed 80%"[^carbon-checklist] |
| **Carbon: smallest width** | works down to about **320px** wide[^carbon-checklist] |
| **Carbon: screen readers** | tested manually in JAWS, VoiceOver, and NVDA[^carbon-checklist] |

# What it says

A **definition of done** is the list a component must satisfy before anyone calls it finished. Carbon's has five groups.[^carbon-checklist]

| Group | What it asks for |
|---|---|
| Design specification | Colour and type tokens, structure and measurements, interaction states, behaviours, accessibility including focus order |
| Code | Built to the spec, uses tokens, responsive, typed, with stories and long-form documentation |
| Testing | Unit tests, one visual regression test, an automated accessibility check, manual screen reader tests |
| Design kit | A published design-tool component that follows the naming rules and matches the spec |
| Definition of done | The status the component has earned |

**Status** tells a team how much to trust a component. Carbon moves from draft to stable as the groups fill in.[^carbon-checklist]

**Research evidence** gates two moments. GOV.UK asks for it at proposal and again before publishing.[^govuk-criteria]

| When | Evidence |
|---|---|
| Proposal | Useful: "evidence that this component or pattern would be useful for many teams or services" |
| Proposal | Unique: "It does not replicate something already in the Design System" |
| Before publishing | Usable: "tested in user research and shown to work with a representative sample of users, including those with disabilities" |
| Before publishing | Works across "a range of browsers, assistive technologies and devices" |

Carbon adds a checkpoint between the two: early use by several teams before a component leaves preview.[^carbon-lifecycle]

# Why it works

"Done" means different things to a designer, a developer and a tester. A written list ends the argument and stops half-finished components being used as if they were safe. Status labels let a team use something early with open eyes. The research gates keep the library to things that are needed and proven, which is what keeps it small enough to maintain.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** component "finished" in code only | A new tabs component ships with no design-kit version and no docs | Stable only when code, kit, docs and design are complete[^carbon-checklist] | Designers and developers can both use it |
| **Mobile app** experimental component | A half-tested component used across the app as if final | Marked preview: "changes possible based on feedback"[^carbon-checklist] | Teams know it may change |
| **Dashboard** duplicate component | A second kind of dropdown added because one team wanted it | Proposal must show it is useful to many teams and unique[^govuk-criteria] | The library does not fill with near-copies |
| **Desktop app** accessibility as a later task | Keyboard and screen reader support planned for after launch | Focus order in the spec; screen reader testing in the checklist[^carbon-checklist] | Accessibility ships with the component |
| **Shared public terminal** untested with users | A new input pattern goes live with no user research | Tested "with a representative sample of users, including those with disabilities" first[^govuk-criteria] | Problems are found before the public meets them |

# Visual

```
proposal ──▶ draft ──▶ preview candidate ──▶ preview ──▶ stable
 useful?      │              │                  │           │
 unique?      │              │                  │           └ code + kit + docs + design complete
              │              │                  └ usable in production, may change
              │              └ results, stakeholders, business value
              └ ready for validation

each ✔ before stable:  design spec · code · tests · design kit · docs · user research
```

# How to apply

- Write the definition of done once, for all components.
- Show each component's status wherever it is listed.
- Ask for evidence of need before work starts.
- Put accessibility in the design spec, not in a later task.
- Require tests of four kinds: unit, visual, automated accessibility, manual screen reader.
- Publish the design-kit component and the code together.
- Put the component in the interactive section, with every variant and state switchable (this bundle's rule; see [What a Design System Contains](/design-systems/what-a-design-system-contains.md)).
- Test with users, including people with disabilities, before calling it stable.
- Set your own thresholds; the Carbon numbers are theirs.

# Common mistakes

- **"Done" meaning "merged".**
- **No status,** so previews are treated as stable.
- **Accepting every proposal.**
- **Copying another system's thresholds** without deciding they fit.

# Slop tell

A component library where everything is "ready" and nothing has a status, a test or a usage page. A component with no status needs a stated reason.

# Related

- [Design System Playbook: Questions, Steps and Outputs](/design-systems/design-system-playbook.md) — start here: the questions and the order of work.
- [Building a Design System: Phases and Checkpoints](/design-systems/building-a-design-system-phases.md) — where this sits in the whole.
- [Colour Contrast](/accessibility/colour-contrast.md) — the contrast ratios.
- [Screen Reader Semantics](/accessibility/screen-reader-semantics.md) — what the screen reader tests look for.
- [Prove a Check Can Fail](/design-systems/prove-a-check-can-fail.md) — tests that mean something.
- [Content Reflow](/layout/content-reflow.md) — the smallest width.

[^carbon-checklist]: IBM Carbon Design System, Component checklist.
[^carbon-lifecycle]: IBM Carbon Design System, Product Development Lifecycle.
[^govuk-criteria]: GOV.UK Design System, Contribution criteria.
