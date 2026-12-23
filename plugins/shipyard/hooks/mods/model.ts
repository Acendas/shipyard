import type { Check, Epic, Loose, Nav, Release, Step, Story, Tab, View, Progress } from '../../types'

/** One line of a list. A head is a label the cursor skips. */
export type Row = {
  key: string
  id: string
  kind: 'epic' | 'story' | 'step' | 'release' | 'loose' | 'group' | 'check' | 'decision' | 'head'
  depth: number
  mark: string
  name: string
  title: string
  tail: string
  isDim: boolean
  canOpen: boolean
  isOpen: boolean
}

export const TABS: readonly Tab[] = ['spec', 'backlog', 'sprint', 'release', 'you']
export const TAB_LABEL: Record<Tab, string> = {
  spec: 'Spec',
  backlog: 'Backlog',
  sprint: 'Sprint',
  release: 'Release',
  you: 'You',
}

const FINISHED = new Set(['done', 'deployed', 'released', 'landed'])

export const isFinished = (status: string): boolean => FINISHED.has(status)

export function glyph(status: string): string {
  if (isFinished(status)) return '✓'
  if (status === 'in-progress') return '●'
  if (status === 'needs-attention' || status === 'blocked') return '!'
  if (status === 'parked' || status === 'rejected' || status === 'dropped') return '✕'
  if (status === 'proposed' || status === 'captured' || status === 'open') return '·'

  return '○'
}

/** `PROJ-123 (S012)` when the record has a ticket, as the CLI shows it. */
export const nameOf = (r: { id: string; ticket?: string }): string =>
  r.ticket === undefined ? r.id : `${r.ticket} (${r.id})`

export type Index = {
  epics: Map<string, Epic>
  stories: Map<string, Story>
  steps: Map<string, Step>
  loose: Map<string, Loose>
  releases: Map<string, Release>
}

export function indexOf(nav: Nav): Index {
  return {
    epics: new Map(nav.epics.map(e => [e.id, e])),
    stories: new Map(nav.stories.map(s => [s.id, s])),
    steps: new Map(nav.steps.map(s => [s.id, s])),
    loose: new Map([...nav.tasks, ...nav.ideas].map(l => [l.id, l])),
    releases: new Map(nav.versions.map(v => [v.name, v])),
  }
}

const head = (key: string, title: string): Row => ({
  key,
  id: '',
  kind: 'head',
  depth: 0,
  mark: '',
  name: '',
  title,
  tail: '',
  isDim: true,
  canOpen: false,
  isOpen: false,
})

function storyRow(s: Story, key: string, depth: number, mark: string, view: View): Row {
  const facts = [
    s.points === null ? '' : `${s.points} pts`,
    s.steps.length > 0 ? `${s.steps_done}/${s.steps.length} steps` : '',
    s.refined ? '' : 'not refined',
    s.kind === 'bug' ? 'bug' : '',
  ].filter(f => f !== '')

  return {
    key,
    id: s.id,
    kind: 'story',
    depth,
    mark,
    name: nameOf(s),
    title: s.title,
    tail: facts.join(' · '),
    isDim: isFinished(s.status),
    canOpen: s.steps.length > 0,
    isOpen: view.open[key] === true,
  }
}

function stepRow(p: Step, key: string, depth: number, tail: string): Row {
  return {
    key,
    id: p.id,
    kind: 'step',
    depth,
    mark: glyph(p.status),
    name: p.id,
    title: p.title,
    tail: [tail, p.fix ? 'fix' : '', p.needs_person === '' ? '' : `you: ${p.needs_person}`]
      .filter(f => f !== '')
      .join(' · '),
    isDim: isFinished(p.status),
    canOpen: false,
    isOpen: false,
  }
}

function withSteps(rows: Row[], s: Story, row: Row, ix: Index): void {
  rows.push(row)
  if (!row.isOpen) return
  for (const id of s.steps) {
    const p = ix.steps.get(id)
    if (p !== undefined) rows.push(stepRow(p, `${row.key}/${id}`, row.depth + 1, ''))
  }
}

function specRows(nav: Nav, view: View, ix: Index, hit: (r: Hit) => boolean): Row[] {
  const rows: Row[] = []
  const isFiltered = view.filter.trim() !== ''
  const groups: { epic: Epic | null; stories: Story[] }[] = nav.epics.map(epic => ({
    epic,
    stories: epic.stories.flatMap(id => ix.stories.get(id) ?? []),
  }))
  const orphans = nav.stories.filter(s => s.epic === '' || !ix.epics.has(s.epic))
  if (orphans.length > 0) groups.push({ epic: null, stories: orphans })

  for (const { epic, stories } of groups) {
    const key = `spec/${epic?.id ?? 'none'}`
    const isEpicHit = epic !== null && hit(epic)
    const shown = isEpicHit ? stories : stories.filter(hit)
    if (isFiltered && shown.length === 0 && !isEpicHit) continue
    const isOpen = isFiltered || view.open[key] === true
    const done = stories.filter(s => isFinished(s.status)).length

    rows.push({
      key,
      id: epic?.id ?? '',
      kind: epic === null ? 'group' : 'epic',
      depth: 0,
      mark: isOpen ? '▾' : '▸',
      name: epic === null ? '' : nameOf(epic),
      title: epic?.title ?? '(no epic)',
      tail: [`${done}/${stories.length}`, epic?.version ?? ''].filter(f => f !== '').join(' · '),
      isDim: epic !== null && isFinished(epic.status),
      canOpen: true,
      isOpen,
    })
    if (!isOpen) continue
    for (const s of shown) {
      withSteps(rows, s, storyRow(s, `${key}/${s.id}`, 1, glyph(s.status), view), ix)
    }
  }

  return rows
}

function backlogRows(nav: Nav, view: View, ix: Index, hit: (r: Hit) => boolean): Row[] {
  const rows: Row[] = []
  const section = (name: string, title: string, ids: string[], mark: (n: number) => string): void => {
    const stories = ids.flatMap(id => ix.stories.get(id) ?? []).filter(hit)
    if (stories.length === 0) return
    rows.push(head(`backlog/${name}`, title))
    // The number is the item's place among what is left to do (stories in the sprint or done are
    // not on this list), also while a filter hides its neighbours.
    stories.forEach(s => {
      withSteps(rows, s, storyRow(s, `backlog/${s.id}`, 0, mark(ids.indexOf(s.id)), view), ix)
    })
  }

  section(
    'ranked',
    nav.backlog.owner_order ? 'In your order' : 'In order, by score',
    nav.backlog.ranked,
    n => String(n + 1).padStart(2),
  )
  section('unranked', 'Approved, not placed yet', nav.backlog.unranked, () => ' +')
  section('proposed', 'Proposed', nav.backlog.proposed, () => ' ·')

  const waiting = nav.ideas.filter(i => ['captured', 'assessing', 'proposed'].includes(i.status))
  const ideas = waiting.filter(hit).sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }))
  if (ideas.length > 0) {
    rows.push(head('backlog/ideas', `${waiting.length} idea(s) waiting for a decision, newest first`))
  }
  for (const idea of ideas) {
    rows.push({
      key: `backlog/${idea.id}`,
      id: idea.id,
      kind: 'loose',
      depth: 0,
      mark: ' ·',
      name: nameOf(idea),
      title: idea.title,
      tail: idea.version,
      isDim: false,
      canOpen: false,
      isOpen: false,
    })
  }
  if (rows.length === 0) rows.push(head('backlog/empty', 'The backlog is empty.'))

  return rows
}

function sprintRows(nav: Nav, ix: Index, hit: (r: Hit) => boolean): Row[] {
  const rows: Row[] = []
  const add = (name: string, sprint: Nav['sprint'], label: string): void => {
    if (sprint === null) return
    rows.push(
      head(`${name}/top`, `${label} ${sprint.id} · ${sprint.status} · ${sprint.steps_done}/${sprint.steps} steps`),
    )
    if (sprint.goal !== '') rows.push(head(`${name}/goal`, `Goal: ${sprint.goal}`))
    for (const w of sprint.waves) {
      const steps = w.steps.flatMap(id => ix.steps.get(id) ?? [])
      const done = steps.filter(p => isFinished(p.status)).length
      rows.push(
        head(
          `${name}/wave-${w.wave}`,
          `Wave ${w.wave}${w.milestone ? ' (milestone)' : ''} · ${done}/${w.steps.length}`,
        ),
      )
      for (const p of steps.filter(hit)) {
        const story = ix.stories.get(p.story)
        rows.push(stepRow(p, `${name}/${p.id}`, 1, story === undefined ? p.story : nameOf(story)))
      }
    }
  }

  add('sprint', nav.sprint, 'Sprint')
  if (nav.sprint !== null) {
    const live: Row[] = []
    if (nav.stage !== null) live.push(head('sprint/stage', `Stage: ${nav.stage.stage} · ${nav.stage.status}`))
    if (nav.agents.length > 0) {
      live.push(
        head(
          'sprint/agents',
          `${nav.agents.length} agent(s) at work: ${nav.agents
            .slice(0, 6)
            .map(a => a.name)
            .join(', ')}${nav.agents.length > 6 ? ', …' : ''}`,
        ),
      )
    }
    if (nav.build !== null && nav.build.running + nav.build.waiting > 0) {
      live.push(head('sprint/build', `Builds: ${nav.build.running} running, ${nav.build.waiting} waiting`))
    }
    rows.splice(1, 0, ...live)
  }
  add('next', nav.next_sprint, 'Planned next:')
  if (nav.sprint === null) rows.unshift(head('sprint/none', 'No sprint is running.'))

  return rows
}

function releaseRows(nav: Nav, view: View, ix: Index, hit: (r: Hit) => boolean): Row[] {
  const rows: Row[] = []
  if (nav.versions.length === 0) return [head('release/none', 'No release is set up yet.')]

  for (const v of nav.versions) {
    const key = `release/${v.name}`
    const isOpen = view.filter.trim() !== '' || view.open[key] === true
    const openChecks = v.checks.filter(c => !c.done).length

    rows.push({
      key,
      id: v.name,
      kind: 'release',
      depth: 0,
      mark: isOpen ? '▾' : '▸',
      name: v.name,
      title: v.title,
      tail: [
        `${v.done}/${v.total}`,
        v.target_date,
        v.status === 'planned' ? '' : v.status,
        openChecks > 0 ? `${openChecks} check(s) open` : '',
      ]
        .filter(f => f !== '')
        .join(' · '),
      isDim: v.status === 'released',
      canOpen: true,
      isOpen,
    })
    if (!isOpen) continue
    for (const id of v.items) {
      const story = ix.stories.get(id)
      const other = ix.epics.get(id) ?? ix.loose.get(id)
      if (story !== undefined && hit(story)) {
        rows.push(storyRow(story, `${key}/${id}`, 1, glyph(story.status), { ...view, open: {} }))
      } else if (other !== undefined && hit(other)) {
        rows.push({
          key: `${key}/${id}`,
          id,
          kind: ix.epics.has(id) ? 'epic' : 'loose',
          depth: 1,
          mark: glyph(other.status),
          name: nameOf(other),
          title: other.title,
          tail: v.not_refined.includes(id) ? 'not broken down' : '',
          isDim: isFinished(other.status),
          canOpen: false,
          isOpen: false,
        })
      }
    }
  }

  return rows
}

const WHEN: Record<Check['when'], string> = {
  now: 'Waiting for you now',
  review: 'For you at the review',
  earlier: 'Still open from earlier sprints',
}

function youRows(nav: Nav): Row[] {
  const rows: Row[] = [head('you/phrase', nav.you.phrase === '' ? 'Nothing waits for you.' : nav.you.phrase)]
  const checks = [...nav.you.waiting, ...nav.you.checks]
  for (const when of ['now', 'review', 'earlier'] as const) {
    const list = checks.filter(c => c.when === when)
    if (list.length === 0) continue
    rows.push(head(`you/${when}`, WHEN[when]))
    for (const c of list) {
      rows.push({
        key: `you/${c.id}`,
        id: c.id,
        kind: 'check',
        depth: 1,
        mark: '○',
        name: c.id,
        title: c.task === '' ? '(no task written)' : c.task,
        tail: c.where,
        isDim: false,
        canOpen: false,
        isOpen: false,
      })
    }
  }
  if (nav.decisions.length > 0) rows.push(head('you/decided', `Decided for you (${nav.decisions.length}), newest first`))
  nav.decisions.forEach((d, n) => {
    rows.push({
      key: `you/d${n}`,
      id: String(n),
      kind: 'decision',
      depth: 1,
      mark: '·',
      name: d.subject,
      title: d.decision,
      tail: d.source,
      isDim: false,
      canOpen: false,
      isOpen: false,
    })
  })

  return rows
}

const COMMAND_WORD: Record<string, string> = { discuss: 'discuss', plan: 'plan', execute: 'build', review: 'review' }

/** A bar of six cells: how much of `total` is done. */
export function meter(done: number, total: number): string {
  const cells = 6
  const full = total <= 0 ? 0 : Math.max(0, Math.min(cells, Math.round((done / total) * cells)))

  return '▓'.repeat(full) + '░'.repeat(cells - full)
}

const mins = (n: number | null | undefined): string => (n === null || n === undefined ? '' : n < 60 ? `${n} min` : `${Math.floor(n / 60)} h ${n % 60} min`)

/** One running command in one line: which, on what, how far, what it is doing now. */
export function progressLine(p: Progress): string {
  const counted = p.done !== null && p.total !== null && p.total > 0
  const stageTime = p.on_stage_minutes === null || p.on_stage_minutes === undefined ? '' : ` ${mins(p.on_stage_minutes)}`
  const facts = [
    COMMAND_WORD[p.command] ?? p.command,
    p.what,
    p.wave !== undefined && p.waves !== undefined ? `wave ${p.wave}/${p.waves}` : '',
    p.step !== undefined && p.steps !== undefined ? `step ${p.step}/${p.steps}` : '',
    counted ? `${meter(p.done ?? 0, p.total ?? 0)} ${p.done}/${p.total} ${p.unit}` : '',
    p.now === '' ? '' : `${p.now}${stageTime}`,
    p.at_work !== undefined && p.at_work > 0 ? `${p.at_work} at work` : '',
    p.stories !== undefined && p.stories_reviewed !== null && p.stories_reviewed !== undefined && p.command === 'execute'
      ? `${p.stories_reviewed}/${p.stories} stories reviewed`
      : '',
    p.on_stage_minutes === undefined ? mins(p.minutes) : '',
  ]

  return facts.filter(f => f !== '').join(' · ')
}

/** The one line above the prompt, or null when Shipyard has nothing to say. */
export function bandLine(nav: Nav): { text: string; isUrgent: boolean } | null {
  if (nav.you.now) return { text: `Shipyard · ${nav.you.phrase}`, isUrgent: true }
  const [first, ...rest] = nav.progress
  if (first !== undefined) {
    const also = rest.map(p => `${COMMAND_WORD[p.command] ?? p.command}${p.done !== null && p.total !== null ? ` ${p.done}/${p.total}` : ''}`)
    const tail = [first.command === 'execute' ? nav.you.phrase : '', also.length > 0 ? `also: ${also.join(', ')}` : '']

    return {
      text: ['Shipyard', progressLine(first), ...tail].filter(f => f !== '').join(' · '),
      isUrgent: first.needs_you,
    }
  }
  if (nav.sprint === null) return null
  const facts = [
    nav.sprint.id,
    `${nav.sprint.steps_done}/${nav.sprint.steps} steps`,
    nav.agents.length > 0 ? `${nav.agents.length} at work` : '',
    nav.you.phrase,
    `next ${nav.next}`,
  ]

  return { text: `Shipyard · ${facts.filter(f => f !== '').join(' · ')}`, isUrgent: false }
}

export type Named = { id: string; name: string; title: string; url?: string }

/** The Shipyard records a piece of text names, by id or by ticket key, in the order met. */
export function namedIn(nav: Nav, text: string): Named[] {
  const known = new Map<string, Named>()
  const add = (r: { id: string; title: string; ticket?: string; url?: string }): void => {
    const named = { id: r.id, name: nameOf(r), title: r.title, ...(r.url === undefined ? {} : { url: r.url }) }
    known.set(r.id.toUpperCase(), named)
    if (r.ticket !== undefined) known.set(r.ticket.toUpperCase(), named)
  }
  for (const r of [...nav.epics, ...nav.stories, ...nav.steps, ...nav.tasks, ...nav.ideas]) add(r)
  const found = new Map<string, Named>()
  for (const [word] of text.matchAll(/[A-Za-z][A-Za-z0-9]*-?\d+[a-z]?/g)) {
    const hit = known.get(word.toUpperCase())
    if (hit !== undefined) found.set(hit.id, hit)
  }

  return [...found.values()]
}

type Hit = { id: string; title: string; ticket?: string }

/** The rows of the tab in view, top to bottom. Pure, so a draw and a key press agree on them. */
export function rowsOf(nav: Nav, view: View, ix: Index = indexOf(nav)): Row[] {
  const words = view.filter.trim().toLowerCase()
  const hit = (r: Hit): boolean =>
    words === '' || `${r.id} ${r.ticket ?? ''} ${r.title}`.toLowerCase().includes(words)

  if (view.tab === 'spec') return specRows(nav, view, ix, hit)
  if (view.tab === 'backlog') return backlogRows(nav, view, ix, hit)
  if (view.tab === 'sprint') return sprintRows(nav, ix, hit)
  if (view.tab === 'you') return youRows(nav)

  return releaseRows(nav, view, ix, hit)
}

const canHold = (row: Row): boolean => row.kind !== 'head'

/** The row the cursor is on: the one it names, or the first it can hold. */
export function current(rows: readonly Row[], view: View): Row | undefined {
  return rows.find(r => r.key === view.cursor[view.tab] && canHold(r)) ?? rows.find(canHold)
}

export function stepped(nav: Nav, view: View, by: number): View {
  const rows = rowsOf(nav, view).filter(canHold)
  const at = rows.findIndex(r => r.key === current(rows, view)?.key)
  const to = rows[Math.max(0, Math.min(rows.length - 1, at + by))]

  return to === undefined ? view : { ...view, note: '', cursor: { ...view.cursor, [view.tab]: to.key } }
}

export function toggled(view: View, row: Row): View {
  const at = { ...view, note: '', cursor: { ...view.cursor, [view.tab]: row.key } }

  return row.canOpen ? { ...at, open: { ...view.open, [row.key]: !row.isOpen } } : at
}

/** The Spec tab with the story (or the epic) of this row in view. */
export function shownInSpec(nav: Nav, view: View, row: Row, ix: Index = indexOf(nav)): View {
  const isStep = row.kind === 'step' || row.kind === 'check'
  const story = ix.stories.get(isStep ? (ix.steps.get(row.id)?.story ?? '') : row.id)
  const epic = story === undefined ? ix.epics.get(row.id) : ix.epics.get(story.epic)
  if (story === undefined && epic === undefined) return { ...view, note: `${row.name} is not in the spec tree.` }
  const group = `spec/${epic?.id ?? 'none'}`
  const key = story === undefined ? group : `${group}/${story.id}`

  return {
    ...view,
    tab: 'spec',
    filter: '',
    note: '',
    open: { ...view.open, [group]: true, ...(isStep ? { [key]: true } : {}) },
    cursor: { ...view.cursor, spec: key },
  }
}

/** http or https with no space, quote, angle bracket or control character: the one rule for every link and every open. */
export const isWebAddress = (url: string): boolean => /^https?:\/\/[^\s"'<>\x00-\x1f\x7f]+$/.test(url)

/** The address to open for a row: its own ticket, else its story's, else its epic's. */
export function addressOf(row: Row, ix: Index): string | undefined {
  const step = row.kind === 'step' || row.kind === 'check' ? ix.steps.get(row.id) : undefined
  const story = ix.stories.get(step?.story ?? row.id)
  const own = story ?? ix.epics.get(row.id) ?? ix.loose.get(row.id)
  const url = own?.url ?? (story === undefined ? undefined : ix.epics.get(story.epic)?.url)

  return url !== undefined && isWebAddress(url) ? url : undefined
}

/** Where `backlog move` puts an item for one press, or why it stays. */
export function placeOf(nav: Nav, id: string, how: 'up' | 'down' | 'top'): string[] | string {
  const ranked = nav.backlog.ranked
  const at = ranked.indexOf(id)
  if (at === -1) return `${id} is not on the backlog list yet. Add it with: shipyard-data backlog add ${id}`
  if (how === 'top') return at === 0 ? `${id} is already first of what is left.` : ['--top']
  const other = ranked[how === 'up' ? at - 1 : at + 1]
  if (other === undefined) return `${id} is already ${how === 'up' ? 'first' : 'last'}.`

  return [how === 'up' ? '--above' : '--below', other]
}

export const cut = (text: string, width: number): string =>
  text.length <= width ? text : `${text.slice(0, Math.max(1, width - 1))}…`

export const bar = (done: number, total: number, width = 10): string => {
  const filled = total === 0 ? 0 : Math.round((done / total) * width)

  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)} ${done}/${total}`
}
