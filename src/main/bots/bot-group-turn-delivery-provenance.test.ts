// Permanent regression tests for group turn owner-provenance propagation across handoffs, clarifications, and synthesis (D012).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'
import type * as AutoRoutingModule from './pelago-model-routing/pelago-auto-routing'

const mocks = vi.hoisted(() => ({
  resolveTaskRouteForBot: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null),
  sendAgentTurn: vi.fn<(...args: unknown[]) => Promise<{ kind: 'accepted' }>>(async () => ({
    kind: 'accepted' as const
  }))
}))

vi.mock('./pelago-model-routing/pelago-auto-routing', async (importOriginal) => {
  const actual = await importOriginal<typeof AutoRoutingModule>()
  return {
    ...actual,
    resolveTaskRouteForBot: (...args: unknown[]) => mocks.resolveTaskRouteForBot(...args)
  }
})
vi.mock('../runtime/orchestration/turn-delivery/send-agent-turn', () => ({
  sendAgentTurn: (...args: unknown[]) => mocks.sendAgentTurn(...args)
}))
vi.mock('./bot-chat-session', () => ({
  requireStructuredHost: async () => ({
    agentRunning: () => false,
    deps: {
      store: {
        requireWritableRecord: () => ({
          provider: 'pelago-direct',
          modelFabric: null,
          lease: { runtimeFence: 1 }
        })
      }
    },
    journalReads: async () => ({ operationSent: async () => false })
  })
}))

import { deliverTurn } from './bot-group-turn-delivery'

let dir: string
let db: SyncDatabase

function createFixture() {
  const store = new BotGroupStore(db)
  const lead: Bot = {
    id: 'bot-lead',
    name: 'Lead',
    hostId: 'local' as Bot['hostId'],
    folder: 'lead',
    folderWorkspaceId: 'fw-lead',
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-lead',
    createdAt: 1,
    updatedAt: 1
  }
  const specialist: Bot = {
    ...lead,
    id: 'bot-spec',
    name: 'Specialist',
    folder: 'spec',
    folderWorkspaceId: 'fw-spec',
    chatSessionId: 'sess-spec'
  }
  const group: BotGroup = {
    id: 'room-prov',
    name: 'War Room',
    hostId: 'local',
    revision: 1,
    folder: dir,
    folderWorkspaceId: 'fw-room',
    createdAt: 1,
    members: [
      { botId: lead.id, sessionId: 'bot-group-member-lead' },
      { botId: specialist.id, sessionId: 'bot-group-member-spec' }
    ],
    replyMode: { kind: 'bot', botId: lead.id }
  }
  store.put(group)
  const groups = {
    store,
    runtime: { bots: { list: () => [lead, specialist], enabled: () => true } },
    changed: vi.fn(),
    queues: new Map(),
    deliveries: new Set(),
    pendingMentionRelays: new Map()
  } as unknown as BotGroupRuntime
  return { store, groups, lead, specialist }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-d012-prov-'))
  db = new SyncDatabase(join(dir, 'groups.db'))
  mocks.resolveTaskRouteForBot.mockClear()
  mocks.sendAgentTurn.mockClear()
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('group chat owner provenance for handoffs, clarifications, and synthesis (D012)', () => {
  it('treats @mention handoffs, clarification wakes, and final synthesis under an owner post as acting for the owner', async () => {
    const { store, groups } = createFixture()
    const root = store.append(
      {
        id: 'owner-root-1',
        groupId: 'room-prov',
        author: { kind: 'owner' },
        text: 'Plan Q4 launch with @Specialist',
        createdAt: 10,
        turns: [
          {
            operationId: 'op-root-lead',
            botId: 'bot-lead',
            botName: 'Lead',
            avatar: null,
            agent: 'pelago-direct',
            sessionId: 'bot-group-member-lead'
          }
        ]
      },
      new Map([['op-root-lead', '[]']])
    )

    const handoff = store.append(
      {
        id: 'handoff:op-root-lead:bot-spec',
        groupId: 'room-prov',
        rootRequestId: root.id,
        rootSequence: root.sequence,
        author: { kind: 'bot', id: 'bot-lead', name: 'Lead' },
        requester: { id: 'bot-lead', name: 'Lead' },
        text: 'Lead asked Specialist',
        createdAt: 20,
        mentioned: true,
        fanoutParentOpId: 'op-root-lead',
        turns: [
          {
            operationId: 'op-handoff-spec',
            botId: 'bot-spec',
            botName: 'Specialist',
            avatar: null,
            agent: 'pelago-direct',
            sessionId: 'bot-group-member-spec'
          }
        ]
      },
      new Map([['op-handoff-spec', '[]']])
    )

    const clarifyWake = store.append(
      {
        id: 'clarification:op-root-lead',
        groupId: 'room-prov',
        rootRequestId: root.id,
        rootSequence: root.sequence,
        author: { kind: 'bot', id: 'bot-spec', name: 'Specialist' },
        text: 'Specialist needs clarification',
        createdAt: 30,
        clarificationWake: true,
        clarificationRound: 1,
        turns: [
          {
            operationId: 'op-clarify-lead',
            botId: 'bot-lead',
            botName: 'Lead',
            avatar: null,
            agent: 'pelago-direct',
            sessionId: 'bot-group-member-lead'
          }
        ]
      },
      new Map([['op-clarify-lead', '[]']])
    )

    const synthesis = store.append(
      {
        id: 'synthesis:op-root-lead',
        groupId: 'room-prov',
        rootRequestId: root.id,
        rootSequence: root.sequence,
        author: { kind: 'bot', id: 'bot-spec', name: 'Specialist' },
        text: 'Ready for synthesis',
        createdAt: 40,
        synthesis: true,
        convergedFrom: ['Specialist'],
        turns: [
          {
            operationId: 'op-synth-lead',
            botId: 'bot-lead',
            botName: 'Lead',
            avatar: null,
            agent: 'pelago-direct',
            sessionId: 'bot-group-member-lead'
          }
        ]
      },
      new Map([['op-synth-lead', '[]']])
    )

    for (const msg of [handoff, clarifyWake, synthesis] as BotGroupMessage[]) {
      await deliverTurn(groups, msg, msg.turns[0]!)
    }

    expect(mocks.resolveTaskRouteForBot).toHaveBeenCalledTimes(3)
    for (const call of mocks.resolveTaskRouteForBot.mock.calls) {
      const opts = call[2] as { actsForOwner: boolean; taskKind: string }
      expect(opts.actsForOwner).toBe(true)
      expect(opts.taskKind).toBe('direct_chat')
    }
  })

  it('keeps external or other-computer root posts and all handoffs spawned from them classified as non-owner', async () => {
    const { store, groups } = createFixture()
    const externalRoot = store.append(
      {
        id: 'external-root-1',
        groupId: 'room-prov',
        author: { kind: 'owner' },
        memorySource: 'Paired computer MacBook · guest',
        triggeredBy: { source: 'slack', actor: 'External Guest', actorId: 'U-EXT' },
        text: 'External request from another computer',
        createdAt: 100,
        turns: [
          {
            operationId: 'op-ext-lead',
            botId: 'bot-lead',
            botName: 'Lead',
            avatar: null,
            agent: 'pelago-direct',
            sessionId: 'bot-group-member-lead'
          }
        ]
      },
      new Map([['op-ext-lead', '[]']])
    )

    const externalHandoff = store.append(
      {
        id: 'handoff:op-ext-lead:bot-spec',
        groupId: 'room-prov',
        rootRequestId: externalRoot.id,
        rootSequence: externalRoot.sequence,
        author: { kind: 'bot', id: 'bot-lead', name: 'Lead' },
        requester: { id: 'bot-lead', name: 'Lead' },
        text: 'Lead asked Specialist',
        createdAt: 110,
        mentioned: true,
        fanoutParentOpId: 'op-ext-lead',
        turns: [
          {
            operationId: 'op-ext-handoff-spec',
            botId: 'bot-spec',
            botName: 'Specialist',
            avatar: null,
            agent: 'pelago-direct',
            sessionId: 'bot-group-member-spec'
          }
        ]
      },
      new Map([['op-ext-handoff-spec', '[]']])
    )

    await deliverTurn(groups, externalRoot, externalRoot.turns[0]!)
    await deliverTurn(groups, externalHandoff, externalHandoff.turns[0]!)

    expect(mocks.resolveTaskRouteForBot).toHaveBeenCalledTimes(2)
    for (const call of mocks.resolveTaskRouteForBot.mock.calls) {
      const opts = call[2] as { actsForOwner: boolean }
      expect(opts.actsForOwner).toBe(false)
    }
  })
})
