import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'

const chat = vi.hoisted((): { opener: Record<string, unknown> } => ({ opener: {} }))
vi.mock('../bots/bot-chat-session', () => ({
  requireStructuredHost: async () => ({
    journalReads: async () => ({
      operationWindow: async () => ({
        snapshot: {
          items: [
            { itemId: 'orca:m', body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'x' }], ...chat.opener } },
            { itemId: 't', body: { kind: 'turn', turnId: 't1', state: 'running', userItemId: 'orca:m', startedAt: 1 } }
          ]
        }
      })
    })
  })
}))

import { DUTY_CALL_SOURCE } from '../../shared/ztc-events/pelago-duty-message'
import { sendCollabImFile } from './im-bridge-collab-send-file'

const person = (id: string, role: string, managerBotId: string | null, authority = {}): Bot =>
  ({ id, name: id, org: { role, managerBotId, authority } }) as unknown as Bot
const bots = [
  person('chief', 'chief', null),
  person('exec', 'lead', 'chief'),
  person('secretary', 'lead', 'chief', { contactOwner: true }),
  person('servers', 'member', 'exec')
]

/** Without a connected chat app the next step says so; getting that far means the employee may send. */
async function outcome(botId: string, delegation: { issuerBotId: string | null } | null, opener = {}): Promise<string> {
  chat.opener = opener
  const runtime = {
    bots: { list: () => bots },
    pelagoOrg: { listDepartments: async () => [], findActiveDelegationForSession: async () => delegation },
    imBridge: { configStore: { readConfig: async () => { throw new Error('may send') } } }
  }
  const caller = bots.find(({ id }) => id === botId)!
  return sendCollabImFile(runtime as never, caller, 's', { path: 'a.md', cwd: '/' }).then(
    () => 'sent',
    (error: Error) => error.message
  )
}

describe('who may send the owner a file', () => {
  it('sends a colleague\u2019s or an event\u2019s work through the manager', async () => {
    expect(await outcome('servers', { issuerBotId: 'exec' })).toContain('goes through exec')
    expect(await outcome('servers', null, { memorySource: DUTY_CALL_SOURCE, blocks: [{ type: 'text', text: '[Pelago Duty \u00b7 own]\n<<<\nx\n>>>' }] })).toContain('goes through exec')
  })

  it('lets those send whom the owner asked or named', async () => {
    expect(await outcome('servers', null)).toBe('may send')
    expect(await outcome('servers', { issuerBotId: null })).toBe('may send')
    expect(await outcome('chief', { issuerBotId: 'x' })).toBe('may send')
    expect(await outcome('secretary', { issuerBotId: 'chief' })).toBe('may send')
  })
})
