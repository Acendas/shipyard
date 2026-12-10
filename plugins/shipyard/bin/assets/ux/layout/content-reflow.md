---
type: Layout Rule
title: "Content Reflow (WCAG 1.4.10)"
description: "At a width of 320 CSS px, content must fit in one column with no sideways scrolling and nothing lost; that is the same as a 1280 px window zoomed to 400%."
tags: [layout, accessibility, web]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: computed-style, deterministic: true, how: "at a 320 CSS px viewport width the page root has no horizontal scroll (loss of content and the two-dimensional exception still need a person)" }
platforms: [web, desktop]
sources:
  - id: wcag22-1410
    resource: https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
    title: "Understanding Success Criterion 1.4.10: Reflow (WCAG 2.2)"
    author: team:w3c-wai
---

> **Rule:** at 320 CSS px wide, everything reflows into one column: no sideways scrolling, no lost content, no lost function.

| | |
|---|---|
| **Category** | Layout × accessibility |
| **Origin** | WCAG 2.2 SC 1.4.10 Reflow, Level AA[^wcag22-1410] |
| **Vertical-scrolling content** | no two-dimensional scrolling at a width equivalent to **320 CSS pixels**[^wcag22-1410] |
| **Horizontal-scrolling content** | no two-dimensional scrolling at a height equivalent to **256 CSS pixels**[^wcag22-1410] |
| **Why 320** | it equals a **1280 CSS pixel** wide window at **400%** zoom; 256 equals a 1024 pixel high window at 400%[^wcag22-1410] |
| **Exception** | parts that need two-dimensional layout for use or meaning: maps, diagrams, video, games, presentations, data tables, toolbars[^wcag22-1410] |

# What it says

**Reflow** means content rearranges into a single column when space runs out, so the reader scrolls in one direction only.

The test size is 320 CSS px wide. That number stands for a desktop browser zoomed to 400%, which is how many people with low vision read.[^wcag22-1410] It is also about the width of a small phone, so one fix serves both.

Some content is allowed to scroll both ways because its meaning depends on two dimensions, such as a map or a data table. Only that part may scroll sideways, not the whole page.[^wcag22-1410]

# Why it works

At high zoom a person sees only a small part of the page. If lines run off the side, every line means scrolling right, then back left, losing the place each time. One-direction scrolling keeps the reading path simple. This is the layout half of [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md).

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** article at 400% zoom | Fixed-width layout; each line needs sideways scrolling | Single column that wraps to the window[^wcag22-1410] | Reading needs vertical scrolling only |
| **Website** form | Two-column form keeps both columns and overflows | Fields stack in one column at narrow widths | Every field and its label stay on screen together |
| **Dashboard** data table | The whole page scrolls sideways because of one wide table | Only the table scrolls sideways; the page does not[^wcag22-1410] | Navigation and headings stay put |
| **Desktop app** settings window | Minimum window width set far above 320 px, so zoomed text is clipped | Panels stack; the sidebar collapses to a menu | Zoom users reach every setting |
| **Website** sticky bars | Header and cookie bar fill most of a zoomed screen | Bars shrink or stop sticking at narrow sizes | Content is not hidden behind chrome |

# Visual

```
1280 px window at 400% zoom  =  320 CSS px

❌ ┌────────┐                    ✅ ┌────────┐
   │text tex│t text text →          │text    │
   │text tex│t text text →          │text    │
   └────────┘                       │text    │
   scroll ↔ and ↕                   └────────┘
                                    scroll ↕ only
```

# How to apply

- Set the browser to 1280 px wide and zoom to 400%. Or set the viewport to 320 CSS px.
- Check that the page has no horizontal scrollbar.
- Stack columns; let text and controls wrap.
- Put wide tables, maps and code in their own scrolling box.
- Check that nothing is hidden or removed at this size: same content, same functions.
- Reduce or release sticky headers and footers at narrow sizes.

# Common mistakes

- **Hiding content to make it fit.** The criterion says no loss of information or functionality.
- **Letting the whole page scroll sideways because of one table.**
- **Testing only on a phone.** Also test desktop zoom; hover menus and fixed panels behave differently there.
- **Disabling zoom** to avoid the problem.

# Slop tell

Fixed-width containers and a minimum page width, set so the desktop design never has to bend. Any horizontal scroll at 320 CSS px needs a stated reason that matches the two-dimensional exception.

# Related

- [Text Resize and Scaling](/accessibility/text-resize-and-scaling.md) — the text-size half of the same need.
- [Responsive Breakpoints](/layout/responsive-breakpoints.md) — how the layout changes on the way down to 320.
- [Text Spacing (WCAG 1.4.12)](/spacing/text-spacing-wcag.md) — spacing overrides must not break the layout either.
- [Information Density](/spacing/information-density.md) — what to keep when space is short.

[^wcag22-1410]: W3C WAI, Understanding SC 1.4.10 Reflow, WCAG 2.2.
