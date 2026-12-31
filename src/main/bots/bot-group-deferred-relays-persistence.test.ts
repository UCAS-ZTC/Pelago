// Permanent regression tests for durable SQLite deferred @mention relays across restart and multi-sender fan-in (D013).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'

const { deliverTurnMock } = vi.hoisted(() => ({
  deliverTurnMock: vi.fn(async () => undefined)
}))

vi.mock('./bot-group-delivery', () => ({
  deliverTurn: deliverTurnMock
}))
vi.mock('./bot-chat-session', () => ({
  requireStructuredHost: async () => ({
    deps: { store: { requireWritableRecord: () => ({ lease: { runtimeFence: 1 } }) } },
    journalReads: () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] } }),
      operationSent: async () => true
    })
  })
}))
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    journalReads: () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] } }),
      operationSent: async () => true
    })
  })
}))

import { handOffGroupMentions } from './bot-group-mention-handoffs'

const BOTS = [
  { id: 'bot-a', name: 'Alpha', avatar: null, agent: 'pelago-direct' as const, paused: false },
  { id: 'bot-b', name: 'Beta', avatar: null, agent: 'pelago-direct' as const, paused: false },
  { id: 'bot-c', name: 'Gamma', avatar: null, agent: 'pelago-direct' as const, paused: false }
]

let dir: string
let openDbs: SyncDatabase[] = []

function openRuntime(dbPath: string) {
  const db = new SyncDatabase(dbPath)
  openDbs.push(db)
  const store = new BotGroupStore(db)
  const groups = {
    store,
    runtime: { bots: { list: () => BOTS, enabled: () => true } },
    changed: vi.fn(),
    queues: new Map(),
    deliveries: new Set(),
    pendingMentionRelays: new Map()
  } as unknown as BotGroupRuntime
  return { db, store, groups }
}

function seedGroup(store: BotGroupStore) {
  const group: BotGroup = {
    id: 'room-d013',
    name: 'Team Room',
    hostId: 'local',
    revision: 1,
    folder: dir,
    folderWorkspaceId: 'fw-d013',
    createdAt: 0,
    members: BOTS.map((b) => ({ botId: b.id, sessionId: `bot-group-member-${b.id}` })),
    replyMode: { kind: 'mentions' }
  }
  store.put(group)
}

function appendConcurrentRoot(store: BotGroupStore, id: string, botIds: readonly string[]) {
  return store.append({
    id,
    groupId: 'room-d013',
    author: { kind: 'owner' },
    text: botIds.map((bid) => `@${BOTS.find((b) => b.id === bid)!.name}`).join(' '),
    createdAt: 1_760_000_000_000,
    turns: botIds.map((bid) => {
      const def = BOTS.find((b) => b.id === bid)!
      return {
        operationId: `op-${id}-${bid}`,
        botId: def.id,
        botName: def.name,
        avatar: null,
        agent: 'pelago-direct' as const,
        sessionId: `bot-group-member-${def.id}`
      }
    })
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-d013-relays-'))
  openDbs = []
  deliverTurnMock.mockClear()
})

afterEach(() => {
  for (const db of openDbs) {
    db.close()
  }
  openDbs = []
  rmSync(dir, { recursive: true, force: true })
})

describe('durable group @mention handoffs across restart and concurrent senders (D013)', () => {
  it('survives an app restart while the @mentioned teammate is still finishing its initial turn', async () => {
    const dbPath = join(dir, 'restart.db')
    const beforeRestart = openRuntime(dbPath)
    seedGroup(beforeRestart.store)
    const root = appendConcurrentRoot(beforeRestart.store, 'root-restart', ['bot-a', 'bot-b'])

    // Alpha finishes first and @mentions Beta while Beta is still running its root turn.
    await handOffGroupMentions(beforeRestart.groups, root, root.turns[0]!, {
      full: 'Draft ready. @Beta please audit section 2.',
      saved: 'Draft ready. @Beta please audit section 2.'
    })

    // Simulate full host restart: close DB, drop in-memory runtime, reopen fresh runtime on same DB.
    beforeRestart.db.close()
    openDbs = openDbs.filter((d) => d !== beforeRestart.db)
    const afterRestart = openRuntime(dbPath)
    const reloadedRoot = afterRestart.store.message(root.id)!

    // Beta finishes its initial turn after restart -> Alpha's handoff MUST still be delivered!
    await handOffGroupMentions(afterRestart.groups, reloadedRoot, reloadedRoot.turns[1]!, {
      full: 'Finished my first pass.',
      saved: 'Finished my first pass.'
    })

    const handoffs = afterRestart.store
      .messages('room-d013')
      .filter((m) => m.mentioned && m.turns[0]?.botId === 'bot-b')
    expect(handoffs).toHaveLength(1)
    expect(handoffs[0]?.requester?.id).toBe('bot-a')
    expect(deliverTurnMock).toHaveBeenCalledTimes(1)
  })

  it('delivers every colleague handoff when multiple teammates @mention the same running member', async () => {
    const dbPath = join(dir, 'multi-sender.db')
    const { store, groups } = openRuntime(dbPath)
    seedGroup(store)
    const root = appendConcurrentRoot(store, 'root-multi', ['bot-a', 'bot-b', 'bot-c'])

    // Both Alpha and Gamma finish while Beta is still running and BOTH @Beta with distinct work.
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: 'Metrics compiled. @Beta please verify revenue table.',
      saved: 'Metrics compiled. @Beta please verify revenue table.'
    })
    await handOffGroupMentions(groups, root, root.turns[2]!, {
      full: 'Contracts checked. @Beta please verify indemnity clause.',
      saved: 'Contracts checked. @Beta please verify indemnity clause.'
    })

    // Beta finishes its initial turn -> BOTH Alpha's and Gamma's handoffs MUST be delivered!
    await handOffGroupMentions(groups, root, root.turns[1]!, {
      full: 'Baseline complete.',
      saved: 'Baseline complete.'
    })

    const betaHandoffs = store
      .messages('room-d013')
      .filter((m) => m.mentioned && m.turns[0]?.botId === 'bot-b')
    expect(betaHandoffs.map((m) => m.requester?.id).sort()).toEqual(['bot-a', 'bot-c'])
    expect(deliverTurnMock).toHaveBeenCalledTimes(2)
  })
})
