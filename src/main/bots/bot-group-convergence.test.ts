// Concurrent interleaving convergence tests preventing lost updates in War Rooms (R1-18).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'

const { deliverTurnMock, spillGate } = vi.hoisted(() => {
  let releaseSpill: (() => void) | null = null
  let markSpillEntered: (() => void) | null = null
  return {
    deliverTurnMock: vi.fn(async () => undefined),
    spillGate: {
      armed: false,
      entered: Promise.resolve(),
      reset() {
        this.armed = true
        this.entered = new Promise<void>((res) => {
          markSpillEntered = res
        })
      },
      async waitForRelease() {
        if (!this.armed) {
          return { relativePath: 'transcripts/default.md' }
        }
        markSpillEntered?.()
        await new Promise<void>((res) => {
          releaseSpill = res
        })
        return { relativePath: 'transcripts/bot-a-full.md' }
      },
      release() {
        this.armed = false
        releaseSpill?.()
      }
    }
  }
})

vi.mock('./bot-group-delivery', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, deliverTurn: deliverTurnMock }
})
vi.mock('./bot-group-transcript-spill', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    spillBotGroupReplyTranscript: vi.fn(() => spillGate.waitForRelease())
  }
})
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    journalReads: () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] } }),
      operationSent: async () => true
    })
  })
}))

import { recordTurnError } from './bot-group-turn-delivery'
import { handOffGroupMentions, noteGroupTurnMailed } from './bot-group-mention-handoffs'

let dir: string
let roomDb: SyncDatabase

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-warroom-conv-'))
  roomDb = new SyncDatabase(join(dir, 'rooms.db'))
  deliverTurnMock.mockClear()
})

afterEach(() => {
  roomDb.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('War-Room concurrent settlement atomicity & convergence (R1-18)', () => {
  it('preserves Bot B error & Bot C mailed flags during suspended Bot A spill and produces exactly 1 synthesis', async () => {
    const store = new BotGroupStore(roomDb)
    const bots = [
      { id: 'lead', name: 'Lead', avatar: null, agent: 'pelago-direct' as const, paused: false, org: { role: 'lead' as const } },
      { id: 'bot-a', name: 'Alpha', avatar: null, agent: 'pelago-direct' as const, paused: false, org: { role: 'member' as const } },
      { id: 'bot-b', name: 'Beta', avatar: null, agent: 'pelago-direct' as const, paused: false, org: { role: 'member' as const } },
      { id: 'bot-c', name: 'Gamma', avatar: null, agent: 'pelago-direct' as const, paused: false, org: { role: 'member' as const } }
    ]
    const group: BotGroup = {
      id: 'war-room-1',
      name: 'War Room',
      hostId: 'local',
      revision: 1,
      folder: dir,
      folderWorkspaceId: 'folder:war-room-1',
      createdAt: 0,
      members: bots.map((b) => ({ botId: b.id, sessionId: `bot-group-member-${b.id}` })),
      replyMode: { kind: 'bot', botId: 'lead' }
    }
    store.put(group)
    const groups = {
      store,
      runtime: { bots: { list: () => bots, enabled: () => true } },
      changed: vi.fn(),
      queues: new Map(),
      deliveries: new Set(),
      pendingMentionRelays: new Map()
    } as unknown as BotGroupRuntime

    const root = store.append({
      id: 'root-1',
      groupId: 'war-room-1',
      author: { kind: 'owner' },
      text: 'Analyze Q4 across all 3 specialists',
      createdAt: 1,
      turns: [
        {
          operationId: 'op-lead',
          botId: 'lead',
          botName: 'Lead',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-lead',
          handedOff: ['bot-a', 'bot-b', 'bot-c']
        }
      ]
    })

    // Shared multi-turn fan-out message so concurrent sibling turn patches contend on the same DB row!
    const fanoutMsg = store.append({
      id: 'fanout-batch',
      groupId: 'war-room-1',
      rootRequestId: root.id,
      rootSequence: root.sequence,
      author: { kind: 'bot', id: 'lead', name: 'Lead' },
      text: 'Lead dispatched Alpha, Beta, Gamma',
      createdAt: 2,
      requester: { id: 'lead', name: 'Lead' },
      mentioned: true,
      fanoutParentOpId: 'op-lead',
      handoffs: 1,
      turns: [
        { operationId: 'op-a', botId: 'bot-a', botName: 'Alpha', avatar: null, agent: 'pelago-direct', sessionId: 'bot-group-member-bot-a' },
        { operationId: 'op-b', botId: 'bot-b', botName: 'Beta', avatar: null, agent: 'pelago-direct', sessionId: 'bot-group-member-bot-b' },
        { operationId: 'op-c', botId: 'bot-c', botName: 'Gamma', avatar: null, agent: 'pelago-direct', sessionId: 'bot-group-member-bot-c' }
      ]
    })

    // Arm Deferred Promise on Alpha's transcript spill (> 4.5k chars under fanoutParentOpId triggers spill).
    spillGate.reset()
    const longReply = 'A'.repeat(6_000)
    const alphaPromise = handOffGroupMentions(groups, fanoutMsg, fanoutMsg.turns[0]!, {
      full: longReply,
      saved: longReply.slice(0, 4_000)
    })
    await spillGate.entered

    // While Alpha is suspended inside handOffGroupMentions, concurrently record Beta's error and Gamma's mailed peer!
    recordTurnError(groups, fanoutMsg.id, 'op-b', new Error('Upstream timeout on Beta'))
    noteGroupTurnMailed(groups, 'op-c', 'bot-a')

    // Release Alpha and settle Gamma.
    spillGate.release()
    await alphaPromise
    await handOffGroupMentions(groups, fanoutMsg, fanoutMsg.turns[2]!, {
      full: 'Gamma done.',
      saved: 'Gamma done.'
    })

    // Verify ZERO lost updates on the shared row!
    const latest = store.message(fanoutMsg.id)!
    const turnA = latest.turns.find((t) => t.operationId === 'op-a')!
    const turnB = latest.turns.find((t) => t.operationId === 'op-b')!
    const turnC = latest.turns.find((t) => t.operationId === 'op-c')!
    expect(turnA.handedOff).toEqual([])
    expect(turnA.fullReplyPath).toBe('transcripts/bot-a-full.md')
    expect(turnB.error).toBe('Upstream timeout on Beta')
    expect(turnC.mailed).toEqual(['bot-a'])
    expect(turnC.handedOff).toEqual([])

    // Exactly ONE synthesis message converged cleanly.
    const syntheses = store.messages('war-room-1').filter((m) => m.synthesis === true)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.id).toBe('synthesis:op-lead')
  })
})
