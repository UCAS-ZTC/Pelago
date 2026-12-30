import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { ZTC_EVENT_COMMAND_SPECS } from '../specs/ztc-events'
import { ZTC_EVENT_HANDLERS } from './ztc-events'

let printed: string[]
let calls: { method: string; params: Record<string, unknown> }[]

beforeEach(() => {
  printed = []
  calls = []
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    printed.push(args.map(String).join(' '))
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function run(argv: string[], answer: unknown): Promise<string> {
  const parsed = normalizeCommandPositionals(ZTC_EVENT_COMMAND_SPECS, parseArgs(argv))
  validateCommandAndFlags(ZTC_EVENT_COMMAND_SPECS, parsed)
  await ZTC_EVENT_HANDLERS[parsed.commandPath.join(' ')]!({
    flags: parsed.flags,
    client: {
      call: async (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params })
        return { result: answer }
      }
    } as never,
    cwd: '/',
    json: false,
    rawArgs: []
  })
  return printed.join('\n')
}

const INLINE = [
  'event', 'rules', 'upsert', '--name', 'Backup', '--on', 'backup.done', '--wake-bot', 'Ada', '--prompt', 'Look.'
]
const saved = (cooldownMs: number) => ({ rule: { id: 'r-1', name: 'Backup', cooldownMs } })

describe('event rules upsert', () => {
  it('leaves the wait to the host unless it is given, and states what the rule got', async () => {
    const text = await run(INLINE, saved(30_000))
    expect(calls[0]!.params).not.toHaveProperty('cooldownMs')
    expect(text).toContain('Saved event rule "Backup" (r-1). It waits 30 s before it runs again')
  })

  it('takes --cooldown in seconds, 0 included', async () => {
    expect(await run([...INLINE, '--cooldown', '0'], saved(0))).toContain('It has no wait')
    await run([...INLINE, '--cooldown', '90'], saved(90_000))
    expect(calls.map(({ params }) => params.cooldownMs)).toEqual([0, 90_000])
  })

  it('refuses a wait that is no number of seconds within a day', async () => {
    for (const value of ['soon', '-1', '86401']) {
      await expect(run([...INLINE, `--cooldown=${value}`], saved(0))).rejects.toMatchObject({
        code: 'invalid_argument'
      })
    }
    expect(calls).toEqual([])
  })

  it('states the wait while the change waits for approval, and nothing an older host did not say', async () => {
    const pending = { rule: null, pendingApproval: true, proposal: { proposalId: 'P-1' } }
    expect(await run(INLINE, { ...pending, cooldownMs: 30_000 })).toContain('(P-1). It waits 30 s')
    printed = []
    expect(await run(INLINE, pending)).toBe('Queued event rule change for owner approval (P-1).')
  })

  it('prints paused or unresolved-target warnings returned by the host', async () => {
    const text = await run(INLINE, {
      ...saved(30_000),
      warnings: ['"Idle" is paused, so this rule will not run while paused.']
    })
    expect(text).toContain('Note: "Idle" is paused, so this rule will not run while paused.')
  })
})

describe('event emit', () => {
  it('names the rule that held back and why', async () => {
    const text = await run(['event', 'emit', 'backup.done'], {
      event: { type: 'backup.done', eventId: 'e-2', correlationId: 'e-2' },
      dispatches: [
        { status: 'ok', ruleName: 'Card', summary: 'done' },
        { status: 'skipped', ruleName: 'Backup', summary: 'cooldown_active (30000ms): too soon' }
      ]
    })
    expect(text).toContain('-> 1 dispatch(es), 1 held back.')
    expect(text).toContain('Held back by "Backup": cooldown_active (30000ms): too soon')
  })
})
