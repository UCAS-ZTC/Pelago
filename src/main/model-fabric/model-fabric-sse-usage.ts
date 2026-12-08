// Idle-byte stall watchdog, SSE event iterator, and pass-through usage sniffing for all 4 dialects.
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import { extractAnthropicUsage } from './model-fabric-anthropic-response-codec'
import {
  emptyIrUsage,
  hasAnyIrUsage,
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import { extractOpenAiUsage } from './model-fabric-openai-response-codec'

export const DEFAULT_STREAM_STALL_MS = 120_000
const MAX_TIMEOUT_MS = 2_147_483_647
const DEFAULT_MAX_EVENT_BYTES = 8 * 1024 * 1024

export class StreamStalledError extends Error {
  constructor(readonly stallMs: number) {
    super(`Upstream stream stalled with no new bytes for ${stallMs}ms.`)
    this.name = 'StreamStalledError'
  }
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
              fail(err instanceof Error ? err : new Error(String(err)))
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
  options: { signal?: AbortSignal; stallMs?: number; maxEventBytes?: number } = {}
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
    let nlIdx = buffer.indexOf('\n')
    while (nlIdx !== -1) {
      const rawLine = buffer.slice(0, nlIdx)
      buffer = buffer.slice(nlIdx + 1)
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
      if (line === '') {
        const evt = flushEvent()
        if (evt) {
          yield evt
        }
      } else if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        const payload = line.startsWith('data: ') ? line.slice(6) : line.slice(5)
        dataBytes += payload.length
        if (dataBytes > maxEventBytes) {
          throw new Error(`SSE event exceeded ${maxEventBytes} characters.`)
        }
        dataLines.push(payload)
      }
      nlIdx = buffer.indexOf('\n')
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

function extractGeminiUsage(raw: unknown): ModelFabricIrUsage {
  const usage = emptyIrUsage()
  if (!isJsonRecord(raw)) {
    return usage
  }
  const totalPrompt = isNonNegativeInt(raw.promptTokenCount) ? Math.round(raw.promptTokenCount) : 0
  const cached = isNonNegativeInt(raw.cachedContentTokenCount)
    ? Math.round(raw.cachedContentTokenCount)
    : 0
  // Gemini `promptTokenCount` includes `cachedContentTokenCount`; keep canonical `inputTokens` uncached.
  usage.inputTokens = Math.max(0, totalPrompt - cached)
  usage.outputTokens = isNonNegativeInt(raw.candidatesTokenCount)
    ? Math.round(raw.candidatesTokenCount)
    : 0
  usage.cacheReadTokens = cached
  return usage
}

function mergeUsageMax(target: ModelFabricIrUsage, sample: ModelFabricIrUsage): void {
  target.inputTokens = Math.max(target.inputTokens, sample.inputTokens)
  target.outputTokens = Math.max(target.outputTokens, sample.outputTokens)
  target.cacheReadTokens = Math.max(target.cacheReadTokens, sample.cacheReadTokens)
  target.cacheCreationTokens = Math.max(target.cacheCreationTokens, sample.cacheCreationTokens)
}

/** Extracts exact token usage from a non-streaming JSON body of any of the 4 supported dialects. */
export function extractJsonBodyUsage(
  body: unknown,
  protocol: ModelFabricProtocol
): ModelFabricIrUsage | null {
  if (!isJsonRecord(body)) {
    return null
  }
  const usage =
    protocol === 'anthropic-messages'
      ? extractAnthropicUsage(body.usage)
      : protocol === 'gemini'
        ? extractGeminiUsage(body.usageMetadata)
        : extractOpenAiUsage(body.usage)
  return hasAnyIrUsage(usage) ? usage : null
}

function sniffSseDataUsage(
  data: string,
  protocol: ModelFabricProtocol,
  acc: ModelFabricIrUsage
): void {
  const trimmed = data.trim()
  if (!trimmed || trimmed === '[DONE]') {
    return
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!isJsonRecord(parsed)) {
      return
    }
    if (protocol === 'anthropic-messages') {
      if (isJsonRecord(parsed.message) && parsed.message.usage) {
        mergeUsageMax(acc, extractAnthropicUsage(parsed.message.usage))
      }
      if (parsed.usage) {
        mergeUsageMax(acc, extractAnthropicUsage(parsed.usage))
      }
    } else if (protocol === 'openai-responses') {
      if (isJsonRecord(parsed.response) && parsed.response.usage) {
        mergeUsageMax(acc, extractOpenAiUsage(parsed.response.usage))
      }
      if (parsed.usage) {
        mergeUsageMax(acc, extractOpenAiUsage(parsed.usage))
      }
    } else if (protocol === 'gemini') {
      if (parsed.usageMetadata) {
        mergeUsageMax(acc, extractGeminiUsage(parsed.usageMetadata))
      }
    } else if (parsed.usage) {
      mergeUsageMax(acc, extractOpenAiUsage(parsed.usage))
    }
  } catch {
    // Non-JSON SSE frame ignored during passive telemetry sniffing.
  }
}

/** Streams raw SSE bytes unmodified to `writeChunk` while passively sniffing bounded token usage. */
export async function tapPassThroughSseUsage(
  body: ReadableStream<Uint8Array>,
  protocol: ModelFabricProtocol,
  writeChunk: (chunk: Uint8Array) => void | Promise<void>,
  options: { signal?: AbortSignal; stallMs?: number } = {}
): Promise<ModelFabricIrUsage | null> {
  const acc = emptyIrUsage()
  const decoder = new TextDecoder('utf-8')
  let pending = ''
  let dataLines: string[] = []
  let dataBytes = 0
  let sniffDisabled = false

  const flushData = () => {
    if (dataLines.length > 0) {
      sniffSseDataUsage(dataLines.join('\n'), protocol, acc)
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
  return hasAnyIrUsage(acc) ? acc : null
}
