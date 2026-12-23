export const meta = {
  name: 'story-review',
  description: 'Per-story spec review then gap analysis, read-only, pipelined per story',
  whenToUse: 'Called by /ship-execute per-story review when review.workflow is true and several stories complete in one wave.',
  phases: [{ title: 'Spec review' }, { title: 'Gap analysis' }],
}
// args: { stories: string[], base_ref, head_ref, data_dir, model?, effort?, tester?: boolean, sweep?: { [story]: { files: string[], tests?: string[], prior_findings?, fix_diff?, not_read_earlier?: string[], endings?: [{ step, endings: string[] }] } } }
// sweep[story] is `shipyard-data story-review files <story> --json`. Each result keeps read/not_read so
// `story-review record --returns` can store the round's coverage (save each result as a .json file).
// tester: true adds ONE tester per story beside the spec reviewer (round 1): the story's test files
// only, read against the scenarios. Never a second run of the same reviewer.
const COVER = { read: { type: 'array', items: { type: 'string' } }, not_read: { type: 'array', items: { type: 'string' } } }
const SPEC = { type: 'object', properties: { ...COVER, status: { type: 'string' }, met: { type: 'number' }, partial: { type: 'number' }, missing: { type: 'number' }, over_built: { type: 'number' }, findings: { type: 'array', items: { type: 'string' } } }, required: ['status', 'met', 'partial', 'missing', 'over_built', 'read', 'not_read'] }
const GAPS = { type: 'object', properties: { ...COVER, gaps: { type: 'array', items: { type: 'string' } }, self_review_failed: { type: 'array', items: { type: 'string' } } }, required: ['gaps', 'read', 'not_read'] }
const a = args || {}
const sweep = (story) => {
  const w = (a.sweep || {})[story]
  if (!w) return ''
  const lines = [` Files to sweep: ${(w.files || []).join(', ') || 'unknown, sweep the whole diff'}.`]
  if (w.prior_findings) lines.push(` Prior findings: ${w.prior_findings}.`)
  if (w.fix_diff) lines.push(` Fix diff: ${w.fix_diff}. Fix diff check: for each fix, what it changed beyond its finding.`)
  if ((w.not_read_earlier || []).length) lines.push(` Not read by an earlier round: ${w.not_read_earlier.join(', ')}.`)
  if ((w.endings || []).length) lines.push(` Endings to check: ${w.endings.map((e) => `${e.step}: ${(e.endings || []).join(' ; ')}`).join(' | ')} (each needs code and a test).`)
  return lines.join('')
}
const SHAPE = ' Put every sweep file you opened in read, and each one you did not in not_read as "<path> (<reason>)". Report every finding, not a selection: findings as "<path>:<line> [kind:defect|tidy|criterion|choice] [class:<slug>] <summary>" (a criterion, one more case to prove on code with no defect, also carries [concern:tests]; a choice is a behaviour the story does not pick: give the input, what the code does and each reading, and recommend no fix).'
const base = (story) => `Scope: feature. Target IDs: [${story}]. Base ref: ${a.base_ref}. Head ref: ${a.head_ref}. Data dir: ${a.data_dir}.${sweep(story)}${SHAPE}`
const testerBrief = (story, tests) => `Scope: feature. Perspective: tester. Target IDs: [${story}]. Base ref: ${a.base_ref}. Head ref: ${a.head_ref}. Data dir: ${a.data_dir}. Files to sweep: ${tests.join(', ')}. Read only these test files against the story's scenarios, with the checklist of your "Scope step" section. Run nothing: no build and no test.${SHAPE}`
const opts = (o) => { if (a.model) o.model = a.model; if (a.effort) o.effort = a.effort; return o }
const testsOf = (story) => (((a.sweep || {})[story] || {}).tests || [])
const out = await pipeline(a.stories || [],
  (story) => {
    const spec = agent(base(story), opts({ label: `spec:${story}`, phase: 'Spec review', schema: SPEC, agentType: 'shipyard:shipyard-spec-reviewer' }))
    if (!a.tester || !testsOf(story).length) return spec.then((s) => (s == null ? null : { spec: s, tester: null }))
    const tester = agent(testerBrief(story, testsOf(story)), opts({ label: `tester:${story}`, phase: 'Spec review', schema: SPEC, agentType: 'shipyard:shipyard-spec-reviewer' }))
    return Promise.all([spec, tester.then((t) => (t == null ? null : { ...t, perspective: 'tester' })).catch(() => null)]).then(([s, t]) => (s == null ? null : { spec: s, tester: t }))
  },
  (first, story) => agent(`${base(story)} Spec-review findings: ${JSON.stringify(first.spec)}.`,
    opts({ label: `gaps:${story}`, phase: 'Gap analysis', schema: GAPS, agentType: 'shipyard:shipyard-gap-analyst' })).then((gaps) => ({ story, spec: first.spec, tester: first.tester, gaps })))
return out.filter(Boolean)
