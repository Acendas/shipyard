# Task Technical Notes Template

This is the canonical template for the `## Technical Notes` section in every step file. The orchestrator reads this file once during sprint planning, fills it in per task, and writes the result into the step file. **Do not echo this template back into conversation** — write it directly to the step file via the Write tool.

```markdown
## Technical Notes

### Implementation Context

**Architecture**
- Layers touched: [e.g., UI → API → service → DB]
- Blast radius: [what else could break if this changes]
- Boundaries crossed: [e.g., client/server, service/service]
- Shared contracts affected: [interfaces, schemas, APIs that other code depends on]

**Files to modify**
- [exact path] — [what changes needed]

**Patterns to follow**
- [file path] — [what to mirror] (confidence: HIGH)

**Strategy**
- [refactoring/migration approach if touching existing code — e.g., "Extract interface first, then swap implementation"]
- [incremental steps — what can be shipped independently]
- [rollback plan — what to revert if this fails]

**Principles**
- [specific design principles that apply — e.g., "Depend on the abstraction (PaymentProvider), not the implementation (Stripe)"]

**Don't do**
- [anti-pattern for this specific context] — [why and what to do instead]

**Don't hand-roll**
- [problem] → use [existing library/utility] instead (confidence: HIGH)

**Docs & references**
- [URL] — [what to read, specific section] (confidence: HIGH/MEDIUM)

**Gotchas**
- [common mistake] — [how to avoid] (confidence: HIGH/MEDIUM/LOW)

**Cleanup**
- [dead code, unused imports, deprecated patterns, stale config to remove after this task]
- [temporary scaffolding from this task that must be removed later]
- [feature flags, TODO comments, or migration shims to clean up post-release]

**Code snippets**
- [exact code pattern to follow — copy-paste ready, with placeholders marked as `<PLACEHOLDER>`]
- [second pattern if multiple files need similar changes]

**First failing test:**
- [exact test file/name/assertion the builder must author first; it should fail before implementation]

## Test Strategy

**Verification steps**
- [ ] [specific check: "run X, expect Y"]
- [ ] [specific check: "open Z, verify W is visible"]
- [ ] [acceptance scenario Given/When/Then mapped to exact test assertion]

**Expected output**
- [what the task produces when done — e.g., "new file at src/lib/auth.ts with createSession() exported"]
- [observable behavior — e.g., "POST /api/login returns 200 with { token, expiresAt } on valid credentials"]
```

## Units and test steps (milestone cut, 4.1)

A unit's Technical Notes are short, because its contract is in the frontmatter (`gives:`, `uses:`, `rules:`). Write only:

```markdown
## Technical Notes

**What this file does** — [one or two lines]
**Code snippets** — [the pattern to mirror, from the codebase]
**Gotchas** — [only if real]
**Proved by:** [test step id] · [AC ids from proved_by]
```

The endings it must reach are its `endings:` line, not prose. No `First failing test:`, no Test Strategy: a unit writes no test and runs nothing. If a unit's notes need "decide", "choose" or "either", the plan is not finished: settle it before the step is written.

A test step's Technical Notes list one line per criterion it `proves:`: `AC-2 · tests/cart/total.test.ts · "adds the region's tax" · @e2e`, plus the signatures it calls, copied from the units' `gives:`.

## Confidence levels

- **HIGH** — verified in official docs or codebase.
- **MEDIUM** — multiple sources agree but not officially verified.
- **LOW** — single source or AI knowledge only.

## Style

Be prescriptive: "Use X", not "Consider X or Y" — the builder needs decisions, not options.
