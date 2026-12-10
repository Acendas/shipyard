---
type: Navigation Rule
title: "Language and Region Selection"
description: "Internationalization and localization (i18n): guess the language from the browser or device, always let people change it, list each language in its own name, never use flags, and keep language separate from region."
tags: [navigation, patterns, web, copy]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:08:50Z }
basis: standard
check: { method: manual, deterministic: false, how: "every page offers a language choice; each option is written in its own language; the choice persists; no flags stand for languages" }
platforms: [all]
sources:
  - id: w3c-site-conneg
    resource: https://www.w3.org/International/questions/qa-site-conneg
    title: "Guiding users to translated pages (W3C Internationalization)"
    author: team:w3c-i18n
  - id: w3c-accept-lang
    resource: https://www.w3.org/International/questions/qa-accept-lang-locales
    title: "Accept-Language used for locale setting (W3C Internationalization)"
    author: team:w3c-i18n
  - id: w3c-nav-select
    resource: https://www.w3.org/International/questions/qa-navigation-select
    title: "Using select to link to localized content (W3C Internationalization)"
    author: team:w3c-i18n
numbers:
  - { name: "language menu size before a gateway page", value: "20", source: w3c-nav-select }
---

> **Rule:** guess the language, never lock it: show a language switch on every page, name each language in that language, and do not use flags.

| | |
|---|---|
| **Category** | Internationalization: navigation |
| **Origin** | W3C Internationalization articles on language negotiation and language menus[^w3c-site-conneg][^w3c-accept-lang][^w3c-nav-select] |
| **First guess** | browser language preferences are "a good starting point" for a first visit[^w3c-accept-lang] |
| **Not enough alone** | "It is not a good idea to use the HTTP Accept-Language header alone"; "Many users never change the defaults"[^w3c-accept-lang] |
| **Location** | "Be wary about using IP addresses or other location services to guess the language of the user"[^w3c-site-conneg] |
| **Always a way out** | "add links to alternate language versions … on every page"[^w3c-site-conneg] |
| **Remember it** | offer "to remember that choice and serve up subsequent pages in that language"[^w3c-site-conneg] |
| **Names** | in the language itself: "français", not "French"[^w3c-nav-select] |
| **Flags** | "resist the temptation to use country flags to identify languages"[^w3c-site-conneg] |
| **Where** | "at or near the top of the page"[^w3c-nav-select] |
| **Long lists** | above **20** destinations, consider a separate gateway page[^w3c-nav-select] |

# What it says

A person's **language**, **region** and **location** are three different things.

| Setting | Decides | Example |
|---|---|---|
| Language | The words | Spanish |
| Region | Formats, currency, what is offered | Mexico |
| Location | Where the device is right now | A hotel in Germany |

A traveller, a migrant or someone on a borrowed device breaks any rule that derives one from another. W3C notes that people "borrow machines from friends, they rent them from internet cafes", and that a language preference alone may carry no region at all.[^w3c-accept-lang]

So guess politely, and make the guess easy to undo. Put the switch where it can be found by someone who cannot read the current page: near the top, with a recognisable icon and not a word, and with each language written in its own name and script.[^w3c-nav-select]

Flags stand for countries, not languages.[^w3c-site-conneg] One language is used in many countries, and many countries use several languages.

# Why it works

A person who lands on a page they cannot read cannot use that page's own words to escape. Only something recognisable without reading works: position, an icon and their own language's name. Remembering the choice respects [User Control and Freedom](/heuristics/nielsen-10-usability-heuristics.md): the person, not the system, has the last word.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** first visit | Language set from IP address with no visible switch | Language from browser preferences, with a switch at the top of every page[^w3c-site-conneg] | A traveller can get back to their own language |
| **Website** language menu | A row of flags | A list: "Deutsch", "français", "日本語"[^w3c-nav-select] | No one has to pick a country to pick a language |
| **Mobile app** settings | Changing language also changes currency and date format | Language and region are separate settings | An English reader in another country keeps local prices |
| **Dashboard** sign-in | Language chosen before sign-in is lost afterwards | Choice stored and reused on later visits[^w3c-accept-lang] | The choice is made once |
| **Shared public terminal** start screen | Language switch inside a settings menu, labelled in the current language | Language switch on the first screen, each language in its own name; resets for the next person | Each new person can start in their language at once |

# Visual

```
guess                     always offer                      remember

device/browser            ┌───────────────────────────┐     next visit opens
language  ──────────────▶ │ 🌐  English  ▾            │ ──▶ in the chosen
(not IP, not flags)       │     Deutsch               │     language
                          │     français              │
                          │     日本語                │
                          └───────────────────────────┘
                          each name in its own language
```

# How to apply

- Start from the device or browser language setting.
- Show a language switch on every page or screen, in the same place.
- Write each language name in that language and script.
- Mark each name in code with its language, so it is pronounced correctly.[^w3c-site-conneg]
- Do not use flags for languages.
- Keep language and region as separate choices.
- Remember the choice. Always have a default.[^w3c-site-conneg]
- Stay on the same page when the language changes.

# Common mistakes

- **Redirecting by location with no way back.**
- **Assuming one right order for the list.** W3C says ordering has no simple answer.[^w3c-nav-select]
- **Translating the language names** into the current language only.
- **Losing the page** on a language switch and sending the person to the home page (unverified: not stated in the sources read).

# Slop tell

A flag drop-down in the footer, and automatic redirects by IP address. Either needs a stated reason.

# Related

- [Language of Page and Parts](/accessibility/language-of-page-and-parts.md) — declare the language in code.
- [Dates, Numbers and Currency by Locale](/copy/dates-numbers-and-currency-by-locale.md) — what region changes.
- [Names, Addresses and Phone Numbers](/forms/names-addresses-and-phone-numbers.md) — language does not give the address format.
- [Nielsen's 10 Usability Heuristics](/heuristics/nielsen-10-usability-heuristics.md) — user control and freedom.

[^w3c-site-conneg]: W3C Internationalization, Guiding users to translated pages.
[^w3c-accept-lang]: W3C Internationalization, Accept-Language used for locale setting.
[^w3c-nav-select]: W3C Internationalization, Using select to link to localized content.
