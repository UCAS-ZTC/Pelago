// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { agentSessionAttentionNews } from '../../../../shared/agent-session/view/agent-session-attention'
import {
  EMPTY_STRUCTURED_AGENT_SESSION,
  reduceStructuredAgentSession
} from '../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import {
  isStructuredResetTransition,
  isStructuredTurnCompletionEdge
} from '../../../../shared/agent-session/view/live-read/structured-agent-session-transition-reason'
import { reduceNativeChatTurnTiming } from '../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { useNativeChatMorphCoyoteGuard } from '../../components/native-chat/composer/submit/native-chat-morph-coyote-guard'
import { auditStructuredSessionTransition } from './structured-session-vanish-audit'
import {
  createVanishGuard,
  sendKeyOfMessage,
  type VanishGuardIncident,
  type VanishGuardMessage
} from './vanish-guard'

function makeJournalItem(id: string, sequence: number, text: string): AgentJournalRenderItem {
  return {
    itemId: id,
    sequence,
    revision: 1,
    observedAt: 1_700_000_000_000 + sequence * 1_000,
    body: {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text }]
    }
  }
}

describe('VanishGuard diagnostic probe', () => {
  it('flags unexpected disappearance of non-tombstoned persisted/live messages and self-heals in relative position', () => {
    const incidents: VanishGuardIncident[] = []
    const guard = createVanishGuard({
      logWarnings: false,
      onIncident: (incident) => incidents.push(incident)
    })
    const now = 1_700_000_000_000
    const m1: VanishGuardMessage = { id: 'orca:u1', persisted: true, sequence: 1 }
    const m2: VanishGuardMessage = { id: 'claude:s1:a1', persisted: true, sequence: 2 }
    const m3: VanishGuardMessage = { id: 'orca:u2', persisted: true, sequence: 3 }

    const seed = guard.observeTransition([], [m1, m2, m3], {
      sessionId: 'sess-1',
      reason: 'batch',
      nowMs: now
    })
    expect(seed.vanishedIds).toEqual([])

    // Stale snapshot drops m2 (middle) and m1 (first) while keeping m3
    const result = guard.observeTransition([m1, m2, m3], [m3], {
      sessionId: 'sess-1',
      reason: 'snapshot',
      nowMs: now + 5_000
    })

    expect(result.vanishedIds).toEqual(['orca:u1', 'claude:s1:a1'])
    expect(result.incident).not.toBeNull()
    expect(result.incident?.healed).toBe(true)
    expect(result.healedMessages.map((m) => m.id)).toEqual(['orca:u1', 'claude:s1:a1', 'orca:u2'])
    expect(incidents).toHaveLength(1)
    expect(guard.readIncidents()).toHaveLength(1)
  })

  it('exempts explicit reason="reset", intentional thread switch, tombstones, optimistic swaps, and SendKey promotion', () => {
    const guard = createVanishGuard({ logWarnings: false })
    const now = 1_700_000_000_000
    const persisted: VanishGuardMessage = { id: 'msg-1', persisted: true, sequence: 1 }
    const tombstoned: VanishGuardMessage = { id: 'msg-2', persisted: true, sequence: 2 }
    const optimistic: VanishGuardMessage = { id: 'opt-1', isOptimistic: true, sequence: 3 }
    const clientMsg: VanishGuardMessage = {
      id: 'temp-echo',
      clientMessageId: 'cid-9',
      persisted: true,
      sequence: 4
    }
    const persistedViaSendKey: VanishGuardMessage = {
      id: agentJournalSubmissionKey('cid-9'),
      persisted: true,
      sequence: 4
    }

    guard.observeTransition([], [persisted, tombstoned, optimistic, clientMsg], {
      sessionId: 'sess-a',
      reason: 'batch',
      nowMs: now
    })

    // 1. Explicit reset exempt
    const onReset = guard.observeTransition([persisted], [], {
      sessionId: 'sess-a',
      reason: 'reset',
      nowMs: now + 1_000
    })
    expect(onReset.vanishedIds).toEqual([])
    expect(onReset.incident).toBeNull()

    // 2. Thread switch exempt
    const onSwitch = guard.observeTransition([persisted], [], {
      sessionId: 'sess-b',
      prevSessionId: 'sess-a',
      reason: 'snapshot',
      nowMs: now + 2_000
    })
    expect(onSwitch.vanishedIds).toEqual([])

    // 3. Tombstoned + optimistic + SendKey-promoted row exempt
    const onLegit = guard.observeTransition(
      [persisted, tombstoned, optimistic, clientMsg],
      [persisted, persistedViaSendKey],
      {
        sessionId: 'sess-a',
        reason: 'batch',
        tombstonedIds: new Set(['msg-2']),
        nowMs: now + 3_000
      }
    )
    expect(onLegit.vanishedIds).toEqual([])
    expect(sendKeyOfMessage(clientMsg)).toBe(agentJournalSubmissionKey('cid-9'))
    expect(guard.readIncidents()).toHaveLength(0)
  })

  it('audits structured session transitions without crashing and preserves identity when nothing vanishes', () => {
    const guard = createVanishGuard({ logWarnings: false })
    const item1 = makeJournalItem('orca:c1', 1, 'hello')
    const item2 = makeJournalItem('claude:s1:r1', 2, 'world')

    const seedPage = {
      sessionId: 'sess-1',
      epoch: 'ep-1',
      direction: 'tail' as const,
      items: [item1, item2],
      removedItemIds: [],
      submissions: [],
      window: {
        oldest: { epoch: 'ep-1', sequence: 1 },
        newest: { epoch: 'ep-1', sequence: 2 },
        nextCursor: { epoch: 'ep-1', sequence: 2 }
      },
      hasOlder: false,
      hasNewer: false
    }
    const s1 = reduceStructuredAgentSession(EMPTY_STRUCTURED_AGENT_SESSION, {
      type: 'event',
      event: {
        type: 'snapshot',
        sessionId: 'sess-1',
        fence: 1,
        page: seedPage
      }
    })
    const audited1 = auditStructuredSessionTransition(
      EMPTY_STRUCTURED_AGENT_SESSION,
      s1,
      { type: 'history-page', page: seedPage },
      'sess-1',
      guard
    )
    expect(audited1).toBe(s1)

    // Same-epoch stale snapshot drops item2 without tombstoning it -> VanishGuard heals it!
    const staleAction = {
      type: 'event' as const,
      event: {
        type: 'snapshot' as const,
        sessionId: 'sess-1',
        fence: 1,
        page: {
          sessionId: 'sess-1',
          epoch: 'ep-1',
          direction: 'tail' as const,
          items: [item1],
          removedItemIds: [],
          submissions: [],
          window: {
            oldest: { epoch: 'ep-1', sequence: 1 },
            newest: { epoch: 'ep-1', sequence: 1 },
            nextCursor: { epoch: 'ep-1', sequence: 1 }
          },
          hasOlder: false,
          hasNewer: false
        }
      }
    }
    const staleNext = reduceStructuredAgentSession(s1, staleAction)
    const healed = auditStructuredSessionTransition(s1, staleNext, staleAction, 'sess-1', guard)
    expect(healed.items.map((item) => item.itemId)).toEqual(['orca:c1', 'claude:s1:r1'])
    expect(guard.readIncidents()).toHaveLength(1)
  })

  it('never revives intentionally deleted or same-epoch rewound rows across reconnect/snapshot while still protecting live uncommitted rows', () => {
    const guard = createVanishGuard({ logWarnings: false })
    const item1 = makeJournalItem('orca:u1', 1, 'hello')
    const item2 = makeJournalItem('claude:s1:a1', 2, 'deleted-answer')
    const item3 = makeJournalItem('orca:u2', 3, 'rewound-turn')
    const liveStreaming: AgentJournalRenderItem = {
      itemId: 'claude:s1:streaming',
      sequence: 4,
      revision: 1,
      observedAt: 1_700_000_004_000,
      body: {
        kind: 'message',
        role: 'assistant',
        state: 'running',
        blocks: [{ type: 'text', text: 'still streaming...' }]
      }
    }

    const initialPage = {
      sessionId: 'sess-del',
      epoch: 'ep-1',
      direction: 'tail' as const,
      items: [item1, item2, item3],
      removedItemIds: [],
      submissions: [],
      window: {
        oldest: { epoch: 'ep-1', sequence: 1 },
        newest: { epoch: 'ep-1', sequence: 3 },
        nextCursor: { epoch: 'ep-1', sequence: 3 }
      },
      liveCursor: { epoch: 'ep-1', sequence: 3 },
      hasOlder: false,
      hasNewer: false
    }
    const initAction = {
      type: 'event' as const,
      event: { type: 'snapshot' as const, sessionId: 'sess-del', fence: 1, page: initialPage }
    }
    const s1 = auditStructuredSessionTransition(
      EMPTY_STRUCTURED_AGENT_SESSION,
      reduceStructuredAgentSession(EMPTY_STRUCTURED_AGENT_SESSION, initAction),
      initAction,
      'sess-del',
      guard
    )

    // (a1) Explicit deletion via batch records tombstone via markTombstone
    const deleteBatch = {
      type: 'event' as const,
      event: {
        type: 'batch' as const,
        sessionId: 'sess-del',
        fence: 1,
        batch: {
          cursor: { epoch: 'ep-1', sequence: 4 },
          items: [],
          removedItemIds: ['claude:s1:a1'],
          submissions: []
        }
      }
    }
    const s2 = auditStructuredSessionTransition(
      s1,
      reduceStructuredAgentSession(s1, deleteBatch),
      deleteBatch,
      'sess-del',
      guard
    )
    expect(s2.items.map((i) => i.itemId)).toEqual(['orca:u1', 'orca:u2'])

    // Subsequent reconnect snapshot with empty removedItemIds MUST NOT revive claude:s1:a1
    const reconnectSnapshot = {
      type: 'event' as const,
      event: {
        type: 'snapshot' as const,
        sessionId: 'sess-del',
        fence: 1,
        page: {
          ...initialPage,
          items: [item1],
          removedItemIds: [],
          window: {
            oldest: { epoch: 'ep-1', sequence: 1 },
            newest: { epoch: 'ep-1', sequence: 1 },
            nextCursor: { epoch: 'ep-1', sequence: 1 }
          },
          // (a2) Authoritative same-epoch rewind advanced liveCursor to seq 5, dropping item3 (seq 3)
          liveCursor: { epoch: 'ep-1', sequence: 5 }
        }
      }
    }
    const s3 = auditStructuredSessionTransition(
      s2,
      reduceStructuredAgentSession(s2, reconnectSnapshot),
      reconnectSnapshot,
      'sess-del',
      guard
    )
    expect(s3.items.map((i) => i.itemId)).toEqual(['orca:u1'])
    expect(guard.readIncidents()).toHaveLength(0)

    // (b) Live uncommitted streaming row CANNOT silently vanish on reconnect snapshot
    const liveBatch = {
      type: 'event' as const,
      event: {
        type: 'batch' as const,
        sessionId: 'sess-del',
        fence: 1,
        batch: {
          cursor: { epoch: 'ep-1', sequence: 6 },
          items: [liveStreaming],
          removedItemIds: [],
          submissions: []
        }
      }
    }
    const s4 = auditStructuredSessionTransition(
      s3,
      reduceStructuredAgentSession(s3, liveBatch),
      liveBatch,
      'sess-del',
      guard
    )
    expect(s4.items.map((i) => i.itemId)).toEqual(['orca:u1', 'claude:s1:streaming'])

    const dropLiveSnapshot = {
      type: 'event' as const,
      event: {
        type: 'snapshot' as const,
        sessionId: 'sess-del',
        fence: 1,
        page: {
          ...initialPage,
          items: [item1],
          removedItemIds: [],
          window: {
            oldest: { epoch: 'ep-1', sequence: 1 },
            newest: { epoch: 'ep-1', sequence: 1 },
            nextCursor: { epoch: 'ep-1', sequence: 1 }
          },
          liveCursor: { epoch: 'ep-1', sequence: 7 }
        }
      }
    }
    const s5 = auditStructuredSessionTransition(
      s4,
      reduceStructuredAgentSession(s4, dropLiveSnapshot),
      dropLiveSnapshot,
      'sess-del',
      guard
    )
    expect(s5.items.map((i) => i.itemId)).toEqual(['orca:u1', 'claude:s1:streaming'])
    expect(guard.readIncidents()).toHaveLength(1)
  })
})

describe('Structured chat reason="reset" completion side-effect audit', () => {
  it('marks reducer reset transitions explicitly and blocks completion edge helpers', () => {
    const workingState = reduceStructuredAgentSession(EMPTY_STRUCTURED_AGENT_SESSION, {
      type: 'event',
      event: {
        type: 'snapshot',
        sessionId: 'sess-r',
        fence: 1,
        page: {
          sessionId: 'sess-r',
          epoch: 'ep-1',
          direction: 'tail',
          items: [],
          removedItemIds: [],
          submissions: [],
          window: { oldest: null, newest: null, nextCursor: { epoch: 'ep-1', sequence: 0 } },
          hasOlder: false,
          hasNewer: false,
          working: true
        }
      }
    })
    expect(workingState.lastTransitionReason).toBe('snapshot')
    expect(isStructuredResetTransition(workingState.lastTransitionReason)).toBe(false)

    const resetState = reduceStructuredAgentSession(workingState, {
      type: 'event',
      event: {
        type: 'reset',
        sessionId: 'sess-r',
        reset: 'epoch_changed',
        fence: 2,
        page: {
          sessionId: 'sess-r',
          epoch: 'ep-2',
          direction: 'tail',
          items: [],
          removedItemIds: [],
          submissions: [],
          window: { oldest: null, newest: null, nextCursor: { epoch: 'ep-2', sequence: 0 } },
          hasOlder: false,
          hasNewer: false,
          working: false
        }
      }
    })
    expect(resetState.lastTransitionReason).toBe('reset')
    expect(isStructuredResetTransition(resetState.lastTransitionReason)).toBe(true)
    expect(
      isStructuredTurnCompletionEdge({
        wasWorking: true,
        isWorking: false,
        transitionReason: resetState.lastTransitionReason
      })
    ).toBe(false)
    expect(
      isStructuredTurnCompletionEdge({
        wasWorking: true,
        isWorking: false,
        transitionReason: 'batch'
      })
    ).toBe(true)
  })

  it('suppresses attention/notification news on completion events carrying reason="reset"', () => {
    const scope = {
      executionHostId: 'local' as const,
      wslDistro: null,
      workspaceId: 'ws-1',
      workspaceKind: 'git-worktree' as const
    }
    expect(
      agentSessionAttentionNews({
        type: 'completion',
        completion: {
          scope,
          sessionId: 'sess-1',
          turnId: 'turn-1',
          outcome: 'success',
          completedAt: 1_700_000_000_000,
          reason: 'reset'
        }
      })
    ).toBeNull()

    expect(
      agentSessionAttentionNews({
        type: 'completion',
        completion: {
          scope,
          sessionId: 'sess-1',
          turnId: 'turn-1',
          outcome: 'success',
          completedAt: 1_700_000_000_000,
          reason: 'turn-end'
        }
      })
    ).toEqual({ agentState: 'done', outcome: 'success' })
  })

  it('does not synthesize local turn completion duration or arm morph coyote guard on reason="reset"', () => {
    const started = reduceNativeChatTurnTiming(
      {},
      {
        activeTurnKey: 'turn-1',
        validTurnKeys: new Set(['turn-1']),
        isWorking: true,
        workingStartedAt: 1_000,
        now: 1_000
      }
    )
    const afterReset = reduceNativeChatTurnTiming(started, {
      activeTurnKey: 'turn-1',
      validTurnKeys: new Set(['turn-1']),
      isWorking: false,
      transitionReason: 'reset',
      now: 15_000
    })
    expect(afterReset['turn-1']).toBeUndefined()

    const afterRealEnd = reduceNativeChatTurnTiming(started, {
      activeTurnKey: 'turn-1',
      validTurnKeys: new Set(['turn-1']),
      isWorking: false,
      transitionReason: 'batch',
      now: 15_000
    })
    expect(afterRealEnd['turn-1']?.workedSeconds).toBe(14)

    vi.useFakeTimers()
    const { result, rerender } = renderHook(
      ({ isWorking, reason }) => useNativeChatMorphCoyoteGuard(isWorking, 'scope-1', reason),
      { initialProps: { isWorking: true, reason: 'batch' as string | undefined } }
    )
    act(() => {
      rerender({ isWorking: false, reason: 'reset' })
    })
    expect(result.current.pointerGuarded).toBe(false)
    expect(result.current.shouldBlock('pointer')).toBe(false)
    vi.useRealTimers()
  })
})
