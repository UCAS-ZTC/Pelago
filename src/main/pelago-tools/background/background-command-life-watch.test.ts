// A command that hangs is ended, one that does anything at all is not. The signs are those of real processes.
import { afterEach, describe, expect, it } from 'vitest'
import { runProcess } from '@orca/process-host'
import { newCommandLife, shellWaitMs, signOfLife, watchedLaunch } from '../../pelago-direct/pelago-direct-command-life'
import { eventually } from '../../bots/bot-finished-job-chats.test-fixture'
import type { FollowedCommand } from './background-commands'
import { COMMAND_LIFE_TIMES, CommandLifeWatch } from './background-command-life-watch'
import { isStartedToStay } from './stays-on'

const times = { ...COMMAND_LIFE_TIMES }
afterEach(() => void Object.assign(COMMAND_LIFE_TIMES, times))

function watched(signs: (string | null)[]) {
  COMMAND_LIFE_TIMES.lookEveryMs = 0
  const looked = Promise.withResolvers<void>()
  let isEnded = false
  const command: FollowedCommand = {
    sessionId: 'chat', id: 'c', label: 'c', startedAt: 0, outcome: null, holds: true,
    signOfLife: async () => {
      if (signs.length === 1) {
        looked.resolve()
      }
      return signs.length > 1 ? signs.shift()! : signs[0]!
    },
    end: () => void (isEnded = true)
  }
  const watch = new CommandLifeWatch()
  watch.start(command)
  return { command, watch, looked: looked.promise, isEnded: () => isEnded }
}

describe('a command without a time limit', () => {
  it('is ended after it did nothing for several looks, and says why', async () => {
    const { command, isEnded } = watched(['a', 'b', 'b'])
    await eventually(() => expect(isEnded()).toBe(true))
    expect(command.note).toContain('wrote nothing and used no processor time')
  })

  it('goes on while anything changes, and where nothing can be told', async () => {
    for (const signs of [['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b', 'c'], [null, null, null, null, null, null, null]]) {
      const one = watched(signs)
      await one.looked
      expect(one.isEnded()).toBe(false)
      one.watch.stop(one.command)
    }
  })

  it.skipIf(process.platform === 'win32')('shows by processor time and output that it works, also in what it started', async () => {
    const start = (script: string) => {
      const life = newCommandLife()
      const stop = new AbortController()
      const done = runProcess({
        program: '/bin/sh', args: ['-c', `"${process.execPath}" -e '${script}'; true`], timeoutMs: null,
        detached: true, terminationBarrier: true, signal: stop.signal, ...watchedLaunch(life)
      })
      return { life, end: () => (stop.abort(), done) }
    }
    const busy = start('for (;;) {}')
    const talks = start('setInterval(() => console.log(1), 20)')
    for (const { life } of [busy, talks]) {
      let first: string | null = null
      await eventually(async () => expect((first ??= await signOfLife(life))).not.toBeNull())
      await eventually(async () => expect(await signOfLife(life)).not.toBe(first))
    }
    await Promise.all([busy.end(), talks.end()])
    expect(await signOfLife(busy.life)).toBeNull()
  })

  it('is waited for as long as the tool says', () => {
    expect([undefined, 720_000, 60_000, 1].map(shellWaitMs)).toEqual([30_000, 300_000, 60_000, 500])
  })
})

describe('a program that is started to stay', () => {
  it.each([
    'python -m http.server 18796 --bind 127.0.0.1',
    'npx vite --port 5173',
    'tail -f app.log',
    'npx tsc --watch',
    'nodemon server.js',
    'Get-Content app.log -Wait'
  ])('%s', (command) => expect(isStartedToStay(command)).toBe(true))

  it.each(['python NX4-slow.py 100', 'npm run build', 'npm install', 'git watch-list', 'tail -n 5 app.log', 'type notes.txt'])('not %s', (command) =>
    expect(isStartedToStay(command)).toBe(false)
  )
})
