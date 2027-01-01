// The desk of the other engines at Pelago's own tool entrance: it asks nothing there, and only there.
import { describe, expect, it } from 'vitest'
import type { EmployeeAction } from './employee-action'
import { isEntranceCall, isUselessWait } from './employee-entrance-calls'

const isEntrance = (server: string): boolean => server === 'pelago'
const call = (over: object = {}): EmployeeAction => ({
  kind: 'tool',
  server: 'pelago',
  tool: 'server_run',
  args: {},
  ...over
})

describe('a call at the tool entrance', () => {
  it('is known by the server this chat was given', () => {
    expect(isEntranceCall(call(), isEntrance)).toBe(true)
    // Several calls run at once and Codex only names the server.
    expect(isEntranceCall({ kind: 'unclear', label: 'x', detail: '', server: 'pelago' }, isEntrance)).toBe(true)
  })

  it.each<[string, EmployeeAction]>([
    ['another server', call({ server: 'shop-orders' })],
    ['a server the owner set up in the engine under that name', call({ isMaybeOther: true })],
    ['a command that only mentions it', { kind: 'command', command: 'pelago bot list' }],
    ['a request that names no server', { kind: 'unclear', label: 'pelago', detail: 'pelago' }],
    ['several actions in one', { kind: 'several', actions: [call()] }]
  ])('is not %s', (_what, action) => expect(isEntranceCall(action, isEntrance)).toBe(false))

  it('is none in a chat without the entrance', () => {
    expect(isEntranceCall(call(), undefined)).toBe(false)
    expect(isEntranceCall(call(), () => false)).toBe(false)
  })
})

describe('waiting with a command', () => {
  const wait: EmployeeAction = { kind: 'command', command: 'timeout /t 5 >nul & echo waited' }

  it('is useless only while a result is on its way', () => {
    expect(isUselessWait(wait, () => true)).toBe(true)
    expect(isUselessWait(wait, () => false)).toBe(false)
    expect(isUselessWait({ kind: 'command', command: 'node build.js' }, () => true)).toBe(false)
  })
})
