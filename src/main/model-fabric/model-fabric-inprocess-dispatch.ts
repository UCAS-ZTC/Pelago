// Direct in-process 4-dialect IR execution (`completeIrInProcess` & `streamIrInProcess`).
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import {
  emptyCacheSignal,
  extractAnthropicCacheSignal,
  mergeCacheSignalMax,
  resolveMeasuredCacheTtlMs,
  type ModelFabricCacheSignal
} from './model-fabric-cache-signal'
import {
  createStreamUsageFallbackTracker,
  guardUnstartedAsyncGenerator,
  ModelFabricInProcessError,
  parseJsonObjectResponse,
  readSafeInProcessBody,
  type InProcessModelFabricDispatchDeps,
  type ModelFabricInProcessRequestMeta,
  type OpenedInProcessResponse
} from './model-fabric-inprocess-body'
import { openInProcessUpstream } from './model-fabric-inprocess-upstream'
import {
  decodeOllamaNativeChatNdjsonStream,
  decodeOllamaNativeChatResponse
} from './model-fabric-ollama-native'
import {
  emptyIrUsage,
  hasAnyIrUsage,
  type ModelFabricIrRequest,
  type ModelFabricIrResponse,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import {
  getStreamParser,
  irResponseToStreamEvents,
  parseResponseToIr,
  recordResponseThoughtSignatures,
  redactStreamErrors
} from './model-fabric-protocol-bridge'
import {
  isCumulativePromptProtocol,
  mergeStreamUsage,
  type ModelFabricStreamEvent
} from './model-fabric-stream-ir-types'
import { isSseContentTypeOrBody, tapSseKeepaliveFrames } from './model-fabric-gateway-compat-guards'
import { createKeepaliveStreamBridge, decodeSseBufferAsIrResponse } from './model-fabric-stream-fold'
import { guardOutboundIrToolCatalog } from './model-fabric-tool-catalog-guard'

export {
  guardOutboundIrToolCatalog,
  MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT,
  MODEL_FABRIC_TOOL_COUNT_WARN_THRESHOLD,
  type OutboundToolCatalogGuardResult
} from './model-fabric-tool-catalog-guard'

export {
  ModelFabricInProcessError,
  type GatewayInflightMeta,
  type InProcessModelFabricDispatchDeps,
  type ModelFabricInProcessRequestMeta
} from './model-fabric-inprocess-upstream'

export type ModelFabricInProcessStreamResult = {
  providerId: string
  modelId: string
  protocol: ModelFabricProtocol
  events: AsyncGenerator<ModelFabricStreamEvent>
  getUsage: () => ModelFabricIrUsage
  subscribeKeepalive?: (fn: () => void) => () => void
  abort?: (reason?: unknown) => void
}

export type ModelFabricInProcessTextResult = {
  providerId: string
  modelId: string
  protocol: ModelFabricProtocol
  text: string
  response: ModelFabricIrResponse
  usage: ModelFabricIrUsage
}

function recordInProcessAffinityAndUsage(
  deps: InProcessModelFabricDispatchDeps,
  meta: ModelFabricInProcessRequestMeta,
  opened: OpenedInProcessResponse,
  usage: ModelFabricIrUsage | null,
  cacheAcc: ModelFabricCacheSignal,
  recordAffinity = true,
  tokensEstimated = false
): void {
  const { provider, modelId } = opened.target
  const hasSig = cacheAcc.ephemeral5mTokens > 0 || cacheAcc.ephemeral1hTokens > 0
  const cacheSignal = hasSig ? { ...cacheAcc } : undefined
  if (recordAffinity) {
    const ttlMs = resolveMeasuredCacheTtlMs({
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
      usage,
      cacheSignal,
      approxInputTokens: opened.approxInputTokens
    })
    if (ttlMs !== null && opened.scopeKey) {
      deps.affinity.record({
        scopeKey: opened.scopeKey,
        providerId: provider.id,
        modelId,
        keyId: opened.usedKeyId ?? '__keyless__',
        ttlMs
      })
    }
  }
  deps.emitUsage(meta, {
    providerId: provider.id,
    modelId,
    protocol: provider.protocol,
    usage,
    ...(cacheSignal ? { cacheSignal } : {}),
    ...(tokensEstimated ? { tokensEstimated: true, tokenSource: 'char_estimate' as const } : {})
  })
}

/** Executes a single non-streaming canonical IR request in-process with failover, affinity & usage. */
export async function completeIrInProcess(
  deps: InProcessModelFabricDispatchDeps,
  meta: ModelFabricInProcessRequestMeta,
  ir: ModelFabricIrRequest
): Promise<ModelFabricInProcessTextResult> {
  const guardedIr = guardOutboundIrToolCatalog(ir, meta).ir
  const opened = await openInProcessUpstream(deps, meta, guardedIr, false)
  try {
    const { provider, modelId } = opened.target
    const buf = await readSafeInProcessBody(deps, opened)
    const contentType = opened.response.headers.get('content-type') ?? undefined
    const cacheAcc = emptyCacheSignal()
    const response =
      !opened.ollamaNative && isSseContentTypeOrBody(contentType, buf)
        ? await decodeSseBufferAsIrResponse({
            buf,
            protocol: provider.protocol,
            modelId,
            parser: getStreamParser(provider.protocol),
            signal: opened.controller.signal,
            stallMs: deps.stallMs,
            onCacheSignal: (sig) => mergeCacheSignalMax(cacheAcc, sig),
            allowedToolNames: new Set(guardedIr.tools.map((t) => t.name))
          })
        : (() => {
            const json = parseJsonObjectResponse(buf, provider.protocol, opened.plan.allSecrets, provider.id, contentType)
            if (provider.protocol === 'anthropic-messages') {
              mergeCacheSignalMax(cacheAcc, extractAnthropicCacheSignal(json.usage))
            }
            return opened.ollamaNative
              ? decodeOllamaNativeChatResponse(json, modelId)
              : parseResponseToIr(provider.protocol, json, modelId)
          })()
    const isAlive = () => !deps.isClosed() && !opened.controller.signal.aborted
    if (!isAlive()) {
      if (hasAnyIrUsage(response.usage)) {
        recordInProcessAffinityAndUsage(deps, meta, opened, response.usage, cacheAcc, false)
      }
      throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499, provider.id)
    }
    if (opened.sigKey) {
      recordResponseThoughtSignatures(response, (callId, sig) => {
        if (isAlive()) {
          deps.thoughtSignatures.set(opened.sigKey, callId, sig)
        }
      })
    }
    if (isAlive()) {
      recordInProcessAffinityAndUsage(deps, meta, opened, response.usage, cacheAcc)
    }
    const text = response.parts.filter((p) => p.kind === 'text').map((p) => p.text).join('')
    return { providerId: provider.id, modelId, protocol: provider.protocol, text, response, usage: response.usage }
  } finally {
    opened.release()
  }
}

/** Opens a streaming canonical IR request in-process (SSE or JSON-for-stream synthesis). */
export async function streamIrInProcess(
  deps: InProcessModelFabricDispatchDeps,
  meta: ModelFabricInProcessRequestMeta,
  ir: ModelFabricIrRequest
): Promise<ModelFabricInProcessStreamResult> {
  const guardedIr = guardOutboundIrToolCatalog(ir, meta).ir
  const opened = await openInProcessUpstream(deps, meta, guardedIr, true)
  const { provider, modelId } = opened.target
  const cumulative = isCumulativePromptProtocol(provider.protocol)
  const accUsage = emptyIrUsage()
  const cacheAcc = emptyCacheSignal()
  const contentType = (opened.response.headers.get('content-type') ?? '').toLowerCase()
  const isSse = contentType.includes('text/event-stream') && opened.response.body !== null
  const keepaliveBridge =
    isSse && !opened.ollamaNative && opened.response.body
      ? createKeepaliveStreamBridge(opened.response.body, tapSseKeepaliveFrames)
      : null

  let disposed = false
  const partialTracker = createStreamUsageFallbackTracker(opened.approxInputTokens)
  let clearPreStartAbort = (): void => undefined
  const isAlive = () => !deps.isClosed() && !opened.controller.signal.aborted
  const dispose = (finishedCleanly: boolean): void => {
    if (disposed) { return }
    disposed = true
    clearPreStartAbort()
    const settled = partialTracker.settle(accUsage)
    if (finishedCleanly && isAlive()) {
      recordInProcessAffinityAndUsage(deps, meta, opened, settled ? settled.usage : accUsage, cacheAcc, true, Boolean(settled?.estimated))
    } else {
      if (!finishedCleanly) {
        void (keepaliveBridge ? keepaliveBridge.cancel() : opened.response.body?.cancel().catch(() => undefined))
      }
      if (settled && hasAnyIrUsage(settled.usage)) {
        recordInProcessAffinityAndUsage(deps, meta, opened, settled.usage, cacheAcc, false, settled.estimated)
      }
    }
    opened.release()
  }
  const abortStream = (reason?: unknown): void => {
    if (!opened.controller.signal.aborted) { opened.controller.abort(reason ?? new Error('Model Routing Center stream aborted.')) }
    dispose(false)
  }

  const effectiveStallMs = meta.externalWatchdog ? 0 : deps.stallMs
  const inner = (async function* (): AsyncGenerator<ModelFabricStreamEvent> {
    const blockCallIds = new Map<string, string>()
    let finishedCleanly = false
    try {
      if (!isAlive()) {
        throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499, provider.id)
      }
      let source: AsyncIterable<ModelFabricStreamEvent>
      if (opened.ollamaNative && opened.response.body) {
        source = redactStreamErrors(
          decodeOllamaNativeChatNdjsonStream(opened.response.body, modelId, {
            signal: opened.controller.signal,
            stallMs: effectiveStallMs
          }),
          opened.plan.allSecrets
        )
      } else if (isSse && opened.response.body) {
        const parser = getStreamParser(provider.protocol)
        source = redactStreamErrors(
          parser(keepaliveBridge ? keepaliveBridge.body : opened.response.body, {
            model: modelId,
            signal: opened.controller.signal,
            stallMs: effectiveStallMs,
            onCacheSignal: (sig) => mergeCacheSignalMax(cacheAcc, sig),
            allowedToolNames: new Set(guardedIr.tools.map((t) => t.name))
          }),
          opened.plan.allSecrets
        )
      } else {
        const buf = await readSafeInProcessBody(deps, opened)
        const json = parseJsonObjectResponse(
          buf,
          provider.protocol,
          opened.plan.allSecrets,
          provider.id,
          opened.response.headers.get('content-type') ?? undefined
        )
        if (provider.protocol === 'anthropic-messages') {
          mergeCacheSignalMax(cacheAcc, extractAnthropicCacheSignal(json.usage))
        }
        source = irResponseToStreamEvents(parseResponseToIr(provider.protocol, json, modelId))
      }
      for await (const ev of source) {
        if (!isSse && !isAlive()) {
          throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499, provider.id)
        }
        if (ev.kind === 'block_start' && ev.blockKind === 'tool_call' && ev.callId) {
          blockCallIds.set(ev.blockKey, ev.callId)
        } else if (ev.kind === 'block_stop' && ev.thoughtSignature && opened.sigKey) {
          const callId = blockCallIds.get(ev.blockKey)
          if (callId && isAlive()) {
            deps.thoughtSignatures.set(opened.sigKey, callId, ev.thoughtSignature)
          }
        }
        if (ev.kind === 'block_delta') {
          if (ev.deltaType !== 'thinking_signature') {
            partialTracker.observeDelta(ev.text)
          }
        } else if (ev.kind !== 'stream_error') {
          partialTracker.markEventSeen()
        }
        if ((ev.kind === 'stream_start' || ev.kind === 'usage_delta' || ev.kind === 'stream_end') && ev.usage) {
          mergeStreamUsage(accUsage, ev.usage, cumulative)
        }
        if (ev.kind === 'stream_end' && ev.stopReason !== 'incomplete') {
          finishedCleanly = true
        }
        yield ev
      }
    } finally {
      dispose(finishedCleanly)
    }
  })()

  const guarded = guardUnstartedAsyncGenerator(inner, opened.controller.signal, () => dispose(false))
  clearPreStartAbort = guarded.clearPreStartAbort
  return {
    providerId: provider.id,
    modelId,
    protocol: provider.protocol,
    events: guarded.events,
    getUsage: () => partialTracker.settle(accUsage)?.usage ?? { ...accUsage },
    abort: abortStream,
    ...(keepaliveBridge ? { subscribeKeepalive: keepaliveBridge.subscribeKeepalive } : {})
  }
}
