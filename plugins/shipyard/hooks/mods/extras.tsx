import { atom, read, update } from 'claude-code'
import type { On } from 'claude-code'

import { bandLine, cut, indexOf, isWebAddress, namedIn, shownInSpec } from './model'
import type { Row } from './model'
import { command, FIRST, firstLine, isProject, load, NAV_SHAPE, showPane, VIEW_SHAPE } from './shared'
import type { Api } from './shared'

const navAtom = atom({ plugin: 'shipyard', key: 'nav' } as const, null, { shape: NAV_SHAPE })
const viewAtom = atom({ plugin: 'shipyard', key: 'view' } as const, FIRST, { shape: VIEW_SHAPE })

/** The last capture of this session: the same words sent again are not a second idea. */
let last: { text: string; id: string } | null = null

const IDEA = /^idea:[ \t]*(\S[^\n]*)(?:\n([\s\S]*))?$/i

/** The navigator on the Spec view with one record under the cursor. */
async function showRecord($: Api, id: string): Promise<void> {
  const nav = await read($, navAtom)
  if (nav === null) return
  const ix = indexOf(nav)
  const row: Row = {
    key: '',
    id,
    kind: ix.steps.has(id) ? 'step' : 'story',
    depth: 0,
    mark: '',
    name: id,
    title: '',
    tail: '',
    isDim: false,
    canOpen: false,
    isOpen: false,
  }
  await update($, viewAtom, v => shownInSpec(nav, v, row, ix))
  await showPane($)
}

/** The small mods around the navigator: each is silent in a project that never ran Shipyard. */
export function addExtras(on: On): void {
  // One line above the prompt: what the sprint is doing, and whether it needs the person.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const nav = await read($, navAtom)
    const line = nav === null || e.props.hasSurvey ? null : bandLine(nav)
    if (line === null) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box gap="sm">
        <Text color={line.isUrgent ? 'warning' : undefined} dimColor={!line.isUrgent} maxLines={1}>
          {cut(line.text, 160)}
        </Text>
        <Button key="open" label="open" onPress={() => showPane($, line.isUrgent ? 'you' : 'sprint')} />
      </Box>
    )
  })

  // `idea: ...` typed at the prompt is captured by the CLI and never reaches the model.
  on('prompt.submit', async ($, e, next) => {
    // Only words the person typed, with nothing attached: an injected prompt is not theirs, and a
    // picture would be lost with the dropped prompt.
    const isPlain = e.command === undefined && e.isMeta !== true && (e.attachments?.length ?? 0) === 0
    const typed = isPlain ? IDEA.exec(e.text.trim()) : null
    if (typed === null || !(await isProject($))) return next(e)
    // The engine puts a dropped prompt back in the box (seen live), so a second Enter sends the
    // same words again: they are captured once.
    if (last !== null && last.text === e.text.trim()) {
      return { drop: `Already captured as ${last.id}. Clear the prompt box to go on.` }
    }
    const title = (typed[1] ?? '').trim()
    const more = (typed[2] ?? '').trim()
    const argv = await command($, [
      'idea',
      'capture',
      '--title',
      title,
      '--source',
      'inline capture: typed at the prompt',
      ...(more === '' ? [] : ['--idea', more]),
    ])
    const ran = await $.process.run(argv, { timeoutMs: 20_000 }).catch(() => undefined)
    // Capture must never lose words: when the CLI did not take it, the prompt goes on as typed.
    // Taken means the verb's own line, not exit 0 alone: words that read `--help` make the CLI
    // print its usage, run nothing and still exit 0.
    const id = ran?.exitCode === 0 ? /^(IDEA-\d+) captured: /m.exec(ran.stdout)?.[1] : undefined
    if (id === undefined) return next(e)
    void load($).catch(() => undefined)

    last = { text: e.text.trim(), id }

    return { drop: `${id} captured: ${cut(title, 80)}. Nothing was sent to Claude. Refine it later with /ship-discuss ${id}.` }
  }).catch((_$, e, next) => next(e))

  // The board with no model turn: the navigator's Backlog view, or with `text` the CLI's own print.
  on('command.run', { command: 'ship-board' }, async ($, e) => {
    if (!(await isProject($))) return { text: 'This project has no Shipyard data yet.' }
    if (e.args.trim().toLowerCase() !== 'text') {
      const isPlaced = await showPane($, 'backlog')

      return {
        text: isPlaced
          ? 'Backlog opened. Keys: j/k move, u/d/t reorder, l unfold, o ticket. For the printed board: /ship-board text'
          : 'The backlog shows once there is room for a pane. For the printed board: /ship-board text',
      }
    }
    const ran = await $.process.run(await command($, ['backlog', 'board']), { timeoutMs: 20_000 }).catch(() => undefined)
    if (ran === undefined || ran.exitCode !== 0) {
      return { text: `Could not read the board: ${firstLine(ran?.stderr ?? '') || 'the CLI did not run'}` }
    }

    // The CLI ends with a line for the session, which is not part of the board.
    return { text: (ran.stdout.split('\n\nNEXT (')[0] ?? '').trimEnd() }
  })

  // Desktop app, right-click on text that names a record: show it, or open its ticket.
  on('ui.render', { component: 'ContextMenu' }, async ($, e, next) => {
    const nav = await read($, navAtom)
    if (nav === null) return next(e)
    const text = [e.props.selection?.text, e.props.link?.text, e.props.code?.text].filter(t => t !== undefined).join(' ')
    const found = namedIn(nav, text.slice(0, 2000)).slice(0, 3)
    if (found.length === 0) return next(e)
    const { Box, Button, Link, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {found.map(one => (
          <Button key={`show:${one.id}`} onPress={() => showRecord($, one.id)}>
            Show {one.name} in Shipyard <Text dimColor>{cut(one.title, 48)}</Text>
          </Button>
        ))}
        {found.flatMap(one =>
          one.url !== undefined && isWebAddress(one.url)
            ? [<Link href={one.url}>Open {one.name} in the tracker</Link>]
            : [],
        )}
      </Box>
    )
  })
}
