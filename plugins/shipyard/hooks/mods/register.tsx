import { atom, read } from 'claude-code'
import type { Register } from 'claude-code'

import { addExtras } from './extras'
import { addNavigator } from './navigator'
import { isOpen, load, NAV_SHAPE } from './shared'

const navAtom = atom({ plugin: 'shipyard', key: 'nav' } as const, null, { shape: NAV_SHAPE })

/**
 * Shipyard's mods: what the person sees and presses beside the chat.
 *
 * They show and collect; the CLI stays the only writer and the only authority. Every fact drawn
 * comes from `shipyard-data nav --json`, every change goes through a CLI verb, and a session
 * with no mods loses nothing but the view.
 */
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'ship-nav',
      description: 'Browse the Shipyard spec, backlog, sprint and releases',
      argumentHint: '[spec|backlog|sprint|release|you]',
    })
    await $.command.register({
      name: 'ship-board',
      description: 'Open the Shipyard backlog to browse and reorder',
      argumentHint: '[text]',
    })
    // A long build ends no turn, so an open pane or a running command also reads every minute.
    // A command in another session changes the records too, so a quiet session still looks every fifth minute.
    let ticks = 0
    $.clock.every(60_000, () => {
      ticks += 1
      void (async () => {
        const nav = await read($, navAtom)
        const isLive = nav != null && nav.progress.length > 0
        if (isLive || ticks % 5 === 0 || (await isOpen($))) await load($)
      })().catch(() => undefined)
    })
    void load($).catch(() => undefined)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) void load($).catch(() => undefined)

    return done
  })

  addNavigator(on)
  addExtras(on)
}
