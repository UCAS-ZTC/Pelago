// Authenticated request routing, pass-through proxying, and cross-protocol IR response streaming.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import {
  joinGeminiPassThroughUrl,
  joinProviderEndpoint
} from '../../shared/model-fabric/model-fabric-url-normalization'
import { redactSecretsFromText } from './model-fabric-auth-headers'
import {
  encodeIrToAnthropicRequest,
  parseAnthropicRequestToIr
} from './model-fabric-anthropic-request-codec'
import {
  encodeIrToAnthropicResponse,
  parseAnthropicResponseToIr
} from './model-fabric-anthropic-response-codec'
import {
  copySafeUpstreamHeaders,
  firstIncomingHeader,
  readBoundedResponseBuffer,
  readGatewayRequestBody,
  rewriteGeminiScopedPath,
  sendGatewayJsonError,
  sendGatewayJsonOk,
  writeGatewayChunk
} from './model-fabric-gateway-http'
import { isJsonRecord, type ModelFabricIrUsage } from './model-fabric-ir-types'
import type { KeyCooldownTracker } from './model-fabric-key-cooldown'
import {
  encodeIrToOpenAiChatRequest,
  parseOpenAiChatRequestToIr
} from './model-fabric-openai-request-codec'
import {
  encodeIrToOpenAiChatResponse,
  parseOpenAiChatResponseToIr
} from './model-fabric-openai-response-codec'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ActiveKeySecret, ModelFabricProviderStore } from './model-fabric-provider-store'
import { streamAnthropicSseToOpenAiChat } from './model-fabric-sse-anthropic-to-openai'
import { streamOpenAiChatSseToAnthropic } from './model-fabric-sse-openai-to-anthropic'
import { extractJsonBodyUsage, tapPassThroughSseUsage } from './model-fabric-sse-usage'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'

const MAX_NON_STREAM_RESPONSE_BYTES = 32 * 1024 * 1024

function resolveIncomingProtocol(method: string, pathname: string): ModelFabricProtocol | null {
  if (method === 'POST' && pathname === '/v1/messages') {
    return 'anthropic-messages'
  }
  if (method === 'POST' && pathname === '/v1/chat/completions') {
    return 'openai-chat'
  }
  if (method === 'POST' && pathname === '/v1/responses') {
    return 'openai-responses'
  }
  if ((method === 'POST' || method === 'GET') && pathname.startsWith('/v1beta/')) {
    return 'gemini'
  }
  return null
}

function buildUpstreamPayload(params: {
  method: 'GET' | 'POST'
  incomingProtocol: ModelFabricProtocol
  provider: ModelFabricProvider
  parsedUrl: URL
  rawBody: Buffer
  parsedBody: Record<string, unknown> | null
  targetModel: string
}): { url: string; body?: Uint8Array; wantStream: boolean } | { error: string; status?: number } {
  const { method, incomingProtocol, provider, parsedUrl, rawBody, parsedBody, targetModel } = params
  if (incomingProtocol === provider.protocol) {
    if (incomingProtocol === 'gemini') {
      const scopedPath = rewriteGeminiScopedPath(parsedUrl.pathname, targetModel)
      if (!scopedPath) {
        return { error: `Forbidden Gemini route: ${parsedUrl.pathname}`, status: 403 }
      }
      const cleanUrl = new URL(parsedUrl.toString())
      cleanUrl.searchParams.delete('key')
      return {
        url: joinGeminiPassThroughUrl(provider.baseUrl, `${scopedPath}${cleanUrl.search}`),
        body: method === 'POST' ? rawBody : undefined,
        wantStream: cleanUrl.searchParams.get('alt') === 'sse' || scopedPath.includes(':stream')
      }
    }
    const kind =
      incomingProtocol === 'anthropic-messages'
        ? 'anthropic-messages'
        : incomingProtocol === 'openai-responses'
          ? 'responses'
          : 'chat-completions'
    const url = joinProviderEndpoint(provider.baseUrl, kind)
    if (!parsedBody) {
      return { error: 'Missing JSON request body.' }
    }
    const rewritten: Record<string, unknown> = { ...parsedBody, model: targetModel }
    const wantStream = rewritten.stream === true
    if (incomingProtocol === 'openai-chat' && wantStream && !rewritten.stream_options) {
      rewritten.stream_options = { include_usage: true }
    }
    return { url, body: Buffer.from(JSON.stringify(rewritten), 'utf8'), wantStream }
  }
  if (!parsedBody) {
    return { error: 'Missing JSON request body.' }
  }
  if (incomingProtocol === 'anthropic-messages') {
    const ir = parseAnthropicRequestToIr(parsedBody)
    return {
      url: joinProviderEndpoint(provider.baseUrl, 'chat-completions'),
      body: Buffer.from(JSON.stringify(encodeIrToOpenAiChatRequest(ir, targetModel)), 'utf8'),
      wantStream: ir.stream
    }
  }
  const ir = parseOpenAiChatRequestToIr(parsedBody)
  return {
    url: joinProviderEndpoint(provider.baseUrl, 'anthropic-messages'),
    body: Buffer.from(JSON.stringify(encodeIrToAnthropicRequest(ir, targetModel)), 'utf8'),
    wantStream: ir.stream
  }
}

export async function proxyAuthenticatedGatewayRequest(params: {
  req: IncomingMessage
  res: ServerResponse
  method: string
  parsedUrl: URL
  isAnthropicPath: boolean
  provider: ModelFabricProvider
  keys: readonly ActiveKeySecret[]
  targetModel: string
  signal: AbortSignal
  stallMs: number
  cooldowns: KeyCooldownTracker
  fetchUpstream: UpstreamFetchFn
  store: ModelFabricProviderStore
  onUsage: (usage: ModelFabricIrUsage | null) => void
}): Promise<void> {
  const { req, res, method, parsedUrl, isAnthropicPath, provider } = params
  const incomingProtocol = resolveIncomingProtocol(method, parsedUrl.pathname)
  if (!incomingProtocol) {
    sendGatewayJsonError(
      res,
      404,
      `Unsupported route: ${method} ${parsedUrl.pathname}`,
      isAnthropicPath
    )
    return
  }
  const sameProtocol = incomingProtocol === provider.protocol
  const supportedCross =
    (incomingProtocol === 'anthropic-messages' && provider.protocol === 'openai-chat') ||
    (incomingProtocol === 'openai-chat' && provider.protocol === 'anthropic-messages')
  if (!sameProtocol && !supportedCross) {
    sendGatewayJsonError(
      res,
      400,
      `Cross-protocol translation (${incomingProtocol} -> ${provider.protocol}) arrives in v0.1.1; use a matching harness.`,
      isAnthropicPath
    )
    return
  }

  const rawBody =
    method === 'POST' ? await readGatewayRequestBody(req, params.signal) : Buffer.alloc(0)
  let parsedBody: Record<string, unknown> | null = null
  if (method === 'POST' && rawBody.byteLength > 0) {
    let json: unknown
    try {
      json = JSON.parse(rawBody.toString('utf8'))
    } catch {
      sendGatewayJsonError(res, 400, 'Request body must be valid JSON.', isAnthropicPath)
      return
    }
    if (!isJsonRecord(json)) {
      sendGatewayJsonError(res, 400, 'Request body must be a JSON object.', isAnthropicPath)
      return
    }
    parsedBody = json
  }

  const built = buildUpstreamPayload({
    method: method as 'GET' | 'POST',
    incomingProtocol,
    provider,
    parsedUrl,
    rawBody,
    parsedBody,
    targetModel: params.targetModel
  })
  if ('error' in built) {
    sendGatewayJsonError(res, built.status ?? 400, built.error, isAnthropicPath)
    return
  }

  const dispatch = await dispatchWithKeyFailover({
    provider,
    keys: params.keys,
    url: built.url,
    method: method as 'GET' | 'POST',
    extraHeaders: {
      ...(built.body ? { 'content-type': 'application/json' } : {}),
      accept: built.wantStream ? 'text/event-stream' : 'application/json'
    },
    body: built.body,
    signal: params.signal,
    anthropicVersion: firstIncomingHeader(req, 'anthropic-version'),
    anthropicBeta: firstIncomingHeader(req, 'anthropic-beta'),
    cooldowns: params.cooldowns,
    fetchUpstream: params.fetchUpstream,
    onLearnedAuthHeader: (mode) =>
      params.store.recordLearnedAuthHeader(provider.id, mode, {
        baseUrl: provider.baseUrl,
        protocol: provider.protocol
      })
  })

  const upRes = dispatch.response
  const contentType = (upRes.headers.get('content-type') ?? '').toLowerCase()
  const isSse = contentType.includes('text/event-stream')

  if (sameProtocol || !upRes.ok) {
    if (upRes.ok && isSse && upRes.body) {
      const headers: Record<string, string> = { 'cache-control': 'no-cache' }
      copySafeUpstreamHeaders(upRes, headers)
      res.writeHead(upRes.status, headers)
      const usage = await tapPassThroughSseUsage(
        upRes.body,
        provider.protocol,
        (chunk) => writeGatewayChunk(res, chunk),
        { signal: params.signal, stallMs: params.stallMs }
      )
      params.onUsage(usage)
      res.end()
      return
    }
    const buf = await readBoundedResponseBuffer(upRes, MAX_NON_STREAM_RESPONSE_BYTES)
    if (!upRes.ok) {
      const safe = Buffer.from(
        redactSecretsFromText(
          buf.toString('utf8'),
          params.keys.map((k) => k.secret)
        ),
        'utf8'
      )
      res.writeHead(upRes.status, {
        'content-type': contentType || 'application/json; charset=utf-8',
        'content-length': String(safe.byteLength)
      })
      res.end(safe)
      return
    }
    const headers: Record<string, string> = {}
    copySafeUpstreamHeaders(upRes, headers)
    headers['content-length'] = String(buf.byteLength)
    if (contentType.includes('json')) {
      try {
        params.onUsage(extractJsonBodyUsage(JSON.parse(buf.toString('utf8')), provider.protocol))
      } catch {}
    }
    res.writeHead(upRes.status, headers)
    res.end(buf)
    return
  }

  if (built.wantStream && isSse && upRes.body) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive'
    })
    const usage =
      incomingProtocol === 'anthropic-messages'
        ? await streamOpenAiChatSseToAnthropic(upRes.body, (txt) => writeGatewayChunk(res, txt), {
            model: params.targetModel,
            signal: params.signal,
            stallMs: params.stallMs
          })
        : await streamAnthropicSseToOpenAiChat(upRes.body, (txt) => writeGatewayChunk(res, txt), {
            model: params.targetModel,
            signal: params.signal,
            stallMs: params.stallMs
          })
    params.onUsage(usage)
    res.end()
    return
  }

  const rawJsonBuf = await readBoundedResponseBuffer(upRes, MAX_NON_STREAM_RESPONSE_BYTES)
  const upJson: unknown = JSON.parse(rawJsonBuf.toString('utf8'))
  if (!isJsonRecord(upJson)) {
    sendGatewayJsonError(res, 502, 'Upstream returned non-object JSON payload.', isAnthropicPath)
    return
  }
  const irResp =
    provider.protocol === 'openai-chat'
      ? parseOpenAiChatResponseToIr(upJson)
      : parseAnthropicResponseToIr(upJson)
  const encoded =
    incomingProtocol === 'anthropic-messages'
      ? encodeIrToAnthropicResponse(irResp)
      : encodeIrToOpenAiChatResponse(irResp)
  params.onUsage(irResp.usage)
  sendGatewayJsonOk(res, encoded)
}
