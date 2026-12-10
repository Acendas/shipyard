---
type: Copy Rule
title: "Dates, Numbers and Currency by Locale"
description: "Internationalization and localization (i18n): 03/04/02 means three different dates in three regions; format dates, numbers, currency and sort order with the platform locale tools, and write month names when in doubt."
tags: [copy, forms, web, patterns]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:03:24Z }
basis: standard
check: { method: manual, deterministic: false, how: "no date, number or currency is formatted by hand-written patterns; all go through the platform locale formatter" }
platforms: [all]
sources:
  - id: w3c-date-format
    resource: https://www.w3.org/International/questions/qa-date-format
    title: "Date formats (W3C Internationalization)"
    author: team:w3c-i18n
  - id: w3c-number-format
    resource: https://www.w3.org/International/questions/qa-number-format
    title: "Number, currency, and unit formatting (W3C Internationalization)"
    author: team:w3c-i18n
  - id: mdn-numberformat
    resource: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat
    title: "Intl.NumberFormat (MDN Web Docs)"
    author: team:mdn
  - id: mdn-datetimeformat
    resource: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat
    title: "Intl.DateTimeFormat (MDN Web Docs)"
    author: team:mdn
  - id: mdn-collator
    resource: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Collator
    title: "Intl.Collator (MDN Web Docs)"
    author: team:mdn
---

> **Rule:** never format a date, number or price by hand: pass the value and the user's locale to the platform formatter, and spell out the month if any reader could misread it.

| | |
|---|---|
| **Category** | Internationalization: formats |
| **Origin** | W3C Internationalization on date and number formats[^w3c-date-format][^w3c-number-format]; platform locale formatters[^mdn-numberformat][^mdn-datetimeformat] |
| **Numeric dates** | MM/DD/YY is "unique to the United States"; "Most of Europe uses DD/MM/YY. Japan uses YY/MM/DD"[^w3c-date-format] |
| **Safe date forms** | ISO 8601 `2003-04-02`, or a month name and four-digit year: "2 April 2003"[^w3c-date-format] |
| **Same date, four locales** | en-US `12/19/2012`; en-GB `19/12/2012`; ko-KR `2012. 12. 19.`; ar-EG in Arabic digits[^mdn-datetimeformat] |
| **Same number, three locales** | 123456.789 → de-DE `123.456,789`; en-IN `1,23,456.789`; ar-EG in Arabic digits[^mdn-numberformat] |
| **Currency** | de-DE euro `123.456,79 €`; ja-JP yen `￥123,457` (the yen has no minor unit)[^mdn-numberformat] |
| **Symbol is not a currency** | "$" can mean US dollar, Canadian dollar, Mexican peso and others[^w3c-number-format] |
| **Sort order** | `ä` sorts with `a` in German and after `z` in Swedish[^mdn-collator] |

# What it says

A **locale** is a language plus regional conventions, such as German as used in Germany.

Regions disagree on almost every format. The date 03/04/02 is March, April or 2003 depending on who reads it.[^w3c-date-format] The decimal mark is a period in some regions and a comma in others, and digits are grouped in threes, in twos after the first three, or with spaces.[^w3c-number-format] Some locales use their own digit shapes.[^mdn-numberformat] The currency symbol goes before or after the amount.[^w3c-number-format]

Every platform has a formatter that knows these rules. Give it the raw value and the locale. For dates shown to a mixed audience, W3C says it is "usually best to use explicit month names and 4-digit years".[^w3c-date-format]

Sorting is also local: alphabetical order is not the same in every language.[^mdn-collator]

# Why it works

People read a format through the habit of their own region and do not notice the ambiguity. A misread date or a price off by a factor of a thousand is a real error, not a style problem. This is [Jakob's Law](/laws/jakobs-law.md) applied to formats: people expect the pattern they see everywhere else.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** booking confirmation | "Your appointment: 03/04/26" | "3 April 2026"[^w3c-date-format] | No reader turns up a month early or late |
| **Mobile app** price | `"$" + amount.toFixed(2)` for every user | Currency formatter with the currency code and the user's locale[^mdn-numberformat] | Right symbol position, separators and decimals |
| **Dashboard** large numbers | `1,234,567.89` hard-coded | Number formatter per locale[^mdn-numberformat] | A reader used to `1.234.567,89` does not misread it |
| **Desktop app** contact list | Sorted by character code, so accented names fall at the end | Locale-aware sort[^mdn-collator] | Names appear where that language's readers look for them |
| **Website** shop with several currencies | "$20" with no country | Currency code or name shown where the symbol is shared[^w3c-number-format] | Buyers know which dollar they are paying |

# Visual

```
one value, many correct displays

date 2012-12-19      en-US  12/19/2012
                     en-GB  19/12/2012
                     ko-KR  2012. 12. 19.

number 123456.789    de-DE  123.456,789
                     en-IN  1,23,456.789

safe for mixed readers:  19 December 2012
```

# How to apply

- Store dates and numbers as raw values. Format only at display time.
- Use the platform locale formatter for dates, times, numbers, percentages, currency and units.
- Show month names and four-digit years where readers from several regions see the same text.
- Store the currency code with every amount. Never infer currency from locale.
- Sort and search lists with locale-aware comparison.
- Accept input in the user's own format: see [Postel's Law](/laws/postels-law.md).
- For times, see [Time Zones](/copy/time-zones.md).

# Common mistakes

- **Letting the translator fix the date format.** W3C warns against leaving it to translation; use formatting code.[^w3c-date-format]
- **Treating language as region.** The same language is used with different formats in different countries.
- **Converting currency by changing the symbol.**
- **Parsing a formatted number back** with rules from another locale.

# Slop tell

Hand-written patterns such as `MM/DD/YYYY` and `"$" + value`, copied from a single-market product. Any hard-coded format needs a stated reason.

# Related

- [Time Zones](/copy/time-zones.md) — the time half of dates.
- [Postel's Law](/laws/postels-law.md) — accept many input formats, show one clear one.
- [Jakob's Law](/laws/jakobs-law.md) — people expect their own region's formats.
- [Language and Region Selection](/navigation/language-and-region-selection.md) — how the locale is chosen.

[^w3c-date-format]: W3C Internationalization, Date formats.
[^w3c-number-format]: W3C Internationalization, Number, currency, and unit formatting.
[^mdn-numberformat]: MDN Web Docs, Intl.NumberFormat examples.
[^mdn-datetimeformat]: MDN Web Docs, Intl.DateTimeFormat examples.
[^mdn-collator]: MDN Web Docs, Intl.Collator examples.
