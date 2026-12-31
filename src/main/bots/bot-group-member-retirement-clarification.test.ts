// Permanent regression test ensuring retiring a pending specialist during an owner clarification round still triggers fan-out synthesis (D062).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'

vi.mock('./bot-chat-session', () => ({
  requireStructuredHost: async () => ({
    deps: { store: { requireWritableRecord: () => ({ lease: { runtimeFence: 1 } }) } },
    journalReads: async () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] } })
    })
  })
}))
vi.mock('./bot-group-membership-revocation', () => ({
  publishMembershipRevocation: vi.fn()
}))

import { retireMembers } from './bot-group-member-retirement'

let dir: string
let db: SyncDatabase

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-d062-retire-'))
  db = new SyncDatabase(join(dir, 'groups.db'))
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('member retirement convergence during owner clarification round (D062)', () => {
  it('converges fan-out synthesis back to Lead when a pending specialist is removed after an owner clarification reply', async () => {
    const store = new BotGroupStore(db)
    const bots = [
      {
        id: 'bot-lead',
        name: 'Alpha',
        avatar: null,
        agent: 'pelago-direct',
        paused: false,
        org: { role: 'lead', departmentId: 'dept-1' }
      },
      {
        id: 'bot-spec1',
        name: 'Beta',
        avatar: null,
        agent: 'pelago-direct',
        paused: false,
        org: { role: 'member', departmentId: 'dept-1' }
      },
      {
        id: 'bot-spec2',
        name: 'Gamma',
        avatar: null,
        agent: 'pelago-direct',
        paused: false,
        org: { role: 'member', departmentId: 'dept-1' }
      }
    ] as unknown as Bot[]

    const group: BotGroup = {
      id: 'room-retire',
      name: 'War Room',
      hostId: 'local',
      revision: 1,
      folder: dir,
      folderWorkspaceId: 'fw-retire',
      createdAt: 0,
      members: [
        { botId: 'bot-lead', sessionId: 'bot-group-member-lead' },
        { botId: 'bot-spec1', sessionId: 'bot-group-member-spec1' },
        { botId: 'bot-spec2', sessionId: 'bot-group-member-spec2' }
      ],
      replyMode: { kind: 'bot', botId: 'bot-lead' }
    }
    store.put(group)

    // Original owner root post -> Lead fanned out to Beta and Gamma.
    const root = store.append({
      id: 'root-clarify-retire',
      groupId: group.id,
      author: { kind: 'owner' },
      text: 'Prepare quarterly review',
      createdAt: 1,
      turns: [
        {
          operationId: 'op-lead-root',
          botId: 'bot-lead',
          botName: 'Alpha',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-lead',
          handedOff: ['bot-spec1', 'bot-spec2'],
          reply: '@Beta check numbers; @Gamma check contracts.'
        }
      ]
    })
    // Beta already finished its branch.
    store.append({
      id: 'handoff:op-lead-root:bot-spec1',
      groupId: group.id,
      rootRequestId: root.id,
      rootSequence: root.sequence,
      author: { kind: 'bot', id: 'bot-lead', name: 'Alpha' },
      requester: { id: 'bot-lead', name: 'Alpha' },
      text: 'Alpha asked Beta',
      createdAt: 2,
      mentioned: true,
      fanoutParentOpId: 'op-lead-root',
      turns: [
        {
          operationId: 'op-beta-1',
          botId: 'bot-spec1',
          botName: 'Beta',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-spec1',
          handedOff: [],
          reply: 'Numbers verified.'
        }
      ]
    })
    // Gamma asked for clarification; owner replied directly to Gamma (`author.kind === 'owner'` with `rootRequestId: root.id`).
    store.append({
      id: 'owner-clarify-reply',
      groupId: group.id,
      rootRequestId: root.id,
      rootSequence: root.sequence,
      fanoutParentOpId: 'op-lead-root',
      author: { kind: 'owner' },
      text: '@Gamma use FY2026 contract terms',
      createdAt: 3,
      turns: [
        {
          operationId: 'op-gamma-clarified',
          botId: 'bot-spec2',
          botName: 'Gamma',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-spec2'
        }
      ]
    })

    const groups = {
      store,
      runtime: { bots: { list: () => bots, enabled: () => true } },
      changed: vi.fn(),
      queues: new Map(),
      deliveries: new Set(),
      pendingMentionRelays: new Map()
    } as unknown as BotGroupRuntime

    // Remove Gamma while Gamma's clarified branch is still unsettled -> Lead MUST be woken for synthesis!
    const nextGroup: BotGroup = {
      ...group,
      members: group.members.filter((m) => m.botId !== 'bot-spec2')
    }
    const { syntheses } = await retireMembers(groups, nextGroup, async () => {})

    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.synthesis).toBe(true)
    expect(syntheses[0]?.turns[0]?.botId).toBe('bot-lead')
  })
})
