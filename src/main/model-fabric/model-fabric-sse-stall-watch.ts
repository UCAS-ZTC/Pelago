// Pause- and event-loop-aware Web ReadableStream chunk reader with stall and peer-reset classification.
export const DEFAULT_STREAM_STALL_MS = 120_000
const MAX_TIMEOUT_MS = 2_147_483_647
const PEER_RESET_RE =
  /^(?:aborted|terminated)$|\b(?:econnreset|econnaborted|epipe|etimedout|premature close|socket hang up|other side closed|unexpected eof|connection reset)\b/i

export class StreamStalledError extends Error {
  constructor(readonly stallMs: number) {
    super(`Upstream stream stalled with no new bytes for ${stallMs}ms.`)
    this.name = 'StreamStalledError'
  }
}

export class UpstreamStreamResetError extends Error {
  readonly code = 'upstream_stream_reset'
  constructor(detail?: string) {
    super(
      detail
        ? `upstream_stream_reset: Upstream connection closed unexpectedly mid-stream (${detail}). Please retry.`
        : 'upstream_stream_reset: Upstream connection closed unexpectedly mid-stream. Please retry.'
    )
    this.name = 'UpstreamStreamResetError'
  }
}

function classifyPeerStreamReset(err: unknown): UpstreamStreamResetError | null {
  let cur: unknown = err
  for (let depth = 0; depth < 4 && cur !== null && cur !== undefined; depth += 1) {
    const rec =
      typeof cur === 'object'
        ? (cur as { message?: unknown; code?: unknown; name?: unknown; cause?: unknown })
        : null
    const msg =
      typeof rec?.message === 'string'
        ? rec.message.trim()
        : typeof cur === 'string'
          ? cur.trim()
          : ''
    const code = typeof rec?.code === 'string' ? rec.code.trim() : ''
    if (PEER_RESET_RE.test(msg) || (code && PEER_RESET_RE.test(code)) || rec?.name === 'AbortError') {
      return new UpstreamStreamResetError(code || msg || 'socket reset')
    }
    cur = rec?.cause
  }
  return null
}

function abortErrorOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Stream aborted.')
}

/** Reads chunks from a Web `ReadableStream`, timing only pending reads with pause & event-loop grace support. */
export async function* readChunksWithStallWatch(
  body: ReadableStream<Uint8Array>,
  options: {
    signal?: AbortSignal
    stallMs?: number
    isPaused?: () => boolean
    maxEventLoopGraceStrikes?: number
    nowMono?: () => number
  } = {}
): AsyncGenerator<Uint8Array> {
  const rawStall = options.stallMs ?? DEFAULT_STREAM_STALL_MS
  const stallMs =
    Number.isFinite(rawStall) && rawStall > 0 ? Math.min(Math.round(rawStall), MAX_TIMEOUT_MS) : 0
  const maxGrace =
    typeof options.maxEventLoopGraceStrikes === 'number' &&
    Number.isFinite(options.maxEventLoopGraceStrikes) &&
    options.maxEventLoopGraceStrikes >= 0
      ? Math.floor(options.maxEventLoopGraceStrikes)
      : 3
  const nowMono = options.nowMono ?? (() => performance.now())
  const reader = body.getReader()
  let finished = false
  let graceStrikes = 0

  try {
    if (options.signal?.aborted) {
      throw abortErrorOf(options.signal)
    }
    while (true) {
      const readResult = await new Promise<ReadableStreamReadResult<Uint8Array>>(
        (resolve, reject) => {
          let settled = false
          let timer: ReturnType<typeof setTimeout> | null = null
          const cleanup = () => {
            if (timer) {
              clearTimeout(timer)
              timer = null
            }
            options.signal?.removeEventListener('abort', onAbort)
          }
          const fail = (err: Error) => {
            if (settled) {
              return
            }
            settled = true
            cleanup()
            void reader.cancel(err).catch(() => undefined)
            reject(err)
          }
          const armPausePoll = () => {
            if (settled) {
              return
            }
            timer = setTimeout(() => {
              timer = null
              if (settled) {
                return
              }
              if (options.isPaused?.()) {
                armPausePoll()
                return
              }
              armStall()
            }, Math.max(10, Math.min(1_000, stallMs)))
            timer.unref?.()
          }
          const armStall = () => {
            if (settled || stallMs <= 0) {
              return
            }
            const armedAt = nowMono()
            timer = setTimeout(() => {
              timer = null
              if (settled) {
                return
              }
              if (options.isPaused?.()) {
                armPausePoll()
                return
              }
              const overrunMs = Math.max(0, nowMono() - armedAt - stallMs)
              if (overrunMs >= Math.max(50, stallMs * 0.5) && graceStrikes < maxGrace) {
                graceStrikes += 1
                armStall()
                return
              }
              fail(new StreamStalledError(stallMs))
            }, stallMs)
            timer.unref?.()
          }
          const onAbort = () => fail(abortErrorOf(options.signal!))
          options.signal?.addEventListener('abort', onAbort, { once: true })
          if (stallMs > 0) {
            if (options.isPaused?.()) {
              armPausePoll()
            } else {
              armStall()
            }
          }
          reader.read().then(
            (res) => {
              if (!settled) {
                settled = true
                cleanup()
                resolve(res)
              }
            },
            (err: unknown) => {
              if (options.signal?.aborted) {
                fail(abortErrorOf(options.signal))
                return
              }
              const resetErr = classifyPeerStreamReset(err)
              fail(resetErr ?? (err instanceof Error ? err : new Error(String(err))))
            }
          )
        }
      )
      if (readResult.done) {
        finished = true
        break
      }
      if (readResult.value && readResult.value.byteLength > 0) {
        graceStrikes = 0
        yield readResult.value
      }
    }
  } finally {
    if (!finished) {
      await reader.cancel().catch(() => undefined)
    }
    reader.releaseLock()
  }
}
