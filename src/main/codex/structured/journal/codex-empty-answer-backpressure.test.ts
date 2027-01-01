// Regression tests for D017:
// Codex empty-answer settlement preserves tracking state on journal backpressure so replayed
// turn/completed, abandoned held turns, and settleHeld retries never lose failure rows or turn mapping.
import { describe, expect, it, vi } from 'vitest'
import { createCodexJournalTranslator } from './codex-structured-journal-translation'
import type { StructuredAgentSessionEventSink } from '../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'

function makeBackpressureSink(rejectNextCount: { count: number }) {
  const batches: unknown[][] = []
  const admit = (mutations: readonly unknown[]) => {
    if (rejectNextCount.count > 0) {
      rejectNextCount.count -= 1
      return { accepted: false as const, reason: 'backpressure' as const }
    }
    batches.push([...mutations])
    return { accepted: true as const }
  }
  const sink: StructuredAgentSessionEventSink = {
    appendItem: (identity, body) => {
      batches.push([{ identity, body }])
    },
    tryAppendItem: (identity, body) => admit([{ identity, body }]),
    appendTombstone: () => {},
    tryAppendTombstone: () => ({ accepted: true }),
    appendLifecycleBatch: (_id, mutations) => admit(mutations),
    tryAppendLifecycleBatch: (_id, mutations) => admit(mutations),
    publish: () => {},
    tryPublish: () => ({ accepted: true })
  } as unknown as StructuredAgentSessionEventSink
  return { sink, batches }
}

describe('Codex empty-answer backpressure replay preservation (D017)', () => {
  it('replays empty-answer failure error row and failure outcome after sink backpressure', () => {
    const rejectNext = { count: 0 }
    const { sink, batches } = makeBackpressureSink(rejectNext)
    const translator = createCodexJournalTranslator({
      sink,
      primaryThreadId: () => 'thread-1',
      sessionId: 'sess-1',
      emptyAnswerContext: () => ({
        isSilentWake: false,
        canAutoNudge: () => false,
        isStoppedTurn: () => false,
        hasLiveBackgroundWork: () => false,
        requestContinuation: vi.fn()
      })
    })

    // Start a turn that produces no visible assistant prose.
    expect(
      translator.handle({
        type: 'notification',
        sessionId: 'sess-1',
        threadId: 'thread-1',
        method: 'turn/started',
        params: { turn: { id: 't1' } },
        observedAt: 1_000
      }).accepted
    ).toBe(true)

    // First completion hits journal backpressure.
    rejectNext.count = 1
    const firstComplete = translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/completed',
      params: { turn: { id: 't1', status: 'completed' } },
      observedAt: 2_000
    })
    expect(firstComplete.accepted).toBe(false)

    // Replaying the exact same turn/completed must still emit the empty-answer error row and failure outcome!
    const retryComplete = translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/completed',
      params: { turn: { id: 't1', status: 'completed' } },
      observedAt: 2_000
    })
    expect(retryComplete.accepted).toBe(true)

    const lastBatch = batches.at(-1) as {
      body?: { kind?: string; outcome?: string; turnId?: string; tone?: string }
    }[]
    const turnMutation = lastBatch.find((m) => m.body?.kind === 'turn')
    const errorMutation = lastBatch.find((m) => m.body?.kind === 'status' && m.body?.tone === 'error')
    expect(turnMutation?.body?.turnId).toBe('t1')
    expect(turnMutation?.body?.outcome).toBe('failure')
    expect(errorMutation).toBeDefined()
  })

  it('preserves carried continuation mapping (t2 -> t1) and held-turn state across backpressure', () => {
    const rejectNext = { count: 0 }
    const { sink, batches } = makeBackpressureSink(rejectNext)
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

    // Turn t1 completes empty -> auto-nudge holds t1 open for continuation.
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
      method: 'turn/completed',
      params: { turn: { id: 't1', status: 'completed' } },
      observedAt: 1_500
    })
    expect(translator.isHoldingEmptyAnswerContinuation!()).toBe(true)

    // Backpressure during settleHeld must keep holding state so retry settles t1!
    rejectNext.count = 1
    translator.failPendingEmptyAnswerContinuation!('sess-1', 'thread-1', 1_600)
    expect(translator.isHoldingEmptyAnswerContinuation!()).toBe(true)

    // Now start continuation t2 bound to t1, emit visible text, and hit backpressure on t2 completion.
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
        item: { id: 'msg-1', type: 'agentMessage', text: 'Here is the real answer.' }
      },
      observedAt: 2_500
    })

    rejectNext.count = 1
    const firstT2Complete = translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/completed',
      params: { turn: { id: 't2', status: 'completed' } },
      observedAt: 3_000
    })
    expect(firstT2Complete.accepted).toBe(false)

    const retryT2Complete = translator.handle({
      type: 'notification',
      sessionId: 'sess-1',
      threadId: 'thread-1',
      method: 'turn/completed',
      params: { turn: { id: 't2', status: 'completed' } },
      observedAt: 3_000
    })
    expect(retryT2Complete.accepted).toBe(true)

    const lastBatch = batches.at(-1) as { body?: { kind?: string; turnId?: string } }[]
    const turnMutation = lastBatch.find((m) => m.body?.kind === 'turn')
    expect(turnMutation?.body?.turnId).toBe('t1')
  })
})
