// What is sent again after a change of model, and what the next model is told was done before.
import { describe, expect, it } from 'vitest'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { mayGoAgain, readQuotaCarryOn } from './pelago-quota-carry-on'
import { readDoneBefore, splitCarryOnNote, withCarryOnNote } from './pelago-quota-done-before'

const row = (itemId: string, sequence: number, body: AgentJournalRenderItem['body']): AgentJournalRenderItem => ({
  itemId, revision: 1, sequence, observedAt: sequence, body
})
const turn = (itemId: string, sequence: number) =>
  row(itemId, sequence, { kind: 'turn', turnId: itemId, state: 'completed', outcome: 'failure' })
const message = (over: Partial<AgentJournalMessageItem> = {}) =>
  row('u', 1, { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Write the list' }], ...over })
const call = (name: string, input: unknown, state: 'completed' | 'failed' | 'running' = 'completed', head = '') =>
  row(`c-${name}-${JSON.stringify(input)}`, 3, {
    kind: 'tool-call', callId: 'c', name, input, state,
    output: { head, byteLength: head.length, digest: 'd' }
  } as AgentJournalRenderItem['body'])

const carry = (opener: AgentJournalRenderItem, did: AgentJournalRenderItem[] = [], later: AgentJournalRenderItem[] = []) =>
  readQuotaCarryOn({
    turnItemId: 't',
    turnItems: did,
    openerMessages: [opener],
    allItems: [opener, turn('t', 2), ...did, ...later]
  })

describe('readQuotaCarryOn', () => {
  it('keeps whom a message is from', () => {
    expect(carry(message())).toMatchObject({ isPelagosWork: false, messages: [{ text: 'Write the list', run: {} }] })
    expect(carry(message({ typedBy: { by: 'host' } }))?.messages).toEqual([
      { text: 'Write the list', run: {}, typedBy: { by: 'host' } }
    ])
    expect(carry(message({ memorySource: 'Delegation dispatch' }))).toMatchObject({
      isPelagosWork: true, origin: 'task', messages: [{ run: { memorySource: 'Delegation dispatch' } }]
    })
    expect(carry(message({ origin: 'connector' }))).toMatchObject({
      isPelagosWork: true, messages: [{ run: { origin: 'connector' } }]
    })
  })

  it('never sends words of somebody else, a command or a click again as if they were the owner\u2019s', () => {
    for (const over of [
      { typedBy: { by: 'device', deviceId: 'phone', own: false } },
      { command: { name: 'compact' } },
      { origin: 'card-answer' },
      { origin: 'connector', asker: { kind: 'slack', id: 'U1' } },
      { from: { kind: 'agent', senders: [], orchestration: null } }
    ] as unknown as Partial<AgentJournalMessageItem>[]) {
      expect(carry(message(over)), JSON.stringify(over)).toBeNull()
    }
  })

  it('leaves a chat alone that already went on', () => {
    expect(carry(message(), [], [turn('later', 9)])).toBeNull()
  })

  it('asks the owner once something of their message was carried out, and goes on by itself with a task', () => {
    const wrote = [call('write_file', { path: 'a.txt' })]
    expect(mayGoAgain(carry(message())!)).toBe(true)
    expect(mayGoAgain(carry(message(), [call('read_file', { path: 'a.txt' })])!)).toBe(true)
    expect(mayGoAgain(carry(message(), wrote)!)).toBe(false)
    expect(mayGoAgain(carry(message({ memorySource: 'Delegation dispatch' }), wrote)!)).toBe(true)
  })
})

describe('what was done before', () => {
  it('lists what changed something and leaves out looks and refused calls', () => {
    const { done, unclear } = readDoneBefore([
      call('server_run', { server: 'Shop', command: 'ls -la /srv && cat /srv/a.txt' }),
      call('server_run', { server: 'Shop', command: 'systemctl restart shop' }),
      call('execute', { command: 'git status' }),
      call('execute', { command: 'npm publish' }, 'failed', 'error 1'),
      call('run_shell', { command: 'rm a.txt' }, 'failed', 'The owner rejected this.'),
      call('mcp__mail__send', { to: 'a@example.invalid' }, 'running'),
      call('delegation_report', { summary: 'half' }),
      call('update_steps', { steps: [] })
    ])
    expect(done).toEqual([
      'server_run: Shop: systemctl restart shop',
      'execute: npm publish (ended with an error)',
      'delegation_report: summary=half'
    ])
    expect(unclear).toEqual(['send: to=a@example.invalid'])
  })

  it('keeps the earlier list when a second account runs out too', () => {
    const first = withCarryOnNote('Write the list', 'Antigravity', { done: ['write_file: path=a.txt'], unclear: ['x'] })
    expect(splitCarryOnNote(first)).toEqual({
      text: 'Write the list', before: { done: ['write_file: path=a.txt'], unclear: ['x'] }
    })
    const again = carry(
      message({ memorySource: 'Delegation dispatch', blocks: [{ type: 'text', text: first }] }),
      [call('write_file', { path: 'b.txt' })]
    )!
    expect(again.messages[0]!.text).toBe('Write the list')
    expect(again.before.done).toEqual(['write_file: path=a.txt', 'write_file: path=b.txt'])
  })

  it('says nothing where nothing was done', () => {
    expect(withCarryOnNote('Write the list', 'Codex', { done: [], unclear: [] })).toBe('Write the list')
  })
})
