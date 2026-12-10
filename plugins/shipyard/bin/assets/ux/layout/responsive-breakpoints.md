---
type: Layout Rule
title: "Responsive Breakpoints (Content-Based)"
description: "For responsive web pages from mobile to desktop widths: start with the narrow layout, widen the window until the content looks wrong, and put the breakpoint there; never pick breakpoints from a list of devices."
tags: [layout, web, grid]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: convention
check: { method: rubric, deterministic: false, how: "layout is checked at every width from narrowest to widest, not only at named device sizes" }
platforms: [web]
sources:
  - id: mdn-rwd
    resource: https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/CSS_layout/Responsive_Design
    title: "Responsive web design (MDN Web Docs)"
    author: team:mdn
  - id: webdev-rwd
    resource: https://web.dev/articles/responsive-web-design-basics
    title: "Responsive web design basics (web.dev)"
    author: team:google-web-dev
---

> **Rule:** let the content decide where the layout changes: design narrow first, widen until it breaks, and put the breakpoint there.

| | |
|---|---|
| **Category** | Layout: responsive web |
| **Origin** | the term *responsive design* was coined by Ethan Marcotte in 2010: fluid grids, fluid images and media queries[^mdn-rwd] |
| **How to choose** | "Don't define breakpoints based on device classes"; "let the content determine how its layout changes"[^webdev-rwd] |
| **Method** | design for a small screen first, "then expand the screen until a breakpoint becomes necessary"[^webdev-rwd] |
| **Units** | breakpoints in relative units, not the absolute size of one device[^mdn-rwd] |
| **Viewport tag** | always include the viewport meta tag with `width=device-width`[^mdn-rwd] |
| **Key numbers** | none. This is a convention; the right breakpoints depend on the content |

# What it says

**Responsive design** means one page that renders well at every screen size.[^mdn-rwd] A **breakpoint** is a width at which the layout changes, for example from one column to two.

Current guidance is the same from both sources read: do not copy a list of phone and tablet widths. Start with a single-column layout for narrow screens, then widen the window. When lines get too long or space looks wasted, that width is a breakpoint.[^webdev-rwd][^mdn-rwd]

Native apps use a fixed, platform-defined set of widths: see [Window Size Classes](/layout/window-size-classes.md). The two approaches agree on the main point: respond to the space available, not to the device name.

# Why it works

Device sizes change every year, and windows can be resized, split or zoomed. A layout tied to three device widths looks wrong at every width between them. Content-based breakpoints follow what actually limits reading, mainly [line length](/spacing/line-length.md). Starting narrow also forces a decision on what matters most, because a narrow screen has room for little else.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** article | Breakpoints copied from a list of popular phones and tablets | Single column until lines pass a comfortable length, then margins or a second column | Text is readable at every width, including odd ones |
| **Website** product grid | Jumps from 1 to 4 columns at one "tablet" width | Columns added one at a time as cards have room | No squeezed or stretched cards between sizes |
| **Dashboard** in a split window | Shows the "mobile" layout only on phones; half a desktop window gets a broken desktop layout | Layout follows the window width, whatever the device | A narrow window on a large monitor still works |
| **Website** on a phone | No viewport tag; the page renders tiny and zoomed out | Viewport tag set to the device width[^mdn-rwd] | Text is readable without pinch-zoom |
| **Shared public terminal** web app | Responsive rules tuned for hand-held sizes only | Checked at the terminal's actual window size and viewing distance | Controls are sized for the real screen |

# Visual

```
widen the window and watch the content

narrow          wider              wider still
┌────┐         ┌──────────────┐    ┌───────┬──────────┐
│text│         │text text text│    │ text  │  aside   │
│text│   →     │lines too long│ →  │ text  │          │
│text│         └──────────────┘    └───────┴──────────┘
└────┘          ↑ breakpoint goes here
```

# How to apply

- Design the narrowest layout first.
- Widen slowly. Add a breakpoint only where the content needs one.
- Write breakpoints in relative units so they follow the user's text size.
- Include the viewport meta tag on every page.
- Test by dragging the window edge through every width, not by picking device presets.
- Check the narrow end against [Content Reflow](/layout/content-reflow.md).

# Common mistakes

- **"Mobile, tablet, desktop" as three fixed designs.** Real windows fall between them.
- **Detecting the device** in place of measuring the space.
- **Hiding content on small screens.** Reflow it; small-screen users need it too.
- **Breakpoints in fixed pixels** that ignore a larger text setting.

# Slop tell

A design delivered as exactly three frames at fashionable device widths, with nothing said about the widths between. Any fixed breakpoint needs a stated content reason.

# Related

- [Window Size Classes](/layout/window-size-classes.md) — the platform-defined version for native apps.
- [Content Reflow](/layout/content-reflow.md) — the accessibility floor at the narrow end.
- [Line Length (Measure)](/spacing/line-length.md) — the usual reason a breakpoint is needed.
- [Layout Grid: Columns, Margins, Gutters](/spacing/layout-grid-margins-gutters.md) — margins and panes at each width.
- [Adapt Navigation by Width](/layout/adapt-navigation-by-width.md) — navigation changes with width too.

[^mdn-rwd]: MDN Web Docs, Responsive web design.
[^webdev-rwd]: web.dev, Responsive web design basics.
