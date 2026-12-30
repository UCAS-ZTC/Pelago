// Stream-to-IR folding and upstream dispatch compatibility retry helpers (streaming-fallback + cache_control).
import {
  emptyIrUsage,
  type ModelFabricIrPart,
  type ModelFabricIrResponse,
  type ModelFabricIrStopReason
} from './model-fabric-ir-types'
import {
  buildNonStreamingFallbackBody,
  hasCacheControlKey,
  isCacheControlErrorText,
  isCacheControlRefused,
  isStreamingSetupRejection,
  peekSseFirstFrameCacheControlError,
  rememberCacheControlRefused,
  stripCacheControlFromJsonObject,
  tryParseJsonBodyObject
} from './model-fabric-gateway-compat-guards'
import {
  isCumulativePromptProtocol,
  mergeStreamUsage,
  type ModelFabricStreamEvent,
  type ModelFabricStreamParserFn
} from './model-fabric-stream-ir-types'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ModelFabricCacheSignal } from './model-fabric-cache-signal'
import { bufferedResponse, readBoundedResponseText } from './model-fabric-upstream-dispatch-helpers'

const MAX_COMPAT_SNIFF_BYTES = 64 * 1024

/** Folds a canonical `ModelFabricStreamEvent` stream into a complete `ModelFabricIrResponse`. */
export async function collectStreamEventsAsIrResponse(
  events: AsyncIterable<ModelFabricStreamEvent>,
  fallbackModel: string,
  cumulativePrompt = false
): Promise<ModelFabricIrResponse> {
  let id = `folded_${Date.now()}`
  let model = fallbackModel
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  const usage = emptyIrUsage()
  const parts: ModelFabricIrPart[] = []
  const openText = new Map<string, Extract<ModelFabricIrPart, { kind: 'text' }>>()
  const openThink = new Map<string, Extract<ModelFabricIrPart, { kind: 'thinking' }>>()
  const openCalls = new Map<string, Extract<ModelFabricIrPart, { kind: 'tool_call' }>>()

  for await (const ev of events) {
    if (ev.kind === 'stream_start') {
      id = ev.id || id
      model = ev.model || model
      if (ev.usage) {
        mergeStreamUsage(usage, ev.usage, cumulativePrompt)
      }
    } else if (ev.kind === 'block_start') {
      if (ev.blockKind === 'text') {
        const part: Extract<ModelFabricIrPart, { kind: 'text' }> = {
          kind: 'text',
          text: '',
          ...(ev.phase ? { phase: ev.phase } : {})
        }
        openText.set(ev.blockKey, part)
        parts.push(part)
      } else if (ev.blockKind === 'thinking') {
        const part: Extract<ModelFabricIrPart, { kind: 'thinking' }> = {
          kind: 'thinking',
          text: '',
          ...(ev.itemId ? { itemId: ev.itemId } : {})
        }
        openThink.set(ev.blockKey, part)
        parts.push(part)
      } else if (ev.blockKind === 'tool_call') {
        const part: Extract<ModelFabricIrPart, { kind: 'tool_call' }> = {
          kind: 'tool_call',
          id: ev.callId ?? `call_${parts.length}`,
          name: ev.name ?? 'tool',
          argsJson: '',
          ...(ev.callKind ? { callKind: ev.callKind } : {})
        }
        openCalls.set(ev.blockKey, part)
        parts.push(part)
      }
    } else if (ev.kind === 'block_delta') {
      if (ev.deltaType === 'text') {
        let part = openText.get(ev.blockKey)
        if (!part) {
          part = { kind: 'text', text: '' }
          openText.set(ev.blockKey, part)
          parts.push(part)
        }
        part.text += ev.text
      } else if (ev.deltaType === 'thinking') {
        let part = openThink.get(ev.blockKey)
        if (!part) {
          part = { kind: 'thinking', text: '' }
          openThink.set(ev.blockKey, part)
          parts.push(part)
        }
        part.text += ev.text
      } else if (ev.deltaType === 'thinking_signature') {
        const part = openThink.get(ev.blockKey)
        if (part) {
          part.signature = `${part.signature ?? ''}${ev.text}`
        }
      } else if (ev.deltaType === 'tool_args') {
        const part = openCalls.get(ev.blockKey)
        if (part) {
          part.argsJson += ev.text
        }
      }
    } else if (ev.kind === 'block_stop') {
      const call = openCalls.get(ev.blockKey)
      if (call) {
        if (ev.argsJson) {
          call.argsJson = ev.argsJson
        }
        if (ev.thoughtSignature) {
          call.thoughtSignature = ev.thoughtSignature
        }
      }
      const th = openThink.get(ev.blockKey)
      if (th) {
        if (ev.signature) {
          th.signature = ev.signature
        }
        if (ev.signedBy) {
          th.signedBy = ev.signedBy
        }
        if (ev.sealed) {
          th.sealed = ev.sealed
        }
        if (ev.sealedBy) {
          th.sealedBy = ev.sealedBy
        }
      }
      const tx = openText.get(ev.blockKey)
      if (tx && ev.thoughtSignature) {
        tx.thoughtSignature = ev.thoughtSignature
      }
    } else if (ev.kind === 'usage_delta') {
      mergeStreamUsage(usage, ev.usage, cumulativePrompt)
    } else if (ev.kind === 'stream_end') {
      stopReason = ev.stopReason
      if (ev.usage) {
        mergeStreamUsage(usage, ev.usage, cumulativePrompt)
      }
    } else if (ev.kind === 'stream_error') {
      throw new Error(ev.message)
    }
  }
  return { id, model, parts, stopReason, usage }
}

/** Proactively strips `cache_control` if this `(url, model)` previously rejected it. */
export function prepareRequestBodyWithCompatCache(
  url: string,
  body: Uint8Array | undefined
): { body: Uint8Array | undefined; bodyObj: Record<string, unknown> | null; hadCacheControl: boolean } {
  const bodyObj = tryParseJsonBodyObject(body)
  const hadCacheControl = bodyObj ? hasCacheControlKey(bodyObj) : false
  if (!bodyObj || !hadCacheControl || !isCacheControlRefused(url, bodyObj.model)) {
    return { body, bodyObj, hadCacheControl }
  }
  const cloned = JSON.parse(JSON.stringify(bodyObj)) as Record<string, unknown>
  if (!stripCacheControlFromJsonObject(cloned)) {
    return { body, bodyObj, hadCacheControl }
  }
  return {
    body: Buffer.from(JSON.stringify(cloned), 'utf8'),
    bodyObj: cloned,
    hadCacheControl: false
  }
}

/**
 * Applies post-response relay compatibility guards cleanly (at most one retry per guard):
 * 1. HTTP 200 SSE first-frame `cache_control` rejection -> strip `cache_control` & retry once.
 * 2. HTTP 400/422 `cache_control` rejection -> strip `cache_control` & retry once (never 401/403/429).
 * 3. HTTP 400 that asks for the thoughts of earlier turns, which not every client keeps -> set the switch it names & retry once.
 * 4. Clean streaming setup rejection on `stream: true` -> rewrite `stream: false` & retry once.
 */
export async function applyUpstreamCompatGuards(params: {
  url: string
  response: Response
  bodyObj: Record<string, unknown> | null
  hadCacheControl: boolean
  retrySend: (nextBody: Uint8Array, acceptOverride?: string) => Promise<Response>
}): Promise<{
  response: Response
  cacheControlStrippedRetry: boolean
  streamingFallbackUsed: boolean
}> {
  let res = params.response
  let bodyObj = params.bodyObj
  let cacheControlStrippedRetry = false
  let streamingFallbackUsed = false

  if (res.ok && params.hadCacheControl && bodyObj) {
    const peeked = await peekSseFirstFrameCacheControlError(res)
    if (!peeked.refused) {
      return { response: peeked.response, cacheControlStrippedRetry: false, streamingFallbackUsed: false }
    }
    const strippedObj = JSON.parse(JSON.stringify(bodyObj)) as Record<string, unknown>
    if (stripCacheControlFromJsonObject(strippedObj)) {
      await peeked.cancel()
      rememberCacheControlRefused(params.url, bodyObj.model)
      bodyObj = strippedObj
      cacheControlStrippedRetry = true
      res = await params.retrySend(Buffer.from(JSON.stringify(strippedObj), 'utf8'))
    } else {
      return { response: peeked.response, cacheControlStrippedRetry: false, streamingFallbackUsed: false }
    }
  }

  if (res.status === 400 && bodyObj && !Object.hasOwn(bodyObj, 'allow_missing_thinking')) {
    const errText = await readBoundedResponseText(res, MAX_COMPAT_SNIFF_BYTES)
    if (/\ballow_missing_thinking\b/.test(errText)) {
      bodyObj = { ...bodyObj, allow_missing_thinking: true }
      res = await params.retrySend(Buffer.from(JSON.stringify(bodyObj), 'utf8'))
    } else {
      res = bufferedResponse(res, errText)
    }
  }

  if (!res.ok && bodyObj && res.status >= 400 && res.status <= 501) {
    const checkCacheControl =
      params.hadCacheControl && !cacheControlStrippedRetry && [400, 422].includes(res.status)
    const checkStreamFallback =
      bodyObj.stream === true && [400, 404, 405, 406, 422, 501].includes(res.status)
    if (checkCacheControl || checkStreamFallback) {
      const errText = await readBoundedResponseText(res, MAX_COMPAT_SNIFF_BYTES)
      if (checkCacheControl && isCacheControlErrorText(errText)) {
        const strippedObj = JSON.parse(JSON.stringify(bodyObj)) as Record<string, unknown>
        if (stripCacheControlFromJsonObject(strippedObj)) {
          rememberCacheControlRefused(params.url, bodyObj.model)
          bodyObj = strippedObj
          cacheControlStrippedRetry = true
          res = await params.retrySend(Buffer.from(JSON.stringify(strippedObj), 'utf8'))
        } else {
          res = bufferedResponse(res, errText)
        }
      } else if (checkStreamFallback && isStreamingSetupRejection(res.status, errText)) {
        const fallbackBody = buildNonStreamingFallbackBody(bodyObj)
        if (fallbackBody) {
          streamingFallbackUsed = true
          res = await params.retrySend(fallbackBody, 'application/json')
        } else {
          res = bufferedResponse(res, errText)
        }
      } else {
        res = bufferedResponse(res, errText)
      }
    }
  }

  return { response: res, cacheControlStrippedRetry, streamingFallbackUsed }
}

/** Creates a tiny pub/sub keepalive emitter + stream tap with safe cancel handle for `streamIrInProcess`. */
export function createKeepaliveStreamBridge(
  body: ReadableStream<Uint8Array>,
  tap: (body: ReadableStream<Uint8Array>, onKeepalive: () => void) => ReadableStream<Uint8Array>
): {
  body: ReadableStream<Uint8Array>
  subscribeKeepalive: (fn: () => void) => () => void
  cancel: (reason?: unknown) => Promise<void>
} {
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const fn of listeners) {
      fn()
    }
  }
  const tapped = tap(body, emit)
  return {
    body: tapped,
    subscribeKeepalive: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    cancel: async (reason?: unknown) => {
      if (!tapped.locked) {
        await tapped.cancel(reason).catch(() => undefined)
      } else if (!body.locked) {
        await body.cancel(reason).catch(() => undefined)
      }
    }
  }
}

/** Folds a buffered SSE body into a complete IR response when a relay ignores `stream: false`. */
export function decodeSseBufferAsIrResponse(params: {
  buf: Buffer
  protocol: ModelFabricProtocol
  modelId: string
  parser: ModelFabricStreamParserFn
  signal: AbortSignal
  stallMs: number
  onCacheSignal?: (sig: ModelFabricCacheSignal) => void
  allowedToolNames?: ReadonlySet<string>
}): Promise<ModelFabricIrResponse> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(params.buf))
      controller.close()
    }
  })
  const events = params.parser(stream, {
    model: params.modelId,
    signal: params.signal,
    stallMs: params.stallMs,
    onCacheSignal: params.onCacheSignal,
    allowedToolNames: params.allowedToolNames
  })
  return collectStreamEventsAsIrResponse(
    events,
    params.modelId,
    isCumulativePromptProtocol(params.protocol)
  )
}
