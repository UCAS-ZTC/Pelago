// Pure node:http local A2A Server (default OFF): lifecycle queue, Agent Card discovery, and JSON-RPC/SSE entry.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type {
  PelagoA2aServerConfig,
  PelagoA2aTask
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun,
  PelagoPipelineTrajectoryEvent
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { buildPelagoAgentCard, projectPipelineRunToA2aTask } from './pelago-a2a-card-projector'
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
  extractBearerToken,
  formatA2aJsonRpcError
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
  private listeningHost: string | null = null
  private lastError: string | null = null
  private lifecycleChain: Promise<void> = Promise.resolve()
  private lifecycleEpoch = 0
  private readonly rateLimitPersist: PelagoA2aRateLimitPersistence
  private readonly rateLimiter: PelagoA2aTokenRateLimiter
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

  getStatus() {
    const listening = this.server !== null && this.listeningPort !== null
    const base = listening
      ? `http://${this.listeningHost === '0.0.0.0' ? '127.0.0.1' : (this.listeningHost ?? '127.0.0.1')}:${this.listeningPort}`
      : null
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
    for (const entry of Array.from(this.activeStreams.values())) {
      if (entry.tokenId === tokenId) {
        entry.close()
      }
    }
  }

  private runLifecycle<T>(task: () => Promise<T>): Promise<T> {
    const run = this.lifecycleChain.then(task, task)
    this.lifecycleChain = run.then(
      () => undefined,
      () => undefined
    )
    return run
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
      await this.stopInternal()
      if (myEpoch !== this.lifecycleEpoch) {
        return
      }
      await this.rateLimitPersist.hydrate(this.rateLimiter)
      await this.startInternal(config.bindHost, config.port, myEpoch)
    })
  }

  stop(): Promise<void> {
    this.lifecycleEpoch += 1
    return this.runLifecycle(() => this.stopInternal())
  }

  private startInternal(
    bindHost: '127.0.0.1' | '0.0.0.0',
    port: number,
    myEpoch: number
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleHttp(req, res).catch(() => {
          if (!res.destroyed && !res.writableEnded) {
            res.destroy()
          }
        })
      })
      server.headersTimeout = 10_000
      server.requestTimeout = 30_000
      server.keepAliveTimeout = 5_000
      server.maxConnections = 64

      const onBootError = (err: Error) => {
        this.lastError = err.message
        reject(err)
      }
      server.once('error', onBootError)
      server.listen(port, bindHost, () => {
        server.off('error', onBootError)
        if (myEpoch !== this.lifecycleEpoch) {
          server.closeAllConnections?.()
          server.close(() => resolve())
          return
        }
        server.on('error', (err) => {
          this.lastError = err.message
        })
        const addr = server.address()
        this.server = server
        this.listeningHost = bindHost
        this.listeningPort = typeof addr === 'object' && addr ? addr.port : port
        this.lastError = null
        resolve()
      })
    })
  }

  private async stopInternal(): Promise<void> {
    for (const entry of Array.from(this.activeStreams.values())) {
      entry.close()
    }
    this.activeStreams.clear()
    await this.rateLimitPersist.flush()
    this.ipLimiter.clear()
    this.digestCache.invalidate()
    const running = this.server
    this.server = null
    this.listeningPort = null
    this.listeningHost = null
    if (!running) {
      return
    }
    running.closeAllConnections?.()
    await new Promise<void>((resolve) => running.close(() => resolve()))
  }

  private resolvePublicBase(config: PelagoA2aServerConfig): string {
    if (config.publicBaseUrl?.trim()) {
      return config.publicBaseUrl.trim().replace(/\/+$/, '')
    }
    const host =
      this.listeningHost === '0.0.0.0' ? '127.0.0.1' : (this.listeningHost ?? '127.0.0.1')
    return `http://${host}:${this.listeningPort ?? config.port}`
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
        (url.pathname === '/.well-known/agent-card.json' ||
          url.pathname === '/.well-known/agent.json')
      ) {
        const provided = extractBearerToken(req)
        const hasAuthHeader =
          typeof req.headers.authorization === 'string' &&
          req.headers.authorization.trim().length > 0
        const token = await authenticateA2aBearerToken(
          provided,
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
          endpointUrl: `${this.resolvePublicBase(config)}/a2a`,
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
      if (res.destroyed || res.writableEnded) {
        return
      }
      if (res.headersSent) {
        res.end()
        return
      }
      const isHttpErr = error instanceof PelagoA2aHttpError
      const status = isHttpErr ? error.status : 500
      const rpcCode = isHttpErr ? error.rpcCode : -32603
      const rpcId = isHttpErr ? (error.options?.rpcId ?? null) : null
      const msg = isHttpErr ? error.message : 'Internal A2A server error.'
      const headers =
        isHttpErr && error.options?.closeConnection
          ? { ...JSON_HEADERS, Connection: 'close' }
          : JSON_HEADERS
      res.writeHead(status, headers)
      res.end(formatA2aJsonRpcError(rpcId, rpcCode, msg), () => {
        if (isHttpErr && error.options?.closeConnection) {
          req.socket?.destroy()
        }
      })
    }
  }
}
