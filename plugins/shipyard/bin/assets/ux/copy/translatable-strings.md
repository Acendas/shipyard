---
type: Copy Rule
title: "Translatable Strings (No Glued Sentences)"
description: "Internationalization and localization (i18n): write every message as one whole string with named placeholders, never glue sentence fragments together in code, and tell the translator where each string appears."
tags: [copy, patterns, web, android]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:03:24Z }
basis: standard
check: { method: manual, deterministic: false, how: "no user-visible sentence is assembled from fragments in code; every string has translator context" }
platforms: [all]
sources:
  - id: w3c-composite
    resource: https://www.w3.org/International/articles/composite-messages/
    title: "Working with Composite Messages (W3C Internationalization)"
    author: team:w3c-i18n
  - id: android-localization
    resource: https://developer.android.com/guide/topics/resources/localization
    title: "Localize your app (Android Developers)"
    author: team:google-android
  - id: android-pseudolocales
    resource: https://developer.android.com/guide/topics/resources/pseudolocales
    title: "Test your app with pseudolocales (Android Developers)"
    author: team:google-android
  - id: w3c-text-reuse
    resource: https://www.w3.org/International/articles/text-reuse/
    title: "Re-using Strings in Scripted Content (W3C Internationalization)"
    author: team:w3c-i18n
---

> **Rule:** one message, one whole string: never build a sentence from pieces in code, because other languages put the pieces in a different order.

| | |
|---|---|
| **Category** | Internationalization: wording |
| **Origin** | W3C Internationalization, "Working with Composite Messages"[^w3c-composite]; Android localization guidance[^android-localization] |
| **No hard-coded text** | "don't hardcode any strings"[^android-localization] |
| **Placeholders** | each variable is "uniquely identified" so the translator can reorder them[^w3c-composite] |
| **Prefer label and value** | "Use a topic-comment approach whenever possible", for example `Books: 3` in place of a sentence[^w3c-composite] |
| **Numbers** | "Numeric substrings do not work well in sentence-like arrangements"[^w3c-composite] |
| **Context** | for every string, say what it is for and where it appears; mark text that must not be translated[^android-localization] |
| **How to test** | a pseudolocale shows concatenation as "one message split across two or more brackets" and shows hard-coded strings as unaccented text[^android-pseudolocales] |
| **Key numbers** | none |

# What it says

A **composite message** is text built at run time from fixed words plus values, such as a name or a count.

The trap is assuming English word order. Code like `"Delete " + count + " files from " + folder` fixes the order of the parts. A translator can change the words but not the code, so a language that needs the folder first cannot be written correctly.[^w3c-composite]

Two fixes. Keep the whole sentence in one string with named placeholders the translator can move.[^w3c-composite] Or avoid the sentence: a **topic-comment** layout puts a fixed label first and the value after it.[^w3c-composite]

Gender and agreement cause the same problem: a word inserted into a sentence may force other words to change. W3C suggests separate strings or the topic-comment layout.[^w3c-composite]

# Why it works

Grammar differs between languages in word order, gender, case and agreement. A translator who sees only the fragment "from" cannot know what comes before or after it. Whole strings give the translator the full thought to translate. Context notes prevent the classic errors where one English word has two meanings, such as a verb and a noun.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** file list | `"Showing " + n + " of " + total + " results"` built in code | One string: `Showing {shown} of {total} results`, or `Results: {shown} / {total}`[^w3c-composite] | Translators can reorder the numbers to fit their grammar |
| **Mobile app** greeting | `"Welcome, " + name + "!"` with the comma and order fixed in code | One string with a `{name}` placeholder and a note: "shown on the home screen after sign-in"[^android-localization] | The greeting reads naturally in each language |
| **Dashboard** status line | "3 new" and "messages" translated as two separate strings | One string per message; or label and value: `New messages: 3`[^w3c-composite] | No broken agreement between number and noun |
| **Desktop app** button | The word "Open" reused for a button (verb) and a status (adjective) | Two strings: a reused string "must not refer to more than one text, graphic or conceptual context"[^w3c-text-reuse] | Each place gets the right word in languages where they differ |
| **Shared public terminal** receipt | Product names run through translation and changed | Product names marked as do-not-translate[^android-localization] | Names stay recognisable |

# Visual

```
❌ glued in code                      ✅ one string, named placeholders

"Delete " + n + " files from " + f     "Delete {count} files from {folder}"
   │        │        │       │               a translator may reorder:
   fixed order: cannot change             "{folder}: {count} … "   (folder first)

✅ or label and value (topic-comment)

   Folder:  Reports
   Files to delete:  3
```

# How to apply

- Put every user-visible string in a resource file. None in code.
- Write complete sentences with named placeholders. Never join fragments.
- Where a value is a number or a changing word, prefer `Label: value`.
- Reuse a string only where it is "always used in exactly the same context".[^w3c-text-reuse]
- Add a note to each string: what it is for and where it appears.
- Mark names, codes and other text that must stay untranslated.
- Run a pseudolocale build and look for split brackets and unaccented text.[^android-pseudolocales]

# Common mistakes

- **Adding "s" in code** to make a plural. See [Plurals in Translation](/copy/plurals-in-translation.md).
- **Text inside images.** It cannot be translated or resized.
- **Positional placeholders the translator cannot reorder.**
- **Sending strings with no context,** then blaming the translation.

# Slop tell

Sentences assembled with string concatenation and English-only helper words such as "of", "from" and "by" stored as their own strings. Any sentence built from fragments needs a stated reason.

# Related

- [Plurals in Translation](/copy/plurals-in-translation.md) — counts need more than "one" and "many".
- [Text Expansion in Translation](/layout/text-expansion-in-translation.md) — translated strings get longer.
- [Right-to-Left Layout](/layout/right-to-left-layout.md) — placeholders inside right-to-left text.
- [Mental Model](/laws/mental-model.md) — wording should match how each audience talks.

[^w3c-composite]: W3C Internationalization, Working with Composite Messages.
[^android-localization]: Android Developers, Localize your app.
[^android-pseudolocales]: Android Developers, Test your app with pseudolocales.
[^w3c-text-reuse]: W3C Internationalization, Re-using Strings in Scripted Content.
