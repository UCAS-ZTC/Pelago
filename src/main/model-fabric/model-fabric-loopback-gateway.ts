// Lazy `127.0.0.1:0` Model Fabric loopback gateway enforcing 4 security locks & session grants.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import {
  CacheAffinityCoordinator,
  type CacheAffinityPersistenceStore
} from './model-fabric-cache-affinity'
import {
  rejectGatewayUpgradeWithLocks,
  resolveGatewayErrorStyle,
  sendGatewayCaughtError,
  sendGatewayJsonError,
  tryBuildSyntheticModelListResponse,
  validateGatewayHttpLocks
} from './model-fabric-gateway-errors'
import {
  normalizeGatewayPathname,
  sendGatewayJsonOk,
  type ModelFabricSessionGrant,
  type ModelFabricSessionGrantInput,
  type ModelFabricUsageRecord
} from './model-fabric-gateway-http'
import {
  proxyAuthenticatedGatewayRequest,
  type ProxyUsageReport
} from './model-fabric-gateway-proxy-handler'
import {
  resolveGatewayGrantPlan,
  singleProtocolOrNull
} from './model-fabric-gateway-target-resolution'
import { hasAnyIrUsage } from './model-fabric-ir-types'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import { KeyHealthTracker } from './model-fabric-key-health'
import { createGuardedUpstreamFetch, type UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'
import { DEFAULT_STREAM_STALL_MS } from './model-fabric-sse-usage'
import { SessionThoughtSignatureStore } from './model-fabric-stream-ir-types'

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
  private listenEpoch = 0
  private closed = false
  private readonly grants = new Map<string, StoredGrant>()
  private readonly inflight = new Map<AbortController, { token: string; botId?: string }>()
  private readonly cooldowns = new KeyCooldownTracker()
  private readonly health = new KeyHealthTracker()
  private readonly affinity: CacheAffinityCoordinator
  private readonly thoughtSignatures = new SessionThoughtSignatureStore()
  private readonly fetchUpstream: UpstreamFetchFn
  private readonly stallMs: number
  private readonly onUsage?: (record: ModelFabricUsageRecord) => void | Promise<void>

  constructor(
    private readonly store: ModelFabricProviderStore,
    options: {
      fetchUpstream?: UpstreamFetchFn
      stallMs?: number
      affinityStore?: CacheAffinityPersistenceStore | null
      onUsage?: (record: ModelFabricUsageRecord) => void | Promise<void>
    } = {}
  ) {
    this.fetchUpstream = options.fetchUpstream ?? createGuardedUpstreamFetch()
    this.stallMs = options.stallMs ?? DEFAULT_STREAM_STALL_MS
    this.affinity = new CacheAffinityCoordinator(options.affinityStore ?? null)
    this.onUsage = options.onUsage
  }

  isListening(): boolean {
    return this.server !== null && this.port > 0
  }

  inUseCounts(): { activeGrants: number; byProvider: Record<string, number> } {
    const counts = new Map<string, number>()
    for (const grant of this.grants.values()) {
      counts.set(grant.providerId, (counts.get(grant.providerId) ?? 0) + 1)
    }
    return { activeGrants: this.grants.size, byProvider: Object.fromEntries(counts) }
  }

  clearProviderCooldowns(providerId: string): void {
    this.cooldowns.clearProvider(providerId)
    this.health.clearProvider(providerId)
  }

  invalidateProviderAffinity(providerId: string): void {
    this.affinity.invalidateProvider(providerId)
  }

  invalidateKeyAffinity(providerId: string, keyId: string): void {
    this.affinity.invalidateKey(providerId, keyId)
  }

  invalidateRouteGroupAffinity(groupId: string): void {
    this.affinity.invalidateScopeId(`group:${groupId}`)
  }

  flushAffinity(): void {
    this.affinity.flush()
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
    this.thoughtSignatures.deleteSession(token)
    this.abortWhere((meta) => meta.token === token, 'Model Fabric session revoked.')
  }

  revokeBot(botId: string): void {
    for (const [token, grant] of this.grants) {
      if (grant.botId === botId) {
        this.grants.delete(token)
        this.thoughtSignatures.deleteSession(token)
      }
    }
    this.abortWhere((meta) => meta.botId === botId, 'Bot revoked from Model Fabric.')
  }

  close(): void {
    this.closed = true
    this.listenEpoch += 1
    this.affinity.flush()
    this.abortWhere(() => true, 'Model Fabric gateway closed.')
    this.inflight.clear()
    this.grants.clear()
    this.thoughtSignatures.clear()
    this.server?.closeAllConnections()
    this.server?.close()
    this.server = null
    this.port = 0
    this.listening = null
  }

  private clearPendingListen(epoch: number): void {
    if (this.listenEpoch === epoch) {
      this.listening = null
    }
  }

  private listen(): Promise<number> {
    if (this.listening) {
      return this.listening
    }
    const epoch = ++this.listenEpoch
    this.listening = new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => void this.handleRequest(req, res))
      server.on('upgrade', (req, socket) => {
        socket.on('error', () => socket.destroy())
        rejectGatewayUpgradeWithLocks(req, socket, this.port, (t) => this.authenticate(t) !== null)
      })
      server.requestTimeout = 0
      server.headersTimeout = 10_000
      let bound = false
      server.on('error', (error) => {
        if (!bound) {
          this.clearPendingListen(epoch)
          reject(error)
        } else {
          console.warn('[model-fabric] loopback gateway server error:', error.message)
        }
      })
      server.listen(0, '127.0.0.1', () => {
        bound = true
        if (this.closed || this.listenEpoch !== epoch) {
          server.closeAllConnections()
          server.close()
          this.clearPendingListen(epoch)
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

  private emitUsage(grant: StoredGrant, report: ProxyUsageReport): void {
    if (!this.onUsage || !report.usage || !hasAnyIrUsage(report.usage)) {
      return
    }
    const rec: ModelFabricUsageRecord = {
      requestId: `fabric:${randomUUID()}`,
      sessionId: grant.sessionId,
      botId: grant.botId,
      agent: grant.agent,
      providerId: report.providerId,
      modelId: report.modelId,
      protocol: report.protocol,
      tier: grant.tier,
      routingSource: grant.routingSource ?? 'model-fabric',
      usage: report.usage,
      ...(report.cacheSignal ? { cacheSignal: report.cacheSignal } : {})
    }
    void Promise.resolve(this.onUsage(rec)).catch(() => undefined)
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const errStyle = resolveGatewayErrorStyle(req.url ?? '/')
    const locked = validateGatewayHttpLocks(req, res, this.port, errStyle, (t) =>
      this.authenticate(t)
    )
    if (!locked) {
      return
    }
    const { parsedUrl, auth } = locked
    const { token, grant } = auth
    const method = (req.method ?? 'GET').toUpperCase()
    const cleanPath = normalizeGatewayPathname(parsedUrl.pathname)
    if (method === 'GET' && cleanPath === '/v1/models') {
      return sendGatewayJsonOk(res, tryBuildSyntheticModelListResponse(method, cleanPath, grant))
    }

    const controller = new AbortController()
    this.inflight.set(controller, { token, botId: grant.botId })
    res.once('close', () => {
      if (!res.writableEnded) {
        controller.abort(new Error('Client disconnected.'))
      }
    })
    let activeSecrets: string[] = []
    try {
      const plan = await resolveGatewayGrantPlan(this.store, grant)
      if (this.closed || controller.signal.aborted || !this.grants.has(token)) {
        return sendGatewayJsonError(res, 401, 'Session token revoked.', errStyle)
      }
      if (plan.kind === 'error') {
        return sendGatewayJsonError(res, plan.status, plan.message, errStyle)
      }
      activeSecrets = plan.allSecrets
      if (singleProtocolOrNull(plan) !== 'gemini') {
        const synthetic = tryBuildSyntheticModelListResponse(method, parsedUrl.pathname, grant)
        if (synthetic !== null) {
          return sendGatewayJsonOk(res, synthetic)
        }
      }
      await proxyAuthenticatedGatewayRequest({
        req,
        res,
        method,
        parsedUrl,
        sessionId: grant.sessionId,
        plan,
        signal: controller.signal,
        stallMs: this.stallMs,
        cooldowns: this.cooldowns,
        health: this.health,
        affinity: this.affinity,
        fetchUpstream: this.fetchUpstream,
        store: this.store,
        resolveThoughtSignature: (callId) => this.thoughtSignatures.get(token, callId),
        saveThoughtSignature: (callId, sig) => {
          if (!this.closed && this.grants.has(token)) {
            this.thoughtSignatures.set(token, callId, sig)
          }
        },
        onUsage: (report) => this.emitUsage(grant, report)
      })
    } catch (error) {
      if ((this.closed || !this.grants.has(token)) && !res.headersSent) {
        sendGatewayJsonError(res, 401, 'Session token revoked.', errStyle)
      } else {
        sendGatewayCaughtError(res, error, errStyle, activeSecrets)
      }
    } finally {
      this.inflight.delete(controller)
    }
  }
}
