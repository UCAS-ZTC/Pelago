// Electron-free read-only runtime collectors & Model Routing Center online executor for Pelago Support.
import { statfs } from 'node:fs/promises'
import { botsRootFolder } from '../bots/bot-home'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { isLikelyOllamaEndpoint } from '../model-fabric/model-fabric-ollama-probe'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import {
  getControlledBrowserSessionStatus,
  listDiscoveredControlledBrowserProfileIds
} from '../pelago-direct/pelago-direct-browser-port'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-vault-secrets'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { discoverPelagoSqliteDatabases } from '../sqlite/pelago-storage-discovery'
import { getCachedWslDistros } from '../wsl/discovery/distro-catalog'
import type {
  SupportBrowserProbe,
  SupportEnvironmentProbe,
  SupportHealthCollectors,
  SupportImBridgeProbe,
  SupportModelRoutingProbe,
  SupportSshWslProbe,
  SupportStorageProbe
} from './pelago-support-health-snapshot'
import {
  PelagoSupportService,
  type SupportOnlineModelExecutor
} from './pelago-support-service'

function readAppVersion(runtime: OrcaRuntimeService): string {
  const candidate = runtime as unknown as {
    environment?: { getVersion?: () => string }
  }
  const fromEnv = candidate.environment?.getVersion?.()
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return fromEnv.trim()
  }
  return process.env.ORCA_APP_VERSION ?? process.env.npm_package_version ?? '0.1.33'
}

async function readFreeDiskBytes(targetPath: string): Promise<number | null> {
  try {
    const stats = await statfs(targetPath)
    const avail = Number(stats.bavail) * Number(stats.bsize)
    return Number.isFinite(avail) ? avail : null
  } catch {
    return null
  }
}

function readRuntimeStoreSafe(runtime: OrcaRuntimeService): {
  getSettings?: () => { electronHttp1CompatibilityMode?: boolean }
  getSshTargets?: () => readonly unknown[]
} | null {
  const candidate = runtime as unknown as {
    store?: {
      getSettings?: () => { electronHttp1CompatibilityMode?: boolean }
      getSshTargets?: () => readonly unknown[]
    } | null
  }
  return candidate.store ?? null
}

function buildRuntimeCollectors(runtime: OrcaRuntimeService): SupportHealthCollectors {
  return {
    appVersion: () => readAppVersion(runtime),
    collectVaultSecrets: () => collectActiveModelFabricVaultSecrets().catch(() => []),

    collectEnvironment: async (): Promise<SupportEnvironmentProbe> => {
      const userDataPath = getProfileUserDataPath()
      const freeDiskBytes = await readFreeDiskBytes(userDataPath)
      const settings = readRuntimeStoreSafe(runtime)?.getSettings?.()
      const proxyConfigured = Boolean(
        process.env.HTTPS_PROXY ||
          process.env.HTTP_PROXY ||
          process.env.https_proxy ||
          process.env.http_proxy
      )
      return {
        gitAvailable: true,
        freeDiskBytes,
        failedChecks: [],
        warnChecks: [],
        proxyConfigured,
        http1CompatibilityMode: Boolean(settings?.electronHttp1CompatibilityMode)
      }
    },

    collectModelRouting: async (): Promise<SupportModelRoutingProbe> => {
      const svc = getHostModelFabricService()
      const bots = runtime.bots?.enabled?.() ? runtime.bots.list() : []
      const [listSnap, status] = await Promise.all([svc.store.listProviders(), svc.status(bots)])
      const providersMissingKeys: string[] = []
      const ollamaProvidersConfigured: string[] = []
      for (const provider of listSnap.providers) {
        if (!provider.enabled) { continue }
        if (isLikelyOllamaEndpoint(provider)) {
          ollamaProvidersConfigured.push(provider.label || provider.id)
        }
        if (provider.authHeaderMode !== 'none' && !provider.keys.some((k) => k.enabled)) {
          providersMissingKeys.push(provider.label || provider.id)
        }
      }
      return {
        gatewayListening: status.listening,
        totalProviders: status.totalProviderCount,
        enabledProviders: status.enabledProviderCount,
        providersMissingKeys,
        ollamaProvidersConfigured,
        ollamaReachable: null,
        rateLimitedProviders: [],
        budgetLockedReason: null,
        keyVaultProtection: status.keyVaultProtection ?? null
      }
    },

    collectImBridge: async (): Promise<SupportImBridgeProbe> => {
      const snap = await runtime.imBridge?.getSnapshot?.()
      if (!snap) {
        return {
          available: false,
          feishuState: 'unavailable',
          feishuError: null,
          telegramState: 'unavailable',
          telegramError: null,
          pendingReplies: 0
        }
      }
      const feishuStatus = snap.statuses.feishu
      const telegramStatus = snap.statuses.telegram
      return {
        available: true,
        feishuState: feishuStatus.state,
        feishuError: feishuStatus.lastError ?? null,
        telegramState: telegramStatus.state,
        telegramError: telegramStatus.lastError ?? null,
        pendingReplies: (feishuStatus.pendingReplyCount ?? 0) + (telegramStatus.pendingReplyCount ?? 0)
      }
    },

    collectStorage: async (): Promise<SupportStorageProbe> => {
      const entries = await discoverPelagoSqliteDatabases({
        userDataPath: getProfileUserDataPath(),
        botsRoot: botsRootFolder()
      })
      const diag = await runtime.pelagoStorage?.inspect?.(entries)
      if (!diag) {
        return { available: false, databaseCount: 0, totalBytes: 0, walBytes: 0, reclaimableBytes: 0 }
      }
      return {
        available: true,
        databaseCount: diag.databaseCount,
        totalBytes: diag.totalBytes,
        walBytes: diag.walBytes,
        reclaimableBytes: diag.reclaimableBytes
      }
    },

    collectSshWsl: async (): Promise<SupportSshWslProbe> => {
      const sshTargets = readRuntimeStoreSafe(runtime)?.getSshTargets?.() ?? []
      const wslDistros = process.platform === 'win32' ? (getCachedWslDistros() ?? []) : []
      return {
        platform: process.platform,
        sshHostCount: sshTargets.length,
        sshStallHints: [],
        wslDistroCount: wslDistros.length,
        wslRunningCount: 0,
        wslInteropIssue: null
      }
    },

    collectBrowser: async (): Promise<SupportBrowserProbe> => {
      const [status, profiles] = await Promise.all([
        getControlledBrowserSessionStatus().catch(() => null),
        listDiscoveredControlledBrowserProfileIds().catch(() => [])
      ])
      return {
        available: Boolean(status?.available),
        profileCount: Math.max(1, profiles.length),
        hasActiveSession: Boolean(status && (status.signedInDomainCount > 0 || status.activeBotPages > 0)),
        blockedReason: null
      }
    }
  }
}

function buildOnlineModelExecutor(): SupportOnlineModelExecutor {
  return async ({ sessionId, ir, tools }) => {
    if (ir.tools.length !== 0 || Object.keys(tools).length !== 0) {
      throw new Error('Zero-privilege invariant violated: tools must remain empty.')
    }
    const svc = getHostModelFabricService()
    const snapshot = await svc.store.listProviders().catch(() => null)
    const provider = snapshot?.providers.find(
      (p) =>
        p.enabled &&
        p.models.length > 0 &&
        (p.authHeaderMode === 'none' || p.keys.some((k) => k.enabled))
    )
    if (!provider) {
      return { ok: false, reason: 'no_model' }
    }
    const modelId = provider.models[0].id
    try {
      const result = await svc.completeIrText(
        {
          sessionId: `support:${sessionId}`,
          agent: 'pelago-direct',
          selection: { providerId: provider.id, modelId },
          routingSource: 'pelago-support-zero-privilege'
        },
        { ...ir, model: modelId, tools: [], toolChoice: { kind: 'none' } }
      )
      return { ok: true, text: result.text }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/budget\s+hard\s+cap/i.test(message)) {
        return { ok: false, reason: 'budget_locked' }
      }
      return { ok: false, reason: 'model_failed' }
    }
  }
}

const runtimeServices = new WeakMap<OrcaRuntimeService, PelagoSupportService>()

/** Returns the ephemeral in-memory Support Service bound to the given runtime instance. */
export function getRuntimeSupportService(runtime: OrcaRuntimeService): PelagoSupportService {
  let service = runtimeServices.get(runtime)
  if (!service) {
    service = new PelagoSupportService({
      collectors: buildRuntimeCollectors(runtime),
      executeOnlineModel: buildOnlineModelExecutor()
    })
    runtimeServices.set(runtime, service)
  }
  return service
}
