// Low-level HTTP frame I/O, strict Host/token checks, header filtering, and scrubbed error replies.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { BotAgent } from '../../shared/bots/bot-agent-ids'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import { scrubUrlSecrets } from '../../shared/model-fabric/model-fabric-url-normalization'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { ModelFabricIrUsage } from './model-fabric-ir-types'

export type ModelFabricSessionGrantInput = {
  sessionId: string
  botId?: string
  agent: BotAgent
  providerId: string
  modelId: string
  tier?: PelagoRoutableTier
  routingSource?: string
}

export type ModelFabricSessionGrant = ModelFabricSessionGrantInput & {
  token: string
  baseUrl: string
  revoke: () => void
}

export type ModelFabricUsageRecord = {
  requestId: string
  sessionId: string
  botId?: string
  agent: BotAgent
  providerId: string
  modelId: string
  protocol: ModelFabricProtocol
  tier?: PelagoRoutableTier
  routingSource: string
  usage: ModelFabricIrUsage
}

export const MAX_GATEWAY_REQUEST_BODY_BYTES = 16 * 1024 * 1024

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'content-encoding'
])

export class GatewayBodyTooLargeError extends Error {
  constructor() {
    super(`Request body exceeded ${MAX_GATEWAY_REQUEST_BODY_BYTES} bytes.`)
    this.name = 'GatewayBodyTooLargeError'
  }
}

export function firstIncomingHeader(req: IncomingMessage, name: string): string | undefined {
  const val = req.headers[name]
  return typeof val === 'string' ? val : Array.isArray(val) ? val[0] : undefined
}

/** Rejects missing, mismatched, or duplicate `Host` headers (RFC 9112 §3.2). */
export function hasSingleExactHostHeader(req: IncomingMessage, expectedHost: string): boolean {
  let count = 0
  let value = ''
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i]?.toLowerCase() === 'host') {
      count += 1
      value = req.rawHeaders[i + 1]?.trim() ?? ''
      if (count > 1) {
        return false
      }
    }
  }
  return count === 1 && value === expectedHost
}

export function extractGatewayCallerToken(req: IncomingMessage, url: URL): string | null {
  const auth = firstIncomingHeader(req, 'authorization')
  if (auth) {
    const match = /^bearer\s+(.+)$/i.exec(auth.trim())
    const tok = match?.[1]?.trim()
    if (tok) {
      return tok
    }
  }
  const xApiKey = firstIncomingHeader(req, 'x-api-key')?.trim()
  if (xApiKey) {
    return xApiKey
  }
  const xGoogKey = firstIncomingHeader(req, 'x-goog-api-key')?.trim()
  if (xGoogKey) {
    return xGoogKey
  }
  if (url.pathname.startsWith('/v1beta/')) {
    const qKey = url.searchParams.get('key')?.trim()
    if (qKey) {
      return qKey
    }
  }
  return null
}

export function sendGatewayJsonError(
  res: ServerResponse,
  status: number,
  message: string,
  anthropicStyle: boolean,
  closeConnection = false
): void {
  if (res.headersSent || res.writableEnded || res.destroyed) {
    return
  }
  const safe = scrubUrlSecrets(message)
  const payload = anthropicStyle
    ? { type: 'error', error: { type: 'api_error', message: safe } }
    : { error: { message: safe, type: 'api_error' } }
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.byteLength),
    'cache-control': 'no-store',
    ...(closeConnection ? { connection: 'close' } : {})
  })
  if (closeConnection) {
    res.once('finish', () => res.socket?.destroy())
  }
  res.end(bytes)
}

export function writeGatewayChunk(
  res: ServerResponse,
  chunk: string | Uint8Array
): Promise<void> | void {
  if (res.writableEnded || res.destroyed) {
    return
  }
  if (!res.write(chunk)) {
    return new Promise<void>((resolve) => {
      const done = () => {
        res.off('drain', done)
        res.off('close', done)
        res.off('error', done)
        resolve()
      }
      res.once('drain', done)
      res.once('close', done)
      res.once('error', done)
    })
  }
}

export function readGatewayRequestBody(
  req: IncomingMessage,
  signal?: AbortSignal
): Promise<Buffer> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error('Request aborted.')
    )
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let done = false

    const cleanup = () => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      signal?.removeEventListener('abort', onAbort)
    }
    const fail = (error: Error) => {
      if (done) {
        return
      }
      done = true
      cleanup()
      chunks.length = 0
      reject(error)
    }
    const onData = (chunk: Buffer) => {
      total += chunk.byteLength
      if (total > MAX_GATEWAY_REQUEST_BODY_BYTES) {
        req.pause()
        fail(new GatewayBodyTooLargeError())
        return
      }
      chunks.push(chunk)
    }
    const onEnd = () => {
      if (done) {
        return
      }
      done = true
      cleanup()
      resolve(Buffer.concat(chunks))
    }
    const onError = (error: Error) => fail(error)
    const onAbort = () => {
      req.destroy()
      fail(signal?.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
    }

    req.on('data', onData)
    req.once('end', onEnd)
    req.once('error', onError)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

const GEMINI_MODEL_PATH_RE = /^\/v1beta\/models\/[^/:]+(:[a-zA-Z0-9_-]+)?$/

/** Restricts Gemini routes to `/v1beta/models` and rewrites `<callerModel>` to `targetModel`. */
export function rewriteGeminiScopedPath(pathname: string, targetModel: string): string | null {
  if (pathname === '/v1beta/models') {
    return '/v1beta/models'
  }
  const match = GEMINI_MODEL_PATH_RE.exec(pathname)
  if (!match) {
    return null
  }
  const bareModel = targetModel.replace(/^models\//i, '')
  return `/v1beta/models/${encodeURIComponent(bareModel)}${match[1] ?? ''}`
}

export function sendGatewayJsonOk(res: ServerResponse, payload: unknown): void {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.byteLength)
  })
  res.end(bytes)
}

export function copySafeUpstreamHeaders(upstream: Response, target: Record<string, string>): void {
  for (const [k, v] of upstream.headers.entries()) {
    const lower = k.toLowerCase()
    if (!HOP_BY_HOP_HEADERS.has(lower) && !lower.startsWith('set-cookie')) {
      target[lower] = v
    }
  }
}

export async function readBoundedResponseBuffer(
  response: Response,
  limitBytes: number
): Promise<Buffer> {
  if (!response.body) {
    return Buffer.alloc(0)
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      if (value && value.byteLength > 0) {
        total += value.byteLength
        if (total > limitBytes) {
          throw new Error(`Upstream response exceeded ${limitBytes} bytes.`)
        }
        chunks.push(Buffer.from(value))
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}
