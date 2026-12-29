// Incoming route classification and upstream request payload assembly for the loopback gateway.
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import {
  joinGeminiPassThroughUrl,
  joinProviderEndpoint
} from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  normalizeGatewayPathname,
  parseGeminiModelPath,
  rewriteGeminiScopedPath
} from './model-fabric-gateway-http'
import { isJsonRecord, type ModelFabricToolGroup } from './model-fabric-ir-types'
import { collectCustomToolNames } from './model-fabric-ir-normalization'
import { collectToolGroups, readResponsesTools } from './model-fabric-responses-tools'
import {
  encodeIrForProtocol,
  parseRequestToIr,
  resolveCrossProtocolUpstreamUrl
} from './model-fabric-protocol-bridge'

export type GatewayHttpMethod = 'GET' | 'POST'

export type IncomingGatewayRoute = {
  protocol: ModelFabricProtocol
  kind: 'infer' | 'count_tokens' | 'compact'
  geminiAction?: string
}

export type BuiltUpstreamPayload =
  | {
      url: string
      body?: Uint8Array
      wantStream: boolean
      customToolNames?: ReadonlySet<string>
      toolGroups?: ReadonlyMap<string, ModelFabricToolGroup>
    }
  | { error: string; status?: number }

export function parseGatewayPostJsonObject(
  method: GatewayHttpMethod,
  rawBody: Buffer
): { ok: true; body: Record<string, unknown> | null } | { ok: false; error: string } {
  if (method !== 'POST' || rawBody.byteLength === 0) {
    return { ok: true, body: null }
  }
  let json: unknown
  try {
    json = JSON.parse(rawBody.toString('utf8'))
  } catch {
    return { ok: false, error: 'Request body must be valid JSON.' }
  }
  if (!isJsonRecord(json)) {
    return { ok: false, error: 'Request body must be a JSON object.' }
  }
  return { ok: true, body: json }
}

export function resolveIncomingGatewayRoute(
  method: GatewayHttpMethod,
  pathname: string
): IncomingGatewayRoute | null {
  const clean = normalizeGatewayPathname(pathname)
  if (method === 'POST' && clean === '/v1/messages') {
    return { protocol: 'anthropic-messages', kind: 'infer' }
  }
  if (method === 'POST' && clean === '/v1/messages/count_tokens') {
    return { protocol: 'anthropic-messages', kind: 'count_tokens' }
  }
  if (method === 'POST' && clean === '/v1/chat/completions') {
    return { protocol: 'openai-chat', kind: 'infer' }
  }
  if (method === 'POST' && clean === '/v1/responses') {
    return { protocol: 'openai-responses', kind: 'infer' }
  }
  if (method === 'POST' && clean === '/v1/responses/compact') {
    return { protocol: 'openai-responses', kind: 'compact' }
  }
  if (clean.startsWith('/v1beta/')) {
    const gem = parseGeminiModelPath(clean)
    if (gem && !gem.isList && method === 'POST' && gem.action === 'countTokens') {
      return { protocol: 'gemini', kind: 'count_tokens', geminiAction: gem.action }
    }
    return {
      protocol: 'gemini',
      kind: 'infer',
      ...(gem && !gem.isList && gem.action ? { geminiAction: gem.action } : {})
    }
  }
  return null
}

export function buildGatewayUpstreamPayload(params: {
  method: GatewayHttpMethod
  route: IncomingGatewayRoute
  provider: ModelFabricProvider
  parsedUrl: URL
  rawBody: Buffer
  parsedBody: Record<string, unknown> | null
  targetModel: string
  resolveThoughtSignature?: (callId: string) => string | undefined
}): BuiltUpstreamPayload {
  const { method, route, provider, parsedUrl, rawBody, parsedBody, targetModel } = params
  const incomingProtocol = route.protocol

  if (incomingProtocol === provider.protocol) {
    if (incomingProtocol === 'gemini') {
      const scopedPath = rewriteGeminiScopedPath(parsedUrl.pathname, targetModel, method)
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
    if (!parsedBody) {
      return { error: 'Missing JSON request body.' }
    }
    const baseEndpoint =
      incomingProtocol === 'anthropic-messages'
        ? joinProviderEndpoint(provider.baseUrl, 'anthropic-messages')
        : incomingProtocol === 'openai-responses'
          ? joinProviderEndpoint(provider.baseUrl, 'responses')
          : joinProviderEndpoint(provider.baseUrl, 'chat-completions')
    const url =
      route.kind === 'count_tokens'
        ? `${baseEndpoint}/count_tokens`
        : route.kind === 'compact'
          ? `${baseEndpoint}/compact`
          : baseEndpoint
    const rewritten: Record<string, unknown> = { ...parsedBody, model: targetModel }
    const wantStream = route.kind === 'infer' && rewritten.stream === true
    if (incomingProtocol === 'openai-chat' && wantStream && !rewritten.stream_options) {
      rewritten.stream_options = { include_usage: true }
    }
    const customToolNames =
      incomingProtocol === 'openai-responses' && route.kind === 'infer'
        ? collectCustomToolNames(readResponsesTools(parsedBody))
        : undefined
    return {
      url,
      body: Buffer.from(JSON.stringify(rewritten), 'utf8'),
      wantStream,
      ...(customToolNames && customToolNames.size > 0 ? { customToolNames } : {})
    }
  }

  if (
    incomingProtocol === 'gemini' &&
    (method !== 'POST' ||
      (route.geminiAction !== 'generateContent' && route.geminiAction !== 'streamGenerateContent'))
  ) {
    return {
      error: `Unsupported cross-protocol Gemini route: ${method} ${parsedUrl.pathname}`,
      status: 404
    }
  }
  if (!parsedBody) {
    return { error: 'Missing JSON request body.' }
  }
  const geminiStream =
    incomingProtocol === 'gemini' &&
    (parsedUrl.searchParams.get('alt') === 'sse' || route.geminiAction === 'streamGenerateContent')
  const ir = parseRequestToIr(incomingProtocol, parsedBody, {
    modelHint: targetModel,
    stream: geminiStream
  })
  const encoded = encodeIrForProtocol(provider.protocol, ir, targetModel, {
    resolveThoughtSignature: params.resolveThoughtSignature
  })
  const customToolNames = collectCustomToolNames(ir.tools)
  const toolGroups = collectToolGroups(ir.tools)
  return {
    url: resolveCrossProtocolUpstreamUrl(
      provider.baseUrl,
      provider.protocol,
      targetModel,
      ir.stream
    ),
    body: Buffer.from(JSON.stringify(encoded), 'utf8'),
    wantStream: ir.stream,
    ...(customToolNames.size > 0 ? { customToolNames } : {}),
    ...(toolGroups.size > 0 ? { toolGroups } : {})
  }
}
