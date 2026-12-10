---
type: Design System Rule
title: "Tokens as the Single Source of Truth"
description: "Design system practice: keep every colour, size and spacing token in one data file, generate the code from it, and never copy a value by hand."
tags: [consistency, patterns, components]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "no colour or size literal appears in view code; the generated token file matches a fresh generation from the source file" }
platforms: [all]
sources:
  - id: dtcg-format
    resource: https://www.designtokens.org/TR/2025.10/format/
    title: "Design Tokens Format Module 2025.10 (Design Tokens Community Group)"
    author: team:design-tokens-community-group
---

> **Rule:** one file holds the design values, code is generated from it, and nobody edits the generated copy.

| | |
|---|---|
| **Category** | Design systems: source of truth |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **What a token is** | "information associated with a human readable name, at minimum a name/value pair"[^dtcg-format] |
| **Aliases** | "A design token's value can be a reference to another token"[^dtcg-format] |
| **Source file** | one data file: palette, spacing, sizes, component dimensions |
| **Generated file** | a header or stylesheet whose first line says it is generated and must not be edited |
| **Guard** | the build regenerates the file and fails if it differs from the one in the repository |
| **Key numbers** | none |

# What it says

A **design token** is a named design value, such as a text colour or a spacing step.[^dtcg-format]

The rule has three parts.

1. **One source.** All tokens live in one data file. It also records who decided a value and when, next to the value.
2. **Generate, do not copy.** A script turns that file into what the code uses: constants, a stylesheet, a theme object.
3. **Guard the copy.** The generated file starts with a "do not edit" line. A check regenerates it and fails when someone has edited it by hand.

The same file feeds the checks. Contrast pairs, size limits and layout zones are read from it, so the thing that is measured is the thing that ships.

# Why it works

A value that is typed in two places will drift. One side is updated and the other is not, and nothing fails. When the code can only get a value from the generated file, the design and the build cannot disagree.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** brand colour | The hex value typed into a stylesheet, a chart config and an email template | One token; all three generated from it | A colour change lands everywhere at once |
| **Mobile app** spacing | `padding: 14` typed in a screen because it "looked right" | Only token names in view code | Screens stay on the scale |
| **Dashboard** theme | Light and dark values kept in two hand-edited files | Both themes in the token file; outputs generated | No colour exists in one theme and not the other |
| **Desktop app** generated constants | A developer fixes a value in the generated file | The check fails and points to the source file | The fix survives the next generation |
| **Shared public terminal** component sizes | Bar and button sizes as loose numbers in drawing code | Sizes in the token file, with the reason beside each | A reviewer can see why a size is what it is |

# Visual

```
tokens file (edit here)
      │
      ├── generate ──▶ code constants / stylesheet   "GENERATED. Do not edit."
      │
      └── read by ───▶ contrast check, layout check, docs page

hand edit to a generated file  ──▶  build fails
```

# How to apply

- Put every colour, spacing step and component size in one data file.
- Generate code from it. Commit the generated file or build it; do one, consistently.
- Start generated files with a line saying where they came from.
- Add a check that regenerates and compares.
- Ban raw colour and size literals in view code.
- Record the decision and its date beside a value that was argued over.
- Read the same file in every check and in the docs.

# Common mistakes

- **Tokens documented but not generated.** The document and the code drift.
- **Two sources,** such as a design-tool library and a code file, with no stated winner.
- **Constants that look like tokens** but live in one component file.
- **Editing the output** because it is quicker.

# Slop tell

Hex colours and pixel sizes typed straight into components. Any literal design value in view code needs a stated reason.

# Related

- [Spacing Scale and Tokens](/spacing/spacing-scale-tokens.md) — the spacing tokens themselves.
- [Consistent Radius Family](/shape/consistent-radius-family.md) — radius tokens.
- [Docs Checked Against Code](/design-systems/docs-checked-against-code.md) — keeping the written system true.
- [Computed Colour](/colour/computed-colour.md) — how colour tokens are made.

[^dtcg-format]: Design Tokens Community Group, Design Tokens Format Module 2025.10, Final Community Group Report, 28 October 2025.
