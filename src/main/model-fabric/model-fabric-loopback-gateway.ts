// Lazy `127.0.0.1:0` Model Fabric loopback gateway enforcing 4 security locks & session grants.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import {
  GatewayBodyTooLargeError,
  extractGatewayCallerToken,
  hasSingleExactHostHeader,
  sendGatewayJsonError,
  sendGatewayJsonOk,
  type ModelFabricSessionGrant,
  type ModelFabricSessionGrantInput,
  type ModelFabricUsageRecord
} from './model-fabric-gateway-http'
import { proxyAuthenticatedGatewayRequest } from './model-fabric-gateway-proxy-handler'
import { hasAnyIrUsage, type ModelFabricIrUsage } from './model-fabric-ir-types'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import { createGuardedUpstreamFetch, type UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'
import { DEFAULT_STREAM_STALL_MS } from './model-fabric-sse-usage'

export type {
  ModelFabricSessionGrant,
  ModelFabricSessionGrantInput,
  ModelFabricUsageRecord
} from './model-fabric-gateway-http'

type StoredGrant = ModelFabricSessionGrantInput & { tokenBuf: Buffer }

export class ModelFabricLoopbackGateway {
  private server: Server | null = null
  private port = 0
  private listening: Promise<number> | null = null
  private closed = false
  private readonly grants = new Map<string, StoredGrant>()
  private readonly inflight = new Map<AbortController, { token: string; botId?: string }>()
  private readonly cooldowns = new KeyCooldownTracker()
  private readonly fetchUpstream: UpstreamFetchFn
  private readonly stallMs: number
  private readonly onUsage?: (record: ModelFabricUsageRecord) => void | Promise<void>

  constructor(
    private readonly store: ModelFabricProviderStore,
    options: {
      fetchUpstream?: UpstreamFetchFn
      stallMs?: number
      onUsage?: (record: ModelFabricUsageRecord) => void | Promise<void>
    } = {}
  ) {
    this.fetchUpstream = options.fetchUpstream ?? createGuardedUpstreamFetch()
    this.stallMs = options.stallMs ?? DEFAULT_STREAM_STALL_MS
    this.onUsage = options.onUsage
  }

  isListening(): boolean {
    return this.server !== null && this.port > 0
  }

  inUseCounts(): { activeGrants: number; byProvider: Record<string, number> } {
    const byProvider = Object.create(null) as Record<string, number>
    for (const grant of this.grants.values()) {
      byProvider[grant.providerId] = (byProvider[grant.providerId] ?? 0) + 1
    }
    return { activeGrants: this.grants.size, byProvider: { ...byProvider } }
  }

  clearProviderCooldowns(providerId: string): void {
    this.cooldowns.clearProvider(providerId)
  }

  /** Lazily binds `127.0.0.1:0` on first grant and returns an isolated ephemeral session token. */
  async grantSession(input: ModelFabricSessionGrantInput): Promise<ModelFabricSessionGrant> {
    this.closed = false
    const port = await this.listen()
    const token = `pmf_${randomBytes(24).toString('base64url')}`
    this.grants.set(token, { ...input, tokenBuf: Buffer.from(token, 'utf8') })
    return {
      ...input,
      token,
      baseUrl: `http://127.0.0.1:${port}`,
      revoke: () => this.revokeSession(token)
    }
  }

  private abortWhere(
    predicate: (meta: { token: string; botId?: string }) => boolean,
    reason: string
  ): void {
    for (const [controller, meta] of this.inflight) {
      if (predicate(meta)) {
        controller.abort(new Error(reason))
      }
    }
  }

  revokeSession(token: string): void {
    this.grants.delete(token)
    this.abortWhere((meta) => meta.token === token, 'Model Fabric session revoked.')
  }

  revokeBot(botId: string): void {
    for (const [token, grant] of this.grants) {
      if (grant.botId === botId) {
        this.grants.delete(token)
      }
    }
    this.abortWhere((meta) => meta.botId === botId, 'Bot revoked from Model Fabric.')
  }

  close(): void {
    this.closed = true
    this.abortWhere(() => true, 'Model Fabric gateway closed.')
    this.inflight.clear()
    this.grants.clear()
    this.server?.closeAllConnections()
    this.server?.close()
    this.server = null
    this.port = 0
    this.listening = null
  }

  private listen(): Promise<number> {
    this.listening ??= new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleRequest(req, res)
      })
      server.requestTimeout = 0
      server.headersTimeout = 10_000
      let bound = false
      server.on('error', (error) => {
        if (!bound) {
          this.listening = null
          reject(error)
        } else {
          console.warn('[model-fabric] loopback gateway server error:', error.message)
        }
      })
      server.listen(0, '127.0.0.1', () => {
        bound = true
        if (this.closed) {
          server.closeAllConnections()
          server.close()
          this.listening = null
          reject(new Error('Model Fabric gateway closed during startup.'))
          return
        }
        const addr = server.address()
        server.unref()
        this.server = server
        this.port = addr && typeof addr === 'object' ? addr.port : 0
        resolve(this.port)
      })
    })
    return this.listening
  }

  private authenticate(token: string | null): { token: string; grant: StoredGrant } | null {
    if (!token) {
      return null
    }
    const candidateBuf = Buffer.from(token, 'utf8')
    let matched: { token: string; grant: StoredGrant } | null = null
    for (const [key, grant] of this.grants) {
      if (
        candidateBuf.length === grant.tokenBuf.length &&
        timingSafeEqual(candidateBuf, grant.tokenBuf)
      ) {
        matched = { token: key, grant }
      }
    }
    return matched
  }

  private emitUsage(
    grant: StoredGrant,
    protocol: ModelFabricProtocol,
    usage: ModelFabricIrUsage | null
  ): void {
    if (!this.onUsage || !usage || !hasAnyIrUsage(usage)) {
      return
    }
    const { sessionId, botId, agent, providerId, modelId, tier, routingSource } = grant
    void Promise.resolve(
      this.onUsage({
        requestId: `fabric:${randomUUID()}`,
        sessionId,
        botId,
        agent,
        providerId,
        modelId,
        protocol,
        tier,
        routingSource: routingSource ?? 'model-fabric',
        usage
      })
    ).catch(() => undefined)
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawUrl = req.url ?? '/'
    const isAnthropicPath = rawUrl.startsWith('/v1/messages')
    // Lock 2: reject ANY request with an Origin header (blocks cross-site POSTs & `Origin: null`).
    if ('origin' in req.headers) {
      sendGatewayJsonError(res, 403, 'Browser Origin requests are forbidden.', isAnthropicPath)
      return
    }
    // Lock 3: reject missing, mismatched, or duplicate Host headers (blocks DNS rebinding & *.localhost).
    if (this.port <= 0 || !hasSingleExactHostHeader(req, `127.0.0.1:${this.port}`)) {
      sendGatewayJsonError(res, 403, 'Invalid Host header for loopback gateway.', isAnthropicPath)
      return
    }
    let parsedUrl: URL
    try {
      parsedUrl = new URL(rawUrl, `http://127.0.0.1:${this.port}`)
    } catch {
      sendGatewayJsonError(res, 400, 'Malformed request URL.', isAnthropicPath)
      return
    }
    // Lock 4: constant-time ephemeral session token authentication.
    const auth = this.authenticate(extractGatewayCallerToken(req, parsedUrl))
    if (!auth) {
      sendGatewayJsonError(res, 401, 'Missing or invalid session token.', isAnthropicPath)
      return
    }
    const { token, grant } = auth
    const method = (req.method ?? 'GET').toUpperCase()
    if (method === 'GET' && parsedUrl.pathname === '/v1/models') {
      sendGatewayJsonOk(res, {
        object: 'list',
        data: [{ id: grant.modelId, object: 'model', owned_by: grant.providerId }]
      })
      return
    }

    // Register abort tracking immediately before async store reads so revocation closes TOCTOU gaps.
    const controller = new AbortController()
    this.inflight.set(controller, { token, botId: grant.botId })
    res.once('close', () => {
      if (!res.writableEnded) {
        controller.abort(new Error('Client disconnected.'))
      }
    })
    try {
      const isRevoked = () => this.closed || controller.signal.aborted || !this.grants.has(token)
      const provider = await this.store.getProvider(grant.providerId)
      if (isRevoked()) {
        return sendGatewayJsonError(res, 401, 'Session token revoked.', isAnthropicPath)
      }
      if (!provider || !provider.enabled) {
        return sendGatewayJsonError(
          res,
          503,
          `Provider "${grant.providerId}" is disabled.`,
          isAnthropicPath
        )
      }
      const keys = await this.store.resolveActiveKeySecrets(provider.id)
      if (isRevoked()) {
        return sendGatewayJsonError(res, 401, 'Session token revoked.', isAnthropicPath)
      }
      if (provider.authHeaderMode !== 'none' && keys.length === 0) {
        return sendGatewayJsonError(
          res,
          503,
          `Provider "${provider.label}" has no active API keys.`,
          isAnthropicPath
        )
      }

      await proxyAuthenticatedGatewayRequest({
        req,
        res,
        method,
        parsedUrl,
        isAnthropicPath,
        provider,
        keys,
        targetModel: grant.modelId,
        signal: controller.signal,
        stallMs: this.stallMs,
        cooldowns: this.cooldowns,
        fetchUpstream: this.fetchUpstream,
        store: this.store,
        onUsage: (usage) => this.emitUsage(grant, provider.protocol, usage)
      })
    } catch (error) {
      if (error instanceof GatewayBodyTooLargeError) {
        sendGatewayJsonError(res, 413, error.message, isAnthropicPath, true)
      } else if (!res.headersSent) {
        sendGatewayJsonError(
          res,
          502,
          error instanceof Error ? error.message : 'Model Fabric gateway error.',
          isAnthropicPath
        )
      } else if (!res.writableEnded) {
        res.destroy()
      }
    } finally {
      this.inflight.delete(controller)
    }
  }
}
