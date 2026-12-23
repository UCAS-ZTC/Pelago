// Low-level HTTP frame I/O, strict Host/token checks, header filtering, and scrubbed error replies.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from '../pelago-direct/internal-loopback-ports'
import type { Duplex } from 'node:stream'
import type { BotAgent } from '../../shared/bots/bot-agent-ids'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { ModelFabricCacheSignal } from './model-fabric-cache-signal'
import type { ModelFabricIrUsage } from './model-fabric-ir-types'

export type ModelFabricSessionGrantInput = {
  sessionId: string
  botId?: string
  agent: BotAgent
  providerId: string
  modelId: string
  tier?: PelagoRoutableTier
  routingSource?: string
  taskKind?: string
  routingReason?: string
  escalatedFromTier?: PelagoRoutableTier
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
  taskKind?: string
  routingReason?: string
  escalatedFromTier?: PelagoRoutableTier
  usage: ModelFabricIrUsage
  cacheSignal?: ModelFabricCacheSignal
  /** True when token counts were partially or fully estimated (e.g. mid-stream abort / timeout). */
  tokensEstimated?: boolean
  tokenSource?: 'gateway' | 'char_estimate'
}

export const MAX_GATEWAY_REQUEST_BODY_BYTES = 16 * 1024 * 1024

/** Binds an ephemeral `127.0.0.1:0` HTTP server with unref and cancellation check on startup. */
export function bindLoopbackGatewayServer(params: {
  onRequest: (req: IncomingMessage, res: ServerResponse) => void
  onUpgrade: (req: IncomingMessage, socket: Duplex, port: number) => void
  isStale: () => boolean
  onStartupError: () => void
}): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    let port = 0
    let bound = false
    const server = createServer(params.onRequest)
    server.on('upgrade', (req, socket) => {
      socket.on('error', () => socket.destroy())
      params.onUpgrade(req, socket, port)
    })
    server.requestTimeout = 0
    server.headersTimeout = 10_000
    server.on('error', (error) => {
      if (!bound) {
        params.onStartupError()
        reject(error)
      } else {
        console.warn('[model-fabric] loopback gateway server error:', error.message)
      }
    })
    server.listen(0, '127.0.0.1', () => {
      bound = true
      if (params.isStale()) {
        server.closeAllConnections()
        server.close()
        params.onStartupError()
        reject(new Error('Model Routing Center gateway closed during startup.'))
        return
      }
      const addr = server.address()
      server.unref()
      port = addr && typeof addr === 'object' ? addr.port : 0
      if (port > 0) {
        registerInternalLoopbackControlPort(port)
        server.once('close', () => unregisterInternalLoopbackControlPort(port))
      }
      resolve({ server, port })
    })
  })
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'content-encoding'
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

export {
  normalizeGatewayPathname,
  parseGeminiModelPath,
  rewriteGeminiScopedPath,
  type ParsedGeminiModelPath
} from './model-fabric-gateway-path-scope'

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
  limitBytes: number,
  signal?: AbortSignal
): Promise<Buffer> {
  if (signal?.aborted) {
    await response.body?.cancel().catch(() => undefined)
    throw signal.reason instanceof Error ? signal.reason : new Error('Request aborted.')
  }
  if (!response.body) {
    return Buffer.alloc(0)
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  let onAbort: (() => void) | undefined
  const abortPromise = signal
    ? new Promise<never>((_resolve, reject) => {
        onAbort = () => {
          void reader.cancel().catch(() => undefined)
          reject(signal.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
        }
        signal.addEventListener('abort', onAbort, { once: true })
      })
    : null
  try {
    while (true) {
      const { value, done } = abortPromise
        ? await Promise.race([reader.read(), abortPromise])
        : await reader.read()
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
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort)
    }
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}
