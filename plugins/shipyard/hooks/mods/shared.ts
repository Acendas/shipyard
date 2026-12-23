import { atom, read, update } from 'claude-code'
import type { Hook } from 'claude-code'

import type { Nav, Tab, View } from '../../types'
import { isWebAddress } from './model'

export type Api = Parameters<Hook<'session.start'>>[0]

export const PANE = 'shipyard-nav'
const TITLE = 'Shipyard'
const SCHEMA = 3
export const FIRST: View = {
  tab: 'backlog',
  cursor: { spec: '', backlog: '', sprint: '', release: '', you: '' },
  open: {},
  filter: '',
  move: null,
  check: null,
  note: '',
  isLoading: false,
}

// Change a tag when its value's fields change: a reload then reads the old value as absent.
// Each file that reads a value states its own atom (the loader's scan reads them per file); the tags live here.
export const NAV_SHAPE = 'nav-3'
export const VIEW_SHAPE = 'view-2'
const navAtom = atom({ plugin: 'shipyard', key: 'nav' } as const, null, { shape: NAV_SHAPE })
const viewAtom = atom({ plugin: 'shipyard', key: 'view' } as const, FIRST, { shape: VIEW_SHAPE })

export const firstLine = (text: string): string =>
  text
    .split('\n')
    .map(l => l.trim())
    .find(l => l !== '') ?? ''

type Dev = { cli?: unknown; dataDir?: unknown }

/** `dev.json` beside the manifest is for trying the mods out on another CLI copy or data folder. */
async function dev($: Api): Promise<Dev> {
  try {
    return JSON.parse(await $.fs.read(`${$.plugin.root}/dev.json`)) as Dev
  } catch {
    return {}
  }
}

/** The argument vector that runs the Shipyard CLI shipped beside these mods. */
export async function command($: Api, args: readonly string[]): Promise<string[]> {
  const { cli, dataDir } = await dev($)
  const own = typeof cli === 'string' && cli !== '' ? cli : `${$.plugin.root}/bin/shipyard-data.mjs`
  const dir = typeof dataDir === 'string' && dataDir !== '' ? ['--data-dir', dataDir] : []

  return ['node', own, ...args, ...dir]
}

/**
 * Whether this session's folder is a Shipyard project: it has the `.shipyard` link the plugin
 * lays in a checkout it works in. Every mod asks first, so a project that never ran Shipyard
 * sees nothing and no CLI call is made for it.
 */
export async function isProject($: Api): Promise<boolean> {
  const { dataDir } = await dev($)
  if (typeof dataDir === 'string' && dataDir !== '') return true

  const has = (path: string): Promise<boolean> =>
    $.fs.stat(path).then(
      () => true,
      () => false,
    )
  if (await has('.shipyard')) return true
  // A session started in a folder below the checkout's top still belongs to the project.
  const root = await $.session.repo().then(
    repo => repo?.root,
    () => undefined,
  )

  return typeof root === 'string' && root !== '' ? has(`${root}/.shipyard`) : false
}

const isBuilt = (nav: Nav): boolean =>
  nav.sprint !== null && nav.sprint.steps > 0 && nav.sprint.steps_done === nav.sprint.steps

/** Tells the person once when something changed that they are waiting to hear. */
function announce($: Api, before: Nav | null, nav: Nav): void {
  if (before === null) return
  const say = (title: string, text: string): void => {
    $.ui.toast(`${title}: ${text}`, { timeoutMs: 15_000 })
    void $.ui.notify(text, { title }).catch(() => undefined)
  }
  if (!before.you.now && nav.you.now) say('Shipyard needs you', nav.you.phrase.replace(/^you: /, ''))
  if (!isBuilt(before) && isBuilt(nav) && nav.sprint !== null) {
    say('Shipyard', `${nav.sprint.id} is built. Next: ${nav.next}`)
  }
}

let current: Promise<void> | null = null
let trailing: Promise<void> | null = null

function begin($: Api): Promise<void> {
  const mine: Promise<void> = read1($)
    .catch(() => undefined)
    .finally(() => {
      if (current === mine && trailing === null) current = null
    })
  current = mine

  return mine
}

/**
 * Reads Shipyard again. Never rejects: it is called unawaited from timers and turn ends.
 * One read at a time. A call made while one runs gets a read that starts after it, never the
 * running one: the caller may just have written (a move, a check, a capture), and a read that
 * began before the write would show the old state as new.
 */
export function load($: Api): Promise<void> {
  if (current === null) return begin($)
  trailing ??= current.then(() => {
    trailing = null

    return begin($)
  })

  return trailing
}

async function read1($: Api): Promise<void> {
  if (!(await isProject($))) return
  const before = await read($, navAtom)
  await update($, viewAtom, v => ({ ...v, isLoading: true }))
  let note = ''
  try {
    const ran = await $.process.run(await command($, ['nav', '--json']), { timeoutMs: 20_000 })
    if (ran.exitCode !== 0) {
      throw new Error(firstLine(ran.stderr) || firstLine(ran.stdout) || `exit ${ran.exitCode}`)
    }
    const nav = JSON.parse(ran.stdout) as Nav
    if (nav.schema !== SCHEMA) throw new Error('the CLI answers another shape than these mods read')
    await update($, navAtom, () => nav)
    announce($, before, nav)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    note = `Could not read Shipyard: ${why.slice(0, 160)}`
  }
  await update($, viewAtom, v => ({ ...v, isLoading: false, note: note === '' ? v.note : note }))
}

export async function isOpen($: Api): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE)
}

/** Opens the navigator with the keyboard, on a tab when one is named, and reads again. */
export async function showPane($: Api, tab?: Tab): Promise<boolean> {
  if (tab !== undefined) await update($, viewAtom, v => ({ ...v, tab, note: '', move: null, check: null }))
  const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
  await load($)

  return opened.isPlaced
}

export async function openAddress($: Api, url: string): Promise<void> {
  if (!isWebAddress(url)) return
  const { sysname } = await $.session.machine()
  const argv =
    sysname === 'Darwin'
      ? ['open', url]
      : sysname === 'Windows_NT'
        ? ['rundll32', 'url.dll,FileProtocolHandler', url]
        : ['xdg-open', url]
  await $.process.run(argv, { timeoutMs: 10_000 })
}
