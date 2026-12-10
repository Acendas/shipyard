---
type: Form Rule
title: "Names, Addresses and Phone Numbers Across Cultures"
description: "Internationalization and localization (i18n): forms that assume a first and last name, a fixed address layout or one phone format reject real people; ask for less, accept more, and never reformat."
tags: [forms, patterns, copy, web]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:08:50Z }
basis: standard
check: { method: manual, deterministic: false, how: "name, address and phone fields accept the sample international values listed on this page without error" }
platforms: [all]
sources:
  - id: w3c-names
    resource: https://www.w3.org/International/questions/qa-personal-names
    title: "Personal names around the world (W3C Internationalization)"
    author: team:w3c-i18n
  - id: govuk-names
    resource: https://design-system.service.gov.uk/patterns/names/
    title: "Names pattern (GOV.UK Design System)"
    author: team:govuk-design-system
  - id: govuk-addresses
    resource: https://design-system.service.gov.uk/patterns/addresses/
    title: "Addresses pattern (GOV.UK Design System)"
    author: team:govuk-design-system
  - id: govuk-phone
    resource: https://design-system.service.gov.uk/patterns/phone-numbers/
    title: "Phone numbers pattern (GOV.UK Design System)"
    author: team:govuk-design-system
  - id: w3c-accept-lang
    resource: https://www.w3.org/International/questions/qa-accept-lang-locales
    title: "Accept-Language used for locale setting (W3C Internationalization)"
    author: team:w3c-i18n
---

> **Rule:** do not assume a name has two parts, an address has your country's fields or a phone number has your country's shape.

| | |
|---|---|
| **Category** | Internationalization: forms |
| **Origin** | W3C Internationalization, "Personal names around the world"[^w3c-names]; GOV.UK Design System patterns for names, addresses and phone numbers (written for UK services)[^govuk-names][^govuk-addresses][^govuk-phone] |
| **Name fields** | "ask yourself whether you really need to have separate fields for given name and family name"[^w3c-names]; one field fits the widest range of names but its parts cannot be reliably extracted[^govuk-names] |
| **Name labels** | avoid "first name" and "last name" in forms that are not localised[^w3c-names]; outside the UK use "Given names" and "Family name"[^govuk-names] |
| **Family name** | "don't require that people supply a family name"[^w3c-names] |
| **Characters** | allow spaces, hyphens and apostrophes; "Don't normalize the casing in names"[^w3c-names] |
| **Storage** | "a four-character Japanese name in UTF-8" may need **12** bytes, not 4[^w3c-names] |
| **Titles** | "Avoid asking users for their title"[^govuk-names] |
| **International addresses** | a multi-line text box, because it lets users "enter an address in any format"[^govuk-addresses] |
| **Phone numbers** | "Let users enter phone numbers in whatever format is familiar to them"; avoid input masking[^govuk-phone] |

# What it says

Names differ in more ways than order. W3C lists them:[^w3c-names]

| Difference | W3C's example |
|---|---|
| No family name; a parent's name is used | Icelandic and Malay names |
| Family name first | Chinese, Japanese, Korean, Hungarian names |
| Several family names | Spanish and Brazilian names |
| Family members with different family names | "It would be wrong to assume that members of the same family share the same family name" |
| A one-letter name | "Don't assume that a single letter name is an initial" |

So W3C's first question is whether you need the parts at all. If you only display or print the name, one "Full name" field is enough. If you need to greet the person, ask "how that person would like you to address them".[^w3c-names]

Addresses have the same problem. Separate boxes work only when you "know which countries the addresses will come from" and "can find a format that supports them all".[^govuk-addresses] Language does not tell you the country: a preference for Mexican Spanish "doesn't necessarily mean that a postal address form should be formatted or validated for Mexican addresses".[^w3c-accept-lang]

For phones, accept spaces, brackets, dashes and a country code. GOV.UK reports users "becoming confused when presented with a reformatted version" of their own number.[^govuk-phone]

# Why it works

A form is a model of a person. When the model is one culture's, everyone else has to lie to get through it, and the data stored is wrong from then on. Accepting what people type and keeping it as typed is [Postel's Law](/laws/postels-law.md): be liberal in what you accept.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** sign-up | "First name" and "Last name", both required | One "Full name" field, plus "What should we call you?" if needed[^w3c-names] | People with one name, or family name first, can sign up truthfully |
| **Mobile app** profile | Name auto-capitalised and stripped of apostrophes | Stored exactly as typed[^w3c-names] | Names appear spelled as their owners spell them |
| **Website** checkout shipping abroad | State and ZIP code required for every country | A manual address box for international addresses[^govuk-addresses] | Buyers outside one country can finish the order |
| **Desktop app** contact form | Phone field masked to one national pattern | Free entry with a hint: "For international numbers include the country code"[^govuk-phone] | Numbers from any country are accepted |
| **Dashboard** customer list | Sorted and searched by "last name" only | Sort order chosen for the audience: "Lists of names are not always sorted by family name"[^w3c-names] | People can find a record the way they think of the name |
| **Shared public terminal** name entry | On-screen keyboard with unaccented Latin letters only | Keyboard offers the characters the audience's names use[^govuk-names] | Names can be entered correctly |

# Visual

```
❌ one culture's model                 ✅ ask for less, accept more

First name*  [        ]                Full name   [                      ]
Last name*   [        ]                What should we call you? [         ]
State*       [  ▾ ]                    Address     ┌──────────────────────┐
ZIP*         [_____]                               │ free text, any       │
Phone*       (___) ___-____                        │ country's layout     │
                                                   └──────────────────────┘
                                       Phone       [ +44 808 157 0192     ]
```

# How to apply

- Ask what you will do with each part of a name before you split it.
- Make family name, middle name and title optional, or leave them out.
- Accept spaces, hyphens, apostrophes, accents and non-Latin scripts. Store text as Unicode.
- Never change the casing or spelling of a name.
- Say whether you need the name on an official document or the name the person uses.[^govuk-names]
- Use a free-text address box unless you know every country you serve.
- Accept phone numbers in any common format. Validate with a library that knows international numbers.[^govuk-phone]
- Show the value back exactly as it was entered.

# Common mistakes

- **Validating names with a letters-only pattern.**
- **Picking the address format from the user's language.**[^w3c-accept-lang]
- **"Maiden name".** W3C suggests "Previous name".[^w3c-names]
- **Treating the GOV.UK address and phone patterns as global.** They are written for UK services; GOV.UK itself says more research is needed on international numbers.[^govuk-phone]

# Slop tell

The stock sign-up form: first name, last name, state, ZIP code and a masked phone field, all required. Each of those fields needs a stated reason.

# Related

- [Postel's Law](/laws/postels-law.md) — accept many formats.
- [Dates, Numbers and Currency by Locale](/copy/dates-numbers-and-currency-by-locale.md) — formats for the other fields.
- [Language and Region Selection](/navigation/language-and-region-selection.md) — language does not tell you the country.
- [Screen Reader Semantics](/accessibility/screen-reader-semantics.md) — mark the purpose of each field in code.

[^w3c-names]: W3C Internationalization, Personal names around the world.
[^govuk-names]: GOV.UK Design System, Names pattern.
[^govuk-addresses]: GOV.UK Design System, Addresses pattern.
[^govuk-phone]: GOV.UK Design System, Phone numbers pattern.
[^w3c-accept-lang]: W3C Internationalization, Accept-Language used for locale setting.
