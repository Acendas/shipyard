---
type: Design System Rule
title: "Short Rules File and a Separate Decision Log"
description: "Design system practice: keep the working rules in one short file that loads only for UI work, and keep the history of decisions and superseded rules in a separate log."
tags: [consistency, patterns, copy]
status: draft
generated: { by: claude-code/claude-fable-5-2, at: 2026-12-08T21:22:19Z }
basis: house-rule
check: { method: manual, deterministic: false, how: "the rules file states only current rules; superseded wording and decision history live in a separate file" }
platforms: [all]
---

> **Rule:** the rules file says what is true now; who decided, when, and what it replaced goes in a log.

| | |
|---|---|
| **Category** | Design systems: documentation |
| **Origin** | House rule of this bundle, drawn from field observations; no outside study |
| **Rules file** | current rules only, grouped by topic, short enough to read before every change |
| **Decision log** | dated entries: what changed, who decided, what it replaced, why |
| **Long form** | reasoning, figures and prototypes live in a handbook the rules file points to |
| **Scoped loading** | the rules load for the files they govern, not for all work |
| **Key numbers** | none |

# What it says

A rules file earns its keep only if people, and coding assistants, read it before they change something. That needs it to be short and current.

The failure pattern is slow. A rule changes, and the new wording is added beside the old with a note: "superseded", "decided on this date", "replaces the line above". After a few months each rule is a paragraph of history, and the current rule is hard to find. In one of the two projects behind this page the short rules file grew to many times the length of the other's, partly for this reason and partly because it holds more rules.

Split by job.

| File | Answers | Changes how |
|---|---|---|
| Rules | What must I do now? | Edited in place; old wording removed |
| Decision log | Why is it like this? | Append only, dated |
| Handbook | How does it look and why does it work? | Rebuilt from the same data |

**Scoped loading** means the rules are attached to the files they govern. Work on drawing or screen code brings the UI rules in; other work does not carry them.

# Why it works

Reading cost decides whether a rule is followed. Every extra line of history lowers the chance the current rule is seen. The history still matters, for the day someone asks why, so it is kept, in a place that does not sit between the reader and the rule.

# Examples

| Scenario | ❌ Breaks it | ✅ Follows it | What changes for the user |
|---|---|---|---|
| **Website** spacing rule | "Margin is 16 (was 12, superseded in March, see note; partly reverted for forms)" | Rules file: the current margin. Log: three dated entries | A newcomer reads one line |
| **Mobile app** colour decision | A long argument about brand red pasted under the colour table | One line in the rules; the argument in the log | The table stays scannable |
| **Dashboard** assistant instructions | All design rules loaded for every task, including database work | Rules attached to the view files only | The rules are read when they matter |
| **Desktop app** handbook | The rules file tries to hold figures and long reasoning | A short rules file that links to the handbook page | Quick answers stay quick |
| **Shared public terminal** exception | A one-off exception written into the general rule | The rule stays general; the exception is a named, dated log entry and a narrow check | Exceptions do not erode the rule |

# Visual

```
❌ one file                              ✅ three files

rule A (superseded, see below)          rules      A. B. C.            (short, current)
rule A v2 (decided 12 May)              log        12 May: A changed…  (append only)
rule A v2 exception (owner, 3 Jun)      handbook   figures, reasoning  (generated)
rule B …
```

# How to apply

- Write each rule once, in the present tense.
- When a rule changes, replace it. Move the old wording to the log.
- Date every log entry and name who decided.
- Keep reasoning and figures in a handbook; link to it from the rules file.
- Attach the rules to the files they govern.
- State hard rules as a short numbered list at the top.
- Re-read the rules file end to end now and then; if it takes long, prune it.

# Common mistakes

- **"Superseded" notes left in the rules file.**
- **Decisions recorded only in chat or commit messages.**
- **One file trying to be rules, log and handbook.**
- **Rules loaded everywhere,** so they are skimmed everywhere.

# Slop tell

A rules document that reads like meeting minutes. Any history inside the rules file needs a stated reason.

# Related

- [Every Rule Names Its Enforcer](/design-systems/every-rule-names-its-enforcer.md) — ids make short rules possible.
- [Separate Change and Review Procedures](/design-systems/change-and-review-procedures.md) — the procedures that read the rules.
- [Cognitive Load](/laws/cognitive-load.md) — why length costs.


