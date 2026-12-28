// Dialect-shaped JSON error responses, WS 426 rejection, and synthetic model listing routes.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { scrubUrlSecrets } from '../../shared/model-fabric/model-fabric-url-normalization'
import { redactSecretsFromText } from './model-fabric-auth-headers'
import {
  GatewayBodyTooLargeError,
  extractGatewayCallerToken,
  hasSingleExactHostHeader,
  normalizeGatewayPathname,
  parseGeminiModelPath
} from './model-fabric-gateway-http'
import { CrossProtocolUnsupportedError, isJsonRecord } from './model-fabric-ir-types'

export type GatewayErrorStyle = 'openai' | 'anthropic' | 'gemini'

function geminiGrpcStatus(status: number): string {
  if (status === 400) {
    return 'INVALID_ARGUMENT'
  }
  if (status === 401) {
    return 'UNAUTHENTICATED'
  }
  if (status === 403) {
    return 'PERMISSION_DENIED'
  }
  if (status === 404) {
    return 'NOT_FOUND'
  }
  if (status === 429) {
    return 'RESOURCE_EXHAUSTED'
  }
  return status === 503 ? 'UNAVAILABLE' : 'INTERNAL'
}

export function resolveGatewayErrorStyle(rawUrl: string): GatewayErrorStyle {
  let pathname = rawUrl
  if (/^https?:\/\//i.test(rawUrl)) {
    try {
      pathname = new URL(rawUrl).pathname
    } catch {
      pathname = rawUrl
    }
  }
  if (pathname.startsWith('/v1/messages')) {
    return 'anthropic'
  }
  return pathname.startsWith('/v1beta/') ? 'gemini' : 'openai'
}

const STATUS_PREFIXED_ERRORS = new Set([402, 429, 503, 529])

const HTML_PAGE_RE = /^(?:<!--[\s\S]{0,2000}?-->\s*)?<(?:!doctype\s+html|html|head|body)\b/i
const HTML_TITLE_RE = /<title[^>]{0,200}>([^<]{1,500})/i

function withStatusPrefix(message: string, status: number): string {
  if (!STATUS_PREFIXED_ERRORS.has(status) || new RegExp(`\\b${status}\\b`).test(message)) {
    return message
  }
  return `[HTTP ${status}] ${message}`
}

/** Extracts a concise human-readable error message from a redacted upstream error body. */
export function extractUpstreamErrorMessage(redactedBody: string, status: number): string {
  const trimmed = redactedBody.trim()
  if (trimmed) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      const root = Array.isArray(parsed) ? parsed[0] : parsed
      if (isJsonRecord(root)) {
        if (
          isJsonRecord(root.error) &&
          typeof root.error.message === 'string' &&
          root.error.message
        ) {
          return withStatusPrefix(root.error.message.slice(0, 1000), status)
        }
        if (typeof root.error === 'string' && root.error.trim()) {
          return withStatusPrefix(root.error.trim().slice(0, 1000), status)
        }
        if (typeof root.message === 'string' && root.message) {
          return withStatusPrefix(root.message.slice(0, 1000), status)
        }
      }
    } catch {
      if (HTML_PAGE_RE.test(trimmed)) {
        // A proxy's error page: only its title says anything.
        const title = HTML_TITLE_RE.exec(trimmed)?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 120)
        return `Upstream request failed with HTTP ${status}${title ? ` (${title})` : ''}.`
      }
      return withStatusPrefix(trimmed.slice(0, 500), status)
    }
  }
  return `Upstream request failed with HTTP ${status}.`
}

export function sendGatewayJsonError(
  res: ServerResponse,
  status: number,
  message: string,
  style: boolean | GatewayErrorStyle,
  closeConnection = false
): void {
  if (res.headersSent || res.writableEnded || res.destroyed) {
    return
  }
  const resolved: GatewayErrorStyle =
    typeof style === 'boolean' ? (style ? 'anthropic' : 'openai') : style
  const safe = scrubUrlSecrets(message)
  const payload =
    resolved === 'anthropic'
      ? { type: 'error', error: { type: 'api_error', message: safe } }
      : resolved === 'gemini'
        ? { error: { code: status, message: safe, status: geminiGrpcStatus(status) } }
        : { error: { message: safe, type: 'api_error' } }
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.byteLength),
    'cache-control': 'no-store',
    ...(status === 429 ? { 'x-should-retry': 'false' } : {}),
    ...(closeConnection ? { connection: 'close' } : {})
  })
  if (closeConnection) {
    res.once('finish', () => res.socket?.destroy())
  }
  res.end(bytes)
}

type UpgradeSocket = {
  destroyed?: boolean
  end: (data: string, cb?: () => void) => unknown
  destroy?: () => unknown
}

/** Rejects WebSocket upgrade probes (e.g. Codex WS -> HTTP SSE fallback) cleanly. */
export function writeGatewayUpgradeRejected(
  socket: UpgradeSocket,
  status: 401 | 403 | 426,
  message: string
): void {
  if (socket.destroyed) {
    return
  }
  const reason = status === 426 ? 'Upgrade Required' : status === 403 ? 'Forbidden' : 'Unauthorized'
  const body = JSON.stringify({ error: { message: scrubUrlSecrets(message), type: 'api_error' } })
  socket.end(
    [
      `HTTP/1.1 ${status} ${reason}`,
      ...(status === 426 ? ['Upgrade: HTTP/1.1'] : []),
      'Connection: close',
      'Cache-Control: no-store',
      'Content-Type: application/json; charset=utf-8',
      `Content-Length: ${Buffer.byteLength(body, 'utf8')}`,
      '',
      body
    ].join('\r\n'),
    () => {
      socket.destroy?.()
    }
  )
}

/** Enforces Locks 2-4 on WebSocket upgrade probes, then rejects with 426 for HTTP SSE fallback. */
export function rejectGatewayUpgradeWithLocks(
  req: IncomingMessage,
  socket: UpgradeSocket,
  port: number,
  isTokenValid: (token: string | null) => boolean
): void {
  if ('origin' in req.headers) {
    return writeGatewayUpgradeRejected(socket, 403, 'Browser Origin requests are forbidden.')
  }
  if (port <= 0 || !hasSingleExactHostHeader(req, `127.0.0.1:${port}`)) {
    return writeGatewayUpgradeRejected(socket, 403, 'Invalid Host header for loopback gateway.')
  }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
  } catch {
    return writeGatewayUpgradeRejected(socket, 403, 'Malformed upgrade request URL.')
  }
  if (!isTokenValid(extractGatewayCallerToken(req, parsedUrl))) {
    return writeGatewayUpgradeRejected(socket, 401, 'Missing or invalid session token.')
  }
  writeGatewayUpgradeRejected(
    socket,
    426,
    'WebSocket transport is not supported on loopback gateway; fall back to HTTP SSE.'
  )
}

export function buildSyntheticGeminiModelEntry(modelId: string): Record<string, unknown> {
  const bare = modelId.replace(/^models\//i, '')
  return {
    name: `models/${bare}`,
    baseModelId: bare,
    displayName: bare,
    supportedGenerationMethods: ['generateContent', 'streamGenerateContent', 'countTokens']
  }
}

/** Answers read-only model listing routes (`GET /v1/models`, `GET /v1beta/models[/:id]`) locally. */
export function tryBuildSyntheticModelListResponse(
  method: string,
  pathname: string,
  grant: { modelId: string; providerId: string }
): Record<string, unknown> | null {
  if (method !== 'GET') {
    return null
  }
  const clean = normalizeGatewayPathname(pathname)
  if (clean === '/v1/models') {
    return {
      object: 'list',
      data: [{ id: grant.modelId, object: 'model', owned_by: grant.providerId }]
    }
  }
  const gem = parseGeminiModelPath(clean)
  if (!gem) {
    return null
  }
  if (gem.isList) {
    return { models: [buildSyntheticGeminiModelEntry(grant.modelId)] }
  }
  return gem.action === '' ? buildSyntheticGeminiModelEntry(grant.modelId) : null
}

/** Synthesizes lightweight token-count replies for cross-protocol `count_tokens` / `:countTokens`. */
export function parseGatewayLoopbackUrl(rawUrl: string, port: number): URL | null {
  const origin = `http://127.0.0.1:${port}`
  try {
    const parsed = new URL(rawUrl, origin)
    return parsed.origin === origin ? parsed : null
  } catch {
    return null
  }
}

/** Sends an upstream non-2xx error redacted against all candidate secrets, normalizing cross-protocol. */
export function sendRedactedUpstreamError(params: {
  res: ServerResponse
  status: number
  contentType: string
  rawBody: Buffer
  sameProtocol: boolean
  errStyle: GatewayErrorStyle
  secrets: readonly string[]
}): void {
  const redacted = redactSecretsFromText(params.rawBody.toString('utf8'), params.secrets)
  if (!params.sameProtocol) {
    const msg = extractUpstreamErrorMessage(redacted, params.status)
    sendGatewayJsonError(params.res, params.status, msg, params.errStyle)
    return
  }
  const safe = Buffer.from(redacted, 'utf8')
  params.res.writeHead(params.status, {
    'content-type': params.contentType || 'application/json; charset=utf-8',
    'content-length': String(safe.byteLength),
    ...(params.status === 429 ? { 'x-should-retry': 'false' } : {})
  })
  params.res.end(safe)
}

/** Handles errors thrown during an authenticated loopback gateway request with secret redaction. */
export function sendGatewayCaughtError(
  res: ServerResponse,
  error: unknown,
  errStyle: GatewayErrorStyle,
  activeSecrets: readonly string[]
): void {
  if (error instanceof GatewayBodyTooLargeError) {
    sendGatewayJsonError(res, 413, error.message, errStyle, true)
  } else if (error instanceof CrossProtocolUnsupportedError) {
    sendGatewayJsonError(res, error.status, error.message, errStyle)
  } else if (!res.headersSent) {
    const raw = error instanceof Error ? error.message : 'Model Routing Center gateway error.'
    sendGatewayJsonError(res, 502, redactSecretsFromText(raw, activeSecrets), errStyle)
  } else if (!res.writableEnded) {
    res.destroy()
  }
}

/** Enforces Locks 2-4 (Origin, Host, loopback URL, constant-time token) on HTTP requests. */
export function validateGatewayHttpLocks<T>(
  req: IncomingMessage,
  res: ServerResponse,
  port: number,
  errStyle: GatewayErrorStyle,
  authenticate: (token: string | null) => T | null
): { parsedUrl: URL; auth: T } | null {
  if ('origin' in req.headers) {
    sendGatewayJsonError(res, 403, 'Browser Origin requests are forbidden.', errStyle)
    return null
  }
  if (port <= 0 || !hasSingleExactHostHeader(req, `127.0.0.1:${port}`)) {
    sendGatewayJsonError(res, 403, 'Invalid Host header for loopback gateway.', errStyle)
    return null
  }
  const parsedUrl = parseGatewayLoopbackUrl(req.url ?? '/', port)
  if (!parsedUrl) {
    sendGatewayJsonError(res, 400, 'Malformed request URL.', errStyle)
    return null
  }
  const auth = authenticate(extractGatewayCallerToken(req, parsedUrl))
  if (!auth) {
    sendGatewayJsonError(res, 401, 'Missing or invalid session token.', errStyle)
    return null
  }
  return { parsedUrl, auth }
}

export function tryBuildSyntheticTokenCountResponse(
  method: string,
  pathname: string,
  bodyByteLength: number
): Record<string, unknown> | null {
  if (method !== 'POST') {
    return null
  }
  const clean = normalizeGatewayPathname(pathname)
  const approx = Math.max(1, Math.ceil(bodyByteLength / 4))
  if (clean === '/v1/messages/count_tokens') {
    return { input_tokens: approx }
  }
  const gem = parseGeminiModelPath(clean)
  if (gem && !gem.isList && gem.action === 'countTokens') {
    return { totalTokens: approx }
  }
  return null
}
