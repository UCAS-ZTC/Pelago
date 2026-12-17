// Runtime service orchestrating Pelago A2A Server, OS-keyring token vault, and Outbound Peer Registry (zero-idle).
import type {
  PelagoA2aPeerConfig,
  PelagoA2aStatusSnapshot,
  PelagoA2aTask
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineDefinition } from '../../shared/ztc-bots/pelago-pipeline-contract'
import { isReferencedByRootPipelines } from '../bots/pelago-pipelines/pelago-pipeline-security-scope'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { buildPelagoAgentCard, resolvePelagoA2aAppVersion } from './pelago-a2a-card-projector'
import {
  createPelagoA2aConfigStore,
  defaultPelagoA2aConfigPath,
  type PelagoA2aConfigStore
} from './pelago-a2a-config-store'
import { detectActiveLanIpv4 } from './pelago-a2a-network'
import {
  probePelagoA2aPeer,
  removePelagoA2aPeer,
  sendToPelagoA2aPeer,
  upsertPelagoA2aPeer,
  type PelagoA2aPeerOpsDeps
} from './pelago-a2a-peer-ops'
import {
  resolvePelagoA2aRateLimitStore,
  type PelagoA2aRateLimitStore
} from './pelago-a2a-rate-limit-store'
import {
  applyPelagoA2aServerConfigUpdates,
  buildPelagoA2aServerDeps,
  type PelagoA2aServerConfigUpdates
} from './pelago-a2a-runtime-helpers'
import { PelagoA2aHttpServer } from './pelago-a2a-server'
import { createPelagoA2aClientToken, revokePelagoA2aClientToken } from './pelago-a2a-token-ops'
import { getHostPelagoA2aSecretVault, type PelagoA2aSecretVault } from './pelago-a2a-vault'

const LAST_USED_THROTTLE_MS = 60_000

export class PelagoA2aRuntimeService {
  private readonly configStore: PelagoA2aConfigStore
  private readonly vault: PelagoA2aSecretVault
  private readonly httpServer: PelagoA2aHttpServer
  private readonly progressListeners = new Set<() => void>()
  private readonly lastUsedPersistedAt = new Map<string, number>()
  private readonly pendingLastUsed = new Set<string>()
  private serverSyncChain: Promise<void> = Promise.resolve()
  private disposed = false

  constructor(
    private readonly deps: {
      runtime: () => OrcaRuntimeService
      notifyChanged: () => void
      appVersion?: string
      configStore?: PelagoA2aConfigStore
      rateLimitStore?: PelagoA2aRateLimitStore
      vault?: PelagoA2aSecretVault
    }
  ) {
    this.configStore = deps.configStore ?? createPelagoA2aConfigStore()
    this.vault = deps.vault ?? getHostPelagoA2aSecretVault()
    const rateLimitStore = resolvePelagoA2aRateLimitStore({
      explicit: deps.rateLimitStore,
      configStoreFilePath: this.configStore.filePath,
      hasCustomConfigStore: Boolean(deps.configStore),
      defaultConfigPath: defaultPelagoA2aConfigPath
    })
    this.httpServer = new PelagoA2aHttpServer(
      buildPelagoA2aServerDeps({
        runtime: deps.runtime,
        configStore: this.configStore,
        vault: this.vault,
        rateLimitStore,
        appVersion: deps.appVersion,
        onTokenUsed: (tokenId) => {
          void this.touchTokenLastUsed(tokenId).catch(() => undefined)
        },
        onRunProgressSubscribe: (listener) => {
          this.progressListeners.add(listener)
          return () => this.progressListeners.delete(listener)
        }
      })
    )
  }

  private peerDeps(): PelagoA2aPeerOpsDeps {
    return { configStore: this.configStore, vault: this.vault, notifyChanged: this.deps.notifyChanged }
  }

  private enqueueServerSync(task: () => Promise<void>): Promise<void> {
    const run = this.serverSyncChain.then(task, task)
    this.serverSyncChain = run.then(() => undefined, () => undefined)
    return run
  }

  notifyPipelineProgress(): void {
    for (const listener of this.progressListeners) {
      listener()
    }
  }

  async isPipelineExposed(
    allDefinitions: readonly PelagoPipelineDefinition[],
    pipelineId: string
  ): Promise<boolean> {
    const existing = await this.configStore.readIfExists().catch(() => null)
    const exposed = existing?.server.exposedPipelineIds ?? []
    return exposed.length > 0 && isReferencedByRootPipelines(allDefinitions, exposed, pipelineId)
  }

  async startIfEnabled(): Promise<void> {
    await this.enqueueServerSync(async () => {
      if (this.disposed) {
        return
      }
      const existing = await this.configStore.readIfExists().catch(() => null)
      if (!existing?.server.enabled || this.disposed) {
        return
      }
      await this.httpServer.applyConfig(existing.server).catch((err) => {
        console.warn('[pelago-a2a] failed to start A2A server on boot:', err)
      })
    })
  }

  private async touchTokenLastUsed(tokenId: string): Promise<void> {
    const now = Date.now()
    if (
      this.disposed ||
      this.pendingLastUsed.has(tokenId) ||
      now - (this.lastUsedPersistedAt.get(tokenId) ?? 0) < LAST_USED_THROTTLE_MS
    ) {
      return
    }
    this.pendingLastUsed.add(tokenId)
    try {
      await this.configStore.mutate((cfg) => ({
        ...cfg,
        server: {
          ...cfg.server,
          tokens: cfg.server.tokens.map((t) => (t.tokenId === tokenId ? { ...t, lastUsedAt: now } : t))
        }
      }))
      this.lastUsedPersistedAt.set(tokenId, now)
    } finally {
      this.pendingLastUsed.delete(tokenId)
    }
  }

  async getSnapshot(): Promise<PelagoA2aStatusSnapshot> {
    const [cfg, defs, protection] = await Promise.all([
      this.configStore.read(),
      this.deps.runtime().pelagoPipelines.listDefinitions(false),
      this.vault.protection().catch(() => null)
    ])
    const status = this.httpServer.getStatus()
    const fallbackHost =
      cfg.server.bindHost === '0.0.0.0' ? (detectActiveLanIpv4() ?? '127.0.0.1') : cfg.server.bindHost
    const base =
      cfg.server.publicBaseUrl?.trim().replace(/\/+$/, '') ||
      (status.endpointUrl
        ? status.endpointUrl.replace(/\/a2a$/, '')
        : `http://${fallbackHost}:${cfg.server.port}`)
    const agentCard = buildPelagoAgentCard({
      config: cfg.server,
      allDefinitions: defs,
      endpointUrl: `${base}/a2a`,
      appVersion: resolvePelagoA2aAppVersion(this.deps.appVersion)
    })
    return {
      server: { ...cfg.server, ...status },
      agentCard,
      peers: cfg.peers,
      vaultProtection: protection ?? null
    }
  }

  async configureServer(updates: PelagoA2aServerConfigUpdates): Promise<PelagoA2aStatusSnapshot> {
    await this.enqueueServerSync(async () => {
      if (this.disposed) {
        return
      }
      const prevServer = (await this.configStore.read()).server
      const nextCfg = await this.configStore.mutate((cfg) => ({
        ...cfg,
        server: applyPelagoA2aServerConfigUpdates(cfg.server, updates)
      }))
      try {
        await this.httpServer.applyConfig(nextCfg.server)
      } catch (err) {
        await this.configStore
          .mutate((cfg) => ({
            ...cfg,
            server: { ...prevServer, tokens: cfg.server.tokens }
          }))
          .catch(() => undefined)
        if (prevServer.enabled && !this.httpServer.getStatus().listening) {
          await this.httpServer.applyConfig(prevServer).catch(() => undefined)
        }
        throw err
      } finally {
        this.deps.notifyChanged()
      }
    })
    return this.getSnapshot()
  }

  createClientToken(input: Parameters<typeof createPelagoA2aClientToken>[1]) {
    return createPelagoA2aClientToken(
      {
        configStore: this.configStore,
        vault: this.vault,
        onCreated: (tokenId) => {
          this.httpServer.invalidateTokenCache(tokenId)
          this.deps.notifyChanged()
        }
      },
      input
    )
  }

  revokeClientToken(tokenId: string): Promise<{ removed: boolean }> {
    return revokePelagoA2aClientToken(
      {
        configStore: this.configStore,
        vault: this.vault,
        onRevoked: (id, removed) => {
          this.lastUsedPersistedAt.delete(id)
          this.httpServer.revokeTokenStreams(id)
          if (removed) {
            this.deps.notifyChanged()
          }
        }
      },
      tokenId
    )
  }

  upsertPeer(input: Parameters<typeof upsertPelagoA2aPeer>[1]): Promise<PelagoA2aPeerConfig> {
    return upsertPelagoA2aPeer(this.peerDeps(), input)
  }

  probePeer(peerId: string, signal?: AbortSignal): Promise<PelagoA2aPeerConfig> {
    return probePelagoA2aPeer(this.peerDeps(), peerId, signal)
  }

  removePeer(peerId: string): Promise<{ removed: boolean }> {
    return removePelagoA2aPeer(this.peerDeps(), peerId)
  }

  sendToPeer(
    input: Parameters<typeof sendToPelagoA2aPeer>[1]
  ): Promise<{ peer: PelagoA2aPeerConfig; task: PelagoA2aTask }> {
    return sendToPelagoA2aPeer(this.peerDeps(), input)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.progressListeners.clear()
    this.lastUsedPersistedAt.clear()
    await this.enqueueServerSync(() => this.httpServer.stop())
  }
}

export function createRuntimePelagoA2a(
  runtime: OrcaRuntimeService,
  notifyChanged: () => void
): PelagoA2aRuntimeService {
  return new PelagoA2aRuntimeService({ runtime: () => runtime, notifyChanged })
}
