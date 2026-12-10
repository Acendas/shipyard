---
type: Accessibility Rule
title: "Reduced Motion"
description: "Honour the system reduce-motion setting, let people pause anything that moves for more than five seconds, and never flash more than three times a second."
tags: [accessibility, motion, interaction]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "with the reduce-motion setting on, non-essential motion is removed; auto-moving content has a pause control" }
platforms: [all]
sources:
  - id: wcag22-231
    resource: https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
    title: "Understanding Success Criterion 2.3.1: Three Flashes or Below Threshold (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-222
    resource: https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html
    title: "Understanding Success Criterion 2.2.2: Pause, Stop, Hide (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-233
    resource: https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html
    title: "Understanding Success Criterion 2.3.3: Animation from Interactions (WCAG 2.2)"
    author: team:w3c-wai
  - id: mdn-prm
    resource: https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
    title: "prefers-reduced-motion (MDN Web Docs)"
    author: team:mdn
---

> **Rule:** if the user asks for less motion, remove motion that is not essential; give moving content a pause; never flash more than three times in one second.

| | |
|---|---|
| **Category** | Accessibility: motion |
| **Origin** | WCAG 2.2 SC 2.2.2, 2.3.1 and 2.3.3; the CSS `prefers-reduced-motion` media feature |
| **Flashing (A)** | nothing "flashes more than **three times in any one second** period", unless the flash is below the general and red flash thresholds[^wcag22-231] |
| **Moving content (A)** | if it starts automatically, lasts **more than five seconds** and sits beside other content, there is a way to pause, stop or hide it[^wcag22-222] |
| **Auto-updating content (A)** | a way to pause, stop, hide or control how often it updates; there is no five-second allowance here[^wcag22-222] |
| **Motion from interaction (AAA)** | motion animation triggered by interaction can be disabled, unless essential[^wcag22-233] |
| **System setting (web)** | `prefers-reduced-motion: reduce` is true when the user has asked the device to minimise non-essential motion[^mdn-prm] |

# What it says

Operating systems offer a "reduce motion" setting. On the web it is exposed as the media feature `prefers-reduced-motion`, with two values: `no-preference` and `reduce`.[^mdn-prm]

WCAG adds three duties. Do not flash.[^wcag22-231] Let people pause, stop or hide content that moves, blinks or scrolls on its own for more than five seconds.[^wcag22-222] At level AAA, let people turn off motion that an interaction triggers, such as parallax on scroll.[^wcag22-233]

**Essential** motion is motion that carries the information itself, such as a progress indicator. That can stay.

# Why it works

Large or sustained movement on screen can cause dizziness and nausea in people with vestibular (balance) disorders. Flashing can trigger seizures. Movement also pulls attention away from reading: see [Selective Attention](/laws/selective-attention.md). The setting is the user telling you directly what they need.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** hero | Background video loops forever with no control | Pause button; with reduce-motion on, a still image is shown[^wcag22-222] | People can read the page without constant movement |
| **Mobile app** screen change | Full-screen slide and zoom on every navigation | With reduce-motion on, a short cross-fade or no transition | No sweeping motion for people it makes ill |
| **Dashboard** live feed | Rows reshuffle every few seconds | A "Pause updates" control[^wcag22-222] | People can read a row before it moves |
| **Desktop app** alert | A banner blinks rapidly to demand attention | A steady banner with an icon and text[^wcag22-231] | Safe for people with photosensitive epilepsy |
| **Shared public terminal** idle screen | Fast animated loop beside the Start button | Slow or still idle screen; the Start button does not move | The first tap is easy to aim |

# Visual

```
user setting: reduce motion = on

❌  page A ══slide+zoom══> page B        ✅  page A ──fade──> page B

auto-moving content > 5 s

❌  [ ◀ carousel ▶ ]  no control         ✅  [ ◀ carousel ▶ ]  [⏸ Pause]
```

# How to apply

- Read the system setting on every platform and branch on it.
- With the setting on, replace movement with a fade or an instant change. Keep feedback; drop travel.
- Give every carousel, ticker, auto-playing video and live feed a pause control.
- Do not flash anything more than three times in a second.[^wcag22-231]
- Keep essential motion, such as a progress indicator.
- Test each screen with the setting on.

# Common mistakes

- **Removing all feedback** when the setting is on. People still need to see that a tap worked.
- **Treating a loading spinner as a violation.** Motion that shows progress can be essential.
- **Honouring the setting on the web but not in the app,** or the reverse.
- **Auto-playing with a pause control hidden in a menu.** The control must be easy to find.

# Slop tell

Scroll-triggered parallax, looping background video and entrance animations on every block, added as polish. Each needs a stated purpose and a reduced-motion fallback. (Trend noted December 2026.)

# Related

- [Selective Attention](/laws/selective-attention.md) — movement pulls the eye whether you want it to or not.
- [Doherty Threshold](/laws/doherty-threshold.md) — feedback must still be fast without animation.
- [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md) — where these criteria sit.
- [Parkinson's Law](/laws/parkinsons-law.md) — time limits and the WCAG timing rule.

[^wcag22-231]: W3C WAI, Understanding SC 2.3.1 Three Flashes or Below Threshold, WCAG 2.2.
[^wcag22-222]: W3C WAI, Understanding SC 2.2.2 Pause, Stop, Hide, WCAG 2.2.
[^wcag22-233]: W3C WAI, Understanding SC 2.3.3 Animation from Interactions, WCAG 2.2.
[^mdn-prm]: MDN Web Docs, prefers-reduced-motion media feature.
