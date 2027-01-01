// Regression test for D071:
// When a Codex turn triggers an empty-answer auto-nudge, any unfinished active items and streams
// from the original turn t1 must be settled and cleaned up immediately instead of leaking past
// continuation turn t2 until session exit.
import { describe, expect, it, vi } from 'vitest'
import { createCodexJournalTranslator } from './codex-structured-journal-translation'
import type { StructuredAgentSessionEventSink } from '../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'

function makeRecordingSink() {
  const batches: {
    settlementId: string
    mutations: { identity?: { clientMessageId?: string }; body?: Record<string, unknown> }[]
  }[] = []
  const seenSettlementIds = new Set<string>()
  const sink: StructuredAgentSessionEventSink = {
    appendItem: () => {},
    tryAppendItem: () => ({ accepted: true }),
    appendTombstone: () => {},
    tryAppendTombstone: () => ({ accepted: true }),
    appendLifecycleBatch: (settlementId, mutations) => {
      if (seenSettlementIds.has(settlementId)) {
        return { accepted: false as const, reason: 'duplicate' as const }
      }
      seenSettlementIds.add(settlementId)
      batches.push({
        settlementId,
        mutations: mutations as {
          identity?: { clientMessageId?: string }
          body?: Record<string, unknown>
        }[]
      })
      return { accepted: true as const }
    },
    tryAppendLifecycleBatch: (settlementId, mutations) => {
      if (seenSettlementIds.has(settlementId)) {
        return { accepted: false as const, reason: 'duplicate' as const }
      }
      seenSettlementIds.add(settlementId)
      batches.push({
        settlementId,
        mutations: mutations as {
          identity?: { clientMessageId?: string }
          body?: Record<string, unknown>
        }[]
      })
      return { accepted: true as const }
    },
    publish: () => {},
    tryPublish: () => ({ accepted: true })
  } as unknown as StructuredAgentSessionEventSink
  return { sink, batches }
}

describe('Codex empty-answer nudge cleans up unfinished original turn items (D071)', () => {
  it('settles and forgets unfinished t1 activeItems/streams on nudge so session exit does not re-settle them', () => {
    const { sink, batches } = makeRecordingSink()
    const requestContinuation = vi.fn()
    const translator = createCodexJournalTranslator({
      sink,
      primaryThreadId: () => 'thread-1',
      sessionId: 'sess-1',
      emptyAnswerContext: () => ({
        isSilentWake: false,
        canAutoNudge: () => true,
        isStoppedTurn: () => false,
        hasLiveBackgroundWork: () => false,
        requestContinuation
      })
    })

    // Turn t1 starts an item (reasoning) and streams text, then finishes without item/completed.
    translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/started',
      params: { turn: { id: 't1' } },
      observedAt: 1_000
    })
    translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'item/started',
      params: { turnId: 't1', item: { id: 'reason-t1', type: 'reasoning' } },
      observedAt: 1_100
    })
    translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'item/reasoning/summaryTextDelta',
      params: { turnId: 't1', itemId: 'reason-t1', delta: 'Thinking about answer...' },
      observedAt: 1_200
    })

    // t1 completes without visible assistant text -> triggers nudge.
    const nudgeAdmission = translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/completed',
      params: { turn: { id: 't1', status: 'completed' } },
      observedAt: 1_500
    })
    expect(nudgeAdmission.accepted).toBe(true)
    expect(requestContinuation).toHaveBeenCalledTimes(1)

    // Unfinished reasoning item from t1 must be settled right when t1 nudges.
    const settledOnNudge = batches.flatMap((b) => b.mutations)
    expect(
      settledOnNudge.some((m) => m.identity?.clientMessageId === 'codex-item:thread-1:reason-t1')
    ).toBe(true)
    // Turn lifecycle itself must remain open until continuation finishes.
    expect(settledOnNudge.some((m) => m.body?.kind === 'turn')).toBe(false)

    // Continuation t2 runs and delivers a real answer.
    translator.bindEmptyAnswerContinuationTurn!('t2')
    translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/started',
      params: { turn: { id: 't2' } },
      observedAt: 2_000
    })
    translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'item/completed',
      params: {
        turnId: 't2',
        item: { id: 'msg-t2', type: 'agentMessage', text: 'Final answer.' }
      },
      observedAt: 2_400
    })
    translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/completed',
      params: { turn: { id: 't2', status: 'completed' } },
      observedAt: 2_500
    })

    // When the session later exits, t1's old reasoning item must NOT still be leaked in activeItems!
    const batchesBeforeExit = batches.length
    translator.handle({
      type: 'ended',
      sessionId: 'sess-1',
      fence: 1,
      acquisitionGeneration: 'gen-1',
      observedAt: 3_000
    } as never)
    const exitMutations = batches.slice(batchesBeforeExit).flatMap((b) => b.mutations)
    expect(
      exitMutations.some((m) => m.identity?.clientMessageId === 'codex-item:thread-1:reason-t1')
    ).toBe(false)
  })

  it('does not collide settlementId when a nudged turn with unfinished items later fails held settlement', () => {
    const { sink, batches } = makeRecordingSink()
    const translator = createCodexJournalTranslator({
      sink,
      primaryThreadId: () => 'thread-1',
      sessionId: 'sess-2',
      emptyAnswerContext: () => ({
        isSilentWake: false,
        canAutoNudge: () => true,
        isStoppedTurn: () => false,
        hasLiveBackgroundWork: () => false,
        requestContinuation: vi.fn()
      })
    })

    translator.handle({
      type: 'notification',
      sessionId: 'sess-2',
      threadId: 'thread-1',
      method: 'turn/started',
      params: { turn: { id: 't1' } },
      observedAt: 1_000
    })
    translator.handle({
      type: 'notification',
      sessionId: 'sess-2',
      threadId: 'thread-1',
      method: 'item/started',
      params: { turnId: 't1', item: { id: 'reason-1', type: 'reasoning' } },
      observedAt: 1_100
    })
    translator.handle({
      type: 'notification',
      sessionId: 'sess-2',
      threadId: 'thread-1',
      method: 'turn/completed',
      params: { turn: { id: 't1', status: 'completed' } },
      observedAt: 1_500
    })

    // Continuation fails to launch -> held turn fails cleanly without settlementId collision.
    translator.failPendingEmptyAnswerContinuation!('sess-2', 'thread-1', 1_800)
    expect(translator.isHoldingEmptyAnswerContinuation!()).toBe(false)
    const turnRow = batches
      .flatMap((b) => b.mutations)
      .find((m) => m.body?.kind === 'turn' && m.body?.turnId === 't1')
    expect(turnRow?.body?.outcome).toBe('failure')
  })
})
