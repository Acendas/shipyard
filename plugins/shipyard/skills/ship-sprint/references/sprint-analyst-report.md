# Sprint Analyst Report — Dispatch Prompt and Schema

This file documents how `/ship-sprint` Step 3 delegates per-feature research to subagents.

## Dispatch model

For each selected feature, spawn one `general-purpose` subagent **in parallel** (single message, N tool calls).

The analyst role is single-use to ship-sprint, so the prompt template is inline (not a Layer-2 capability skill). Substitute the literal SHIPYARD_DATA path before spawning.

**Model + effort (think)** — analysts do reasoning work: Run `shipyard-data resolve-model think` — one line `model=<m> effort=<e>`; pass each value as a string on the Agent call and OMIT any empty field (inherit). Never hardcode a literal. Log it once: `shipyard-data events emit dispatch_model_resolved role=<role> model=<model or inherit> effort=<effort>` (a logging failure never blocks the dispatch). Same values for each parallel `Agent(...)` call.

## Prompt template

```
Agent(subagent_type: "general-purpose", model: <model= from resolve-model think; omit if empty>, effort: <effort= from resolve-model think; omit if empty>, prompt: |
  You are a sprint analyst. Investigate one feature in depth and return a
  structured SPRINT ANALYST REPORT covering: architecture impact, files to
  modify, patterns to follow, reuse opportunities, strategy (clean addition /
  refactor / migration with named pattern), principles, anti-patterns,
  risks/gotchas, external doc URLs, and what the story reaches in the rest
  of the product (IMPACT).

  Feature ID: F<NNN>
  Feature path: <SHIPYARD_DATA>/spec/stories/F<NNN>-*.md
  Codebase context: <SHIPYARD_DATA>/codebase-context.md
  Project rules glob: .claude/rules/project-*.md and .claude/rules/learnings/*.md

  Use LSP first for code navigation (documentSymbol, findReferences,
  goToDefinition); fall back to Grep + WebSearch. Read the feature spec,
  its references, the codebase areas it touches, and relevant rules.

  Impact: search what this story's change reaches OUTSIDE the story:
  callers of every function, type, route or table it changes; files that
  the other stories of this sprint (<other story ids>) or stories in
  progress also change; data and config both read. End the report with
  a line `IMPACT:` and one JSON object:
    {"searched": ["<what you searched and what it found>", ...],
     "reaches": [{"path": "", "why": "", "owner": "<story id or empty>",
                  "risk": "low|medium|high",
                  "action": "covered by <step or story> | no change needed: <why> | follow-up: <id>"}]}
  Every reach gets one action. If the search found nothing, end instead
  with `IMPACT_NONE: <what you searched>`.

  Then return your structured report. READ-ONLY: no edits, no commits.
)
```

## Report schema

The reports cover:
- Architecture impact
- Files to modify
- Patterns to follow
- Reuse opportunities
- Strategy (clean addition / refactor / migration with named pattern)
- Principles
- Anti-patterns
- Risks / gotchas
- External docs (URLs)
- Impact (last, machine-read): one of the two forms below

```
IMPACT:
{"searched": ["callers of cartTotal: 3 in src/checkout/, 1 in src/emails/receipt.ts",
              "files of S013 (in this sprint): shares src/cart/types.ts"],
 "reaches": [
   {"path": "src/emails/receipt.ts", "why": "prints cartTotal; the total now includes tax",
    "owner": "S012", "risk": "medium", "action": "covered by S012 (add to touches)"},
   {"path": "src/cart/types.ts", "why": "S013 adds a field to CartLine",
    "owner": "S013", "risk": "high", "action": "covered by S012 foundation step; S013 depends on it"},
   {"path": "src/reports/daily.ts", "why": "sums totals; reads the stored total, not cartTotal",
    "owner": "", "risk": "low", "action": "no change needed: reads the stored value"}]}
```

```
IMPACT_NONE: a new settings screen; searched callers of the two new functions (none yet) and the files of S013 and S014 (no overlap)
```

`risk` is `low`, `medium` or `high`. `action` is `covered by <step or story>`, `no change needed: <why>`, or `follow-up: <id>`. `owner` is the story that changes the reached file, empty when none does. The shell records the block with `shipyard-data impact record` (plan-shared-steps.md Step 3.1).

## Low-confidence findings

The orchestrator validates low-confidence findings inline (LSP first, then Grep / WebSearch) before relying on them.
