---
type: Tool Guide
title: "Claude Design and Artifacts (in Place of a Design Tool)"
description: "Tool guide: how to use Claude Design and Claude artifacts for screens, prototypes and a synced design system in place of a separate design tool; commands, sharing, handoff and limits, as read on 2026-12-08."
tags: [components, patterns, web]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:48:18Z }
resource: https://support.claude.com/en/articles/14604416-getting-started-with-claude-design
sources:
  - id: claude-design-help
    resource: https://support.claude.com/en/articles/14604416-getting-started-with-claude-design
    title: "Get started with Claude Design (Claude Help Center)"
    author: team:anthropic
  - id: claude-artifacts-docs
    resource: https://code.claude.com/docs/en/artifacts
    title: "Artifacts (Claude Code docs)"
    author: team:anthropic
  - id: claude-artifacts-help
    resource: https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them
    title: "What are artifacts and how do I use them? (Claude Help Center)"
    author: team:anthropic
  - id: claude-design-tutorial
    resource: https://academy.claude.com/tutorials/using-claude-design-for-prototypes-and-ux
    title: "Using Claude for prototypes and UX (Claude Academy)"
    author: team:anthropic
---

> **Use it for:** drawing screens and prototypes by conversation, on a canvas, using your real components; sharing them as private pages; and handing them to code. Facts below were read on 2026-12-08 and will date.

| | |
|---|---|
| **Kind** | Design tool inside Claude, and the pages (artifacts) it produces |
| **Run by** | Anthropic |
| **What Claude Design is** | It "lets you create designs, interactive prototypes, one-pagers, and other visual work by chatting with Claude"[^claude-design-help] |
| **What an artifact is** | "a live, interactive web page that Claude Code publishes from your session to a private URL on claude.ai"[^claude-artifacts-docs] |
| **Starts private** | "A new artifact is visible only to you."[^claude-artifacts-docs] |
| **Version history** | "Claude Design doesn't have version history yet."[^claude-design-help] |
| **Standalone site** | "The standalone version at claude.ai/design closes on December 14, 2026."[^claude-design-help] |
| **Page size limit** | a rendered page must be "16 MiB or smaller"[^claude-artifacts-docs] |

# What it replaces

| Design-tool job | Here | How |
|---|---|---|
| Component library | Design System artifact | `/design-sync` in the repository[^claude-artifacts-docs] |
| Draw screens | Design canvas with artboards | `/design` with a brief, or ask for a design in a chat[^claude-artifacts-docs][^claude-design-help] |
| Adjust a design | Chat, inline comments, direct edits | See "Refining" below[^claude-design-help] |
| Share for review | Artifact link | "Can view", "Can comment" or "Can edit"[^claude-design-tutorial] |
| Hand off to developers | "Handoff to Claude Code"[^claude-design-help] | From the design's export menu |
| Export | "Download as .zip", PDF, PPTX, standalone HTML[^claude-design-help] | Export button |

# How to start

- **In a chat:** ask for a design.[^claude-design-help]
- **In Claude Code:** "run `/design` with a brief. Claude drafts the design as artboards on one canvas and publishes the canvas as a Claude Design artifact."[^claude-artifacts-docs]
- **From the Artifacts tab:** pick the Design template.[^claude-design-help]

# Bringing in a design system

- `/design-sync` "publishes the components in a React design system's repository to claude.ai as a Design System artifact, so your designs use your real components".[^claude-artifacts-docs] The page read names React only; other platforms were not confirmed.
- The artifact page is "read-only after a sync", so you change the code and sync again.[^claude-artifacts-docs]
- A first sync "can take a few hours on a large repository".[^claude-artifacts-docs]
- Commit `.design-sync/artifact.json` so teammates update the same artifact.[^claude-artifacts-docs]
- A sync is limited to "4,080 published files" and 256 MiB.[^claude-artifacts-docs]

# Refining

| Change | Use | Source wording |
|---|---|---|
| Broad | Chat | "Chat is best for broad changes that affect the overall design"[^claude-design-help] |
| One component | Inline comment | Click a part of the canvas and ask for a targeted change[^claude-design-help] |
| Small visual fix | Direct edit | Drag, resize and retype on the canvas[^claude-design-help] |
| Before a big change | Duplicate | There is no version history; duplicate the design first[^claude-design-tutorial][^claude-design-help] |

# Limits

- No version history yet.[^claude-design-help]
- Several people editing at once "is still basic and may not work reliably".[^claude-design-help]
- "Inline comments occasionally don't appear on the page".[^claude-design-help]
- An artifact is one self-contained page with "no backend".[^claude-artifacts-docs]
- Usage "counts toward the same usage limits as the rest of Claude".[^claude-design-help]
- None of the pages read names an import path from other design tools' files; they say "design files" only (unverified what formats that covers).

# Requirements

- `/design` needs Claude Code "v2.1.265 or later"; `/design-sync` needs "v2.1.334 or later".[^claude-artifacts-docs]
- Artifacts "start private to you" and are shared from the Share button.[^claude-artifacts-help]
- Plan availability differs between the pages read, so check your own plan (unverified).

# Examples

| Scenario | Without it | With it | What changes |
|---|---|---|---|
| **Website** new landing page | Static mock-ups redrawn after each review | A brief to `/design`, then comments on the canvas | Review and revision happen in one place |
| **Mobile app** settings redesign | Mock-ups drawn with look-alike components | The design system synced first, so the canvas uses real components | The design matches what can be built |
| **Dashboard** stakeholder review | Screenshots pasted into a document | A shared artifact link with comment access | Feedback lands on the element it is about |
| **Desktop app** risky exploration | One file edited back and forth | Duplicate, then explore | The earlier version is kept, since there is no history |
| **Shared public terminal** flow | Screens designed one at a time, out of order | The user journey described step by step, so each screen is made in context | Screens agree with each other |

# How to use it with this bundle

- Put the rules that apply in the brief: name the page and its numbers, for example touch target size and spacing scale.
- Review the result with [Separate Change and Review Procedures](/design-systems/change-and-review-procedures.md).
- The synced Design System artifact can serve as the interactive section that [What a Design System Contains](/design-systems/what-a-design-system-contains.md) requires; this was not tried here.
- Keep tokens in the repository, not in the canvas: see [Tokens as the Single Source of Truth](/design-systems/tokens-as-single-source.md).
- Take look and feel from [How to Use Inspiration](/inspiration/how-to-use-inspiration.md); never copy a component.

# Watch out for

- **These facts date quickly.** Re-read the sources before relying on a version number, a limit or a date.
- **Not tried here.** This page is from the documentation; the commands were not run when it was written.
- **A design is not a spec.** It still needs the checks in [Component Definition of Done](/design-systems/component-definition-of-done.md).

# Related

- [What a Design System Contains](/design-systems/what-a-design-system-contains.md) — the three delivery channels.
- [Docs Checked Against Code](/design-systems/docs-checked-against-code.md) — keeping a synced design system true.
- [How to Use Inspiration](/inspiration/how-to-use-inspiration.md) — look and feel.

[^claude-design-help]: Claude Help Center, Get started with Claude Design, read 2026-12-08.
[^claude-artifacts-docs]: Claude Code docs, Artifacts, read 2026-12-08.
[^claude-artifacts-help]: Claude Help Center, What are artifacts and how do I use them?, read 2026-12-08.
[^claude-design-tutorial]: Claude Academy, Using Claude for prototypes and UX, read 2026-12-08.
