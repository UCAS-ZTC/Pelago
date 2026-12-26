// Idle-byte stall watchdog, SSE event iterator, and pass-through usage sniffing for all 4 dialects.
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ModelFabricCacheSignal } from './model-fabric-cache-signal'
import {
  emptyIrUsage,
  hasAnyIrUsage,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'
import { sniffSseDataUsage } from './model-fabric-usage-sniffer'

export { extractJsonBodyUsage, extractJsonCacheSignal } from './model-fabric-usage-sniffer'

export const DEFAULT_STREAM_STALL_MS = 120_000
const MAX_TIMEOUT_MS = 2_147_483_647
const DEFAULT_MAX_EVENT_BYTES = 8 * 1024 * 1024
export const MALFORMED_SSE_ERROR_CODE = 'malformed_sse'
const PEER_RESET_RE =
  /^(?:aborted|terminated)$|\b(?:econnreset|econnaborted|epipe|etimedout|premature close|socket hang up|other side closed|unexpected eof|connection reset)\b/i

export type StreamEndEventWithDiagnostics = Extract<
  ModelFabricStreamEvent,
  { kind: 'stream_end' }
> & { malformedFrameCount?: number }

export function buildMalformedSseErrorEvent(malformedCount: number): ModelFabricStreamEvent {
  return {
    kind: 'stream_error',
    code: MALFORMED_SSE_ERROR_CODE,
    message: `${MALFORMED_SSE_ERROR_CODE}: Upstream returned ${malformedCount} malformed SSE data frame(s) that could not be parsed.`
  }
}

export function buildStreamEndEvent(
  stopReason: ModelFabricIrStopReason,
  usage: ModelFabricIrUsage,
  malformedFrameCount = 0
): ModelFabricStreamEvent {
  const ev: StreamEndEventWithDiagnostics = {
    kind: 'stream_end',
    stopReason,
    usage,
    ...(malformedFrameCount > 0 ? { malformedFrameCount } : {})
  }
  return ev
}

export function readMalformedFrameCount(ev: ModelFabricStreamEvent): number {
  if (ev.kind !== 'stream_end') {
    return 0
  }
  const count = (ev as StreamEndEventWithDiagnostics).malformedFrameCount
  return typeof count === 'number' && count > 0 ? count : 0
}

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
    const rec = typeof cur === 'object' ? (cur as { message?: unknown; code?: unknown; name?: unknown; cause?: unknown }) : null
    const msg = typeof rec?.message === 'string' ? rec.message.trim() : typeof cur === 'string' ? cur.trim() : ''
    const code = typeof rec?.code === 'string' ? rec.code.trim() : ''
    if (PEER_RESET_RE.test(msg) || (code && PEER_RESET_RE.test(code)) || rec?.name === 'AbortError') {
      return new UpstreamStreamResetError(code || msg || 'socket reset')
    }
    cur = rec?.cause
  }
  return null
}

export type SseEvent = { event: string; data: string }

function abortErrorOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Stream aborted.')
}

/** Reads chunks from a Web `ReadableStream`, timing only pending reads (never downstream backpressure). */
export async function* readChunksWithStallWatch(
  body: ReadableStream<Uint8Array>,
  options: { signal?: AbortSignal; stallMs?: number } = {}
): AsyncGenerator<Uint8Array> {
  const rawStall = options.stallMs ?? DEFAULT_STREAM_STALL_MS
  const stallMs =
    Number.isFinite(rawStall) && rawStall > 0 ? Math.min(Math.round(rawStall), MAX_TIMEOUT_MS) : 0
  const reader = body.getReader()
  let finished = false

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
          const onAbort = () => fail(abortErrorOf(options.signal!))
          options.signal?.addEventListener('abort', onAbort, { once: true })
          if (stallMs > 0) {
            timer = setTimeout(() => fail(new StreamStalledError(stallMs)), stallMs)
            timer.unref?.()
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

/** Parses UTF-8 SSE frames from a `ReadableStream` with idle-byte stall watch and frame-size cap. */
export async function* iterateSseEvents(
  body: ReadableStream<Uint8Array>,
  options: { signal?: AbortSignal; stallMs?: number; maxEventBytes?: number; onKeepalive?: (comment: string) => void } = {}
): AsyncGenerator<SseEvent> {
  const maxEventBytes = options.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let eventName = ''
  let dataLines: string[] = []
  let dataBytes = 0
  const flushEvent = (): SseEvent | null => {
    if (dataLines.length === 0) {
      eventName = ''
      return null
    }
    const out: SseEvent = { event: eventName || 'message', data: dataLines.join('\n') }
    eventName = ''
    dataLines = []
    dataBytes = 0
    return out
  }
  for await (const chunk of readChunksWithStallWatch(body, options)) {
    buffer += decoder.decode(chunk, { stream: true })
    if (buffer.length > maxEventBytes) {
      throw new Error(`SSE line exceeded ${maxEventBytes} characters.`)
    }
    for (let nlIdx = buffer.indexOf('\n'); nlIdx !== -1; nlIdx = buffer.indexOf('\n')) {
      const rawLine = buffer.slice(0, nlIdx)
      buffer = buffer.slice(nlIdx + 1)
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
      if (line === '') {
        const evt = flushEvent()
        if (evt) {
          yield evt
        }
      } else if (line.startsWith(':')) {
        options.onKeepalive?.(line.slice(1).trim())
      } else if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
        if (/^(?:ping|keepalive|keep-alive|heartbeat)$/i.test(eventName)) {
          options.onKeepalive?.(eventName)
        }
      } else if (line.startsWith('data:')) {
        const payload = line.startsWith('data: ') ? line.slice(6) : line.slice(5)
        dataBytes += payload.length
        if (dataBytes > maxEventBytes) {
          throw new Error(`SSE event exceeded ${maxEventBytes} characters.`)
        }
        dataLines.push(payload)
      }
    }
  }

  buffer += decoder.decode()
  if (buffer.startsWith('data:')) {
    const clean = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer
    dataLines.push(clean.startsWith('data: ') ? clean.slice(6) : clean.slice(5))
  }
  const tail = flushEvent()
  if (tail) {
    yield tail
  }
}

/** Streams raw SSE bytes unmodified to `writeChunk` while passively sniffing bounded token usage. */
export async function tapPassThroughSseUsage(
  body: ReadableStream<Uint8Array>,
  protocol: ModelFabricProtocol,
  writeChunk: (chunk: Uint8Array) => void | Promise<void>,
  options: {
    signal?: AbortSignal
    stallMs?: number
    onCacheSignal?: (sig: ModelFabricCacheSignal) => void
    onUsageSnapshot?: (usage: ModelFabricIrUsage) => void
  } = {}
): Promise<ModelFabricIrUsage | null> {
  const acc = emptyIrUsage()
  const decoder = new TextDecoder('utf-8')
  let pending = ''
  let dataLines: string[] = []
  let dataBytes = 0
  let sniffDisabled = false

  const flushData = () => {
    if (dataLines.length > 0) {
      sniffSseDataUsage(dataLines.join('\n'), protocol, acc, options.onCacheSignal)
      dataLines = []
      dataBytes = 0
    }
  }
  const disableSniff = () => {
    sniffDisabled = true
    pending = ''
    dataLines = []
    dataBytes = 0
  }
  const pushDataLine = (line: string): boolean => {
    const payload = line.startsWith('data: ') ? line.slice(6) : line.slice(5)
    dataBytes += payload.length
    if (dataBytes > DEFAULT_MAX_EVENT_BYTES) {
      disableSniff()
      return false
    }
    dataLines.push(payload)
    return true
  }

  try {
    for await (const chunk of readChunksWithStallWatch(body, options)) {
      await writeChunk(chunk)
      if (sniffDisabled) {
        continue
      }
      pending += decoder.decode(chunk, { stream: true })
      if (pending.length > DEFAULT_MAX_EVENT_BYTES) {
        disableSniff()
        continue
      }
      for (let nl = pending.indexOf('\n'); nl !== -1; nl = pending.indexOf('\n')) {
        const line = pending.slice(0, nl).replace(/\r$/, '')
        pending = pending.slice(nl + 1)
        if (line === '') {
          flushData()
        } else if (line.startsWith('data:') && !pushDataLine(line)) {
          break
        }
      }
    }
    if (!sniffDisabled) {
      const clean = (pending + decoder.decode()).replace(/\r$/, '')
      if (clean.startsWith('data:')) {
        pushDataLine(clean)
      }
      flushData()
    }
  } finally {
    if (hasAnyIrUsage(acc)) {
      options.onUsageSnapshot?.({ ...acc })
    }
  }
  return hasAnyIrUsage(acc) ? acc : null
}
