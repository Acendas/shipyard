---
type: Copy Rule
title: "Plurals in Translation"
description: "Internationalization and localization (i18n): languages have between one and six plural forms, so never write \"1 item / N items\" logic in code; use the platform plural rules or a count-neutral label."
tags: [copy, patterns, android, web]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:03:24Z }
basis: standard
check: { method: manual, deterministic: false, how: "every message containing a count uses platform plural rules or a label-and-value layout" }
platforms: [all]
sources:
  - id: cldr-plurals
    resource: https://cldr.unicode.org/index/cldr-spec/plural-rules
    title: "Plural Rules (Unicode CLDR)"
    author: team:unicode-cldr
  - id: android-plurals
    resource: https://developer.android.com/guide/topics/resources/string-resource#Plurals
    title: "String resources: Quantity strings (plurals) (Android Developers)"
    author: team:google-android
  - id: cldr-plural-chart
    resource: https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html
    title: "Language Plural Rules chart (Unicode CLDR)"
    author: team:unicode-cldr
numbers:
  - { name: "plural category names", value: "6", source: cldr-plurals }
---

> **Rule:** never decide singular or plural in code: let the platform pick from each language's own plural forms, or write `Items: 3`.

| | |
|---|---|
| **Category** | Internationalization: wording |
| **Origin** | Unicode CLDR plural rules[^cldr-plurals]; Android quantity strings[^android-plurals] |
| **Plural categories** | **6** names: zero, one, two, few, many, other; "other" is required[^cldr-plurals] |
| **How many a language uses** | "Some languages have two forms, like English; some languages have only a single form; and some languages have multiple forms"[^cldr-plurals] |
| **English** | 2 forms: one ("1 day") and other ("2 days", "1.5 days")[^cldr-plural-chart] |
| **Arabic** | all 6 forms: zero, one, two, few, many, other[^cldr-plural-chart] |
| **Russian** | 4 forms: one (1, 21, 31…), few (2–4, 22–24…), many (0, 5–19, 100…), other (1.5)[^cldr-plural-chart] |
| **Japanese** | 1 form: other[^cldr-plural-chart] |
| **"one" is not just 1** | "A common mistake is to think that 'one' is only for only the number 1"[^cldr-plurals] |
| **Grammar only** | on Android the string is chosen "solely based on grammatical necessity"; in English a `zero` string is ignored even when the quantity is 0[^android-plurals] |
| **Way out** | quantity-neutral wording such as `Books: 1`[^android-plurals] |

# What it says

A **plural category** is a grammatical form a language uses for some set of numbers. The Unicode CLDR project (the shared data set most platforms use for language rules) names six.[^cldr-plurals] Each language uses some of them, and which numbers fall in which category differs by language.

So `if (n == 1) "item" else "items"` is right for English and wrong for many other languages. The platform plural feature takes the count and the language and picks the form.

Two limits. The category names are only labels: they do not mean what they seem to.[^cldr-plurals] And plural strings are for grammar, not for special cases. If you want "No messages" for zero in English, handle zero yourself; CLDR encourages implementations to allow a special message for 0.[^cldr-plurals][^android-plurals]

# Why it works

Plural grammar is not arithmetic. Some languages have a form for exactly two, some change form by the last digits of the number, and some have no plural at all. No rule written for one language predicts another, which is why the rules live in shared data and not in app code.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** cart | `n + " item" + (n > 1 ? "s" : "")` | Platform plural message with a form per category[^cldr-plurals] | Correct grammar for every count in every language |
| **Mobile app** inbox | Only "one" and "other" strings supplied for a language that needs more | All categories that language uses are translated[^cldr-plurals] | No wrong word endings at 2, 5 or 11 |
| **Dashboard** counter | A sentence with a count in the middle | `Open tasks: 5`[^android-plurals] | Nothing to inflect; fits a narrow tile |
| **Desktop app** empty state | `zero` plural string used for "No files" in English, which never shows | Zero handled as its own message[^android-plurals] | The empty state actually appears |
| **Shared public terminal** receipt line | "1 copies" | Plural rules, or `Copies: 1` | No grammar error on a printed record |

# Visual

```
count →  0     1     2     3..10    11..99    100
English   other one   other other    other     other      (2 forms)
Arabic    zero  one   two   few      many      other      (6 forms)
Japanese  other other other other    other     other      (1 form)

safe everywhere:   Items: 3
```

# How to apply

- Use the platform plural feature for every message with a count.
- Keep the number placeholder in every form, including "one".[^android-plurals]
- Keep all forms of a message parallel: same sentence, only the forced changes.[^cldr-plurals]
- Handle "none" as a separate message.
- Where space is tight or the count changes often, use `Label: count`.
- Test with 0, 1, 2, 5, 11, 21 and 100 in a language with several forms. In Russian these fall into three different forms.[^cldr-plural-chart]

# Common mistakes

- **Hard-coding "one" as n = 1.** In some languages other numbers share that form.[^cldr-plurals]
- **Using plural strings for non-grammar cases,** such as a different message above 99.[^android-plurals]
- **Supplying only the forms English needs.**
- **Building the plural by adding a suffix.**

# Slop tell

"(s)" in labels, such as "item(s)", and `count == 1` checks in view code. Either needs a stated reason.

# Related

- [Translatable Strings](/copy/translatable-strings.md) — whole strings and placeholders.
- [Dates, Numbers and Currency by Locale](/copy/dates-numbers-and-currency-by-locale.md) — the number itself is formatted by locale too.
- [Text Expansion in Translation](/layout/text-expansion-in-translation.md) — plural forms differ in length.

[^cldr-plurals]: Unicode CLDR, Plural Rules.
[^android-plurals]: Android Developers, String resources, Quantity strings (plurals).
[^cldr-plural-chart]: Unicode CLDR, Language Plural Rules chart; English, Arabic, Russian, Polish and Japanese rows read 2026-12-08.
