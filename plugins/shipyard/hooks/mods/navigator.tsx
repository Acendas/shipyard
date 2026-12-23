import { atom, read, update } from 'claude-code'
import type { On } from 'claude-code'

import type { Nav, View } from '../../types'
import {
  addressOf,
  bar,
  current,
  cut,
  glyph,
  indexOf,
  isFinished,
  nameOf,
  placeOf,
  rowsOf,
  shownInSpec,
  stepped,
  TAB_LABEL,
  TABS,
  toggled,
  progressLine,
} from './model'
import type { Index, Row } from './model'
import { command, FIRST, firstLine, load, NAV_SHAPE, openAddress, PANE, showPane, VIEW_SHAPE } from './shared'

const navAtom = atom({ plugin: 'shipyard', key: 'nav' } as const, null, { shape: NAV_SHAPE })
const viewAtom = atom({ plugin: 'shipyard', key: 'view' } as const, FIRST, { shape: VIEW_SHAPE })

/** The pane: spec, backlog, sprint, releases and what waits for the person, drawn from one CLI read. */
export function addNavigator(on: On): void {
  on('command.run', { command: 'ship-nav' }, async ($, e) => {
    const asked = e.args.trim().toLowerCase()
    const isPlaced = await showPane($, TABS.find(t => t === asked))

    return {
      text: isPlaced
        ? 'Shipyard navigator opened. Keys: 1-5 views, j/k move, l unfold, o ticket, / find.'
        : 'Shipyard navigator is ready; it shows once there is room for a pane.',
    }
  })

  on('ui.render', { component: 'Pane', requestId: 'shipyard-nav' }, async ($, e) => {
    const { Box, Button, Input, Link, Text } = $.ui.resolve(e)
    const nav = await read($, navAtom)
    const view = await read($, viewAtom)
    const cols = Math.max(32, e.props.bodyColumns)
    const rule = '─'.repeat(Math.min(cols, 200))

    const refresh = (): Promise<void> => load($)
    const tabs = (
      <Box gap="sm" flexWrap="wrap">
        {TABS.map((tab, n) => (
          <Button
            key={`tab:${tab}`}
            plain
            hotkey={String(n + 1)}
            onPress={() => update($, viewAtom, v => ({ ...v, tab, note: '', move: null, check: null }))}
          >
            <Text bold={view.tab === tab} dimColor={view.tab !== tab}>
              {TAB_LABEL[tab]}
            </Text>
          </Button>
        ))}
      </Box>
    )

    if (nav === null) {
      return (
        <Box flexDirection="column">
          {tabs}
          <Text dimColor>{view.isLoading ? 'Reading Shipyard…' : view.note || 'Nothing read yet.'}</Text>
          <Button key="refresh" plain hotkey="r" onPress={refresh}>
            read again
          </Button>
        </Box>
      )
    }

    const ix = indexOf(nav)
    const rows = rowsOf(nav, view, ix)
    const here = current(rows, view)
    const detail = detailOf(nav, ix, here, cols)
    const address = here === undefined ? undefined : addressOf(here, ix)

    // What is left for the list once the fixed parts have their rows.
    const fixed = 5 + detail.length + (view.move === null ? 0 : 2) + (view.check === null ? 0 : 2) + 3
    const room = Math.max(4, (e.viewport?.rows ?? 32) - fixed)
    const at = Math.max(0, rows.findIndex(r => r.key === here?.key))
    const from = Math.max(0, Math.min(rows.length - room, at - Math.floor(room / 2)))
    const shown = rows.slice(from, from + room)

    const press = (act: (view: View, row: Row) => View) => async (): Promise<void> => {
      await update($, viewAtom, v => {
        const row = current(rowsOf(nav, v), v)

        return row === undefined ? v : act(v, row)
      })
    }
    const say = (note: string): Promise<unknown> => update($, viewAtom, v => ({ ...v, note }))
    const openTicket = async (): Promise<void> => {
      if (here === undefined) return
      if (address === undefined) {
        await say(`${here.name || here.title} has no ticket address.`)

        return
      }
      await openAddress($, address).catch(() => say('Could not open the browser. Click the link below.'))
    }
    const startMove = (how: 'up' | 'down' | 'top') => async (): Promise<void> => {
      if (here === undefined || here.kind !== 'story' || view.tab !== 'backlog') {
        await say('Moving works on a story in the Backlog view.')

        return
      }
      const place = placeOf(nav, here.id, how)
      if (typeof place === 'string') {
        await say(place)

        return
      }
      await update($, viewAtom, v => ({ ...v, note: '', move: { id: here.id, how } }))
      void $.ui.focus({ requestId: PANE, key: 'why' }).catch(() => undefined)
    }
    const move = async (why: string): Promise<void> => {
      const pending = view.move
      if (pending === null) return
      if (why.trim().length < 10) {
        await say('Say in one line what a delay of this item costs (who is hurt, how much, how soon).')

        return
      }
      const place = placeOf(nav, pending.id, pending.how)
      if (typeof place === 'string') {
        await update($, viewAtom, v => ({ ...v, move: null, note: place }))

        return
      }
      const argv = await command($, ['backlog', 'move', pending.id, ...place, '--why', why.trim()])
      const ran = await $.process.run(argv, { timeoutMs: 20_000 }).catch(() => undefined)
      // Done means the verb's own line: words that read `--help` print the usage, run nothing and exit 0.
      const isMoved = ran?.exitCode === 0 && /^backlog: \S+ is now /m.test(`${ran.stdout}\n${ran.stderr}`)
      const note = isMoved
        ? `Moved ${pending.id}. Not sent to the tracker: ask Shipyard to sync when ready.`
        : cut(firstLine(ran?.stderr ?? '') || firstLine(ran?.stdout ?? '') || 'The move did not run.', 200)
      await update($, viewAtom, v => ({ ...v, move: null, note }))
      if (isMoved) await load($)
    }

    const startCheck = (failed: boolean) => async (): Promise<void> => {
      if (here === undefined || here.kind !== 'check') {
        await say('Pick one of your checks in the You view first.')

        return
      }
      if (nav.you.waiting.some(c => c.id === here.id)) {
        await say(`${here.id} is something to do before the build goes on. It closes when its step is done, not here.`)

        return
      }
      await update($, viewAtom, v => ({ ...v, note: '', check: { id: here.id, failed } }))
      void $.ui.focus({ requestId: PANE, key: 'answer' }).catch(() => undefined)
    }
    const answer = async (words: string): Promise<void> => {
      const pending = view.check
      if (pending === null) return
      if (words.trim() === '') {
        await say('Write what you saw, in your own words. Nothing is recorded without them.')

        return
      }
      const argv = await command($, [
        'sprint',
        'person-check',
        pending.id,
        '--answer',
        words.trim(),
        ...(pending.failed ? ['--failed'] : []),
      ])
      const ran = await $.process.run(argv, { timeoutMs: 20_000 }).catch(() => undefined)
      const isRecorded = ran?.exitCode === 0 && /check is recorded as (done|failed)/.test(`${ran.stdout}\n${ran.stderr}`)
      const note = isRecorded
        ? `${pending.id}: your check is recorded as ${pending.failed ? 'failed' : 'done'}.`
        : (firstLine(ran?.stderr ?? '') || firstLine(ran?.stdout ?? '') || 'The check was not recorded.').slice(0, 200)
      await update($, viewAtom, v => ({ ...v, check: null, note }))
      if (isRecorded) await load($)
    }

    const line = (row: Row): string => {
      const pad = '  '.repeat(row.depth)
      const lead = `${pad}${row.mark} ${row.name === '' ? '' : `${row.name} `}`
      const tail = row.tail === '' ? '' : `  ${row.tail}`

      return `${lead}${cut(row.title, Math.max(8, cols - lead.length - tail.length - 3))}`
    }

    return (
      <Box flexDirection="column">
        {tabs}
        <Text dimColor>
          {cut(
            `${nav.project} · ${nav.epics.length} epics · ${nav.stories.filter(s => !isFinished(s.status)).length} open stories${view.isLoading ? ' · reading…' : ''}`,
            cols,
          )}
        </Text>
        {nav.progress.map(p => (
          <Text color={p.needs_you ? 'warning' : undefined} maxLines={1}>
            {cut(progressLine(p), cols)}
          </Text>
        ))}
        <Input
          key="filter"
          label="find"
          placeholder="id, ticket or words"
          value={view.filter}
          submitLabel="keep"
          onInput={filter => {
            void update($, viewAtom, v => ({ ...v, filter }))
          }}
          onSubmit={filter => {
            void update($, viewAtom, v => ({ ...v, filter }))
          }}
        />
        <Text dimColor>{rule}</Text>
        <Box flexDirection="column" mono>
          {shown.map(row =>
            row.kind === 'head' ? (
              <Text dimColor>{cut(row.title, cols)}</Text>
            ) : (
              <Button key={row.key} plain onPress={() => update($, viewAtom, v => toggled(v, row))}>
                <Text bold={row.key === here?.key} dimColor={row.isDim && row.key !== here?.key}>
                  {row.key === here?.key ? '❯ ' : '  '}
                  {line(row)}
                </Text>
                <Text dimColor>{row.tail === '' ? '' : `  ${row.tail}`}</Text>
              </Button>
            ),
          )}
          {rows.length > shown.length && (
            <Text dimColor>
              {from + 1}-{from + shown.length} of {rows.length}
            </Text>
          )}
        </Box>
        <Text dimColor>{rule}</Text>
        {view.move !== null && (
          <Box flexDirection="column">
            <Input
              key="why"
              autoFocus
              label={`Why move ${view.move.id} ${view.move.how}?`}
              placeholder="what a delay of this item costs"
              value={ix.stories.get(view.move.id)?.why ?? ''}
              submitLabel="move"
              onSubmit={move}
            />
            <Button key="cancel-move" plain onPress={() => update($, viewAtom, v => ({ ...v, move: null, note: '' }))}>
              cancel the move
            </Button>
          </Box>
        )}
        {view.check !== null && (
          <Box flexDirection="column">
            <Input
              key="answer"
              autoFocus
              label={`${view.check.id} ${view.check.failed ? 'is wrong' : 'looks right'}: what did you see?`}
              placeholder="your own words"
              submitLabel="record"
              onSubmit={answer}
            />
            <Button key="cancel-check" plain onPress={() => update($, viewAtom, v => ({ ...v, check: null, note: '' }))}>
              cancel
            </Button>
          </Box>
        )}
        {detail.map(part => (
          <Text bold={part.isStrong} dimColor={part.isDim} color={part.color} maxLines={2}>
            {part.text}
          </Text>
        ))}
        {address !== undefined && <Link href={address} label={`Open ${here?.name ?? 'the ticket'} in the tracker ↗`} />}
        {view.note !== '' && <Text color="warning">{cut(view.note, cols * 2)}</Text>}
        <Box gap="sm" flexWrap="wrap">
          <Button key="down" plain hotkey="j" onPress={press((v, _row) => stepped(nav, v, 1))}>
            down
          </Button>
          <Button key="up" plain hotkey="k" onPress={press((v, _row) => stepped(nav, v, -1))}>
            up
          </Button>
          <Button key="unfold" plain hotkey="l" onPress={press(toggled)}>
            unfold
          </Button>
          <Button key="ticket" plain hotkey="o" onPress={openTicket}>
            ticket
          </Button>
          <Button key="in-spec" plain hotkey="g" onPress={press((v, row) => shownInSpec(nav, v, row))}>
            in spec
          </Button>
          <Button
            key="find"
            plain
            hotkey="/"
            onPress={() => $.ui.focus({ requestId: PANE, key: 'filter' }).catch(() => undefined)}
          >
            find
          </Button>
          <Button key="refresh" plain hotkey="r" onPress={refresh}>
            read again
          </Button>
          {view.tab === 'you' && (
            <Box gap="sm">
              <Button key="check-ok" plain hotkey="c" onPress={startCheck(false)}>
                looks right
              </Button>
              <Button key="check-bad" plain hotkey="x" onPress={startCheck(true)}>
                is wrong
              </Button>
            </Box>
          )}
          {view.tab === 'backlog' && (
            <Box gap="sm">
              <Button key="move-up" plain hotkey="u" onPress={startMove('up')}>
                move up
              </Button>
              <Button key="move-down" plain hotkey="d" onPress={startMove('down')}>
                move down
              </Button>
              <Button key="move-top" plain hotkey="t" onPress={startMove('top')}>
                to top
              </Button>
            </Box>
          )}
        </Box>
      </Box>
    )
  })
}

type Part = { text: string; isStrong?: boolean; isDim?: boolean; color?: 'warning' | 'success' }

/** The strip under the list: what the row under the cursor is, in a few lines. */
function detailOf(nav: Nav, ix: Index, row: Row | undefined, cols: number): Part[] {
  if (row === undefined) return [{ text: 'Nothing to show here.', isDim: true }]
  const facts = (list: readonly string[]): string => list.filter(f => f !== '').join(' · ')

  if (row.kind === 'story') {
    const s = ix.stories.get(row.id)
    if (s === undefined) return []
    const epic = ix.epics.get(s.epic)
    const parts: Part[] = [
      { text: `${nameOf(s)} · ${s.title}`, isStrong: true },
      {
        text: facts([
          `${glyph(s.status)} ${s.status}`,
          s.points === null ? 'no points' : `${s.points} pts`,
          s.version === '' ? '' : `release ${s.version}`,
          epic === undefined ? '' : `in ${epic.id} ${cut(epic.title, 30)}`,
          s.in_sprint === true ? 'in the sprint' : '',
          s.rank === undefined ? '' : `place ${s.rank}`,
        ]),
      },
    ]
    if (s.summary !== '') parts.push({ text: s.summary, isDim: true })
    if (s.why !== undefined && s.why !== '') parts.push({ text: `Why here: ${s.why}` })
    if (s.waits_for.length > 0) parts.push({ text: `Waits for ${s.waits_for.join(', ')}`, color: 'warning' })
    if (!s.refined) parts.push({ text: 'Not refined yet: it cannot go into a sprint.', color: 'warning' })
    if (s.steps.length > 0) parts.push({ text: `Steps ${bar(s.steps_done, s.steps.length)}` })
    if (s.acs.length > 0) parts.push({ text: `What it must do (${s.acs.length}):`, isDim: true })
    for (const ac of s.acs.slice(0, 6)) parts.push({ text: `  ${ac.id}  ${cut(ac.name, cols - 10)}` })
    if (s.acs.length > 6) parts.push({ text: `  and ${s.acs.length - 6} more`, isDim: true })

    return parts
  }

  if (row.kind === 'epic') {
    const epic = ix.epics.get(row.id)
    if (epic === undefined) return []

    return [
      { text: `${nameOf(epic)} · ${epic.title}`, isStrong: true },
      {
        text: facts([
          `${glyph(epic.status)} ${epic.status}`,
          epic.version === '' ? '' : `release ${epic.version}`,
          `${epic.points_done}/${epic.points} pts`,
        ]),
      },
      { text: `Stories ${bar(epic.stories_done, epic.stories.length)}` },
    ]
  }

  if (row.kind === 'step') {
    const p = ix.steps.get(row.id)
    if (p === undefined) return []
    const story = ix.stories.get(p.story)
    const parts: Part[] = [
      { text: `${p.id} · ${p.title}`, isStrong: true },
      {
        text: facts([
          `${glyph(p.status)} ${p.status}`,
          p.effort === '' ? '' : `size ${p.effort}`,
          p.wave === undefined ? '' : `wave ${p.wave}`,
          p.fix ? 'a fix step' : '',
        ]),
      },
    ]
    if (story !== undefined) parts.push({ text: `For ${nameOf(story)} · ${cut(story.title, cols - 20)}`, isDim: true })
    if (p.waits_for.length > 0) parts.push({ text: `After ${p.waits_for.join(', ')}` })
    if (p.needs_person !== '') parts.push({ text: `Needs you ${p.needs_person} the build`, color: 'warning' })
    if (p.attention !== '') parts.push({ text: `Needs attention: ${p.attention}`, color: 'warning' })

    return parts
  }

  if (row.kind === 'release') {
    const v = ix.releases.get(row.id)
    if (v === undefined) return []

    return [
      { text: `${v.name}${v.title === '' ? '' : ` · ${v.title}`}`, isStrong: true },
      { text: facts([v.status, v.target_date === '' ? 'no date' : `due ${v.target_date}`, `${v.points_done}/${v.points} pts`]) },
      { text: `Work ${bar(v.done, v.total)}` },
      ...(v.not_refined.length > 0
        ? [{ text: `${v.not_refined.length} item(s) not broken down yet`, color: 'warning' as const }]
        : []),
      ...v.checks.slice(0, 6).map(c => ({ text: `  ${c.done ? '✓' : '○'} ${c.text}`, isDim: c.done })),
    ]
  }

  if (row.kind === 'check') {
    const c = [...nav.you.waiting, ...nav.you.checks].find(one => one.id === row.id)
    if (c === undefined) return []
    const step = ix.steps.get(c.id)

    return [
      { text: `${c.id} · ${step?.title ?? 'a check of yours'}`, isStrong: true },
      { text: c.task === '' ? 'No task was written for it.' : c.task },
      { text: facts([c.where === '' ? '' : `where: ${c.where}`, c.when === 'now' ? 'closes when its step is done' : 'press c when it looks right, x when it is wrong']), isDim: true },
    ]
  }

  if (row.kind === 'decision') {
    const d = nav.decisions[Number(row.id)]
    if (d === undefined) return []

    return [
      { text: d.decision, isStrong: true },
      { text: facts([d.subject, d.stage, d.source === '' ? '' : `decided by ${d.source}`, d.at.slice(0, 16).replace('T', ' ')]), isDim: true },
      ...(d.rationale === '' ? [] : [{ text: `Why: ${d.rationale}` }]),
    ]
  }

  if (row.kind === 'loose') {
    const item = ix.loose.get(row.id)
    if (item === undefined) return []

    return [
      { text: `${nameOf(item)} · ${item.title}`, isStrong: true },
      { text: facts([`${glyph(item.status)} ${item.status}`, item.version === '' ? '' : `release ${item.version}`]) },
      ...(item.id.startsWith('IDEA-') ? [{ text: `Refine it with /ship-discuss ${item.id}`, isDim: true }] : []),
    ]
  }

  const loose = nav.stories.filter(s => s.epic === '' || !ix.epics.has(s.epic))

  return [
    { text: 'Stories with no epic', isStrong: true },
    { text: `${loose.length} stories`, isDim: true },
  ]
}
