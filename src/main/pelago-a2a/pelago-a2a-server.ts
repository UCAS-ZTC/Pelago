// Pure node:http local A2A Server (default OFF): atomic port-swap lifecycle, LAN discovery, JSON-RPC & SSE.
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { PelagoA2aServerConfig, PelagoA2aTask } from '../../shared/pelago-a2a/pelago-a2a-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun,
  PelagoPipelineTrajectoryEvent
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { buildPelagoAgentCard, projectPipelineRunToA2aTask } from './pelago-a2a-card-projector'
import {
  bindA2aHttpServer,
  closeA2aHttpServer,
  detectActiveLanIpv4,
  parseSafeHttpHostHeader,
  writeA2aHttpError
} from './pelago-a2a-network'
import {
  createPelagoA2aRateLimitPersistence,
  type PelagoA2aRateLimitPersistence,
  type PelagoA2aRateLimitStore
} from './pelago-a2a-rate-limit-store'
import {
  PelagoA2aHttpError,
  PelagoA2aIpRateLimiter,
  PelagoA2aTokenDigestCache,
  PelagoA2aTokenRateLimiter,
  authenticateA2aBearerToken,
  extractBearerToken
} from './pelago-a2a-server-auth'
import type { ActiveA2aSseStream } from './pelago-a2a-server-handlers'
import { createA2aStreamSlotReserver, dispatchA2aJsonRpc } from './pelago-a2a-server-rpc'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff'
}

export type PelagoA2aServerDeps = {
  getConfig: () => Promise<PelagoA2aServerConfig>
  listDefinitions: () => Promise<PelagoPipelineDefinition[]>
  startExternalPipelineRun: (input: {
    pipelineId: string
    input: Record<string, unknown>
    callerTokenId: string
    messageId?: string
    maxCostUsd: number
    correlationId?: string
  }) => Promise<PelagoPipelineRun>
  waitForRun: (runId: string) => Promise<PelagoPipelineRun | null>
  getRun: (runId: string) => Promise<PelagoPipelineRun | null>
  cancelRun: (runId: string, reason: string) => Promise<PelagoPipelineRun | null>
  getArtifacts: (artifactIds: readonly string[]) => Promise<PelagoVerifiedArtifact[]>
  listTrajectory?: (runId: string) => Promise<PelagoPipelineTrajectoryEvent[]>
  collectSecrets: () => Promise<string[]>
  rateLimitStore?: PelagoA2aRateLimitStore
  onTokenUsed?: (tokenId: string) => void
  onRunProgressSubscribe?: (listener: () => void) => () => void
  vault: PelagoA2aSecretVault
  appVersion: string
}

export class PelagoA2aHttpServer {
  private server: Server | null = null
  private listeningPort: number | null = null
  private listeningHost: '127.0.0.1' | '0.0.0.0' | null = null
  private lastError: string | null = null
  private lifecycleChain: Promise<void> = Promise.resolve()
  private lifecycleEpoch = 0
  private readonly rateLimitPersist: PelagoA2aRateLimitPersistence
  private readonly rateLimiter: PelagoA2aTokenRateLimiter
  private readonly readRateLimiter = new PelagoA2aTokenRateLimiter()
  private readonly ipLimiter = new PelagoA2aIpRateLimiter()
  private readonly digestCache = new PelagoA2aTokenDigestCache()
  private readonly activeStreams = new Map<ServerResponse, ActiveA2aSseStream>()
  private readonly reserveStreamSlot = createA2aStreamSlotReserver(this.activeStreams)

  constructor(private readonly deps: PelagoA2aServerDeps) {
    this.rateLimitPersist = createPelagoA2aRateLimitPersistence(deps.rateLimitStore)
    this.rateLimiter = new PelagoA2aTokenRateLimiter((snap) =>
      this.rateLimitPersist.enqueueSave(snap)
    )
  }

  private advertisedHost(): string {
    if (this.listeningHost === '0.0.0.0') {
      return detectActiveLanIpv4() ?? '127.0.0.1'
    }
    return this.listeningHost ?? '127.0.0.1'
  }

  getStatus() {
    const listening = this.server !== null && this.listeningPort !== null
    const base = listening ? `http://${this.advertisedHost()}:${this.listeningPort}` : null
    return {
      listening,
      listeningPort: this.listeningPort,
      cardUrl: base ? `${base}/.well-known/agent-card.json` : null,
      endpointUrl: base ? `${base}/a2a` : null,
      activeStreams: this.activeStreams.size,
      lastError: this.lastError
    }
  }

  invalidateTokenCache(tokenId?: string): void {
    this.digestCache.invalidate(tokenId)
  }

  revokeTokenStreams(tokenId: string): void {
    this.digestCache.invalidate(tokenId)
    this.rateLimiter.prune(tokenId)
    this.readRateLimiter.prune(tokenId)
    for (const entry of Array.from(this.activeStreams.values())) {
      if (entry.tokenId === tokenId) {
        entry.close()
      }
    }
  }

  private runLifecycle<T>(task: () => Promise<T>): Promise<T> {
    const run = this.lifecycleChain.then(task, task)
    this.lifecycleChain = run.then(() => undefined, () => undefined)
    return run
  }

  private bindCandidate(bindHost: '127.0.0.1' | '0.0.0.0', port: number, myEpoch: number) {
    return bindA2aHttpServer({
      bindHost,
      port,
      isStale: () => myEpoch !== this.lifecycleEpoch,
      onRequest: (req, res) => this.handleHttp(req, res),
      onRuntimeError: (msg) => {
        this.lastError = msg
      }
    })
  }

  applyConfig(config: PelagoA2aServerConfig): Promise<void> {
    const myEpoch = ++this.lifecycleEpoch
    return this.runLifecycle(async () => {
      if (myEpoch !== this.lifecycleEpoch) {
        return
      }
      if (!config.enabled) {
        await this.stopInternal()
        this.lastError = null
        return
      }
      if (
        this.server &&
        this.listeningHost === config.bindHost &&
        (config.port === 0 || this.listeningPort === config.port)
      ) {
        return
      }
      await this.rateLimitPersist.hydrate(this.rateLimiter)
      if (myEpoch !== this.lifecycleEpoch) {
        return
      }
      const prevServer = this.server
      const prevHost = this.listeningHost
      const prevPort = this.listeningPort
      const samePortHostSwitch =
        prevServer !== null &&
        prevPort !== null &&
        config.port !== 0 &&
        prevPort === config.port &&
        prevHost !== config.bindHost

      if (samePortHostSwitch && prevHost) {
        await this.stopInternal()
        try {
          const next = await this.bindCandidate(config.bindHost, config.port, myEpoch)
          if (next) {
            this.activateBound(next.server, config.bindHost, next.port)
          }
        } catch (err) {
          const restored = await this.bindCandidate(prevHost, prevPort, myEpoch).catch(() => null)
          if (restored) {
            this.activateBound(restored.server, prevHost, restored.port)
          }
          throw err
        }
        return
      }
      // Bind new port FIRST so EADDRINUSE keeps the existing server live without interruption.
      const next = await this.bindCandidate(config.bindHost, config.port, myEpoch)
      if (!next) {
        return
      }
      this.activateBound(next.server, config.bindHost, next.port)
      if (prevServer) {
        for (const entry of Array.from(this.activeStreams.values())) {
          entry.close()
        }
        this.activeStreams.clear()
        await closeA2aHttpServer(prevServer)
      }
    })
  }

  private activateBound(server: Server, host: '127.0.0.1' | '0.0.0.0', port: number): void {
    this.server = server
    this.listeningHost = host
    this.listeningPort = port
    this.lastError = null
  }

  stop(): Promise<void> {
    this.lifecycleEpoch += 1
    return this.runLifecycle(() => this.stopInternal())
  }

  private async stopInternal(): Promise<void> {
    for (const entry of Array.from(this.activeStreams.values())) {
      entry.close()
    }
    this.activeStreams.clear()
    await this.rateLimitPersist.flush()
    this.ipLimiter.clear()
    this.readRateLimiter.prune()
    this.digestCache.invalidate()
    const running = this.server
    this.server = null
    this.listeningPort = null
    this.listeningHost = null
    if (running) {
      await closeA2aHttpServer(running)
    }
  }

  private resolvePublicBase(config: PelagoA2aServerConfig, reqHostHeader?: string): string {
    if (config.publicBaseUrl?.trim()) {
      return config.publicBaseUrl.trim().replace(/\/+$/, '')
    }
    if (this.listeningHost === '0.0.0.0') {
      const safeReqHost = parseSafeHttpHostHeader(reqHostHeader)
      if (safeReqHost) {
        return `http://${safeReqHost}`
      }
    }
    return `http://${this.advertisedHost()}:${this.listeningPort ?? config.port}`
  }

  private async toTask(run: PelagoPipelineRun): Promise<PelagoA2aTask> {
    const [artifacts, secrets, trajectory] = await Promise.all([
      run.artifactIds.length > 0 ? this.deps.getArtifacts(run.artifactIds).catch(() => []) : [],
      this.deps.collectSecrets().catch(() => []),
      this.deps.listTrajectory ? this.deps.listTrajectory(run.runId).catch(() => []) : []
    ])
    return projectPipelineRunToA2aTask({ run, artifacts, secrets, trajectory })
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      let url: URL
      try {
        url = new URL(req.url ?? '/', 'http://127.0.0.1')
      } catch {
        throw new PelagoA2aHttpError(400, -32600, 'Malformed request URL.')
      }
      if (!this.ipLimiter.admit(req.socket?.remoteAddress ?? 'unknown')) {
        throw new PelagoA2aHttpError(429, -32029, 'Too many requests from this address.')
      }
      const config = await this.deps.getConfig()
      if (
        req.method === 'GET' &&
        (url.pathname === '/.well-known/agent-card.json' || url.pathname === '/.well-known/agent.json')
      ) {
        const hasAuthHeader =
          typeof req.headers.authorization === 'string' && req.headers.authorization.trim().length > 0
        const token = await authenticateA2aBearerToken(
          extractBearerToken(req),
          config.tokens,
          this.deps.vault,
          this.digestCache
        )
        if ((!config.publicCard && !token) || (hasAuthHeader && !token)) {
          res.writeHead(401, JSON_HEADERS)
          res.end(JSON.stringify({ error: 'Bearer authentication required for Agent Card.' }))
          return
        }
        const defs = await this.deps.listDefinitions()
        const card = buildPelagoAgentCard({
          config,
          allDefinitions: defs,
          endpointUrl: `${this.resolvePublicBase(config, req.headers.host)}/a2a`,
          appVersion: this.deps.appVersion,
          allowedSkillIds: token ? token.allowedSkillIds : null
        })
        res.writeHead(200, JSON_HEADERS)
        res.end(JSON.stringify(card))
        return
      }
      if (req.method === 'POST' && (url.pathname === '/a2a' || url.pathname === '/')) {
        await dispatchA2aJsonRpc(req, res, {
          deps: this.deps,
          config,
          jsonHeaders: JSON_HEADERS,
          rateLimiter: this.rateLimiter,
          readRateLimiter: this.readRateLimiter,
          digestCache: this.digestCache,
          activeStreams: this.activeStreams,
          reserveStreamSlot: this.reserveStreamSlot,
          toTask: (r) => this.toTask(r)
        })
        return
      }
      res.writeHead(404, JSON_HEADERS)
      res.end(JSON.stringify({ error: 'Not found' }))
    } catch (error) {
      writeA2aHttpError(req, res, error, JSON_HEADERS)
    }
  }
}
