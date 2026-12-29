// Authenticated pass-through proxying, Route-Group failover, cache affinity & 4x4 IR streaming.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CacheAffinityCoordinator } from './model-fabric-cache-affinity'
import { estimateApproxInputTokens } from './model-fabric-cache-signal'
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
import { withOwnersModelNamed } from './model-fabric-own-model-name'
import {
  dispatchAcrossGrantTargets,
  singleProtocolOrNull,
  type ResolvedGrantPlan
} from './model-fabric-gateway-target-resolution'
import {
  isHtmlContentType,
  looksLikeHtmlDocument,
  UPSTREAM_HTML_RESPONSE_MESSAGE
} from './model-fabric-inprocess-body'
import { isJsonRecord, type ModelFabricIrUsage } from './model-fabric-ir-types'
import {
  createGatewayUsageFinisher,
  type ProxyUsageReport
} from './model-fabric-gateway-usage-finisher'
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

export type { ProxyUsageReport } from './model-fabric-gateway-usage-finisher'

export async function proxyAuthenticatedGatewayRequest(params: {
  req: IncomingMessage
  res: ServerResponse
  method: string
  parsedUrl: URL
  sessionId: string
  /** The model the owner chose for the chat, as they know it. */
  modelId: string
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
  // Only Codex speaks this protocol to the gateway.
  const parsedBody =
    parsedRes.body && route.protocol === 'openai-responses' && route.kind === 'infer'
      ? withOwnersModelNamed(parsedRes.body, params.modelId)
      : parsedRes.body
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

  const { target, built, response: upRes, usedKeyId, scopeKey, streamingFallbackUsed } = dispatched
  const { provider, modelId } = target
  const sameProtocol = route.protocol === provider.protocol
  const secrets = plan.allSecrets
  const contentType = (upRes.headers.get('content-type') ?? '').toLowerCase()
  const isSse = contentType.includes('text/event-stream')
  const { onCacheSignal, onUsageSnapshot, onStreamBytes, finishSuccess, flushPartialUsage } =
    createGatewayUsageFinisher({
      routeKind: route.kind,
      providerId: provider.id,
      providerBaseUrl: provider.baseUrl,
      protocol: provider.protocol,
      modelId,
      usedKeyId,
      scopeKey,
      approxInputTokens,
      signal: params.signal,
      affinity: params.affinity,
      onUsage: params.onUsage
    })

  const readSafeBuf = async (): Promise<Buffer | null> => {
    const buf = await readBoundedResponseBuffer(upRes, MAX_NON_STREAM_RESPONSE_BYTES, params.signal)
    return params.signal.aborted ? null : buf
  }

  if (!upRes.ok) {
    const buf = await readSafeBuf()
    if (buf) { sendRedactedUpstreamError({ res, status: upRes.status, contentType, rawBody: buf, sameProtocol, errStyle, secrets }) }
    return
  }

  if (sameProtocol && !(streamingFallbackUsed === true && built.wantStream && !isSse && route.kind === 'infer')) {
    if (isSse && upRes.body) {
      const headers: Record<string, string> = { 'cache-control': 'no-cache' }
      copySafeUpstreamHeaders(upRes, headers)
      res.writeHead(upRes.status, headers)
      try {
        const usage = await tapPassThroughSseUsage(
          upRes.body,
          provider.protocol,
          (chunk) => {
            onStreamBytes(chunk.byteLength)
            return writeGatewayChunk(res, chunk)
          },
          { signal: params.signal, stallMs: params.stallMs, onCacheSignal, onUsageSnapshot }
        )
        finishSuccess(usage)
        res.end()
      } finally {
        flushPartialUsage()
      }
      return
    }
    const buf = await readSafeBuf()
    if (!buf) {
      return
    }
    if (
      route.kind === 'infer' &&
      (isHtmlContentType(contentType) || looksLikeHtmlDocument(buf.toString('utf8', 0, 512)))
    ) {
      sendGatewayJsonError(res, 502, UPSTREAM_HTML_RESPONSE_MESSAGE, errStyle)
      return
    }
    const headers: Record<string, string> = {}
    copySafeUpstreamHeaders(upRes, headers)
    let usage: ModelFabricIrUsage | null = null
    if (contentType.includes('json') && route.kind === 'infer') {
      try {
        const parsed: unknown = JSON.parse(buf.toString('utf8'))
        usage = extractJsonBodyUsage(parsed, provider.protocol)
        onCacheSignal(extractJsonCacheSignal(parsed, provider.protocol))
      } catch {}
    }
    finishSuccess(usage)
    res.writeHead(upRes.status, { ...headers, 'content-length': String(buf.byteLength) })
    res.end(buf)
    return
  }

  if (built.wantStream && isSse && upRes.body) {
    res.writeHead(200, SSE_RESPONSE_HEADERS)
    try {
      const usage = await streamCrossProtocolSse({
        incomingProtocol: route.protocol,
        upstreamProtocol: provider.protocol,
        body: upRes.body,
        writeText: (txt) => {
          onStreamBytes(Buffer.byteLength(txt, 'utf8'))
          return writeGatewayChunk(res, txt)
        },
        model: modelId,
        signal: params.signal,
        stallMs: params.stallMs,
        customToolNames: built.customToolNames,
        toolGroups: built.toolGroups,
        redactSecrets: secrets,
        onThoughtSignature: params.saveThoughtSignature,
        onCacheSignal,
        onUsageSnapshot
      })
      finishSuccess(usage)
      res.end()
    } finally {
      flushPartialUsage()
    }
    return
  }

  const rawJsonBuf = await readSafeBuf()
  if (!rawJsonBuf) {
    return
  }
  if (
    route.kind === 'infer' &&
    (isHtmlContentType(contentType) || looksLikeHtmlDocument(rawJsonBuf.toString('utf8', 0, 512)))
  ) {
    sendGatewayJsonError(res, 502, UPSTREAM_HTML_RESPONSE_MESSAGE, errStyle)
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
  onCacheSignal(extractJsonCacheSignal(normalizedObj, provider.protocol))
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
      toolGroups: built.toolGroups,
      onThoughtSignature: params.saveThoughtSignature
    })
    finishSuccess(usage)
    res.end()
    return
  }
  const encoded = encodeIrResponseForProtocol(route.protocol, irResp, {
    customToolNames: built.customToolNames,
    toolGroups: built.toolGroups
  })
  finishSuccess(irResp.usage)
  sendGatewayJsonOk(res, encoded)
}
