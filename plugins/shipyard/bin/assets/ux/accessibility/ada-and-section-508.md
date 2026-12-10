---
type: Accessibility Rule
title: "ADA and Section 508 (US)"
description: "What two US laws say about digital accessibility as of December 2026: the ADA Title II web rule names WCAG 2.1 AA, Section 508 names WCAG 2.0 AA, and neither names WCAG 2.2."
tags: [accessibility, web, self-service]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T19:21:00Z }
basis: standard
check: { method: manual, deterministic: false, how: "the product owner has recorded which law applies and which WCAG version and level it names" }
platforms: [all]
sources:
  - id: doj-intro-ada
    resource: https://www.ada.gov/topics/intro-to-ada/
    title: "Introduction to the Americans with Disabilities Act"
    author: team:us-doj
  - id: doj-web-rule
    resource: https://www.ada.gov/resources/2024-03-08-web-rule/
    title: "Fact Sheet: New Rule on the Accessibility of Web Content and Mobile Apps Provided by State and Local Governments"
    author: team:us-doj
  - id: doj-web-guidance
    resource: https://www.ada.gov/resources/web-guidance/
    title: "Guidance on Web Accessibility and the ADA"
    author: team:us-doj
  - id: 508-ict
    resource: https://www.access-board.gov/ict/
    title: "Information and Communication Technology: Revised 508 Standards and 255 Guidelines"
    author: team:us-access-board
  - id: ada-standards
    resource: https://www.access-board.gov/ada/
    title: "ADA Accessibility Standards (U.S. Access Board edition)"
    author: team:us-access-board
  - id: wcag-overview
    resource: https://www.w3.org/WAI/standards-guidelines/wcag/
    title: "WCAG 2 Overview (W3C WAI)"
    author: team:w3c-wai
  - id: wcag22-rec
    resource: https://www.w3.org/TR/WCAG22/
    title: "Web Content Accessibility Guidelines (WCAG) 2.2, W3C Recommendation"
    author: team:w3c
---

> **Rule:** find out which law covers the product, then meet the WCAG version that law names; aiming at WCAG 2.2 AA also covers 2.1 and 2.0, except that 4.1.1 Parsing may still need reporting. This page is a summary, not legal advice.

| | |
|---|---|
| **Category** | Accessibility: law (United States) |
| **As of** | 8 December 2026. Dates and rules change; re-read the sources before relying on this page |
| **ADA structure** | five titles: I employment, II state and local government, III businesses open to the public, IV telecommunications, V other requirements[^doj-intro-ada] |
| **ADA Title II web rule** | applies to all state and local governments; "Web Content Accessibility Guidelines (WCAG) Version 2.1, Level AA is the technical standard" for web content and mobile apps[^doj-web-rule] |
| **Title II dates** | population 50,000 or more: **April 26, 2027**. Population 0 to 49,999 and special district governments: **April 26, 2028**. These dates reflect an extension published April 20, 2026[^doj-web-rule] |
| **ADA Title III (businesses)** | the ADA applies, but the Department of Justice "does not have a regulation setting out detailed standards"; WCAG and Section 508 are named as helpful guidance[^doj-web-guidance] |
| **Section 508** | mandatory for US federal agencies; electronic content must conform to Level A and AA of **WCAG 2.0**[^508-ict] |
| **Physical machines** | the ADA Standards and the 508 hardware chapter set reach, force, speech and character-size rules: see [Shared Public Terminal Accessibility](/accessibility/shared-terminal-accessibility.md) |

# What it says

The **ADA** (Americans with Disabilities Act) is a US civil rights law in five titles.[^doj-intro-ada] **Section 508** is a separate US rule for federal agencies.[^508-ict]

| Who you are | Rule that applies | WCAG version named |
|---|---|---|
| State or local government (web and mobile apps) | ADA Title II web rule[^doj-web-rule] | 2.1, Level AA |
| Business open to the public | ADA Title III[^doj-web-guidance] | none set by regulation |
| US federal agency, or selling to one | Section 508[^508-ict] | 2.0, Level A and AA |

The Title II rule lists five exceptions: archived web content, preexisting conventional electronic documents, third-party content not posted under an arrangement with the public body, individualized password-protected documents, and preexisting social media posts.[^doj-web-rule]

None of these rules names WCAG 2.2. W3C states that "content that conforms to WCAG 2.2 also conforms to WCAG 2.1 and WCAG 2.0".[^wcag-overview] One caveat: 2.2 removed 4.1.1 Parsing, and authors required by policy to conform to 2.0 or 2.1 "may need to continue to test and report 4.1.1".[^wcag22-rec] See [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md).

The ADA Standards themselves are issued by the Department of Justice and the Department of Transportation; the Access Board provides technical assistance.[^ada-standards]

# Why it works

Laws name a fixed version of a standard so that the requirement cannot change without a new rule. Standards move faster than laws, so the version in the law is usually older than the current one. Designing to the newest version keeps one design target while still satisfying each law.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** for a city service | Team assumes "ADA means WCAG 2.2" and schedules nothing | Team records: Title II, WCAG 2.1 AA, date by population size[^doj-web-rule] | The right standard is met by the right date |
| **Mobile app** for a county | Only the website is audited | App audited to the same standard; the rule covers mobile apps[^doj-web-rule] | App users are not left out |
| **Website** for a private shop | "No regulation names a standard, so nothing applies" | Team treats the ADA as applying and uses WCAG as the yardstick[^doj-web-guidance] | Customers with disabilities can buy; the business has a defensible target |
| **Desktop app** sold to a federal agency | Vendor quotes WCAG 2.2 only | Vendor also reports against the Revised 508 Standards[^508-ict] | The agency can buy it |
| **Shared public terminal** | Only the on-screen software is reviewed | Software to WCAG; cabinet to the reach, speech and tactile rules | A wheelchair user or blind user can finish the task |

# Visual

```
Who runs the service?
│
├─ state / local government ──> ADA Title II rule ──> WCAG 2.1 AA
├─ business open to public ───> ADA Title III ──────> no version in regulation
└─ federal agency ────────────> Section 508 ────────> WCAG 2.0 A + AA

Design target that covers all three:  WCAG 2.2 AA
(where a rule names 2.0 or 2.1, also report 4.1.1 Parsing)
```

# How to apply

- Write down who operates the product and which rule applies. Get legal confirmation; this page is not advice.
- Set WCAG 2.2 Level AA as the design target.
- Report conformance against the version the law names, including 4.1.1 Parsing where that version still has it.
- Include mobile apps in scope when the Title II rule applies.
- For physical machines, add the hardware rules on reach, speech output and tactile input.
- Re-check the dates and sources at the start of each project.

# Common mistakes

- **"The ADA requires WCAG 2.2."** No source read for this page says so.
- **"Title III has no standard, so the web is exempt."** The Department of Justice says the ADA applies to businesses open to the public.[^doj-web-guidance]
- **Treating Section 508 as covering everyone.** It is mandatory for federal agencies.[^508-ict]
- **Quoting the original Title II dates.** They were extended in April 2026.[^doj-web-rule]
- **Using this page outside the US.** Other countries have their own laws.

# Slop tell

"ADA compliant" printed on a product with no rule, no WCAG version and no date behind it. Any legal claim needs the named rule, the version it requires and the date it was checked.

# Related

- [WCAG 2.2 Overview](/accessibility/wcag-2-2-overview.md) — the standard the laws point to.
- [Shared Public Terminal Accessibility](/accessibility/shared-terminal-accessibility.md) — the hardware side of the ADA and Section 508.
- [Shared Public Terminal Layout](/layout/shared-terminal-layout.md) — reach and viewing dimensions.
- [Touch Target Size](/spacing/touch-target-size.md) — on-screen sizes, which these laws do not set.

[^doj-intro-ada]: U.S. Department of Justice, ADA.gov, Introduction to the Americans with Disabilities Act.
[^doj-web-rule]: U.S. Department of Justice, ADA.gov fact sheet on the Title II web and mobile app rule. Read 2026-12-08.
[^doj-web-guidance]: U.S. Department of Justice, ADA.gov, Guidance on Web Accessibility and the ADA (dated March 18, 2022). Read 2026-12-08.
[^508-ict]: U.S. Access Board, Revised 508 Standards (E101, E201, E205.4, 702.10.1, Chapter 4 Hardware: 402, 405, 407, 408).
[^ada-standards]: U.S. Access Board, ADA Accessibility Standards, introduction.
[^wcag-overview]: W3C WAI, WCAG 2 Overview.
[^wcag22-rec]: W3C, Web Content Accessibility Guidelines (WCAG) 2.2, W3C Recommendation (version dated 12 December 2024).
