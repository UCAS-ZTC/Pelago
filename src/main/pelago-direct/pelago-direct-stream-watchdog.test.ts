// Unit tests for W1-03 dual-layer event-loop-aware stream watchdog & streamDirectIteration integration.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { streamDirectIteration } from './pelago-direct-stream-iteration'
import {
  DirectStreamWatchdog,
  DirectStreamWatchdogError
} from './pelago-direct-stream-watchdog'

function makeSink() {
  const appended: unknown[] = []
  return {
    appended,
    sink: {
      appendItem: vi.fn((_id, body) => {
        appended.push(body)
      }),
      bindLiveText: vi.fn(),
      publishLiveText: vi.fn(),
      setActivity: vi.fn(),
      publish: vi.fn()
    }
  }
}

describe('W1-03 Dual-Layer Event-Loop-Aware Stream Watchdog', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('never resets primary idle timeout on keepalive/empty frames, only on real content/thinking/tool deltas', () => {
    const wd = new DirectStreamWatchdog({
      primaryIdleTimeoutMs: 10_000,
      keepaliveDeadSocketMs: 4_000,
      eventLoopProbeIntervalMs: 1_000
    })
    wd.start()

    // Keepalives every 2.5s keep Layer 2 alive, but MUST NOT reset Layer 1 primary 10s idle timeout!
    vi.advanceTimersByTime(2_500)
    wd.observeEvent({ kind: 'keepalive', comment: 'ping' })
    vi.advanceTimersByTime(2_500)
    wd.observeEvent({ kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: '' })
    wd.notifyKeepalive()
    vi.advanceTimersByTime(2_500)
    wd.observeEvent({ kind: 'usage_delta', usage: { outputTokens: 0 } })
    wd.notifyKeepalive()
    expect(wd.signal.aborted).toBe(false)

    // Crossing 10,000ms without real content/thinking/tool delta triggers primary idle timeout!
    vi.advanceTimersByTime(2_500)
    expect(wd.signal.aborted).toBe(true)
    expect(wd.error).toBeInstanceOf(DirectStreamWatchdogError)
    expect(wd.error?.code).toBe('stream_idle_timeout')
    expect(wd.error?.localEventLoopStall).toBe(false)
    wd.dispose()
  })

  it('resets primary idle timeout on real content, thinking, and tool-call deltas', () => {
    const wd = new DirectStreamWatchdog({
      primaryIdleTimeoutMs: 10_000,
      keepaliveDeadSocketMs: 4_000
    })
    wd.start()

    vi.advanceTimersByTime(7_000)
    wd.observeEvent({ kind: 'block_delta', blockKey: 'r0', deltaType: 'thinking', text: 'step 1' })
    vi.advanceTimersByTime(7_000)
    wd.observeEvent({ kind: 'block_start', blockKey: 'c0', blockKind: 'tool_call', callId: 'c1', name: 'read_file' })
    vi.advanceTimersByTime(7_000)
    wd.observeEvent({ kind: 'block_delta', blockKey: 'c0', deltaType: 'tool_args', text: '{"path":"a.ts"}' })
    vi.advanceTimersByTime(7_000)
    wd.observeEvent({ kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Done' })
    expect(wd.signal.aborted).toBe(false)
    wd.dispose()
  })

  it('arms dead-socket timeout only after keepalive is observed and fires fast on total wire silence', () => {
    const wd = new DirectStreamWatchdog({
      primaryIdleTimeoutMs: 20_000,
      keepaliveDeadSocketMs: 5_000
    })
    wd.start()

    // Before any keepalive arrives, 8s silence does NOT trip the 5s keepalive dead-socket timer.
    vi.advanceTimersByTime(8_000)
    expect(wd.signal.aborted).toBe(false)

    // Transport emits a keepalive frame -> Layer 2 dead-socket detector activates (5s window).
    wd.notifyKeepalive()
    vi.advanceTimersByTime(3_000)
    expect(wd.signal.aborted).toBe(false)

    // Another 2s of total silence (5s total since last keepalive) -> fast dead-socket abort!
    vi.advanceTimersByTime(2_000)
    expect(wd.signal.aborted).toBe(true)
    expect(wd.error?.code).toBe('keepalive_dead_socket')
    expect(wd.error?.thresholdMs).toBe(5_000)
    wd.dispose()
  })

  it('freezes timers during pause/resume and external approval waits so human tool approval never causes false timeouts', () => {
    let approvalPending = false
    const wd = new DirectStreamWatchdog({
      primaryIdleTimeoutMs: 10_000,
      keepaliveDeadSocketMs: 4_000,
      isExternallyPaused: () => approvalPending
    })
    wd.start()
    wd.notifyKeepalive()

    // 2s elapsed before human approval pauses the stream (8s primary / 2s keepalive remaining).
    vi.advanceTimersByTime(2_000)
    const releaseOuter = wd.pause()
    const releaseNested = wd.pause()
    expect(wd.isPaused()).toBe(true)

    // Human thinks for 10 full minutes (600,000ms) -> zero false timeouts!
    vi.advanceTimersByTime(600_000)
    expect(wd.signal.aborted).toBe(false)

    // Releasing only inner pause keeps watchdog paused.
    releaseNested()
    expect(wd.isPaused()).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(wd.signal.aborted).toBe(false)

    // External approval predicate ALSO prevents false timeouts after explicit pause releases!
    approvalPending = true
    releaseOuter()
    vi.advanceTimersByTime(120_000)
    expect(wd.signal.aborted).toBe(false)

    // Approval finishes -> watchdog resumes cleanly and catches subsequent silence!
    approvalPending = false
    vi.advanceTimersByTime(1_000)
    expect(wd.signal.aborted).toBe(false)
    vi.advanceTimersByTime(4_000)
    expect(wd.signal.aborted).toBe(true)
    expect(wd.error?.code).toBe('keepalive_dead_socket')
    wd.dispose()
  })

  it('detects host event-loop stalls via monotonic performance.now() and grants up to 3 grace strikes', () => {
    let stallSkewMs = 0
    const wd = new DirectStreamWatchdog({
      primaryIdleTimeoutMs: 2_000,
      keepaliveDeadSocketMs: 1_000,
      maxEventLoopGraceStrikes: 3,
      eventLoopProbeIntervalMs: 500,
      nowMono: () => performance.now() + stallSkewMs
    })
    wd.start()

    // Simulate 3 consecutive host event-loop freezes (each timer wakes 1.5s late on monotonic clock).
    for (let strike = 1; strike <= 3; strike += 1) {
      stallSkewMs += 1_500
      vi.advanceTimersByTime(2_000)
      expect(wd.signal.aborted).toBe(false)
      expect(wd.getGraceStrikesUsed()).toBe(strike)
    }

    // Real model activity resets grace strikes back to 0!
    wd.notifyRealActivity()
    expect(wd.getGraceStrikesUsed()).toBe(0)

    // Exhaust all 3 strikes AND hit a 4th consecutive stalled window -> aborts with localEventLoopStall=true!
    for (let strike = 1; strike <= 3; strike += 1) {
      stallSkewMs += 1_500
      vi.advanceTimersByTime(2_000)
      expect(wd.signal.aborted).toBe(false)
    }
    stallSkewMs += 1_500
    vi.advanceTimersByTime(2_000)
    expect(wd.signal.aborted).toBe(true)
    expect(wd.error?.localEventLoopStall).toBe(true)
    expect(wd.error?.graceStrikesUsed).toBe(3)
    wd.dispose()
  })

  it('aborts wedged streams cleanly in streamDirectIteration and finalizes partial assistant rows', async () => {
    const { sink, appended } = makeSink()
    let emitKeepalive: (() => void) | null = null

    const wedgedEvents: AsyncGenerator<ModelFabricStreamEvent> = (async function* () {
      yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' }
      yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Partial streamed text' }
      await new Promise<void>(() => undefined)
    })()

    const iterPromise = streamDirectIteration({
      agent: 'pelago-direct',
      sessionId: 'sess-watchdog-wire',
      turnScope: { kind: 'turn', turnItemId: 'turn-wd-1' },
      sink,
      signal: new AbortController().signal,
      stream: {
        providerId: 'mock',
        modelId: 'mock-model',
        protocol: 'openai-chat',
        events: wedgedEvents,
        getUsage: () => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 }),
        subscribeKeepalive: (fn) => {
          emitKeepalive = fn
          return () => {
            emitKeepalive = null
          }
        }
      },
      iteration: 1,
      watchdog: {
        primaryIdleTimeoutMs: 12_000,
        keepaliveDeadSocketMs: 3_000
      }
    })
    const caught = iterPromise.then(
      () => null,
      (err: unknown) => err
    )

    // Let generator yield initial text delta and subscribe keepalive.
    await vi.advanceTimersByTimeAsync(10)
    expect(emitKeepalive).not.toBeNull()

    // Emit one keepalive then go totally silent past 3,000ms -> dead-socket abort!
    emitKeepalive!()
    await vi.advanceTimersByTimeAsync(3_100)

    const err = await caught
    expect(err).toBeInstanceOf(DirectStreamWatchdogError)
    expect((err as DirectStreamWatchdogError).code).toBe('keepalive_dead_socket')
    // Partial assistant row was finalized cleanly in `finally`!
    expect(JSON.stringify(appended)).toContain('Partial streamed text')
    expect(JSON.stringify(appended)).toContain('"state":"completed"')
  })
})
