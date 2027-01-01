// Regression tests for D111 and D112:
// - D111: hopLimitExceeded early return must still pass supersededRelaySenders to
//   convergeIfBranchDone so a superseded standby deferred relay is dropped rather than dispatched.
// - D112: when a fanned-out specialist asks the lead for clarification AND @mentions another
//   colleague in the same reply, the colleague's @mention must not be silently dropped.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import { queuePendingMentionRelaysLocked } from './bot-group-mention-relay'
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

import { handOffGroupMentions } from './bot-group-mention-handoffs'

let dir: string
let roomDb: SyncDatabase

function createRoomFixture() {
  roomDb = new SyncDatabase(join(dir, 'rooms.db'))
  const store = new BotGroupStore(roomDb)
  const bots = [
    {
      id: 'lead-1',
      name: 'Lead',
      avatar: null,
      agent: 'pelago-direct' as const,
      paused: false,
      org: { role: 'lead' as const }
    },
    {
      id: 'spec-1',
      name: 'Alice',
      avatar: null,
      agent: 'pelago-direct' as const,
      paused: false,
      org: { role: 'member' as const, managerBotId: 'lead-1' }
    },
    {
      id: 'spec-2',
      name: 'Charlie',
      avatar: null,
      agent: 'pelago-direct' as const,
      paused: false,
      org: { role: 'member' as const, managerBotId: 'lead-1' }
    },
    {
      id: 'spec-3',
      name: 'Delta',
      avatar: null,
      agent: 'pelago-direct' as const,
      paused: false,
      org: { role: 'member' as const, managerBotId: 'lead-1' }
    }
  ]
  const group: BotGroup = {
    id: 'grp-d111-d112',
    name: 'Team Room',
    hostId: 'local',
    revision: 1,
    folder: dir,
    folderWorkspaceId: 'folder:team-room',
    createdAt: 0,
    members: bots.map((b) => ({ botId: b.id, sessionId: `bot-group-member-${b.id}` })),
    replyMode: { kind: 'bot', botId: 'lead-1' }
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
  return { store, groups, bots }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-d111-d112-'))
  deliverTurnMock.mockClear()
})

afterEach(() => {
  roomDb.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('group mention handoff superseded relay & clarification outward mention handling (D111, D112)', () => {
  it('suppresses superseded standby deferred relays even when the speaker hits the hop limit (D111)', async () => {
    const { store, groups } = createRoomFixture()

    const root = store.append({
      id: 'post-root',
      groupId: 'grp-d111-d112',
      author: { kind: 'owner' },
      text: '@Lead kick off',
      createdAt: 100,
      turns: [
        {
          operationId: 'op-root-lead',
          botId: 'lead-1',
          botName: 'Lead',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-lead-1',
          handedOff: []
        }
      ]
    })

    // Prior hop-3 handoff under the same root brings Lead's speakerMentionedHop to 3 (hop limit)
    // while totalHandoffs remains well below 12.
    store.append({
      id: 'handoff:prior:lead-1',
      groupId: 'grp-d111-d112',
      rootRequestId: root.id,
      rootSequence: root.sequence,
      author: { kind: 'bot', id: 'spec-3', name: 'Delta' },
      text: 'Delta asked Lead',
      createdAt: 200,
      requester: { id: 'spec-3', name: 'Delta' },
      mentioned: true,
      handoffs: 3,
      turns: [
        {
          operationId: 'op-prior-hop3',
          botId: 'lead-1',
          botName: 'Lead',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-lead-1',
          handedOff: []
        }
      ]
    })

    // Concurrent owner follow-up in the same root waking both Lead (dispatcher) and Alice (member).
    const concurrentOwnerPost: BotGroupMessage = store.append({
      id: 'owner-batch-2',
      groupId: 'grp-d111-d112',
      rootRequestId: root.id,
      rootSequence: root.sequence,
      author: { kind: 'owner' },
      text: '@Lead @Alice coordinate next step',
      createdAt: 300,
      turns: [
        {
          operationId: 'op-batch-lead',
          botId: 'lead-1',
          botName: 'Lead',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-lead-1'
        },
        {
          operationId: 'op-batch-alice',
          botId: 'spec-1',
          botName: 'Alice',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-spec-1',
          handedOff: []
        }
      ]
    })

    // Alice finished first with a standby reply mentioning @Lead, queued as a deferred relay.
    queuePendingMentionRelaysLocked(groups, {
      groupId: 'grp-d111-d112',
      threadId: undefined,
      rootRequestId: root.id,
      rootSequence: root.sequence,
      turn: concurrentOwnerPost.turns[1]!,
      reply: { full: '@Lead standing by for your plan.', saved: '@Lead standing by for your plan.' },
      targets: [{ id: 'lead-1', start: 0 }]
    })

    // Lead finishes and mentions @Alice (superseding Alice's standby relay) and @Charlie (blocked by hop limit).
    await handOffGroupMentions(groups, concurrentOwnerPost, concurrentOwnerPost.turns[0]!, {
      full: '@Alice and @Charlie please take over the review.',
      saved: '@Alice and @Charlie please take over the review.'
    })

    // Alice's superseded standby relay back to Lead must NOT be dispatched.
    const spuriousLeadWake = store.message('handoff:op-batch-alice:lead-1')
    expect(spuriousLeadWake).toBeNull()
    expect(deliverTurnMock).not.toHaveBeenCalled()
  })

  it('wakes an outward @mentioned colleague even when the specialist also asks the lead for clarification (D112)', async () => {
    const { store, groups } = createRoomFixture()

    const root = store.append({
      id: 'post-clarify-outward',
      groupId: 'grp-d111-d112',
      author: { kind: 'owner' },
      text: '@Lead investigate the outage',
      createdAt: 100,
      turns: [
        {
          operationId: 'op-lead-root',
          botId: 'lead-1',
          botName: 'Lead',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-lead-1'
        }
      ]
    })

    // Lead dispatches Alice.
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@Alice please investigate the root cause.',
      saved: '@Alice please investigate the root cause.'
    })
    const aliceMsg = store
      .messages('grp-d111-d112')
      .find((m) => m.fanoutParentOpId === 'op-lead-root' && m.turns[0]?.botId === 'spec-1')!
    expect(aliceMsg).toBeDefined()
    deliverTurnMock.mockClear()

    // Alice asks Lead to clarify scope AND asks unvisited colleague @Charlie to check logs in parallel.
    await handOffGroupMentions(groups, aliceMsg, aliceMsg.turns[0]!, {
      full: '@Lead could you please confirm whether staging is in scope? @Charlie please pull the error logs.',
      saved: '@Lead could you please confirm whether staging is in scope? @Charlie please pull the error logs.'
    })

    // Charlie must be woken (not silently discarded), while Alice's clarification flag is still recorded.
    const updatedAlice = store.message(aliceMsg.id)!
    expect(updatedAlice.turns[0]?.clarificationNeeded).toBe(true)
    const charlieMsg = store
      .messages('grp-d111-d112')
      .find((m) => m.turns[0]?.botId === 'spec-2')
    expect(charlieMsg).toBeDefined()
    expect(deliverTurnMock).toHaveBeenCalledTimes(1)

    // Once Charlie finishes, Lead still receives the clarification wake for Alice with Charlie's work settled.
    deliverTurnMock.mockClear()
    await handOffGroupMentions(groups, charlieMsg!, charlieMsg!.turns[0]!, {
      full: 'Pulled the error logs: timeout spike at 09:42.',
      saved: 'Pulled the error logs: timeout spike at 09:42.'
    })
    const wakes = store.messages('grp-d111-d112').filter((m) => m.clarificationWake === true)
    expect(wakes).toHaveLength(1)
    expect(wakes[0]?.clarificationPendingBotIds).toEqual(['spec-1'])
  })
})
