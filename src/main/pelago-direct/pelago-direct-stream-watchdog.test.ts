// Unit & integration tests for W1-03 dual-layer event-loop-aware stream watchdog & live abort/pause wiring.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  clearExecutionApprovalWaitersForTests,
  registerExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from '../bots/pelago-org/pelago-exec-approval-registry'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { createModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { readChunksWithStallWatch, StreamStalledError } from '../model-fabric/model-fabric-sse-usage'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { streamDirectIteration } from './pelago-direct-stream-iteration'
import {
  DirectStreamWatchdog,
  DirectStreamWatchdogError
} from './pelago-direct-stream-watchdog'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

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
    wd.notifyKeepalive()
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
    // The part that arrived stays as it was written; the turn says in a row of its own that it broke off.
    expect(JSON.stringify(appended)).toContain('Partial streamed text')
    expect(JSON.stringify(appended)).not.toContain('interrupted before completion')
    expect(JSON.stringify(appended)).toContain('"state":"completed"')
  })

  it('[P1-7] re-arms BOTH primary and keepalive timers after external pause poll unpauses', () => {
    let approvalPending = true
    const wd = new DirectStreamWatchdog({
      primaryIdleTimeoutMs: 10_000,
      keepaliveDeadSocketMs: 3_000,
      isExternallyPaused: () => approvalPending
    })
    wd.start()
    // Keepalive arrives WHILE externally paused -> must re-arm keepalive timer once unpaused!
    wd.notifyKeepalive()
    vi.advanceTimersByTime(60_000)
    expect(wd.signal.aborted).toBe(false)

    approvalPending = false
    vi.advanceTimersByTime(1_000) // poll wakes and re-arms primary (10s) AND keepalive (3s)
    expect(wd.signal.aborted).toBe(false)
    vi.advanceTimersByTime(3_000)
    expect(wd.signal.aborted).toBe(true)
    expect(wd.error?.code).toBe('keepalive_dead_socket')
    wd.dispose()
  })

  it('[P1-7] aligns readChunksWithStallWatch with pause state and 3 event-loop grace strikes', async () => {
    let paused = true
    let stallSkewMs = 0
    let pushChunk!: (chunk: Uint8Array) => void
    let closeStream!: () => void
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        pushChunk = (c) => controller.enqueue(c)
        closeStream = () => controller.close()
      }
    })
    const chunks: Uint8Array[] = []
    const readerDone = (async () => {
      for await (const ch of readChunksWithStallWatch(body, {
        stallMs: 2_000,
        isPaused: () => paused,
        maxEventLoopGraceStrikes: 3,
        nowMono: () => performance.now() + stallSkewMs
      })) {
        chunks.push(ch)
      }
    })()

    // While paused for 60s -> ZERO StreamStalledError!
    await vi.advanceTimersByTimeAsync(60_000)
    paused = false
    await vi.advanceTimersByTimeAsync(1_000) // poll unpauses and arms 2s stall watch

    // 3 consecutive host event-loop stalls (each 1.5s overrun) -> granted 3 grace strikes!
    for (let i = 0; i < 3; i += 1) {
      stallSkewMs += 1_500
      await vi.advanceTimersByTimeAsync(2_000)
    }
    // Chunk arrives on strike 3 -> resets grace strikes and completes cleanly!
    pushChunk(new Uint8Array([65]))
    closeStream()
    await readerDone
    expect(chunks).toHaveLength(1)

    // Without pause or event-loop overrun, real silent stall STILL throws StreamStalledError!
    const deadBody = new ReadableStream<Uint8Array>({ start() {} })
    const errPromise = (async () => {
      for await (const _c of readChunksWithStallWatch(deadBody, { stallMs: 1_000 })) {
        // never yields
      }
    })().then(
      () => null,
      (err: unknown) => err
    )
    await vi.advanceTimersByTimeAsync(1_050)
    expect(await errPromise).toBeInstanceOf(StreamStalledError)
  })
})

describe('W1-03 P0-06 & P1-7 live runPelagoDirectTurnLoop watchdog abort & approval pause integration', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    clearExecutionApprovalWaitersForTests()
    _resetSecretStoreForTests()
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  async function makeRuntimeService(fetchUpstream: UpstreamFetchFn) {
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain, 'utf8'),
      decryptString: (cipher) => cipher.toString('utf8'),
      describeProtectionGap: () => null
    })
    const dir = mkdtempSync(join(tmpdir(), 'pelago-wd-p006-'))
    tempDirs.push(dir)
    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'p-wd',
      presetId: 'custom',
      label: 'Watchdog Test',
      protocol: 'openai-chat',
      baseUrl: 'https://wd.example.com/v1',
      authHeaderMode: 'bearer',
      enabled: true,
      models: [{ id: 'wd-model' }]
    })
    await store.addProviderKey('p-wd', { label: 'k1', secret: ['sk', 'wd', 'test', '9999'].join('-') })
    return new ModelFabricRuntimeService(store, { fetchUpstream })
  }

  it('[P0-06] Layer 1 watchdog timeout during : ping flood IMMEDIATELY aborts upstream fetch signal & releases body/inflight', async () => {
    let upstreamSignal: AbortSignal | undefined
    let bodyCancelled = false
    let pingInterval: ReturnType<typeof setInterval> | null = null
    const svc = await makeRuntimeService(async (req) => {
      upstreamSignal = req.signal
      const encoder = new TextEncoder()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(': ping\n\n'))
          pingInterval = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(': ping\n\n'))
            } catch {
              if (pingInterval) { clearInterval(pingInterval); pingInterval = null }
            }
          }, 30)
        },
        cancel() {
          bodyCancelled = true
          if (pingInterval) { clearInterval(pingInterval); pingInterval = null }
        }
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    try {
      const res = await runPelagoDirectTurnLoop({
        sessionId: 'sess-p0-06-flood',
        agent: 'pelago-direct',
        launchDirectory: process.cwd(),
        turnScope: { kind: 'turn', turnItemId: 'turn-p0-06' },
        selection: { providerId: 'p-wd', modelId: 'wd-model' },
        policyVerified: true,
        systemPrompts: ['sys'],
        history: [],
        userParts: [{ kind: 'text', text: 'hello' }],
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        prompts: new PelagoDirectPromptRegistry(),
        sink: makeSink().sink,
        modelFabricService: svc,
        signal: new AbortController().signal,
        toolsDisabled: true,
        streamWatchdog: { primaryIdleTimeoutMs: 140, keepaliveDeadSocketMs: 80, eventLoopProbeIntervalMs: 30 }
      })
      expect(res.outcome).toBe('failed')
      expect(res.errorMessage).toContain('idle timeout')
      expect(upstreamSignal?.aborted).toBe(true)
      expect(bodyCancelled).toBe(true)
      expect((svc as unknown as { inFlightBudgetReleasers: Set<unknown> }).inFlightBudgetReleasers.size).toBe(0)
    } finally {
      if (pingInterval) { clearInterval(pingInterval) }
      svc.close()
    }
  })

  it('[P1-7] live prompts & exec-approval waiters pause/resume the turn watchdog so human wait never triggers false timeout', async () => {
    const prompts = new PelagoDirectPromptRegistry()
    let emitDelta!: () => void
    const encoder = new TextEncoder()
    const svc = await makeRuntimeService(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(': ping\n\n'))
          emitDelta = () => {
            controller.enqueue(
              encoder.encode(
                'data: {"id":"1","choices":[{"delta":{"content":"Approved cleanly"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
              )
            )
            controller.close()
          }
        }
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })

    try {
      // Open a pending human approval prompt BEFORE the 100ms watchdog window elapses!
      const appr = prompts.createApproval()
      const execWaiter = registerExecutionApprovalWaiter({
        proposalId: 'P-wd-pause',
        sessionId: 'sess-p1-7-pause',
        botId: 'bot-1',
        action: 'exec.shell',
        fingerprint: 'fp-1'
      })
      const turnPromise = runPelagoDirectTurnLoop({
        sessionId: 'sess-p1-7-pause',
        agent: 'pelago-direct',
        launchDirectory: process.cwd(),
        turnScope: { kind: 'turn', turnItemId: 'turn-p1-7' },
        selection: { providerId: 'p-wd', modelId: 'wd-model' },
        policyVerified: true,
        systemPrompts: ['sys'],
        history: [],
        userParts: [{ kind: 'text', text: 'hello' }],
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        prompts,
        sink: makeSink().sink,
        modelFabricService: svc,
        signal: new AbortController().signal,
        toolsDisabled: true,
        streamWatchdog: { primaryIdleTimeoutMs: 120, keepaliveDeadSocketMs: 60, eventLoopProbeIntervalMs: 30 }
      })

      // Wait 220ms (> both 60ms keepalive & 120ms primary timeouts!) while human approvals are pending.
      await new Promise((r) => setTimeout(r, 220))
      prompts.cancelRequest(appr.requestId)
      resolveExecutionApprovalWaiter('P-wd-pause', { approved: true })
      await execWaiter.promise
      emitDelta()

      const res = await turnPromise
      expect(res.outcome).toBe('completed')
    } finally {
      svc.close()
    }
  })
})
