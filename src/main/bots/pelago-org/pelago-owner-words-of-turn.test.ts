// The owner's words of a turn go to other chats word for word; nobody else's ever pass as theirs.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'

const chat = vi.hoisted((): { items: unknown[] } => ({ items: [] }))
const reads = {
  operationWindow: async () => ({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: journal rows with only the fields the readers read.
    snapshot: { items: [...chat.items] as AgentJournalRenderItem[], submissions: [] },
    complete: true
  })
}
vi.mock('../bot-chat-session', () => ({
  requireStructuredHost: async () => ({ journalReads: async () => reads })
}))
// The real reading of the newest turn, over the fake chat; only its database lookups are left out.
vi.mock('../../runtime/rpc/methods/orchestration/messaging/bot-recipient', () => ({
  readBotTurn: async () => {
    const { readNewestBotActingTurn } = await import('../bot-acting-turn-read')
    const turn = await readNewestBotActingTurn(reads as never, {
      isBotRequest: () => false,
      botRequestActsFor: () => null,
      conversationActsFor: OWNER_ACTS_FOR,
      conversationWorkspaceId: null
    })
    return { turn, conversation: null }
  }
}))

import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { BotTurnNoteRead } from '../bot-active-work'
import { ownerWordsOfTurn } from './pelago-owner-words-of-turn'
import { withWorkElsewhere } from './pelago-work-elsewhere-note'

const CHAT = '55555555-5555-4555-8555-555555555555'
type Runtime = Parameters<typeof ownerWordsOfTurn>[0]
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the readers of it are faked above.
const runtime = { getOrchestrationDb: () => ({}) } as unknown as Runtime

function add(itemId: string, body: unknown, more: object = {}): void {
  const sequence = chat.items.length + 1
  chat.items.push({ itemId, revision: 1, sequence, observedAt: sequence, body, ...more })
}
const message = (id: string, text: string, fields: object = {}, more: object = {}): void =>
  add(id, { kind: 'message', role: 'user', blocks: [{ type: 'text', text }], ...fields }, more)
const turnRow = (turnId: string, userItemId: string): void =>
  add(turnId, { kind: 'turn', turnId, state: 'running', userItemId, startedAt: 1 })

describe('what the owner said in this turn', () => {
  beforeEach(() => {
    chat.items = []
  })

  it('comes whole, with what they added while the employee was at work', async () => {
    const long = `人数改成 60 人。${'其他照旧。'.repeat(300)}最后一句也要到。`
    message('m1', long)
    turnRow('t1', 'm1')
    message('m2', '还有，分 6 组。', {}, { turnScope: { kind: 'turn', turnItemId: 't1' } })
    message('m3', '[Pelago Delegation REPORTED]', { memorySource: DELEGATION_UPDATE_SOURCE }, { turnScope: { kind: 'turn', turnItemId: 't1' } })
    expect(await ownerWordsOfTurn(runtime, CHAT)).toEqual({ id: `${CHAT}:m1`, words: `${long}\n\n还有，分 6 组。` })
  })

  it.each([
    ['a message Pelago wrote', { memorySource: DELEGATION_UPDATE_SOURCE }],
    ['an automation', { origin: 'automation-run', automationRun: { name: 'x' } }],
    ['somebody outside', { origin: 'connector', asker: { source: 'slack', userId: 'U1', role: null, place: { kind: 'channel' } } }]
  ])('is nothing when %s opened it', async (_name, fields) => {
    message('m0', '昨天说的话')
    turnRow('t0', 'm0')
    message('m1', '改成 60 人', fields)
    turnRow('t1', 'm1')
    expect(await ownerWordsOfTurn(runtime, CHAT)).toBeNull()
  })
})

describe('the note about work in other chats', () => {
  const lead = { id: 'exec', name: '执行处主管', agent: 'pelago-direct', org: { role: 'lead', managerBotId: null } }
  let open: object[] = []
  const company = {
    bots: { list: () => [lead] },
    pelagoOrg: { listDelegations: async () => open }
  } as unknown as Parameters<typeof withWorkElsewhere>[0]
  const task = (delegationId: string): object => ({
    delegationId,
    title: '借用清单',
    assigneeBotId: 'exec',
    assigneeSessionId: 'task-chat',
    issuerBotId: 'chief',
    issuerSessionId: 'chief-chat',
    parentDelegationId: null,
    status: 'in_progress',
    createdAt: 1
  })
  const none: BotTurnNoteRead = async () => null

  it('comes once when the owner speaks, again when the work is another, and never with Pelago’s own messages', async () => {
    const read = withWorkElsewhere(company, none)
    open = [task('D-1')]
    expect(await read('home', 'exec', { memorySource: DELEGATION_UPDATE_SOURCE })).toBeNull()
    const first = await read('home', 'exec', {})
    expect(first?.text).toContain('D-1 "借用清单"')
    // Not taken yet: a turn that did not start must not use it up.
    expect(await read('home', 'exec', {})).not.toBeNull()
    first?.given()
    expect(await read('home', 'exec', {})).toBeNull()
    expect(await read('task-chat', 'exec', {})).toBeNull()
    open = [task('D-1'), task('D-2')]
    expect((await read('home', 'exec', {}))?.text).toContain('D-2')
  })

  it('tells a stranger’s turn nothing, and keeps the other notes when it cannot be read', async () => {
    open = [task('D-1')]
    const other: BotTurnNoteRead = async () => ({ text: 'other note', given: () => {} })
    const asker = { source: 'slack', userId: 'U1', role: null, place: { kind: 'channel' } } as never
    expect((await withWorkElsewhere(company, other)('home', 'exec', { origin: 'connector', asker }))?.text).toBe('other note')
    const broken = { ...company, pelagoOrg: { listDelegations: async () => { throw new Error('busy') } } } as never
    expect((await withWorkElsewhere(broken, other)('home', 'exec', {}))?.text).toBe('other note')
  })
})
