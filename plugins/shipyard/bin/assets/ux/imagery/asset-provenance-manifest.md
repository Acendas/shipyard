---
type: Imagery Rule
title: "Asset Provenance Manifest"
description: "Imagery and design system practice: record the source, licence and edits of every icon, illustration and image in one manifest, build the shipped assets from it, and fail on a hand edit."
tags: [imagery, consistency, patterns]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "every shipped asset has a manifest row with source and licence; the shipped files match a fresh build from the manifest" }
platforms: [all]
---

> **Rule:** no asset ships without a row saying where it came from, under what licence, and how it was changed.

| | |
|---|---|
| **Category** | Imagery: sources and licences |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **Manifest row** | asset name, source file, crop or region, licence, how it was scaled or recoloured |
| **Own work** | listed too, with the script or file that made it |
| **Build** | shipped assets are generated from the manifest and the source pack |
| **Integrity** | the source pack is identified by a checksum; a hand-edited output fails the check |
| **Credits** | the credits page is produced from the same rows |
| **Key numbers** | none |

# What it says

**Provenance** means where something came from.

Assets arrive from many places: an icon set, a stock library, a free pack, a colleague, your own drawing. Months later nobody remembers which is which, whether attribution is owed, or whether a file was altered. A manifest answers all three from one table.

Each asset is one row. The row names the original file, the part used, the licence, and any change: scaled, recoloured, cropped. Your own artwork gets a row too, pointing at the file or script that produced it.

The stronger form builds the shipped assets from the manifest. Then the manifest cannot be out of date, because nothing ships that it does not describe. A check compares the shipped files with a fresh build and fails on a hand edit.

Licence terms differ by source, and this bundle's inspiration pages show how often a "free" set has conditions. Read the licence when you add the row, not at release.

# Why it works

Licence problems surface late and cost the most then: at a legal review, a store submission or a takedown notice. Recording the source takes a minute when the asset is added and hours when it has to be reconstructed. Generating from the manifest also makes edits repeatable, so a recolour can be redone when the palette changes.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** hero illustration | Downloaded from a free library; licence never read; attribution was required | A manifest row with the licence and the attribution text | Credit is given where it is owed |
| **Mobile app** icon set | Icons from three sets mixed; some edited by hand | One row per icon: set, licence, edit | A reviewer can see which icons to replace when a set changes |
| **Dashboard** recoloured icons | Colours changed in an image editor, one by one | The recolour is a field in the manifest, applied by the build | A palette change is one edit |
| **Desktop app** credits page | Written from memory before release | Generated from the manifest | Nothing is left out |
| **Shared public terminal** photo | A photo of unknown origin on the start screen | No row, so the check fails and the photo cannot ship | Unlicensed images are stopped early |

# Visual

```
source pack (checksum) ─┐
                        ├── manifest ──build──▶ shipped assets
own artwork scripts ────┘      │                    │
                               ├──▶ credits page    └── differs from a fresh build ──▶ FAIL
                               └──▶ licence review

row:  name | source file | region | licence | scaling / recolour
```

# How to apply

- Add the manifest row before the asset is used.
- Record source, region, licence and every edit.
- Read the licence when you add the row.
- List your own artwork with the file that made it.
- Build shipped assets from the manifest where you can.
- Fail the build on an asset with no row, or a hand-edited output.
- Generate the credits page from the manifest.

# Common mistakes

- **"Free" taken to mean "no conditions".**
- **Edits made in place,** so the original and the change are both lost.
- **A credits file kept by hand.**
- **Copying a component or artwork from an inspiration source.** See [How to Use Inspiration](/inspiration/how-to-use-inspiration.md).

# Slop tell

An assets folder full of files named "icon-final-2" with no record of origin. Any asset with no manifest row needs a stated reason.

# Related

- [How to Use Inspiration](/inspiration/how-to-use-inspiration.md) — study a quality; do not copy.
- [Icon Keyline Shapes](/shape/icon-keyline-shapes.md) — making icons from several sets look alike.
- [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md) — the same generate-and-guard idea.


