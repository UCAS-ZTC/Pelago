// Gateway/relay compatibility guards: streaming-fallback, HTTP 200 SSE cache_control retry & keepalive tap.
import { isJsonRecord } from './model-fabric-ir-types'
export { tapSseKeepaliveFrames } from './model-fabric-compat-sse-tap'

const MAX_PEEK_BYTES = 64 * 1024
const MAX_CACHE_CONTROL_REFUSALS = 512
const MAX_CACHE_CONTROL_WALK_DEPTH = 20
const cacheControlRefusedEndpoints = new Set<string>()

const STREAMING_UNSUPPORTED_RE =
  /\b(?:stream(?:ing)?\s+(?:is\s+)?not\s+supported|does\s+not\s+support\s+stream(?:ing)?|stream\s+must\s+be\s+false|unsupported\s+(?:value|parameter|field)\s*:?\s*['"`]?stream(?:_options)?['"`]?|stream(?:ing)?\s+(?:is\s+)?disabled|not\s+acceptable\s+.*event-stream|sse\s+not\s+supported)\b/i
const CACHE_CONTROL_RE = /cache_control/i
const RAW_NON_NULL_ERROR_RE = /"error"\s*:\s*(?!null\b|false\b|""\b)/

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

/** Recursively detects whether a parsed JSON payload contains any actual `cache_control` property key. */
export function hasCacheControlKey(value: unknown, depth = 0): boolean {
  if (depth > MAX_CACHE_CONTROL_WALK_DEPTH || value === null || typeof value !== 'object') {
    return false
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasCacheControlKey(item, depth + 1))
  }
  const rec = value as Record<string, unknown>
  if (Object.hasOwn(rec, 'cache_control')) {
    return true
  }
  for (const val of Object.values(rec)) {
    if (hasCacheControlKey(val, depth + 1)) {
      return true
    }
  }
  return false
}

/** Recursively strips top-level and nested `cache_control` keys across all protocols; returns true if any removed. */
export function stripCacheControlFromJsonObject(
  body: Record<string, unknown>,
  depth = 0
): boolean {
  if (depth > MAX_CACHE_CONTROL_WALK_DEPTH) {
    return false
  }
  let stripped = false
  if (Object.hasOwn(body, 'cache_control')) {
    delete body.cache_control
    stripped = true
  }
  const visit = (node: unknown, curDepth: number): void => {
    if (curDepth > MAX_CACHE_CONTROL_WALK_DEPTH || node === null || typeof node !== 'object') {
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item, curDepth + 1)
      }
      return
    }
    const rec = node as Record<string, unknown>
    if (Object.hasOwn(rec, 'cache_control')) {
      delete rec.cache_control
      stripped = true
    }
    for (const val of Object.values(rec)) {
      if (val !== null && typeof val === 'object') {
        visit(val, curDepth + 1)
      }
    }
  }
  for (const val of Object.values(body)) {
    if (val !== null && typeof val === 'object') {
      visit(val, depth + 1)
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
  if (!body || body.byteLength === 0 || !Buffer.from(body).includes('cache_control')) {
    return false
  }
  const parsed = tryParseJsonBodyObject(body)
  return parsed ? hasCacheControlKey(parsed) : false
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
    const errVal = parsed.error
    const hasRealError =
      errVal !== null && errVal !== undefined && errVal !== false && errVal !== ''
    const isErrEnvelope =
      hasRealError ||
      parsed.type === 'error' ||
      parsed.object === 'error' ||
      (typeof parsed.status === 'number' && parsed.status >= 400)
    if (!isErrEnvelope) {
      return false
    }
    return hasRealError ? CACHE_CONTROL_RE.test(JSON.stringify(errVal)) : true
  } catch {
    return RAW_NON_NULL_ERROR_RE.test(data)
  }
}

/**
 * Peeks an HTTP 200 `text/event-stream` response up to its first `data:` line.
 * Always builds a lossless replay `Response` plus an explicit `cancel()` handle so callers
 * NEVER return a cancelled empty HTTP 200 body if retry cannot proceed.
 */
export async function peekSseFirstFrameCacheControlError(
  res: Response
): Promise<{ refused: boolean; response: Response; cancel: () => Promise<void> }> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase()
  if (!res.body || !ct.includes('text/event-stream')) {
    return { refused: false, response: res, cancel: async () => undefined }
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  const decoder = new TextDecoder('utf-8')
  let text = ''
  let totalBytes = 0
  let firstData: string | undefined
  let readerDone = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        readerDone = true
        reader.releaseLock()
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
    if (!readerDone) {
      reader.releaseLock()
    }
    return { refused: false, response: res, cancel: async () => undefined }
  }

  let released = readerDone
  const cancelUnderlying = async (reason?: unknown): Promise<void> => {
    if (released) {
      return
    }
    released = true
    await reader.cancel(reason).catch(() => undefined)
    try {
      reader.releaseLock()
    } catch {
      // Lock may already be released.
    }
  }

  const replayStream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ch of chunks) {
        controller.enqueue(ch)
      }
      if (readerDone) {
        controller.close()
      }
    },
    async pull(controller) {
      if (released) {
        controller.close()
        return
      }
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          released = true
          reader.releaseLock()
          controller.close()
          return
        }
        if (value && value.byteLength > 0) {
          controller.enqueue(value)
          return
        }
      }
    },
    cancel(reason) {
      return cancelUnderlying(reason)
    }
  })

  const refused = firstData !== undefined && isCacheControlSseErrorPayload(firstData)
  return {
    refused,
    response: new Response(replayStream, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers
    }),
    cancel: () => cancelUnderlying('cache_control_retry')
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
