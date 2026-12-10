---
type: Copy Rule
title: "Time Zones"
description: "Internationalization and localization (i18n): decide whether a time is a fixed moment or a wall-clock time, store the time zone name and not just the offset, and show the zone whenever readers may be elsewhere."
tags: [copy, forms, patterns, time]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:03:24Z }
basis: convention
check: { method: manual, deterministic: false, how: "every displayed time is classified as a moment or a wall-clock time and shows its zone where readers may be in another zone" }
platforms: [all]
sources:
  - id: w3c-timezone
    resource: https://www.w3.org/TR/timezone/
    title: "Working with Time and Timezones (W3C Group Note Draft)"
    author: team:w3c-i18n
---

> **Rule:** ask first whether the time is one moment for everyone or the same clock time wherever you are, then store and show it accordingly.

| | |
|---|---|
| **Category** | Internationalization: formats |
| **Origin** | W3C, "Working with Time and Timezones", a Group Note Draft dated 20 November 2026; drafts are "not endorsed by W3C"[^w3c-timezone] |
| **Time zone** | "a set of rules for determining the local observed time (wall time)"[^w3c-timezone] |
| **Incremental time** | fixed units counted from a starting point; one moment for everyone[^w3c-timezone] |
| **Floating time** | used when the "local wall time expression needs to stay constant, regardless of the viewing user's time zone"[^w3c-timezone] |
| **Zone identifiers** | use IANA time zone IDs as the identifier for time zones[^w3c-timezone] |
| **Storage** | "When in doubt, use UTC for serializing, storing, and exchanging date and time values"[^w3c-timezone] |
| **Future events** | "you will need the time zone (and not merely the local time offset)", because a future wall time depends on rules "such as summer time transitions"[^w3c-timezone] |
| **Display** | the time zone "should be used when formatting the value for display"[^w3c-timezone] |
| **Key numbers** | none |

# What it says

An **offset** is a number of hours from UTC (the world reference time). A **time zone** is a place's set of rules, which says what the offset is on each date, including daylight saving changes.[^w3c-timezone]

Times come in two kinds.

| Kind | Example | Rule |
|---|---|---|
| A moment (incremental) | A live broadcast, a message timestamp | Same instant for everyone; shown in each reader's local time |
| A wall-clock time (floating) | "Shop opens at 09:00", a birthday | Stays 09:00 wherever the reader is; never converted[^w3c-timezone] |

Mixing them up is the common bug: a birthday that moves a day, or a meeting shown at the wrong hour.

For moments in the future, an offset is not enough. The offset for a place can change with daylight saving, so the zone name is what keeps the time right.[^w3c-timezone]

# Why it works

People think in their own clock and assume everyone else's shows the same. A time with no zone is read as local time by every reader, and they cannot all be right. Naming the zone, or converting to the reader's zone and saying so, removes the guess.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** webinar page | "Starts at 3:00 PM" with no zone | Time in the reader's zone with the zone named, plus the organiser's time | No one joins an hour early or late |
| **Mobile app** date of birth | Stored as a moment; shows the day before for a user who travels | Stored as a plain date with no zone (floating)[^w3c-timezone] | The birthday never shifts |
| **Dashboard** logs | Each row in the viewer's local time with no label, pasted into a shared report | Zone shown in the column header; one zone for the whole report | A team in several zones reads the same times |
| **Desktop app** recurring meeting | Stored as a fixed offset; wrong by an hour after the clocks change | Stored with the time zone name[^w3c-timezone] | The meeting stays at the same local hour all year |
| **Shared public terminal** opening hours | Hours converted to some other zone by mistake | Shown as local wall-clock time, never converted | Hours on screen match the clock on the wall |

# Visual

```
moment (same instant)                 wall-clock time (same reading)
on 15 January 2026:
  14:00 London                          "Opens 09:00"
= 09:00 New York                        = 09:00 in London
= 23:00 Tokyo                           = 09:00 in Tokyo  (each place's own 09:00)

store: UTC + zone name                  store: time only, no zone
show:  reader's time + zone label       show:  as written
```

# How to apply

- Classify every time field as a moment or a wall-clock time.
- Show the zone next to any moment that people in other zones may read.
- Store the IANA zone name for future events, not just the offset.
- Store dates that have no time, such as birthdays, as plain dates.
- Say whose time it is when you show a time in a zone other than the reader's.
- Test with a device set to a zone a day ahead and a day behind.

# Common mistakes

- **Guessing the zone from language or country.** Large countries span several zones.
- **Treating an offset as a zone.**
- **Converting wall-clock times.**
- **Showing zone abbreviations only.** The same letters can mean different zones (unverified).

# Slop tell

Times shown with no zone on anything that people in more than one zone will read. Any zone-less time needs a stated reason, such as a local wall-clock time.

# Related

- [Dates, Numbers and Currency by Locale](/copy/dates-numbers-and-currency-by-locale.md) — how the date itself is written.
- [Mental Model](/laws/mental-model.md) — people assume their own clock.
- [Language and Region Selection](/navigation/language-and-region-selection.md) — region does not settle the zone.

[^w3c-timezone]: W3C, Working with Time and Timezones, Group Note Draft dated 20 November 2026 (a draft, "not endorsed by W3C").
