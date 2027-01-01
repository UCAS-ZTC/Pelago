// Regression fence: a starting turn is judged by the message that opened it, never by the turn before it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'

const chat = vi.hoisted((): { items: unknown[] } => ({ items: [] }))
const reads = {
  operationWindow: async () => ({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: journal rows with only the fields the readers read.
    snapshot: { items: [...chat.items] as AgentJournalRenderItem[], submissions: [] },
    complete: true
  })
}
vi.mock('./bot-chat-session', () => ({
  requireStructuredHost: async () => ({ journalReads: async () => reads })
}))
// The real reading of the newest turn, over the fake chat; only its database lookups are left out.
vi.mock('../runtime/rpc/methods/orchestration/messaging/bot-recipient', () => ({
  readBotTurn: async () => {
    const { readNewestBotActingTurn } = await import('./bot-acting-turn-read')
    const turn = await readNewestBotActingTurn(reads as never, {
      isBotRequest: () => false,
      botRequestActsFor: () => null,
      conversationActsFor: OWNER_ACTS_FOR,
      conversationWorkspaceId: null
    })
    return { turn, conversation: null }
  }
}))

import { markOutsideWords } from '../../shared/ztc-bots/pelago-outside-words'
import { EVENT_RULE_SOURCE } from '../../shared/ztc-bots/pelago-work-notice'
import { hasTurnReadExternalContent } from '../pelago-direct/pelago-direct-turn-external-reads'
import { ownerActsInTurn, waitForTurnRecord } from './bot-turn-recorded'

const CHAT = '55555555-5555-4555-8555-555555555555'
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the readers of it are faked above.
const runtime = { getOrchestrationDb: () => ({}) } as unknown as Parameters<typeof ownerActsInTurn>[0]

function add(itemId: string, body: unknown): void {
  const sequence = chat.items.length + 1
  chat.items.push({ itemId, revision: 1, sequence, observedAt: sequence, body })
}
const message = (id: string, from: 'owner' | 'event') =>
  add(id, {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: id }],
    ...(from === 'event' ? { origin: 'connector' } : {})
  })
const turnRow = (turnId: string, userItemId: string, state = 'running') =>
  add(turnId, { kind: 'turn', turnId, state, userItemId, startedAt: 1 })

describe('whom a starting turn acts for', () => {
  beforeEach(() => {
    chat.items = []
  })

  it.each([
    ['an event right after the owner is not the owner', 'owner', 'event', false],
    ['the owner right after an event is the owner', 'event', 'owner', true]
  ] as const)('%s', async (_name, before, now, expected) => {
    message('m1', before)
    turnRow('t1', 'm1', 'completed')
    message('m2', now)
    const answer = ownerActsInTurn(runtime, CHAT, 't2')
    // The chat saves the new turn a moment after it started.
    await new Promise((resolve) => setTimeout(resolve, 40))
    turnRow('t2', 'm2')
    expect(await answer).toBe(expected)
  })

  it('lets an employee called by a rule work, and holds them to the limits of outside words', async () => {
    const called = (id: string, memorySource: string) =>
      add(id, { kind: 'message', role: 'user', blocks: [{ type: 'text', text: id }], memorySource })
    called('m1', markOutsideWords(EVENT_RULE_SOURCE))
    turnRow('t1', 'm1')
    expect(await ownerActsInTurn(runtime, CHAT, 't1')).toBe(true)
    expect(hasTurnReadExternalContent(CHAT, 't1')).toBe(true)
    called('m2', EVENT_RULE_SOURCE)
    turnRow('t2', 'm2')
    expect(await ownerActsInTurn(runtime, CHAT, 't2')).toBe(true)
    expect(hasTurnReadExternalContent(CHAT, 't2')).toBe(false)
  })

  it('waits for the opening message too', async () => {
    message('m1', 'owner')
    turnRow('t1', 'm1', 'completed')
    turnRow('t2', 'm2')
    expect(await waitForTurnRecord(reads as never, 't2', 30)).toBe(false)
    message('m2', 'event')
    expect(await waitForTurnRecord(reads as never, 't2', 30)).toBe(true)
  })

  it('does not act for the owner when the chat cannot say', async () => {
    vi.spyOn(reads, 'operationWindow').mockRejectedValueOnce(new Error('closed'))
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await ownerActsInTurn(runtime, CHAT, 't1')).toBe(false)
    expect(warned).toHaveBeenCalled()
  })
})
