// Authenticated pass-through proxying, Route-Group failover, cache affinity & 4x4 IR streaming.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { CacheAffinityCoordinator } from './model-fabric-cache-affinity'
import {
  emptyCacheSignal,
  estimateApproxInputTokens,
  mergeCacheSignalMax,
  resolveMeasuredCacheTtlMs,
  type ModelFabricCacheSignal
} from './model-fabric-cache-signal'
import {
  resolveGatewayErrorStyle,
  sendGatewayJsonError,
  sendRedactedUpstreamError,
  tryBuildSyntheticTokenCountResponse
} from './model-fabric-gateway-errors'
import {
  copySafeUpstreamHeaders,
  readBoundedResponseBuffer,
  readGatewayRequestBody,
  sendGatewayJsonOk,
  writeGatewayChunk
} from './model-fabric-gateway-http'
import {
  parseGatewayPostJsonObject,
  resolveIncomingGatewayRoute,
  type GatewayHttpMethod
} from './model-fabric-gateway-route-payload'
import {
  dispatchAcrossGrantTargets,
  singleProtocolOrNull,
  type ResolvedGrantPlan
} from './model-fabric-gateway-target-resolution'
import { isJsonRecord, type ModelFabricIrUsage } from './model-fabric-ir-types'
import type { KeyCooldownTracker } from './model-fabric-key-cooldown'
import type { KeyHealthTracker } from './model-fabric-key-health'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import {
  emitIrResponseAsSse,
  encodeIrResponseForProtocol,
  parseResponseToIr,
  recordResponseThoughtSignatures,
  streamCrossProtocolSse
} from './model-fabric-protocol-bridge'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'
import {
  extractJsonBodyUsage,
  extractJsonCacheSignal,
  tapPassThroughSseUsage
} from './model-fabric-sse-usage'

const MAX_NON_STREAM_RESPONSE_BYTES = 32 * 1024 * 1024
const SSE_RESPONSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache',
  connection: 'keep-alive'
}

export type ProxyUsageReport = {
  providerId: string
  modelId: string
  protocol: ModelFabricProtocol
  usage: ModelFabricIrUsage | null
  cacheSignal?: ModelFabricCacheSignal
}

export async function proxyAuthenticatedGatewayRequest(params: {
  req: IncomingMessage
  res: ServerResponse
  method: string
  parsedUrl: URL
  sessionId: string
  plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>
  signal: AbortSignal
  stallMs: number
  cooldowns: KeyCooldownTracker
  health: KeyHealthTracker
  affinity: CacheAffinityCoordinator
  fetchUpstream: UpstreamFetchFn
  store: ModelFabricProviderStore
  resolveThoughtSignature?: (callId: string) => string | undefined
  saveThoughtSignature?: (callId: string, signature: string) => void
  onUsage: (report: ProxyUsageReport) => void
}): Promise<void> {
  const { req, res, parsedUrl, plan } = params
  const errStyle = resolveGatewayErrorStyle(parsedUrl.pathname)
  const fail = (status: number, message: string) =>
    sendGatewayJsonError(res, status, message, errStyle)
  const httpMethod: GatewayHttpMethod | null =
    params.method === 'GET' ? 'GET' : params.method === 'POST' ? 'POST' : null
  const route = httpMethod ? resolveIncomingGatewayRoute(httpMethod, parsedUrl.pathname) : null
  if (!httpMethod || !route) {
    return fail(404, `Unsupported route: ${params.method} ${parsedUrl.pathname}`)
  }

  const fixedProtocol = singleProtocolOrNull(plan)
  const nativeSameProtocol = fixedProtocol === route.protocol
  if (!nativeSameProtocol && route.kind === 'compact') {
    return fail(
      501,
      'Remote /v1/responses/compact requires a native OpenAI Responses provider; compact locally.'
    )
  }

  const rawBody =
    httpMethod === 'POST' ? await readGatewayRequestBody(req, params.signal) : Buffer.alloc(0)
  const parsedRes = parseGatewayPostJsonObject(httpMethod, rawBody)
  if (!parsedRes.ok) {
    return fail(400, parsedRes.error)
  }
  const parsedBody = parsedRes.body
  if (!nativeSameProtocol && route.kind === 'count_tokens') {
    if (!parsedBody) {
      return fail(400, 'Missing JSON request body.')
    }
    const syn = tryBuildSyntheticTokenCountResponse(
      httpMethod,
      parsedUrl.pathname,
      rawBody.byteLength
    )
    if (syn) {
      return sendGatewayJsonOk(res, syn)
    }
  }

  const approxInputTokens = estimateApproxInputTokens(rawBody.byteLength)
  const dispatched = await dispatchAcrossGrantTargets({
    plan,
    sessionId: params.sessionId,
    req,
    method: httpMethod,
    route,
    parsedUrl,
    rawBody,
    parsedBody,
    approxInputTokens,
    signal: params.signal,
    cooldowns: params.cooldowns,
    health: params.health,
    affinity: params.affinity,
    fetchUpstream: params.fetchUpstream,
    store: params.store,
    resolveThoughtSignature: params.resolveThoughtSignature
  })
  if ('error' in dispatched) {
    sendGatewayJsonError(res, dispatched.status, dispatched.error, errStyle)
    return
  }

  const { target, built, response: upRes, usedKeyId, scopeKey } = dispatched
  const { provider, modelId } = target
  const sameProtocol = route.protocol === provider.protocol
  const secrets = plan.allSecrets
  const contentType = (upRes.headers.get('content-type') ?? '').toLowerCase()
  const isSse = contentType.includes('text/event-stream')
  const cacheAcc = emptyCacheSignal()
  const onCacheSignal = (sig: ModelFabricCacheSignal) => mergeCacheSignalMax(cacheAcc, sig)

  const finishSuccess = (usage: ModelFabricIrUsage | null) => {
    if (params.signal.aborted) {
      return
    }
    const hasCacheSig = cacheAcc.ephemeral5mTokens > 0 || cacheAcc.ephemeral1hTokens > 0
    const cacheSignal = hasCacheSig ? { ...cacheAcc } : undefined
    if (route.kind === 'infer') {
      const ttlMs = resolveMeasuredCacheTtlMs({
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        usage,
        cacheSignal,
        approxInputTokens
      })
      if (ttlMs !== null && scopeKey) {
        params.affinity.record({
          scopeKey,
          providerId: provider.id,
          modelId,
          keyId: usedKeyId ?? '__keyless__',
          ttlMs
        })
      }
      params.onUsage({
        providerId: provider.id,
        modelId,
        protocol: provider.protocol,
        usage,
        ...(cacheSignal ? { cacheSignal } : {})
      })
    }
  }

  const readSafeBuf = async (): Promise<Buffer | null> => {
    const buf = await readBoundedResponseBuffer(upRes, MAX_NON_STREAM_RESPONSE_BYTES, params.signal)
    return params.signal.aborted ? null : buf
  }

  if (!upRes.ok) {
    const buf = await readSafeBuf()
    if (buf) {
      sendRedactedUpstreamError({
        res,
        status: upRes.status,
        contentType,
        rawBody: buf,
        sameProtocol,
        errStyle,
        secrets
      })
    }
    return
  }

  if (sameProtocol) {
    if (isSse && upRes.body) {
      const headers: Record<string, string> = { 'cache-control': 'no-cache' }
      copySafeUpstreamHeaders(upRes, headers)
      res.writeHead(upRes.status, headers)
      const usage = await tapPassThroughSseUsage(
        upRes.body,
        provider.protocol,
        (chunk) => writeGatewayChunk(res, chunk),
        { signal: params.signal, stallMs: params.stallMs, onCacheSignal }
      )
      finishSuccess(usage)
      res.end()
      return
    }
    const buf = await readSafeBuf()
    if (!buf) {
      return
    }
    const headers: Record<string, string> = {}
    copySafeUpstreamHeaders(upRes, headers)
    let usage: ModelFabricIrUsage | null = null
    if (contentType.includes('json') && route.kind === 'infer') {
      try {
        const parsed: unknown = JSON.parse(buf.toString('utf8'))
        usage = extractJsonBodyUsage(parsed, provider.protocol)
        mergeCacheSignalMax(cacheAcc, extractJsonCacheSignal(parsed, provider.protocol))
      } catch {}
    }
    finishSuccess(usage)
    res.writeHead(upRes.status, { ...headers, 'content-length': String(buf.byteLength) })
    res.end(buf)
    return
  }

  if (built.wantStream && isSse && upRes.body) {
    res.writeHead(200, SSE_RESPONSE_HEADERS)
    const usage = await streamCrossProtocolSse({
      incomingProtocol: route.protocol,
      upstreamProtocol: provider.protocol,
      body: upRes.body,
      writeText: (txt) => writeGatewayChunk(res, txt),
      model: modelId,
      signal: params.signal,
      stallMs: params.stallMs,
      customToolNames: built.customToolNames,
      redactSecrets: secrets,
      onThoughtSignature: params.saveThoughtSignature,
      onCacheSignal
    })
    finishSuccess(usage)
    res.end()
    return
  }

  const rawJsonBuf = await readSafeBuf()
  if (!rawJsonBuf) {
    return
  }
  let upJson: unknown
  try {
    upJson = JSON.parse(rawJsonBuf.toString('utf8'))
  } catch {
    sendGatewayJsonError(res, 502, 'Upstream returned invalid JSON payload.', errStyle)
    return
  }
  const normalizedObj =
    provider.protocol === 'gemini' && Array.isArray(upJson) ? upJson.at(-1) : upJson
  if (!isJsonRecord(normalizedObj)) {
    sendGatewayJsonError(res, 502, 'Upstream returned non-object JSON payload.', errStyle)
    return
  }
  mergeCacheSignalMax(cacheAcc, extractJsonCacheSignal(normalizedObj, provider.protocol))
  const irResp = parseResponseToIr(provider.protocol, normalizedObj, modelId)
  recordResponseThoughtSignatures(irResp, params.saveThoughtSignature)
  if (built.wantStream) {
    res.writeHead(200, SSE_RESPONSE_HEADERS)
    const usage = await emitIrResponseAsSse({
      incomingProtocol: route.protocol,
      response: irResp,
      writeText: (txt) => writeGatewayChunk(res, txt),
      model: modelId,
      customToolNames: built.customToolNames,
      onThoughtSignature: params.saveThoughtSignature
    })
    finishSuccess(usage)
    res.end()
    return
  }
  const encoded = encodeIrResponseForProtocol(route.protocol, irResp, {
    customToolNames: built.customToolNames
  })
  finishSuccess(irResp.usage)
  sendGatewayJsonOk(res, encoded)
}
