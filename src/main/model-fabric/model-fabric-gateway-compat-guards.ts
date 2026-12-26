// Gateway/relay compatibility guards: streaming-fallback, HTTP 200 SSE cache_control retry & keepalive tap.
import { isJsonRecord } from './model-fabric-ir-types'

const MAX_PEEK_BYTES = 64 * 1024
const MAX_CACHE_CONTROL_REFUSALS = 512
const cacheControlRefusedEndpoints = new Set<string>()

const STREAMING_UNSUPPORTED_RE =
  /\b(?:stream(?:ing)?\s+(?:is\s+)?not\s+supported|does\s+not\s+support\s+stream(?:ing)?|stream\s+must\s+be\s+false|unsupported\s+(?:value|parameter|field)\s*:?\s*['"`]?stream(?:_options)?['"`]?|stream(?:ing)?\s+(?:is\s+)?disabled|not\s+acceptable\s+.*event-stream|sse\s+not\s+supported)\b/i
const CACHE_CONTROL_RE = /cache_control/i
const KEEPALIVE_EVENT_RE = /^(?:ping|keepalive|keep-alive|heartbeat)$/i
const KEEPALIVE_JSON_TYPE_RE = /"type"\s*:\s*"(?:ping|keepalive|heartbeat)"/i

export function cacheControlEndpointKey(url: string, model: unknown): string {
  return `${url}\u0000${typeof model === 'string' ? model.trim().toLowerCase() : ''}`
}

export function isCacheControlRefused(url: string, model: unknown): boolean {
  return cacheControlRefusedEndpoints.has(cacheControlEndpointKey(url, model))
}

export function rememberCacheControlRefused(url: string, model: unknown): void {
  const key = cacheControlEndpointKey(url, model)
  if (cacheControlRefusedEndpoints.size >= MAX_CACHE_CONTROL_REFUSALS) {
    const oldest = cacheControlRefusedEndpoints.values().next().value
    if (oldest !== undefined) {
      cacheControlRefusedEndpoints.delete(oldest)
    }
  }
  cacheControlRefusedEndpoints.add(key)
}

export function resetGatewayCompatGuardCachesForTests(): void {
  cacheControlRefusedEndpoints.clear()
}

/** Strips `cache_control` markers across messages, system blocks, and tools; returns true if any removed. */
export function stripCacheControlFromJsonObject(body: Record<string, unknown>): boolean {
  let stripped = false
  const stripBlock = (item: unknown): void => {
    if (isJsonRecord(item) && Object.hasOwn(item, 'cache_control')) {
      delete item.cache_control
      stripped = true
    }
  }
  if (Array.isArray(body.system)) {
    for (const block of body.system) {
      stripBlock(block)
    }
  }
  if (Array.isArray(body.tools)) {
    for (const tool of body.tools) {
      stripBlock(tool)
    }
  }
  if (Array.isArray(body.messages)) {
    for (const msg of body.messages) {
      if (!isJsonRecord(msg)) {
        continue
      }
      stripBlock(msg)
      if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          stripBlock(part)
        }
      }
    }
  }
  return stripped
}

export function tryParseJsonBodyObject(body: Uint8Array | undefined): Record<string, unknown> | null {
  if (!body || body.byteLength === 0) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body).toString('utf8'))
    return isJsonRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function bodyHasCacheControl(body: Uint8Array | undefined): boolean {
  return Boolean(body && body.byteLength > 0 && Buffer.from(body).includes('cache_control'))
}

export function isCacheControlErrorText(text: string): boolean {
  return CACHE_CONTROL_RE.test(text)
}

function firstCompleteSseDataLine(text: string): string | undefined {
  const lastNl = text.lastIndexOf('\n')
  if (lastNl === -1) {
    return undefined
  }
  for (const raw of text.slice(0, lastNl).split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (line.startsWith('data:')) {
      return line.slice(5).trim()
    }
  }
  return undefined
}

function isCacheControlSseErrorPayload(data: string): boolean {
  if (!CACHE_CONTROL_RE.test(data)) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(data)
    if (!isJsonRecord(parsed)) {
      return false
    }
    return (
      Object.hasOwn(parsed, 'error') ||
      parsed.type === 'error' ||
      parsed.object === 'error' ||
      (typeof parsed.status === 'number' && parsed.status >= 400)
    )
  } catch {
    return /"error"/.test(data)
  }
}

/**
 * Peeks an HTTP 200 `text/event-stream` response up to its first `data:` line.
 * If that frame is a `cache_control` error, cancels the stream and returns `refused: true`.
 * Otherwise replays all buffered chunks losslessly into a passthrough `Response`.
 */
export async function peekSseFirstFrameCacheControlError(
  res: Response
): Promise<{ refused: boolean; response: Response }> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase()
  if (!res.body || !ct.includes('text/event-stream')) {
    return { refused: false, response: res }
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  const decoder = new TextDecoder('utf-8')
  let text = ''
  let totalBytes = 0
  let firstData: string | undefined
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (value && value.byteLength > 0) {
        chunks.push(value)
        totalBytes += value.byteLength
        text += decoder.decode(value, { stream: true })
        firstData = firstCompleteSseDataLine(text)
        if (firstData !== undefined || totalBytes >= MAX_PEEK_BYTES) {
          break
        }
      }
    }
  } catch {
    reader.releaseLock()
    return { refused: false, response: res }
  }
  if (firstData !== undefined && isCacheControlSseErrorPayload(firstData)) {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
    return { refused: true, response: res }
  }
  const replayStream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ch of chunks) {
        controller.enqueue(ch)
      }
    },
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) {
        reader.releaseLock()
        controller.close()
      } else if (value) {
        controller.enqueue(value)
      }
    },
    cancel(reason) {
      return reader.cancel(reason).finally(() => reader.releaseLock())
    }
  })
  return {
    refused: false,
    response: new Response(replayStream, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers
    })
  }
}

/** True when a gateway cleanly rejected streaming setup on a `stream: true` request. */
export function isStreamingSetupRejection(status: number, bodyText: string): boolean {
  return [400, 404, 405, 406, 422, 501].includes(status) && STREAMING_UNSUPPORTED_RE.test(bodyText)
}

/** Rewrites a `stream: true` JSON payload to non-streaming (`stream: false`, dropping `stream_options`). */
export function buildNonStreamingFallbackBody(bodyObj: Record<string, unknown>): Uint8Array | null {
  if (bodyObj.stream !== true) {
    return null
  }
  const next: Record<string, unknown> = { ...bodyObj, stream: false }
  delete next.stream_options
  return Buffer.from(JSON.stringify(next), 'utf8')
}

export function isSseContentTypeOrBody(contentType: string | null | undefined, buf: Buffer): boolean {
  if (typeof contentType === 'string' && contentType.toLowerCase().includes('text/event-stream')) {
    return true
  }
  const head = buf.subarray(0, 64).toString('utf8').trimStart()
  return head.startsWith('data:') || head.startsWith('event:') || head.startsWith(': ')
}

/** Zero-copy pass-through tap detecting SSE comment/ping/heartbeat frames across all 4 protocols. */
export function tapSseKeepaliveFrames(
  body: ReadableStream<Uint8Array>,
  onKeepalive: () => void
): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  let pending = ''
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) {
        reader.releaseLock()
        controller.close()
        return
      }
      if (value && value.byteLength > 0) {
        pending += decoder.decode(value, { stream: true })
        if (pending.length > 65_536) {
          pending = pending.slice(-4_096)
        }
        for (let nl = pending.indexOf('\n'); nl !== -1; nl = pending.indexOf('\n')) {
          const line = pending.slice(0, nl).replace(/\r$/, '')
          pending = pending.slice(nl + 1)
          if (
            line.startsWith(':') ||
            (line.startsWith('event:') && KEEPALIVE_EVENT_RE.test(line.slice(6).trim())) ||
            (line.startsWith('data:') && KEEPALIVE_JSON_TYPE_RE.test(line.slice(5)))
          ) {
            onKeepalive()
          }
        }
        controller.enqueue(value)
      }
    },
    cancel(reason) {
      return reader.cancel(reason).finally(() => reader.releaseLock())
    }
  })
}
