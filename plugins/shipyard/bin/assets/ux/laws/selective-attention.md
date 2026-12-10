---
type: UX Law
title: Selective Attention
description: People focus on what serves their current goal and filter out the rest — so anything outside that focus can go unseen, even when it is in plain view.
tags: [attention, perception, behaviour, self-service]
status: draft
generated: { by: claude-code/claude-opus-5-5, at: 2026-10-01T16:38:08Z }
sources:
  - id: cherry-1953
    resource: https://doi.org/10.1121/1.1907229
    title: "Cherry (1953) Some experiments on the recognition of speech, with one and with two ears. JASA 25, 975–979"
    author: human:e-colin-cherry
  - id: simons-chabris-1999
    resource: https://doi.org/10.1068/p2952
    title: "Simons & Chabris (1999) Gorillas in our midst: sustained inattentional blindness for dynamic events. Perception 28, 1059–1074"
    author: human:daniel-simons
  - id: nng-banner-blindness
    resource: https://www.nngroup.com/articles/banner-blindness-old-and-new-findings/
    title: "Pernice (2018) Banner Blindness Revisited: Users Dodge Ads on Mobile and Desktop"
    author: org:nielsen-norman-group
---

> **Rule:** users see what their task tells them to look for. Put critical information *inside*
> the path of the task, not beside it.

| | |
|---|---|
| **Category** | Attention |
| **Origin** | Cherry, 1953 — the "cocktail party" listening studies[^cherry-1953] |
| **Key numbers** | 46% of 192 observers missed an unexpected person crossing a video while counting passes[^simons-chabris-1999] |

# What it says

Attention is a filter. When people focus on one stream (a voice, a task, a part of the screen),
they process it and drop most of the rest. Cherry had listeners repeat a message played to one
ear; they could report very little about the message in the other ear.[^cherry-1953] The visual
version is *inattentional blindness*: failing to see a visible object because attention is busy
elsewhere.[^simons-chabris-1999]

# Why it works

Processing capacity is limited, so the brain spends it on goal-relevant input. In Simons and
Chabris's study, 54% of observers noticed the unexpected event and 46% did not. Noticing dropped
when the counting task was harder (Easy 64% vs Hard 45%), and depended on how similar the
unexpected object was to what people were tracking: watching the white-shirted team, only 27%
saw the black gorilla; watching the black-shirted team, 58% did.[^simons-chabris-1999]

On the web this shows up as *banner blindness*: users learn to ignore anything that looks like
an ad, sits near ads, or sits where ads usually go — including real content placed there.[^nng-banner-blindness]

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Kiosk** "coins not accepted" notice | Small banner across the top while the customer is busy choosing an item | The coin slot area and the Pay screen both say "Notes and card only" at the moment of payment | Customer stops before trying a coin, instead of after |
| **Kiosk** "take your change" | Message shown on screen while the customer watches the output tray | Audio cue + light at the change cup, timed with the receipt print | Fewer customers walk off leaving change behind |
| **Mobile app** form error | Errors listed at the top of a long form, user is at the bottom pressing Submit | Inline error next to the field, focus moves to it | User fixes the field without hunting |
| **Website** service outage | Outage notice in the right rail styled like a promo card | Notice placed in the main content above the task, plain styling | Users read it instead of filtering it as an ad[^nng-banner-blindness] |
| **Car UI** low-fuel warning | Warning only in a settings sub-screen | Warning in the driver's main gauge cluster | Driver notices while looking where they already look |

# Visual

```
 user's focus ──►  [ Choose item ]  [ Pay ]  [ Take item ]
                         ▲             ▲
 ❌ notice up here:  ░░ coins not accepted ░░   (never read)

 ✅ notice inside the step:
                    [ Pay  —  notes and card only ]
```

# How to apply

- Map where the user's eyes are at each step; put step-critical info there, at that time.
- Use a second channel for safety-critical prompts on a kiosk: audio, light, or motion near the part to touch.
- Do not style real content like an ad (boxed promo cards, right rail, top banner).[^nng-banner-blindness]
- Make warnings unlike the items users are tracking; similarity to the attended set raises notice.[^simons-chabris-1999]
- Keep the main task easy: harder tasks leave less attention for anything else.[^simons-chabris-1999]
- Test with a real task, not "look at this screen" — attention only filters when there is a goal.

# Common mistakes

- **"It's on the screen, so they saw it."** Visible is not the same as noticed.
- **Stacking banners.** Each extra banner trains users to skip the zone.
- **Relying on peripheral changes** (a small badge count) during a focused step.
- **Testing with observers who have no task.** In the earlier studies Simons and Chabris review,
  viewers who just watched without a task always noticed the unexpected event; free-viewing tests
  overstate notice rates.[^simons-chabris-1999]

# Related

- [Von Restorff Effect](/laws/von-restorff-effect.md) — difference helps an item pass the filter.
- [Cognitive Load](/laws/cognitive-load.md) — more load, narrower attention.
- [Working Memory](/laws/working-memory.md) — the limited store attention feeds.
- [Jakob's Law](/laws/jakobs-law.md) — users look where other products taught them to look.
- [Law of Figure–Ground](/laws/law-of-figure-ground.md) — what is figure gets attention first.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — visibility of system status.

[^cherry-1953]: Cherry (1953), *Journal of the Acoustical Society of America* 25, 975–979.
[^simons-chabris-1999]: Simons & Chabris (1999), *Perception* 28, 1059–1074. Figures from the Results section.
[^nng-banner-blindness]: Pernice (2018), Nielsen Norman Group.
