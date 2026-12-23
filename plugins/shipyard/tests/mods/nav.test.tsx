import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { Nav } from '../../types'

const story = (id: string, title: string, more: Partial<Nav['stories'][number]> = {}): Nav['stories'][number] => ({
  id,
  title,
  status: 'approved',
  kind: 'story',
  epic: 'E001',
  points: 3,
  version: '2.4.0',
  refined: true,
  ui: false,
  waits_for: [],
  summary: '',
  acs: [],
  steps: [],
  steps_done: 0,
  ...more,
})

const NAV: Nav = {
  schema: 3,
  project: 'shop',
  epics: [
    {
      id: 'E001',
      title: 'Checkout',
      status: 'in-progress',
      version: '2.4.0',
      stories: ['S001', 'S002', 'S003'],
      stories_done: 0,
      points: 9,
      points_done: 0,
      ticket: 'PROJ-10',
      url: 'https://tracker.example.com/browse/PROJ-10',
    },
  ],
  stories: [
    story('S001', 'Card payments', {
      rank: 1,
      why: 'most sales are by card',
      ticket: 'PROJ-11',
      url: 'https://tracker.example.com/browse/PROJ-11',
      acs: [{ id: 'AC-1', name: 'A card sale is taken', level: 'e2e' }],
    }),
    story('S002', 'Refunds', { rank: 2, why: '' }),
    story('S003', 'Basket', { status: 'in-progress', in_sprint: true, steps: ['P001'], steps_done: 0 }),
  ],
  steps: [
    {
      id: 'P001',
      title: 'Add an item',
      status: 'in-progress',
      story: 'S003',
      effort: 'S',
      fix: false,
      waits_for: [],
      needs_person: '',
      attention: '',
      wave: 1,
    },
  ],
  tasks: [],
  ideas: [
    { id: 'IDEA-002', title: 'Gift cards', status: 'captured', version: '' },
    { id: 'IDEA-010', title: 'Faster search', status: 'captured', version: '' },
    { id: 'IDEA-001', title: 'Done already', status: 'promoted', version: '' },
  ],
  backlog: { owner_order: true, ranked: ['S001', 'S002'], unranked: [], proposed: [] },
  sprint: {
    id: 'sprint-003',
    goal: 'A basket that works',
    status: 'in-progress',
    stories: ['S003'],
    waves: [{ wave: 1, milestone: false, steps: ['P001'] }],
    steps_done: 0,
    steps: 1,
  },
  next_sprint: null,
  you: {
    now: false,
    phrase: 'you: not needed until the review (1 check)',
    waiting: [],
    checks: [{ id: 'P001', task: 'Look at the basket on the till', where: 'till', when: 'review' }],
    at_review: 1,
  },
  stage: { stage: 'wave_1_build', status: 'in-progress', next_action: '' },
  agents: [{ name: 'builder-P001', step: 'P001', wave: 1, since: '' }],
  decisions: [
    { at: '2027-01-05T10:00:00.000Z', stage: 'wave_1_gate', subject: 'P001', source: 'rule', decision: 'kept the retry at 3', rationale: 'the story says three' },
  ],
  build: { limit: 1, running: 0, waiting: 0 },
  next: '/ship-execute',
  progress: [],
  versions: [
    {
      name: '2.4.0',
      title: 'Spring',
      target_date: '2027-03-01',
      status: 'planned',
      items: ['E001', 'S001', 'S002', 'S003'],
      done: 0,
      total: 3,
      points_done: 0,
      points: 9,
      not_refined: [],
      checks: [{ n: 1, done: false, text: 'Store listing checked' }],
    },
  ],
}

const PANE = {
  plugin: 'shipyard',
  component: 'Pane',
  requestId: 'shipyard-nav',
  props: {
    title: 'Shipyard',
    isFocused: true,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

type Ran = { argv: readonly string[] }
type Answer = (argv: readonly string[]) => { exitCode: number; stdout: string; stderr: string }
type Seen = { ran: Ran[]; toasts: string[]; settle: () => Promise<void> }

/** The engine beneath the mods: every `$` call they make is answered here. */
function engine(on: On, answer: Answer, { isShipyard = true } = {}): Seen {
  const clock = mock.clock(on)
  const seen: Seen = { ran: [], toasts: [], settle: () => clock.advance(0) }
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.focus', () => ({}))
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text ?? '')

    return { value: undefined }
  })
  on('ui.notify', () => ({ value: { isSent: false as const, reason: 'disabled' as const } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('fs.read', () => ({ deny: 'no dev.json' }))
  on('fs.stat', () =>
    isShipyard
      ? { value: { kind: 'dir' as const, size: 1, version: 1, mtimeMs: 0, isLink: true } }
      : { deny: 'ENOENT' },
  )
  on('process.run', (_, e) => {
    seen.ran.push({ argv: e.argv })

    return { value: { ...answer(e.argv), isStdoutTruncated: false, isStderrTruncated: false } }
  })

  return seen
}

const BAND_PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 3,
  bodyColumns: 120,
  scroll: { offset: 0, bodyRows: 3 },
  view: {},
} as const

const submit = ($: Parameters<TestBody>[0], text: string) =>
  $.prompt.submit({ text, wait: true, origin: { kind: 'composer' } })

const start = ($: Parameters<TestBody>[0]): Promise<unknown> =>
  $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

const run = ($: Parameters<TestBody>[0], args: string): Promise<unknown> =>
  $.command.run({
    command: 'ship-nav',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  })

const answers = (nav: Nav): Answer => argv => {
  if (argv.includes('--help') || argv.includes('-h')) return { exitCode: 0, stdout: 'usage (nothing was run)\n', stderr: '' }
  if (argv.includes('nav')) return { exitCode: 0, stdout: JSON.stringify(nav), stderr: '' }
  if (argv.includes('capture')) return { exitCode: 0, stdout: 'IDEA-007 captured: /data/spec/ideas/IDEA-007-x.md\n', stderr: '' }
  if (argv.includes('board')) return { exitCode: 0, stdout: 'BOARD · shop\n\n  [ 1] S001 Card payments\n\n— end of board · 1 numbered item(s) —\n\nNEXT (this line is not part of the board): write it\n', stderr: '' }

  if (argv.includes('move')) return { exitCode: 0, stdout: 'backlog: S002 is now 1 of 2, at the top.\n', stderr: '' }
  if (argv.includes('person-check')) {
    const how = argv.includes('--failed') ? 'failed' : 'done'

    return { exitCode: 0, stdout: `shipyard-data sprint person-check: P001: the person's check is recorded as ${how}\n`, stderr: '' }
  }

  return { exitCode: 0, stdout: 'ok', stderr: '' }
}
const reads = answers(NAV)

test('the backlog shows in its order with ticket names, on every surface', async ($, on) => {
  const { ran } = engine(on, reads)
  await start($)
  await run($, '')

  expect(ran[0]?.argv.slice(-2)).toEqual(['nav', '--json'])
  expect(ran[0]?.argv[1]).toMatch(/bin\/shipyard-data\.mjs$/)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect(await ui.find({ type: 'Text', text: /PROJ-11 \(S001\) Card payments/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Why here: most sales are by card/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /AC-1 {2}A card sale is taken/ })).toBeDefined()
    expect((await ui.find({ type: 'Link' }))?.props.href).toBe('https://tracker.example.com/browse/PROJ-11')
    await ui.unmount()
  }
})

test('the spec unfolds from epic to story to step', async ($, on) => {
  engine(on, reads)
  await start($)
  await run($, 'spec')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: /PROJ-10 \(E001\) Checkout/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Basket/ })).toBeUndefined()
  await ui.press({ key: 'spec/E001' })
  expect(await ui.find({ type: 'Text', text: /S003 Basket/ })).toBeDefined()
  await ui.press({ key: 'spec/E001/S003' })
  expect(await ui.find({ type: 'Text', text: /P001 Add an item/ })).toBeDefined()
  await ui.unmount()
})

test('a move asks why, then runs the CLI and reads again', async ($, on) => {
  const { ran } = engine(on, reads)
  await start($)
  await run($, 'backlog')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  await ui.press({ key: 'down' })
  await ui.press({ key: 'move-up' })
  await ui.input({ key: 'why', text: 'too short' })
  expect(ran.some(r => r.argv.includes('move'))).toBe(false)
  expect(await ui.find({ type: 'Text', text: /what a delay of this item costs/ })).toBeDefined()

  await ui.input({ key: 'why', text: 'shops refund by hand every day' })
  const move = ran.find(r => r.argv.includes('move'))
  expect(move?.argv.slice(-7)).toEqual([
    'backlog',
    'move',
    'S002',
    '--above',
    'S001',
    '--why',
    'shops refund by hand every day',
  ])
  expect(ran.at(-1)?.argv.slice(-2)).toEqual(['nav', '--json'])
  expect(await ui.find({ type: 'Text', text: /Moved S002\. Not sent to the tracker/ })).toBeDefined()
  await ui.unmount()
})

test('the first item cannot move up, and nothing runs', async ($, on) => {
  const { ran } = engine(on, reads)
  await start($)
  await run($, 'backlog')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  await ui.press({ key: 'move-up' })
  expect(await ui.find({ type: 'Text', text: /S001 is already first/ })).toBeDefined()
  expect(await ui.find({ type: 'Input', key: 'why' })).toBeUndefined()
  expect(ran.some(r => r.argv.includes('move'))).toBe(false)
  await ui.unmount()
})

test('the sprint shows its waves and the release its work', async ($, on) => {
  engine(on, reads)
  await start($)
  await run($, 'sprint')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: /Wave 1 · 0\/1/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /P001 Add an item/ })).toBeDefined()
  await ui.press({ key: 'tab:release' })
  expect(await ui.find({ type: 'Text', text: /2\.4\.0 Spring/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /○ Store listing checked/ })).toBeDefined()
  await ui.unmount()
})

test('a Shipyard that cannot be read says so in the pane', async ($, on) => {
  engine(on, () => ({ exitCode: 1, stdout: '', stderr: 'shipyard-data: no data folder for this project\n' }))
  await start($)
  await run($, '')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: /Could not read Shipyard: shipyard-data: no data folder/ })).toBeDefined()
  await ui.unmount()
})

test('your checks are answered in your own words, and nothing is recorded without them', async ($, on) => {
  const { ran } = engine(on, reads)
  await start($)
  await run($, 'you')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: /For you at the review/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /kept the retry at 3/ })).toBeDefined()
  await ui.press({ key: 'check-ok' })
  await ui.input({ key: 'answer', text: '   ' })
  expect(ran.some(r => r.argv.includes('person-check'))).toBe(false)
  await ui.input({ key: 'answer', text: 'the basket shows two items' })
  expect(ran.find(r => r.argv.includes('person-check'))?.argv.slice(-5)).toEqual([
    'sprint',
    'person-check',
    'P001',
    '--answer',
    'the basket shows two items',
  ])
  await ui.unmount()
})

test('the band says what the sprint is doing, and turns urgent when it needs the person', async ($, on) => {
  let nav = NAV
  const seen = engine(on, argv => answers(nav)(argv))
  await start($)
  const band = { plugin: 'shipyard', surface: 'terminal', component: 'AbovePrompt' } as const
  const props = BAND_PROPS
  let ui = await $.ui.mount({ ...band, props })
  expect((await ui.find({ type: 'Text', text: /Shipyard · sprint-003/ }))?.text).toBe(
    'Shipyard · sprint-003 · 0/1 steps · 1 at work · you: not needed until the review (1 check) · next /ship-execute',
  )
  await ui.unmount()

  nav = { ...NAV, you: { ...NAV.you, now: true, phrase: 'you: needed now · P001 plug the till in' } }
  await $.turn.complete({ answer: 'done', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
  await seen.settle()
  ui = await $.ui.mount({ ...band, props })
  expect((await ui.find({ type: 'Text', text: /needed now/ }))?.props.color).toBe('warning')
  expect(seen.toasts).toEqual(['Shipyard needs you: needed now · P001 plug the till in'])
  await ui.unmount()
})

test('idea: at the prompt is captured by the CLI and never reaches the model', async ($, on) => {
  const { ran } = engine(on, reads)
  await start($)
  const sent = await submit($, 'idea: gift cards\nfor the holidays')

  expect(sent.drop).toMatch(/^IDEA-007 captured: gift cards\. Nothing was sent to Claude/)
  expect(ran.find(r => r.argv.includes('capture'))?.argv.slice(-8)).toEqual([
    'idea',
    'capture',
    '--title',
    'gift cards',
    '--source',
    'inline capture: typed at the prompt',
    '--idea',
    'for the holidays',
  ])
  // The engine leaves dropped words in the prompt box: a second Enter is not a second idea.
  expect((await submit($, 'idea: gift cards\nfor the holidays')).drop).toBe('Already captured as IDEA-007. Clear the prompt box to go on.')
  expect(ran.filter(r => r.argv.includes('capture')).length).toBe(1)
  expect((await submit($, 'what is an idea: a thought')).text).toBe('what is an idea: a thought')
})

test('a project that never ran Shipyard sees nothing: no CLI call, no band, the prompt as typed', async ($, on) => {
  const { ran } = engine(on, reads, { isShipyard: false })
  await start($)

  expect((await submit($, 'idea: gift cards')).text).toBe('idea: gift cards')
  expect(ran).toEqual([])
  const ui = await $.ui.mount({
    plugin: 'shipyard',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: BAND_PROPS,
  })
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
  await ui.unmount()
})

test('/ship-board opens the backlog to work in, and /ship-board text prints the CLI board', async ($, on) => {
  engine(on, reads)
  await start($)
  const board = (args: string) =>
    $.command.run({
      command: 'ship-board',
      args,
      origin: { kind: 'composer' },
      presentation: { isFullscreen: true, columns: 160 },
    }) as Promise<{ text: string }>
  expect((await board('')).text).toMatch(/^Backlog opened/)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', key: 'move-up' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /2 idea\(s\) waiting for a decision/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'backlog/IDEA-010' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'backlog/IDEA-001' })).toBeUndefined()
  await ui.unmount()
  const out = (await $.command.run({
    command: 'ship-board',
    args: 'text',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  })) as { text: string }

  expect(out.text.startsWith('BOARD · shop')).toBe(true)
  expect(out.text.endsWith('numbered item(s) —')).toBe(true)
})

test('a right-click on text that names a record offers to show it and to open its ticket', async ($, on) => {
  engine(on, reads)
  await start($)
  const ui = await $.ui.mount({
    plugin: 'shipyard',
    surface: 'desktop',
    component: 'ContextMenu',
    props: { selection: { text: 'see proj-11 and S999 before the demo' } },
  })

  expect(await ui.find({ type: 'Button', key: 'show:S001' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'show:S999' })).toBeUndefined()
  expect((await ui.find({ type: 'Link' }))?.props.href).toBe('https://tracker.example.com/browse/PROJ-11')
  await ui.unmount()
})

test('a running command shows how far it is, in the band and in the pane, whichever command it is', async ($, on) => {
  let nav: Nav = {
    ...NAV,
    progress: [
      { command: 'discuss', minutes: 9, what: 'S002', done: 2, total: 4, unit: 'questions', now: '2 question(s) for you', needs_you: true },
      {
        command: 'execute', minutes: 42, what: 'sprint-003', done: 1, total: 2, unit: 'steps', now: 'running the tests', needs_you: false,
        wave: 2, waves: 2, on_stage_minutes: 7, at_work: 1, stories: 1, stories_reviewed: 0,
      },
    ],
  }
  const seen = engine(on, argv => answers(nav)(argv))
  await start($)
  const band = { plugin: 'shipyard', surface: 'terminal', component: 'AbovePrompt' } as const
  let ui = await $.ui.mount({ ...band, props: BAND_PROPS })
  const first = await ui.find({ type: 'Text', text: /Shipyard · discuss/ })
  expect(first?.text).toBe('Shipyard · discuss · S002 · ▓▓▓░░░ 2/4 questions · 2 question(s) for you · 9 min · also: build 1/2')
  expect(first?.props.color).toBe('warning')
  await ui.unmount()

  await run($, 'sprint')
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // The pane cuts a line at its own width; the band carries the whole of it.
  expect((await pane.find({ type: 'Text', text: /^build · sprint-003/ }))?.text).toMatch(
    /^build · sprint-003 · wave 2\/2 · ▓▓▓░░░ 1\/2 steps · running the tests 7 min/,
  )
  expect((await pane.find({ type: 'Text', text: /^discuss · S002/ }))?.props.color).toBe('warning')
  await pane.unmount()

  nav = {
    ...NAV,
    progress: [
      { command: 'plan', minutes: 75, what: 'sprint-004', done: 1, total: 6, unit: 'planning checks', now: 'breaking down stories (1/2)', needs_you: false },
    ],
  }
  await $.turn.complete({ answer: 'done', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't2' })
  await seen.settle()
  ui = await $.ui.mount({ ...band, props: BAND_PROPS })
  expect((await ui.find({ type: 'Text', text: /Shipyard · plan/ }))?.text).toBe(
    'Shipyard · plan · sprint-004 · ▓░░░░░ 1/6 planning checks · breaking down stories (1/2) · 1 h 15 min',
  )
  await ui.unmount()

  nav = {
    ...NAV,
    progress: [
      { command: 'review', minutes: 20, what: 'sprint-003', done: 8, total: 12, unit: 'review sections', now: 'writing the review', needs_you: false, step: 2, steps: 7 },
    ],
  }
  await $.turn.complete({ answer: 'done', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't3' })
  await seen.settle()
  ui = await $.ui.mount({ ...band, props: BAND_PROPS })
  expect((await ui.find({ type: 'Text', text: /Shipyard · review/ }))?.text).toBe(
    'Shipyard · review · sprint-003 · step 2/7 · ▓▓▓▓░░ 8/12 review sections · writing the review · 20 min',
  )
  await ui.unmount()
})

test('words that read like a help flag are never reported as done: the CLI ran nothing', async ($, on) => {
  const { ran } = engine(on, reads)
  await start($)
  // capture: the prompt goes on to the model as typed
  expect((await submit($, 'idea: --help')).text).toBe('idea: --help')
  expect((await submit($, 'idea: -h')).drop).toBeUndefined()
  // a check: the pane says what the CLI said, not "recorded"
  await run($, 'you')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'check-ok' })
  await ui.input({ key: 'answer', text: '-h' })
  expect(ran.some(r => r.argv.includes('person-check'))).toBe(true)
  expect(await ui.find({ type: 'Text', text: /your check is recorded/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /usage \(nothing was run\)/ })).toBeDefined()
  await ui.unmount()
})

test('a check that is wrong is recorded as failed, with the words', async ($, on) => {
  const { ran } = engine(on, reads)
  await start($)
  await run($, 'you')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'check-bad' })
  await ui.input({ key: 'answer', text: 'the total is wrong' })
  expect(ran.find(r => r.argv.includes('person-check'))?.argv.slice(-4)).toEqual(['P001', '--answer', 'the total is wrong', '--failed'])
  expect(await ui.find({ type: 'Text', text: /P001: your check is recorded as failed/ })).toBeDefined()
  await ui.unmount()
})

test('capture passes the prompt on when the CLI fails and when something is attached', async ($, on) => {
  const { ran } = engine(on, argv => (argv.includes('capture') ? { exitCode: 3, stdout: '', stderr: 'no' } : reads(argv)))
  await start($)
  expect((await submit($, 'IDEA: gift cards')).text).toBe('IDEA: gift cards')
  expect(ran.filter(r => r.argv.includes('capture')).length).toBe(1)
  const withPicture = await $.prompt.submit({
    text: 'idea: a header like this',
    wait: true,
    origin: { kind: 'composer' },
    attachments: [{ type: 'image', mediaType: 'image/png', id: 'a1' }],
  })
  expect(withPicture.text).toBe('idea: a header like this')
  expect(ran.filter(r => r.argv.includes('capture')).length).toBe(1)
})

test('only a plain web address is linked or opened, in the pane and in the menu alike', async ($, on) => {
  const odd: Nav = {
    ...NAV,
    stories: NAV.stories.map(s => (s.id === 'S001' ? { ...s, url: 'https://tracker.example.com/x\x1b]8;;evil' } : s)),
  }
  const { ran } = engine(on, answers(odd))
  await start($)
  await run($, 'backlog')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  await ui.unmount()
  const menu = await $.ui.mount({
    plugin: 'shipyard',
    surface: 'desktop',
    component: 'ContextMenu',
    props: { selection: { text: 'S001' } },
  })
  expect(await menu.find({ type: 'Button', key: 'show:S001' })).toBeDefined()
  expect(await menu.find({ type: 'Link' })).toBeUndefined()
  await menu.unmount()
  expect(ran.some(r => ['open', 'xdg-open', 'rundll32'].includes(r.argv[0] ?? ''))).toBe(false)
})

test('a backlog item keeps its own number while a filter hides its neighbours', async ($, on) => {
  engine(on, reads)
  await start($)
  await run($, 'backlog')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const numberOf = async (): Promise<string | undefined> =>
    /(\d+) S002/.exec((await ui.find({ type: 'Button', key: 'backlog/S002' }))?.text ?? '')?.[1]
  expect(await numberOf()).toBe('2')
  await ui.input({ key: 'filter', text: 'S002' })
  expect(await ui.find({ type: 'Button', key: 'backlog/S001' })).toBeUndefined()
  expect(await numberOf()).toBe('2')
  await ui.unmount()
})

test('a move or a check is followed by a read that began after it, also while another read runs', async ($, on) => {
  let order = ['S001', 'S002']
  const seen = engine(on, argv => {
    if (argv.includes('move')) order = ['S002', 'S001']

    return answers({ ...NAV, backlog: { ...NAV.backlog, ranked: order } })(argv)
  })
  await start($)
  await run($, 'backlog')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // a turn ends (a read starts) and the person moves an item in the same moment
  void $.turn.complete({ answer: 'done', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't9' })
  await ui.press({ key: 'backlog/S002' })
  await ui.press({ key: 'move-top' })
  await ui.input({ key: 'why', text: 'refunds are the bigger pain' })
  await seen.settle()
  const moveAt = seen.ran.findIndex(r => r.argv.includes('move'))
  expect(seen.ran.slice(moveAt + 1).some(r => r.argv.includes('nav'))).toBe(true)
  expect((await ui.find({ type: 'Button', key: 'backlog/S002' }))?.text).toMatch(/ 1 S002/)
  await ui.unmount()
})

test('a story that is not on the backlog list is not moved: the pane says how to add it', async ($, on) => {
  const { ran } = engine(on, answers({ ...NAV, backlog: { ...NAV.backlog, ranked: ['S001'], unranked: ['S002'] } }))
  await start($)
  await run($, 'backlog')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'backlog/S002' })
  await ui.press({ key: 'move-top' })
  expect(await ui.find({ type: 'Text', text: /backlog add S002/ })).toBeDefined()
  expect(ran.some(r => r.argv.includes('move'))).toBe(false)
  await ui.unmount()
})

test('something to do before the build goes on is not ticked in the pane', async ($, on) => {
  const now = { id: 'P001', task: 'Plug the till in', where: 'till', when: 'now' as const }
  const { ran } = engine(on, answers({ ...NAV, you: { ...NAV.you, now: true, phrase: 'you: needed now · P001 Plug the till in', waiting: [now], checks: [] } }))
  await start($)
  await run($, 'you')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'check-ok' })
  expect(await ui.find({ type: 'Text', text: /closes when its step is done/ })).toBeDefined()
  expect(await ui.find({ type: 'Input', key: 'answer' })).toBeUndefined()
  expect(ran.some(r => r.argv.includes('person-check'))).toBe(false)
  await ui.unmount()
})
