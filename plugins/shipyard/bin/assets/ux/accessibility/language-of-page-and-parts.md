---
type: Accessibility Rule
title: "Language of Page and Parts (WCAG 3.1.1, 3.1.2)"
description: "Internationalization and localization (i18n) and accessibility: declare the language of every page and of any passage in another language, so screen readers pronounce it correctly and fonts match the script."
tags: [accessibility, web, patterns, typography]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T20:08:50Z }
basis: standard
check: { method: dom, deterministic: true, how: "the root element has a well-formed language attribute (a person must judge that it matches the text and that passages in another language are tagged)" }
platforms: [all]
sources:
  - id: wcag22-311
    resource: https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html
    title: "Understanding Success Criterion 3.1.1: Language of Page (WCAG 2.2)"
    author: team:w3c-wai
  - id: wcag22-312
    resource: https://www.w3.org/WAI/WCAG22/Understanding/language-of-parts.html
    title: "Understanding Success Criterion 3.1.2: Language of Parts (WCAG 2.2)"
    author: team:w3c-wai
  - id: w3c-lang-decl
    resource: https://www.w3.org/International/questions/qa-html-language-declarations
    title: "Declaring language in HTML (W3C Internationalization)"
    author: team:w3c-i18n
  - id: w3c-lang-tags
    resource: https://www.w3.org/International/questions/qa-choosing-language-tags
    title: "Choosing a language tag (W3C Internationalization)"
    author: team:w3c-i18n
  - id: w3c-css-lang
    resource: https://www.w3.org/International/questions/qa-css-lang
    title: "Styling using language attributes (W3C Internationalization)"
    author: team:w3c-i18n
---

> **Rule:** say in code what language the page is in, and mark any passage in a different language.

| | |
|---|---|
| **Category** | Accessibility: understandable |
| **Origin** | WCAG 2.2 SC 3.1.1 and 3.1.2[^wcag22-311][^wcag22-312]; W3C Internationalization guidance on declaring language[^w3c-lang-decl] |
| **Language of Page (A)** | "The default human language of each web page can be programmatically determined"[^wcag22-311] |
| **Language of Parts (AA)** | "The human language of each passage or phrase in the content can be programmatically determined"[^wcag22-312] |
| **Exceptions to 3.1.2** | "proper names, technical terms, words of indeterminate language", and words that are part of the everyday speech of the surrounding text[^wcag22-312] |
| **How, on the web** | "Always use a language attribute on the html tag"; for a passage, "add a language attribute to an element surrounding that content"[^w3c-lang-decl] |
| **Tag length** | "keep your language tag as short as possible"; add a region only if it distinguishes something needed[^w3c-lang-tags] |
| **Not with CSS** | "it is not possible to declare the language of text using CSS"[^w3c-lang-decl] |
| **Key numbers** | none |

# What it says

A **language tag** is a short code such as `en`, `fr` or `ja` that tells software what language a piece of text is in.

Software uses it for three things: a screen reader picks the right voice and pronunciation, the browser picks suitable fonts and hyphenation, and translation tools know what they are reading.

Two levels. The whole page gets one default language (Level A).[^wcag22-311] Any passage in another language gets its own tag (Level AA).[^wcag22-312] A language menu is the common case: each language name is in a different language, so each needs its own tag.[^wcag22-312]

Styling can follow the tag. W3C recommends the `:lang` selector to set fonts, sizes and line heights per language.[^w3c-css-lang]

Language is not direction. Right-to-left text also needs a direction setting.[^w3c-lang-decl]

# Why it works

A screen reader set to one language reads another language's words with the wrong sounds, which can make them impossible to understand. Sighted readers switch languages without noticing; software cannot unless the code says so.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** translated page | Page translated but the root still says English | Root language attribute matches the page language[^w3c-lang-decl] | A screen reader speaks with the right voice |
| **Website** language menu | "Deutsch", "français" and "日本語" with no language marks | Each name tagged with its own language[^wcag22-312] | Each name is pronounced correctly |
| **Mobile app** quote in another language | A foreign-language quote read with the app language's pronunciation | The quote marked with its language | The quote is understandable when read aloud |
| **Dashboard** mixed-script text | One font stack for every script; some characters fall back to a mismatched font | Fonts chosen per language with `:lang`[^w3c-css-lang] | Text in each script looks deliberate and legible |
| **Desktop app** help page | Language declared in a meta tag only | Language attribute on the root element; W3C says never to use the `Content-Language` meta element for this[^w3c-lang-decl] | Assistive technology finds the language |

# Visual

```
<html lang="en">                         page language (3.1.1, Level A)
  ...
  <a lang="de" href="/de/">Deutsch</a>   passage language (3.1.2, Level AA)
  <a lang="fr" href="/fr/">français</a>
  ...
</html>

no tag  →  screen reader reads "français" with English sounds
```

# How to apply

- Set the language on the root of every page or screen.
- Change it when the user switches language.
- Tag passages, quotes and menu items in another language.
- Skip names, technical terms and loanwords in everyday use.
- Use the shortest tag that is correct.
- Set direction separately for right-to-left text.
- Check with a screen reader in at least two languages.

# Common mistakes

- **Leaving the template's default language** on translated pages.
- **Using a country code as a language code.**
- **Tagging every foreign name.** Proper names are excepted.
- **Using the language tag to set direction.**

# Slop tell

`lang="en"` copied from a starter template onto every page, whatever its language. A fixed language value needs a stated reason.

# Related

- [Screen Reader Semantics](/accessibility/screen-reader-semantics.md) — what else the code must say.
- [Language and Region Selection](/navigation/language-and-region-selection.md) — the language menu.
- [Right-to-Left Layout](/layout/right-to-left-layout.md) — direction is set separately.
- [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md) — levels A and AA.

[^wcag22-311]: W3C WAI, Understanding SC 3.1.1 Language of Page, WCAG 2.2.
[^wcag22-312]: W3C WAI, Understanding SC 3.1.2 Language of Parts, WCAG 2.2.
[^w3c-lang-decl]: W3C Internationalization, Declaring language in HTML.
[^w3c-lang-tags]: W3C Internationalization, Choosing a language tag.
[^w3c-css-lang]: W3C Internationalization, Styling using language attributes.
