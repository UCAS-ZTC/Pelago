// Permanent regression tests ensuring trailing unknown @mentions are rejected during clarification checkpoints (D060).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { BotGroup } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'

vi.mock('./bot-group-turn-delivery', () => ({
  assertTurnActive: vi.fn(),
  deliverTurn: vi.fn(async () => undefined),
  recordTurnError: vi.fn(),
  resumePendingGroupDeliveries: vi.fn(async () => undefined)
}))
vi.mock('./bot-group-turn-reservation', () => ({
  reserveGroupTurns: vi.fn(async () => ({
    turns: [],
    contexts: new Map(),
    history: [],
    completed: []
  }))
}))

import { sendBotGroupMessage } from './bot-group-delivery'

let dir: string
let db: SyncDatabase

function createClarificationFixture() {
  const store = new BotGroupStore(db)
  const lead = {
    id: 'bot-lead',
    name: 'Alpha',
    hostId: 'local',
    avatar: null,
    agent: 'pelago-direct',
    paused: false,
    org: { role: 'lead', departmentId: 'dept-1' }
  } as unknown as Bot
  const spec = {
    id: 'bot-spec',
    name: 'Beta',
    hostId: 'local',
    avatar: null,
    agent: 'pelago-direct',
    paused: false,
    org: { role: 'member', departmentId: 'dept-1' }
  } as unknown as Bot
  const group: BotGroup = {
    id: 'room-clarify',
    name: 'Clarify Room',
    hostId: 'local',
    revision: 1,
    folder: dir,
    folderWorkspaceId: 'fw-clarify',
    createdAt: 0,
    members: [
      { botId: 'bot-lead', sessionId: 'bot-group-member-lead' },
      { botId: 'bot-spec', sessionId: 'bot-group-member-spec' }
    ],
    replyMode: { kind: 'bot', botId: 'bot-lead' }
  }
  store.put(group)

  const root = store.append({
    id: 'root-clarify-1',
    groupId: 'room-clarify',
    author: { kind: 'owner' },
    text: 'Build report',
    createdAt: 1,
    turns: [
      {
        operationId: 'op-lead-1',
        botId: 'bot-lead',
        botName: 'Alpha',
        avatar: null,
        agent: 'pelago-direct',
        sessionId: 'bot-group-member-lead',
        handedOff: ['bot-spec']
      }
    ]
  })
  store.append({
    id: 'handoff:op-lead-1:bot-spec',
    groupId: 'room-clarify',
    rootRequestId: root.id,
    rootSequence: root.sequence,
    author: { kind: 'bot', id: 'bot-lead', name: 'Alpha' },
    requester: { id: 'bot-lead', name: 'Alpha' },
    text: 'Alpha asked Beta',
    createdAt: 2,
    mentioned: true,
    fanoutParentOpId: 'op-lead-1',
    turns: [
      {
        operationId: 'op-spec-1',
        botId: 'bot-spec',
        botName: 'Beta',
        avatar: null,
        agent: 'pelago-direct',
        sessionId: 'bot-group-member-spec',
        handedOff: [],
        reply: '[NEEDS_CLARIFICATION] Which fiscal year?',
        clarificationNeeded: true,
        clarificationQuestion: 'Which fiscal year?'
      }
    ]
  })
  store.append({
    id: 'clarification:op-lead-1',
    groupId: 'room-clarify',
    rootRequestId: root.id,
    rootSequence: root.sequence,
    author: { kind: 'bot', id: 'bot-spec', name: 'Beta' },
    text: 'Clarification needed',
    createdAt: 3,
    clarificationWake: true,
    clarificationRound: 1,
    clarificationSourceOpId: 'op-lead-1',
    clarificationPendingBotIds: ['bot-spec'],
    clarificationPendingNames: ['Beta'],
    turns: [
      {
        operationId: 'op-wake-1',
        botId: 'bot-lead',
        botName: 'Alpha',
        avatar: null,
        agent: 'pelago-direct',
        sessionId: 'bot-group-member-lead',
        handedOff: [],
        reply: 'Owner, please confirm fiscal year.'
      }
    ]
  })

  const groups = {
    store,
    runtime: { bots: { list: () => [lead, spec], enabled: () => true, assertEnabled: () => {} } },
    changed: vi.fn(),
    queues: new Map(),
    deliveries: new Set(),
    pendingMentionRelays: new Map()
  } as unknown as BotGroupRuntime
  return { groups, group }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-d060-clarify-'))
  db = new SyncDatabase(join(dir, 'groups.db'))
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('owner clarification continuation mention validation (D060)', () => {
  it('rejects a trailing unknown @mention with groupMentionUnavailable instead of silently sending to Lead', async () => {
    const { groups, group } = createClarificationFixture()

    await expect(
      sendBotGroupMessage(groups, {
        groupId: group.id,
        revision: group.revision,
        messageId: 'owner-typo-1',
        text: '@Ghost'
      })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof BotFailureError && err.data.botFailure.code === 'groupMentionUnavailable'
    )

    await expect(
      sendBotGroupMessage(groups, {
        groupId: group.id,
        revision: group.revision,
        messageId: 'owner-typo-2',
        text: '@Beta @Ghost'
      })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof BotFailureError && err.data.botFailure.code === 'groupMentionUnavailable'
    )
  })
})
