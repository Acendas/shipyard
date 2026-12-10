export const meta = {
  name: 'review-scan',
  description: 'Read-only Shipyard review scanners, one agent per concern (scale rides with bugs), findings normalized by schema',
  whenToUse: 'Called by /ship-review Stage 0a when review.workflow is true. Read-only; the CLI stays the ledger.',
  phases: [{ title: 'Scan' }],
}
// args: { dimensions: string[], target_ids: string[], base_ref, head_ref, data_dir, project_rules_path?, quality_standards_path?, model?, effort? }
const FINDINGS = { type: 'object', properties: { findings: { type: 'array', items: { type: 'object',
  properties: { title: { type: 'string' }, severity: { type: 'string' }, files: { type: 'array', items: { type: 'string' } },
    required_validation: { type: 'array', items: { type: 'string' } }, confidence: { type: 'number' }, source: { type: 'string' },
    case: { type: 'string' } },
  required: ['title', 'severity', 'files', 'confidence', 'source', 'case'] } },
  assumed_load: { type: 'string' } }, required: ['findings'] }
const a = args || {}
const asked = Array.isArray(a.dimensions) && a.dimensions.length ? a.dimensions : ['security', 'bugs', 'silent-failures', 'patterns', 'tests', 'spec']
// scale gets no scanner of its own: it rides with bugs, so a scan costs the same number of agents as before.
const dims = asked.filter((d) => !(d === 'scale' && asked.includes('bugs')))
const brief = (dim) => {
  const concerns = dim === 'bugs' ? ['bugs', 'scale'] : [dim]
  const source = concerns.length > 1 ? 'the concern of each finding ("bugs" or "scale")' : `"${dim}"`
  const load = concerns.includes('scale') ? ' Put the load you assumed for scale in assumed_load.' : ''
  return `Concerns: ${concerns.join(', ')}. Return findings with confidence >= 80 only; source = ${source}. Put each finding's case in \`case\`.${load}`
}
// The scanner reads its Verify lists from these files, and cannot find them itself. Project rules are said as
// "none" when there are none, because the reviewer returns BLOCKED on a parameter that is simply missing.
const rules = [].concat(a.project_rules_path || []).join(', ') || 'none'
const paths = `Project rules: ${rules}.${a.quality_standards_path ? ` Quality standards: ${a.quality_standards_path}.` : ''}`
const opts = (dim) => {
  const o = { label: `scan:${dim}`, phase: 'Scan', schema: FINDINGS, agentType: 'shipyard:shipyard-code-reviewer' }
  if (a.model) o.model = a.model
  if (a.effort) o.effort = a.effort
  return o
}
phase('Scan')
const results = await parallel(dims.map((dim) => () => agent(
  `Scope: sprint. Target ids: ${(a.target_ids || []).join(', ')}. Base ref: ${a.base_ref}. Head ref: ${a.head_ref}. Data dir: ${a.data_dir}. ${paths} ${brief(dim)}`,
  opts(dim))))
const dropped = dims.filter((_, i) => results[i] === null)
if (dropped.length) log(`${dropped.length} scanner(s) returned nothing (${dropped.join(', ')}) — the caller re-runs those through the plain dispatch`)
const load = results.map((r) => r && r.assumed_load).find(Boolean)
return { findings: results.filter(Boolean).flatMap((r) => r.findings), dropped, ...(load ? { assumed_load: load } : {}) }
