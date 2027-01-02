// Whose chats are looked at, and how the word about the files reaches one: with the real reading of the newest turn and
// the real task store; only the chat host and the lookups of the mail database are left out.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { holdsOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { clearTurnExternalReadsForTests, markTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'

const chat = vi.hoisted((): { items: unknown[]; sent: unknown[][] } => ({ items: [], sent: [] }))
const reads = { operationWindow: async () => ({ snapshot: { items: [...chat.items], submissions: [] }, complete: true }) }
vi.mock('../bot-chat-session', () => ({
  requireStructuredHost: async () => ({ journalReads: async () => reads }),
  runtimeBotChats: () => ({
    sendToSession: async (...args: unknown[]) => {
      chat.sent.push(args)
      return { sessionId: args[1], outcome: { kind: 'sent', submission: { dispatchState: 'accepted' } }, fingerprint: '' }
    }
  })
}))
vi.mock('../../runtime/rpc/methods/orchestration/messaging/bot-recipient', () => ({
  readBotTurn: async () => {
    const { readNewestBotActingTurn } = await import('../bot-acting-turn-read')
    return {
      turn: await readNewestBotActingTurn(reads as never, {
        isBotRequest: () => false, botRequestActsFor: () => null, conversationActsFor: OWNER_ACTS_FOR, conversationWorkspaceId: null
      }),
      conversation: null
    }
  }
}))

import { ownWorkPorts } from './claims-own-work-host'

const CHAT = '55555555-5555-4555-8555-555555555555'
const bot = { id: 'chief', name: '\u5e55\u50da\u957f', folder: 'chief' } as Bot
let store: PelagoOrgStore
const portsOf = () =>
  ownWorkPorts({ getOrchestrationDb: () => ({}), pelagoOrg: { listDelegations: async (filter: never) => store.listDelegations(filter) } } as never)

/** The newest turn has ended; these fields say who opened it. */
function turnOpenedBy(fields: object): void {
  chat.items = [
    { itemId: 'm1', revision: 1, sequence: 1, observedAt: 1, body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: '\u505a\u4e00\u5f20\u8868' }], ...fields } },
    { itemId: 't1', revision: 1, sequence: 2, observedAt: 2, body: { kind: 'turn', turnId: 't1', state: 'completed', userItemId: 'm1', startedAt: 1, completedAt: 2 } }
  ]
}

beforeEach(() => {
  store = PelagoOrgStore.open(':memory:')
  chat.sent = []
  clearTurnExternalReadsForTests()
  turnOpenedBy({ typedBy: { by: 'host' } })
})
afterEach(() => store.dispose())

it('looks at a turn of the owner, also behind a report of a colleague, and at none of a stranger', async () => {
  expect(await portsOf().isLookedAfter(bot, CHAT)).toBe(false)
  turnOpenedBy({ memorySource: DELEGATION_UPDATE_SOURCE })
  expect(await portsOf().isLookedAfter(bot, CHAT)).toBe(false)
  turnOpenedBy({ origin: 'connector', asker: { source: 'slack', userId: 'U1', role: null, place: { kind: 'channel' } } })
  expect(await portsOf().isLookedAfter(bot, CHAT)).toBe(true)
})

it('leaves the chat of a task to whoever gave it out, and knows of parts handed out', async () => {
  const task = (issuer: string | null, assignee: string) =>
    store.createDelegation({ batchId: null, parentDelegationId: null, issuerBotId: issuer, issuerSessionId: CHAT, assigneeBotId: assignee, title: 'x', body: 'y', acceptanceCriteria: null, notifyPolicy: 'each', grantScopes: [], depth: 0, timeoutMs: 1, maxRevisions: 3 } as never, 1_000)
  const own = task(null, 'chief')
  store.updateDelegation(own.delegationId, { assigneeSessionId: CHAT, status: 'in_progress' }, 1_001)
  expect(await portsOf().isLookedAfter(bot, CHAT)).toBe(true)
  store.updateDelegation(own.delegationId, { status: 'accepted' }, 1_002)
  expect(await portsOf().isLookedAfter(bot, CHAT)).toBe(false)
  expect(await portsOf().hasHandedOut(bot, CHAT, 0)).toBe(false)
  task('chief', 'emp1')
  expect(await portsOf().hasHandedOut(bot, CHAT, 0)).toBe(true)
  expect(await portsOf().hasHandedOut(bot, CHAT, 2_000)).toBe(false)
})

it('sends it as Pelago\u2019s own word, with an id the chat takes, and keeps the limits of a turn that read a web page', async () => {
  await portsOf().send(bot, CHAT, 't1', 'x')
  expect(chat.sent[0]).toMatchObject(['chief', CHAT, 'x', { memorySource: DELEGATION_UPDATE_SOURCE, messageId: expect.stringMatching(/^\d{13}-[0-9a-f]{32}$/) }])
  markTurnReadExternalContent(CHAT, 't1')
  await portsOf().send(bot, CHAT, 't1', 'x')
  const { memorySource } = chat.sent[1]![3] as { memorySource: string }
  expect(holdsOutsideWords(memorySource)).toBe(true)
})
