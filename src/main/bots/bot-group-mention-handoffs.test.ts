import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'

const { deliverTurnMock } = vi.hoisted(() => ({ deliverTurnMock: vi.fn(async () => undefined) }))
vi.mock('./bot-group-delivery', () => ({
  deliverTurn: deliverTurnMock
}))
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    journalReads: () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] } }),
      operationSent: async () => true
    })
  })
}))

import {
  MAX_GROUP_MENTION_HANDOFF_HOPS,
  handOffGroupMentions
} from './bot-group-mention-handoffs'

const BOT_DEFS = [
  { id: 'bot-a', name: 'Alpha' },
  { id: 'bot-b', name: 'Beta' },
  { id: 'bot-c', name: 'Gamma' },
  { id: 'bot-d', name: 'Delta' },
  { id: 'bot-e', name: 'Epsilon' }
] as const

let dir: string
let roomDb: SyncDatabase

function createFixture() {
  roomDb = new SyncDatabase(join(dir, 'rooms.db'))
  const store = new BotGroupStore(roomDb)
  const bots = BOT_DEFS.map((b) => ({
    ...b,
    avatar: null,
    agent: 'pelago-direct' as const,
    paused: false
  }))
  const group: BotGroup = {
    id: 'room-handoff',
    name: 'Cross-Dept Room',
    hostId: 'local',
    revision: 1,
    folder: '/work/cross-dept',
    folderWorkspaceId: 'folder:cross-dept',
    createdAt: 0,
    members: bots.map((b) => ({ botId: b.id, sessionId: `bot-group-member-${b.id}` })),
    replyMode: { kind: 'mentions' }
  }
  store.put(group)
  const runtime = { bots: { list: () => bots } }
  const groups = {
    store,
    runtime,
    changed: vi.fn(),
    queues: new Map(),
    deliveries: new Set()
  } as unknown as BotGroupRuntime
  return { store, groups, group }
}

function appendHumanRoot(store: BotGroupStore, id: string, botId: string): BotGroupMessage {
  const bot = BOT_DEFS.find((b) => b.id === botId)!
  return store.append({
    id,
    groupId: 'room-handoff',
    author: { kind: 'owner' },
    text: `@${bot.name} kick off`,
    createdAt: Date.now(),
    turns: [
      {
        operationId: `op-${id}-${botId}`,
        botId: bot.id,
        botName: bot.name,
        avatar: null,
        agent: 'pelago-direct',
        sessionId: `bot-group-member-${bot.id}`
      }
    ]
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-handoff-guard-'))
  deliverTurnMock.mockClear()
})

afterEach(() => {
  roomDb.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('handOffGroupMentions loop & hop-limit guard (P0-6)', () => {
  it('prevents A -> B -> A mention ping-pong loop under the same root request', async () => {
    const { store, groups } = createFixture()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const root = appendHumanRoot(store, 'post-1', 'bot-a')

    // Hop 1: Alpha -> Beta (allowed)
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@Beta please verify numbers',
      saved: '@Beta please verify numbers'
    })
    const hop1 = store.messages('room-handoff').find((m) => m.mentioned && m.turns[0]?.botId === 'bot-b')
    expect(hop1).toBeDefined()
    expect(hop1?.handoffs).toBe(1)

    // Hop 2: Beta -> Alpha (loop back to already-spoken Alpha -> blocked!)
    await handOffGroupMentions(groups, hop1!, hop1!.turns[0]!, {
      full: '@Alpha looks good, confirm?',
      saved: '@Alpha looks good, confirm?'
    })
    const allMentioned = store.messages('room-handoff').filter((m) => m.mentioned)
    expect(allMentioned).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('prevent loop'),
      expect.objectContaining({
        rootRequestId: 'post-1',
        speakerBotId: 'bot-b',
        skippedBotIds: ['bot-a']
      })
    )
    warn.mockRestore()
  })

  it('caps automated mention relay chain at MAX_GROUP_MENTION_HANDOFF_HOPS and resets on a new human post', async () => {
    expect(MAX_GROUP_MENTION_HANDOFF_HOPS).toBe(3)
    const { store, groups } = createFixture()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    // Human post 1: Alpha -> Beta (1) -> Gamma (2) -> Delta (3) -> Epsilon (blocked!)
    const post1 = appendHumanRoot(store, 'post-1', 'bot-a')
    await handOffGroupMentions(groups, post1, post1.turns[0]!, {
      full: '@Beta take step 1',
      saved: '@Beta take step 1'
    })
    const hop1 = store.messages('room-handoff').find((m) => m.mentioned && m.turns[0]?.botId === 'bot-b')!
    expect(hop1.handoffs).toBe(1)

    await handOffGroupMentions(groups, hop1, hop1.turns[0]!, {
      full: '@Gamma take step 2',
      saved: '@Gamma take step 2'
    })
    const hop2 = store.messages('room-handoff').find((m) => m.mentioned && m.turns[0]?.botId === 'bot-c')!
    expect(hop2.handoffs).toBe(2)

    await handOffGroupMentions(groups, hop2, hop2.turns[0]!, {
      full: '@Delta take step 3',
      saved: '@Delta take step 3'
    })
    const hop3 = store.messages('room-handoff').find((m) => m.mentioned && m.turns[0]?.botId === 'bot-d')!
    expect(hop3.handoffs).toBe(3)

    // Hop 4: Delta -> Epsilon MUST stop gracefully!
    await handOffGroupMentions(groups, hop3, hop3.turns[0]!, {
      full: '@Epsilon take step 4',
      saved: '@Epsilon take step 4'
    })
    const post1Handoffs = store
      .messages('room-handoff')
      .filter((m) => m.mentioned && m.rootRequestId === 'post-1')
    expect(post1Handoffs.map((m) => m.turns[0]?.botId)).toEqual(['bot-b', 'bot-c', 'bot-d'])
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('max hop limit reached'),
      expect.objectContaining({
        rootRequestId: 'post-1',
        speakerBotId: 'bot-d',
        currentHops: 3,
        maxHops: 3,
        skippedBotIds: ['bot-e']
      })
    )

    // New human post 2 resets hop counter & visited set cleanly!
    const post2 = appendHumanRoot(store, 'post-2', 'bot-d')
    await handOffGroupMentions(groups, post2, post2.turns[0]!, {
      full: '@Epsilon fresh turn after human message',
      saved: '@Epsilon fresh turn after human message'
    })
    const post2Handoffs = store
      .messages('room-handoff')
      .filter((m) => m.mentioned && m.rootRequestId === 'post-2')
    expect(post2Handoffs.map((m) => m.turns[0]?.botId)).toEqual(['bot-e'])
    expect(post2Handoffs[0]?.handoffs).toBe(1)
    warn.mockRestore()
  })
})
