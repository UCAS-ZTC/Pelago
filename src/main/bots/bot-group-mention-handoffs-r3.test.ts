// Regression tests for R3-04 (root-batch relaySenders exclusion) & R3-05 (deferred fan-out recovery & relay leak).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import {
  reserveConvergenceForPausedBot,
  settleFailedGroupSessionTurn,
  tryConvergeFanoutLocked
} from './bot-group-convergence'
import { reserveConvergenceAfterTurnFailureWith } from './bot-group-convergence-recovery'
import {
  PENDING_MENTION_RELAY_TTL_MS,
  clearPendingMentionRelaysForRoomLocked,
  pruneExpiredPendingMentionRelays
} from './bot-group-mention-relay-queue'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'

const { deliverTurnMock, cancelMock } = vi.hoisted(() => ({
  deliverTurnMock: vi.fn(async () => undefined),
  cancelMock: vi.fn(async () => ({ ok: true }))
}))

vi.mock('./bot-group-delivery', () => ({
  deliverTurn: deliverTurnMock
}))
vi.mock('./bot-chat-session', () => ({
  requireStructuredHost: async () => ({
    deps: {
      store: {
        requireWritableRecord: () => ({ lease: { runtimeFence: 1 } })
      }
    },
    cancel: cancelMock,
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
import { stopBotGroup } from './bot-group-stop'

const BOT_DEFS = [
  { id: 'bot-a', name: 'Alpha' },
  { id: 'bot-b', name: 'Beta' },
  { id: 'bot-c', name: 'Gamma' },
  { id: 'bot-d', name: 'Delta' }
] as const

let dir: string
let openDbs: SyncDatabase[] = []

function createFixture(options?: { leaderless?: boolean }) {
  const roomDb = new SyncDatabase(join(dir, `rooms-${Math.random().toString(36).slice(2)}.db`))
  openDbs.push(roomDb)
  const store = new BotGroupStore(roomDb)
  const bots = BOT_DEFS.map((b, idx) => ({
    ...b,
    avatar: null,
    agent: 'pelago-direct' as const,
    paused: false,
    ...(options?.leaderless
      ? {}
      : { org: { role: idx === 0 ? ('lead' as const) : ('member' as const), departmentId: 'dept-1' } })
  }))
  const group: BotGroup = {
    id: 'room-r3',
    name: 'R3 War Room',
    hostId: 'local',
    revision: 1,
    folder: dir,
    folderWorkspaceId: 'fw-r3',
    createdAt: 0,
    members: bots.map((b) => ({ botId: b.id, sessionId: `bot-group-member-${b.id}` })),
    replyMode: options?.leaderless ? { kind: 'mentions' } : { kind: 'bot', botId: 'bot-a' }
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
  return { store, groups, group, bots }
}

function appendConcurrentRoot(store: BotGroupStore, id: string, botIds: readonly string[]) {
  return store.append({
    id,
    groupId: 'room-r3',
    author: { kind: 'owner' },
    text: botIds.map((bid) => `@${BOT_DEFS.find((b) => b.id === bid)!.name}`).join(' '),
    createdAt: Date.now(),
    turns: botIds.map((bid) => {
      const def = BOT_DEFS.find((b) => b.id === bid)!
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
  dir = mkdtempSync(join(tmpdir(), 'pelago-r3-handoffs-'))
  openDbs = []
  deliverTurnMock.mockClear()
  cancelMock.mockClear()
})

afterEach(() => {
  for (const db of openDbs) {
    db.close()
  }
  openDbs = []
  rmSync(dir, { recursive: true, force: true })
})

describe('R3-04: War-Room root-batch relaySenders precedence (2-member & 3-member)', () => {
  it('does not drop early-settled member mentioning @Lead in 2-member War Room and blocks bounce-back', async () => {
    const { store, groups } = createFixture()
    const root = appendConcurrentRoot(store, 'r3-2m-lead', ['bot-a', 'bot-b'])

    // Beta settles FIRST and politely @mentions Alpha (queues Beta -> Alpha standby relay).
    await handOffGroupMentions(groups, root, root.turns[1]!, {
      full: 'Received, waiting for @Alpha to compile figures.',
      saved: 'Received, waiting for @Alpha to compile figures.'
    })
    expect(groups.pendingMentionRelays.size).toBe(1)

    // Alpha (Lead) settles SECOND with actual figures and @Beta.
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: 'Figures: 1284500 (+34.5%). @Beta please review.',
      saved: 'Figures: 1284500 (+34.5%). @Beta please review.'
    })

    const handoffs = store.messages('room-r3').filter((m) => m.mentioned)
    expect(handoffs).toHaveLength(1)
    expect(handoffs[0]?.turns[0]?.botId).toBe('bot-b')
    expect(handoffs[0]?.requester?.id).toBe('bot-a')
    expect(handoffs[0]?.peerClosureReturn).toBe(true)
    expect(store.messages('room-r3').some((m) => m.handoffNotice?.reason === 'loop_blocked')).toBe(false)
    expect(groups.pendingMentionRelays.size).toBe(0)

    // Beta bounce-back to @Alpha is blocked by peerClosureReturn.
    await handOffGroupMentions(groups, handoffs[0]!, handoffs[0]!.turns[0]!, {
      full: 'Verified. @Alpha anything else?',
      saved: 'Verified. @Alpha anything else?'
    })
    expect(store.messages('room-r3').filter((m) => m.mentioned)).toHaveLength(1)
    expect(store.messages('room-r3').some((m) => m.handoffNotice?.reason === 'loop_blocked')).toBe(true)
  })

  it('works cleanly in leaderless 2-member peer rooms regardless of reverse or forward completion order', async () => {
    // Reverse order: Beta finishes 1st with standby mentioning @Alpha; Alpha finishes 2nd with data + @Beta.
    const rev = createFixture({ leaderless: true })
    const rootRev = appendConcurrentRoot(rev.store, 'r3-peer-rev', ['bot-a', 'bot-b'])
    await handOffGroupMentions(rev.groups, rootRev, rootRev.turns[1]!, {
      full: '\u6536\u5230\uff0c\u7b49\u5f85 @Alpha \u6574\u7406\u6570\u636e',
      saved: '\u6536\u5230\uff0c\u7b49\u5f85 @Alpha \u6574\u7406\u6570\u636e'
    })
    await handOffGroupMentions(rev.groups, rootRev, rootRev.turns[0]!, {
      full: 'Data ready: 1284500. @Beta please verify.',
      saved: 'Data ready: 1284500. @Beta please verify.'
    })
    const revHandoffs = rev.store.messages('room-r3').filter((m) => m.mentioned)
    expect(revHandoffs).toHaveLength(1)
    expect(revHandoffs[0]?.turns[0]?.botId).toBe('bot-b')
    expect(revHandoffs[0]?.peerClosureReturn).toBe(true)

    // Forward order: Alpha finishes 1st with data + @Beta; Beta finishes 2nd with standby mentioning @Alpha.
    const fwd = createFixture({ leaderless: true })
    const rootFwd = appendConcurrentRoot(fwd.store, 'r3-peer-fwd', ['bot-a', 'bot-b'])
    await handOffGroupMentions(fwd.groups, rootFwd, rootFwd.turns[0]!, {
      full: 'Data ready: 1284500. @Beta please verify.',
      saved: 'Data ready: 1284500. @Beta please verify.'
    })
    await handOffGroupMentions(fwd.groups, rootFwd, rootFwd.turns[1]!, {
      full: 'Waiting for @Alpha to compile figures.',
      saved: 'Waiting for @Alpha to compile figures.'
    })
    const fwdHandoffs = fwd.store.messages('room-r3').filter((m) => m.mentioned)
    expect(fwdHandoffs).toHaveLength(1)
    expect(fwdHandoffs[0]?.turns[0]?.botId).toBe('bot-b')
    expect(fwdHandoffs[0]?.requester?.id).toBe('bot-a')
    expect(fwdHandoffs[0]?.peerClosureReturn).toBe(true)
  })

  it('preserves both branches, fanoutParentOpId, and single synthesis in 3-member War Room when early-settled Beta mentions @Alpha', async () => {
    const { store, groups } = createFixture()
    const root = appendConcurrentRoot(store, 'r3-3m-gm01', ['bot-a', 'bot-b', 'bot-c'])
    const leadOpId = root.turns[0]!.operationId

    // Beta settles early and mentions @Alpha at end of reply (exact R3-GM-01 live gm trigger).
    await handOffGroupMentions(groups, root, root.turns[1]!, {
      full: '@Alpha please confirm target gross margin threshold so I can finalize.',
      saved: '@Alpha please confirm target gross margin threshold so I can finalize.'
    })

    // Alpha (Lead) settles while Gamma is still running -> dispatches BOTH @Beta and @Gamma.
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: 'Task 1 @Beta check gross margin 18.5%; Task 2 @Gamma audit contract CON-9981.',
      saved: 'Task 1 @Beta check gross margin 18.5%; Task 2 @Gamma audit contract CON-9981.'
    })

    // Beta receives handoff with fanoutParentOpId === leadOpId, and Beta->Alpha standby relay MUST NOT wake Alpha!
    const afterLead = store.messages('room-r3').filter((m) => m.mentioned)
    expect(afterLead).toHaveLength(1)
    expect(afterLead[0]?.turns[0]?.botId).toBe('bot-b')
    expect(afterLead[0]?.fanoutParentOpId).toBe(leadOpId)
    expect(afterLead[0]?.peerClosureReturn).toBeUndefined()

    // Beta finishes its assigned task before Gamma finishes seq=1 -> MUST wait for Gamma (0 synthesis yet).
    await handOffGroupMentions(groups, afterLead[0]!, afterLead[0]!.turns[0]!, {
      full: 'Gross margin 18.5% meets target. @Alpha ready.',
      saved: 'Gross margin 18.5% meets target. @Alpha ready.'
    })
    expect(store.messages('room-r3').filter((m) => m.synthesis)).toHaveLength(0)

    // Gamma finishes seq=1 (also mentioning @Alpha!) -> drains Alpha->Gamma with fanoutParentOpId === leadOpId.
    await handOffGroupMentions(groups, root, root.turns[2]!, {
      full: 'Standing by for @Alpha instructions.',
      saved: 'Standing by for @Alpha instructions.'
    })
    const gammaHandoff = store
      .messages('room-r3')
      .find((m) => m.mentioned && !m.synthesis && m.turns[0]?.botId === 'bot-c')
    expect(gammaHandoff).toBeDefined()
    expect(gammaHandoff?.fanoutParentOpId).toBe(leadOpId)
    expect(gammaHandoff?.peerClosureReturn).toBeUndefined()

    // Gamma completes its assigned task -> fires EXACTLY ONE synthesis back to Alpha!
    await handOffGroupMentions(groups, gammaHandoff!, gammaHandoff!.turns[0]!, {
      full: 'Contract CON-9981 compliant. @Alpha ready.',
      saved: 'Contract CON-9981 compliant. @Alpha ready.'
    })
    const syntheses = store.messages('room-r3').filter((m) => m.synthesis)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.turns[0]?.botId).toBe('bot-a')
    expect(syntheses[0]?.convergedFrom?.slice().sort()).toEqual(['Beta', 'Gamma'])
    expect(groups.pendingMentionRelays.size).toBe(0)
  })

  it('handles BOTH Beta and Gamma settling early mentioning @Alpha without dropping either specialist', async () => {
    const { store, groups } = createFixture()
    const root = appendConcurrentRoot(store, 'r3-3m-both-early', ['bot-a', 'bot-b', 'bot-c'])
    const leadOpId = root.turns[0]!.operationId

    await handOffGroupMentions(groups, root, root.turns[1]!, {
      full: 'Standing by for @Alpha.',
      saved: 'Standing by for @Alpha.'
    })
    await handOffGroupMentions(groups, root, root.turns[2]!, {
      full: 'Waiting for @Alpha.',
      saved: 'Waiting for @Alpha.'
    })
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@Beta do finance; @Gamma do legal.',
      saved: '@Beta do finance; @Gamma do legal.'
    })

    const fanouts = store.messages('room-r3').filter((m) => m.fanoutParentOpId === leadOpId)
    expect(fanouts.map((m) => m.turns[0]?.botId).sort()).toEqual(['bot-b', 'bot-c'])
    expect(store.messages('room-r3').filter((m) => m.mentioned && m.turns[0]?.botId === 'bot-a')).toHaveLength(0)
    expect(groups.pendingMentionRelays.size).toBe(0)
  })
})

describe('R3-05: Deferred fan-out recovery & pendingMentionRelays cleanup across failure, pause, stop, and TTL', () => {
  async function setupDeferredGammaScenario(rootId: string) {
    const fixture = createFixture()
    const { store, groups } = fixture
    const root = appendConcurrentRoot(store, rootId, ['bot-a', 'bot-b', 'bot-c'])
    const leadOpId = root.turns[0]!.operationId

    // Alpha finishes first -> queues deferred fan-out relays for BOTH Beta and Gamma.
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@Beta finance; @Gamma legal.',
      saved: '@Beta finance; @Gamma legal.'
    })
    // Beta drains and finishes its handoff while Gamma is still running root seq=1.
    await handOffGroupMentions(groups, root, root.turns[1]!, {
      full: 'Standing by.',
      saved: 'Standing by.'
    })
    const betaHandoff = store
      .messages('room-r3')
      .find((m) => m.fanoutParentOpId === leadOpId && m.turns[0]?.botId === 'bot-b')!
    await handOffGroupMentions(groups, betaHandoff, betaHandoff.turns[0]!, {
      full: 'Finance done.',
      saved: 'Finance done.'
    })
    expect(store.messages('room-r3').filter((m) => m.synthesis)).toHaveLength(0)
    expect(groups.pendingMentionRelays.size).toBe(1)
    return { ...fixture, root, leadOpId }
  }

  it('converges synthesis and prunes relay when deferred sibling root turn fails via settleFailedGroupSessionTurn', async () => {
    const { groups, store, leadOpId } = await setupDeferredGammaScenario('r3-fail-root')

    const synthesis = await settleFailedGroupSessionTurn(
      groups,
      'bot-group-member-bot-c',
      'upstream_stream_reset: socket closed'
    )
    expect(synthesis?.synthesis).toBe(true)
    expect(synthesis?.id).toBe(`synthesis:${leadOpId}`)
    expect(groups.pendingMentionRelays.size).toBe(0)
    expect(store.messages('room-r3').filter((m) => m.synthesis)).toHaveLength(1)
  })

  it('converges synthesis and prunes relay when deferred sibling root turn fails in deliverTurn recovery path', async () => {
    const { groups, store, root, leadOpId } = await setupDeferredGammaScenario('r3-deliver-fail')
    store.patchTurn(root.id, root.turns[2]!.operationId, (t) => ({ ...t, error: 'Refused send' }))

    const synthesis = await reserveConvergenceAfterTurnFailureWith(
      groups,
      root.id,
      root.turns[2]!.operationId,
      tryConvergeFanoutLocked
    )
    expect(synthesis?.synthesis).toBe(true)
    expect(synthesis?.id).toBe(`synthesis:${leadOpId}`)
    expect(groups.pendingMentionRelays.size).toBe(0)
  })

  it('converges synthesis and prunes relay when deferred sibling is paused via reserveConvergenceForPausedBot', async () => {
    const { groups, bots, leadOpId } = await setupDeferredGammaScenario('r3-pause-root')
    bots.find((b) => b.id === 'bot-c')!.paused = true

    const syntheses = await reserveConvergenceForPausedBot(groups, 'bot-c')
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.synthesis).toBe(true)
    expect(syntheses[0]?.id).toBe(`synthesis:${leadOpId}`)
    expect(groups.pendingMentionRelays.size).toBe(0)
  })

  it('converges synthesis on single-specialist stopBotGroup and clears relays on whole-room stop / room clear / TTL expiry', async () => {
    const { groups, store, leadOpId } = await setupDeferredGammaScenario('r3-stop-single')

    await stopBotGroup(groups, 'room-r3', 'bot-c')
    expect(groups.pendingMentionRelays.size).toBe(0)
    const syntheses = store.messages('room-r3').filter((m) => m.synthesis)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.id).toBe(`synthesis:${leadOpId}`)

    // Whole-room stop clears all pending relays cleanly.
    const whole = await setupDeferredGammaScenario('r3-stop-whole')
    await stopBotGroup(whole.groups, 'room-r3')
    expect(whole.groups.pendingMentionRelays.size).toBe(0)

    // Room deletion helper & TTL eviction prune orphaned relays.
    const ttl = await setupDeferredGammaScenario('r3-ttl')
    const nowFuture = Date.now() + PENDING_MENTION_RELAY_TTL_MS + 10_000
    pruneExpiredPendingMentionRelays(ttl.groups, nowFuture)
    expect(ttl.groups.pendingMentionRelays.size).toBe(0)

    const del = await setupDeferredGammaScenario('r3-delete')
    clearPendingMentionRelaysForRoomLocked(del.groups, 'room-r3', undefined, true)
    expect(del.groups.pendingMentionRelays.size).toBe(0)
  })

  it('waits when 1 of 2 remaining deferred siblings fails and converges only after the last sibling settles', async () => {
    const { store, groups } = createFixture()
    const root = appendConcurrentRoot(store, 'r3-4m-partial', ['bot-a', 'bot-b', 'bot-c', 'bot-d'])
    const leadOpId = root.turns[0]!.operationId

    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@Beta finance; @Gamma legal; @Delta ops.',
      saved: '@Beta finance; @Gamma legal; @Delta ops.'
    })
    await handOffGroupMentions(groups, root, root.turns[1]!, { full: 'ok', saved: 'ok' })
    const betaMsg = store
      .messages('room-r3')
      .find((m) => m.fanoutParentOpId === leadOpId && m.turns[0]?.botId === 'bot-b')!
    await handOffGroupMentions(groups, betaMsg, betaMsg.turns[0]!, {
      full: 'Finance done.',
      saved: 'Finance done.'
    })

    // Gamma fails while Delta is still running root seq=1 with a live pending relay -> MUST NOT converge yet!
    const premature = await settleFailedGroupSessionTurn(groups, 'bot-group-member-bot-c', '504 timeout')
    expect(premature).toBeNull()
    expect(store.messages('room-r3').filter((m) => m.synthesis)).toHaveLength(0)

    // Now Delta also fails -> last pending relay dropped -> synthesis fires!
    const finalSyn = await settleFailedGroupSessionTurn(groups, 'bot-group-member-bot-d', '504 timeout')
    expect(finalSyn?.synthesis).toBe(true)
    expect(finalSyn?.id).toBe(`synthesis:${leadOpId}`)
    expect(groups.pendingMentionRelays.size).toBe(0)
  })
})

describe('R4-03: drainRelays prioritizes dispatcher fan-out relays ahead of peer relays', () => {
  it('converges 3-member War Room cleanly when Alpha (Lead) settles 1st, Beta mentions @Gamma 2nd, and Gamma settles 3rd', async () => {
    const { store, groups } = createFixture()
    const root = appendConcurrentRoot(store, 'r4-3m-beta-mentions-gamma', ['bot-a', 'bot-b', 'bot-c'])
    const leadOpId = root.turns[0]!.operationId

    // 1. Alpha (Lead) settles FIRST and fans out to @Beta and @Gamma (both deferred while Beta & Gamma run root).
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: 'Task 1 @Beta compile finance numbers; Task 2 @Gamma audit contract clauses.',
      saved: 'Task 1 @Beta compile finance numbers; Task 2 @Gamma audit contract clauses.'
    })

    // 2. Beta settles root SECOND while mentioning still-running peer @Gamma (appends Beta -> Gamma peer relay AFTER Alpha -> Gamma!).
    await handOffGroupMentions(groups, root, root.turns[1]!, {
      full: 'I will coordinate with @Gamma once ready.',
      saved: 'I will coordinate with @Gamma once ready.'
    })

    // Beta drained Alpha -> Beta with fanoutParentOpId === leadOpId; Beta now completes its fan-out task while Gamma still runs root.
    const betaHandoff = store
      .messages('room-r3')
      .find((m) => m.fanoutParentOpId === leadOpId && m.turns[0]?.botId === 'bot-b')
    expect(betaHandoff).toBeDefined()
    await handOffGroupMentions(groups, betaHandoff!, betaHandoff!.turns[0]!, {
      full: 'Finance numbers compiled. @Alpha ready.',
      saved: 'Finance numbers compiled. @Alpha ready.'
    })
    // Synthesis must wait for Gamma's deferred Alpha -> Gamma task.
    expect(store.messages('room-r3').filter((m) => m.synthesis)).toHaveLength(0)

    // 3. Gamma settles root THIRD -> MUST drain Lead's Alpha -> Gamma fan-out relay (NOT peer Beta -> Gamma)!
    await handOffGroupMentions(groups, root, root.turns[2]!, {
      full: 'Ready for instructions.',
      saved: 'Ready for instructions.'
    })
    const gammaHandoff = store
      .messages('room-r3')
      .find((m) => m.mentioned && !m.synthesis && m.turns[0]?.botId === 'bot-c')
    expect(gammaHandoff).toBeDefined()
    expect(gammaHandoff?.requester?.id).toBe('bot-a')
    expect(gammaHandoff?.fanoutParentOpId).toBe(leadOpId)
    expect(gammaHandoff?.peerClosureReturn).toBeUndefined()

    // 4. Gamma completes its assigned task -> fires EXACTLY ONE synthesis back to Alpha with both Beta & Gamma!
    await handOffGroupMentions(groups, gammaHandoff!, gammaHandoff!.turns[0]!, {
      full: 'Contract clauses audited. @Alpha ready.',
      saved: 'Contract clauses audited. @Alpha ready.'
    })
    const syntheses = store.messages('room-r3').filter((m) => m.synthesis)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.turns[0]?.botId).toBe('bot-a')
    expect(syntheses[0]?.id).toBe(`synthesis:${leadOpId}`)
    expect(syntheses[0]?.convergedFrom?.slice().sort()).toEqual(['Beta', 'Gamma'])
    expect(groups.pendingMentionRelays.size).toBe(0)
  })

  it('keeps Lead Alpha -> Gamma fan-out priority even if Beta mentions @Gamma during Beta fan-out execution', async () => {
    const { store, groups } = createFixture()
    const root = appendConcurrentRoot(store, 'r4-3m-beta-fanout-mentions-gamma', ['bot-a', 'bot-b', 'bot-c'])
    const leadOpId = root.turns[0]!.operationId

    // Alpha settles 1st -> queues Alpha -> Beta & Alpha -> Gamma (fanoutParentOpId + fromDispatcher).
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@Beta finance; @Gamma legal.',
      saved: '@Beta finance; @Gamma legal.'
    })
    // Beta settles root 2nd -> drains Alpha -> Beta.
    await handOffGroupMentions(groups, root, root.turns[1]!, {
      full: 'Standing by.',
      saved: 'Standing by.'
    })
    const betaHandoff = store
      .messages('room-r3')
      .find((m) => m.fanoutParentOpId === leadOpId && m.turns[0]?.botId === 'bot-b')!
    // Beta finishes its fan-out task mentioning still-running @Gamma (queues Beta -> Gamma WITH fanoutParentOpId, WITHOUT fromDispatcher).
    await handOffGroupMentions(groups, betaHandoff, betaHandoff.turns[0]!, {
      full: 'Finance done; @Gamma double-check tax clause.',
      saved: 'Finance done; @Gamma double-check tax clause.'
    })
    expect(store.messages('room-r3').filter((m) => m.synthesis)).toHaveLength(0)

    // Gamma settles root 3rd -> Lead's dispatcher fan-out relay (Alpha -> Gamma) MUST still win over Beta -> Gamma!
    await handOffGroupMentions(groups, root, root.turns[2]!, {
      full: 'Ready.',
      saved: 'Ready.'
    })
    const gammaHandoff = store
      .messages('room-r3')
      .find((m) => m.mentioned && !m.synthesis && m.turns[0]?.botId === 'bot-c')
    expect(gammaHandoff?.requester?.id).toBe('bot-a')
    expect(gammaHandoff?.fanoutParentOpId).toBe(leadOpId)

    await handOffGroupMentions(groups, gammaHandoff!, gammaHandoff!.turns[0]!, {
      full: 'Legal done.',
      saved: 'Legal done.'
    })
    const syntheses = store.messages('room-r3').filter((m) => m.synthesis)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.id).toBe(`synthesis:${leadOpId}`)
    expect(syntheses[0]?.convergedFrom?.slice().sort()).toEqual(['Beta', 'Gamma'])
  })
})
