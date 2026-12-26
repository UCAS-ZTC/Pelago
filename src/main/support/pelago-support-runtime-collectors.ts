// Electron-free read-only runtime collectors & budget-aware Model Routing Center online executor for Pelago Support.
import { botsRootFolder } from '../bots/bot-home'
import { resolveExtractBudgetGuard } from '../bots/pelago-model-routing/pelago-extract-budget-guard'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { isLikelyOllamaEndpoint } from '../model-fabric/model-fabric-ollama-probe'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import {
  getControlledBrowserSessionStatus,
  listDiscoveredControlledBrowserProfileIds
} from '../pelago-direct/pelago-direct-browser-port'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { discoverPelagoSqliteDatabases } from '../sqlite/pelago-storage-discovery'
import {
  getCachedWslDistros,
  listRunningWslDistrosAsync
} from '../wsl/discovery/distro-catalog'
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
  buildBudgetAwareSupportModelExecutor,
  collectAllSupportVaultSecrets,
  inspectProxyAndTlsEnv,
  probeCommandAvailable,
  probeLoopbackOllamaReachable,
  readFreeDiskBytes,
  readSupportAppVersion
} from './pelago-support-live-probes'
import { PelagoSupportService } from './pelago-support-service'

export { buildBudgetAwareSupportModelExecutor as buildOnlineSupportModelExecutor }

const GIB = 1024 ** 3

function readRuntimeStoreSafe(runtime: OrcaRuntimeService): {
  getSettings?: () => { electronHttp1CompatibilityMode?: boolean; browserUseEnabled?: boolean }
  getSshTargets?: () => readonly { id?: string; host?: string; label?: string }[]
} | null {
  const candidate = runtime as unknown as {
    store?: {
      getSettings?: () => { electronHttp1CompatibilityMode?: boolean; browserUseEnabled?: boolean }
      getSshTargets?: () => readonly { id?: string; host?: string; label?: string }[]
    } | null
  }
  return candidate.store ?? null
}

/** Exported for testing live runtime collector wiring & IM Bridge secret aggregation. */
export function buildRuntimeSupportCollectors(runtime: OrcaRuntimeService): SupportHealthCollectors {
  return {
    appVersion: () => readSupportAppVersion(runtime),
    collectVaultSecrets: () => collectAllSupportVaultSecrets(runtime),

    collectEnvironment: async (): Promise<SupportEnvironmentProbe> => {
      const userDataPath = getProfileUserDataPath()
      const [freeDiskBytes, gitAvailable] = await Promise.all([
        readFreeDiskBytes(userDataPath),
        probeCommandAvailable('git', ['--version'])
      ])
      const settings = readRuntimeStoreSafe(runtime)?.getSettings?.()
      const envCheck = inspectProxyAndTlsEnv()
      const failedChecks = [...envCheck.failedChecks]
      const warnChecks = [...envCheck.warnChecks]
      if (!gitAvailable) {
        failedChecks.push('tool.git: git executable is not available on PATH')
      }
      if (freeDiskBytes !== null && freeDiskBytes < 1 * GIB) {
        failedChecks.push(`disk.free: critically low (${(freeDiskBytes / GIB).toFixed(2)} GiB)`)
      } else if (freeDiskBytes !== null && freeDiskBytes < 5 * GIB) {
        warnChecks.push(`disk.free: low (${(freeDiskBytes / GIB).toFixed(2)} GiB)`)
      }
      return {
        gitAvailable,
        freeDiskBytes,
        failedChecks,
        warnChecks,
        proxyConfigured: envCheck.proxyConfigured,
        http1CompatibilityMode: Boolean(settings?.electronHttp1CompatibilityMode)
      }
    },

    collectModelRouting: async (): Promise<SupportModelRoutingProbe> => {
      const svc = getHostModelFabricService()
      const bots = runtime.bots?.enabled?.() ? runtime.bots.list() : []
      const [listSnap, status, budgetGuard] = await Promise.all([
        svc.store.listProviders(),
        svc.status(bots),
        resolveExtractBudgetGuard(
          runtime as unknown as Pick<OrcaRuntimeService, 'pelagoOrg' | 'bots'>,
          null
        ).catch(() => null)
      ])
      const providersMissingKeys: string[] = []
      const ollamaProvidersConfigured: string[] = []
      const ollamaBaseUrls: string[] = []
      const rateLimitedProviders: string[] = []
      const cooldowns = svc.gateway?.inProcessDeps?.().cooldowns
      const now = Date.now()

      for (const provider of listSnap.providers) {
        if (!provider.enabled) { continue }
        const label = provider.label || provider.id
        if (isLikelyOllamaEndpoint(provider)) {
          ollamaProvidersConfigured.push(label)
          if (provider.baseUrl) { ollamaBaseUrls.push(provider.baseUrl) }
        }
        const enabledKeys = provider.keys.filter((k) => k.enabled)
        if (provider.authHeaderMode !== 'none' && enabledKeys.length === 0) {
          providersMissingKeys.push(label)
        } else if (
          cooldowns &&
          enabledKeys.length > 0 &&
          enabledKeys.every((k) => cooldowns.cooldownRemainingMs(provider.id, k.keyId, now) > 0)
        ) {
          rateLimitedProviders.push(label)
        }
      }

      const [ollamaReachable, budgetLockedReason] = await Promise.all([
        ollamaBaseUrls.length > 0 ? probeLoopbackOllamaReachable(ollamaBaseUrls) : Promise.resolve(null),
        budgetGuard ? budgetGuard.checkBudgetHardLocked().catch(() => null) : Promise.resolve(null)
      ])

      return {
        gatewayListening: status.listening,
        totalProviders: status.totalProviderCount,
        enabledProviders: status.enabledProviderCount,
        providersMissingKeys,
        ollamaProvidersConfigured,
        ollamaReachable,
        rateLimitedProviders,
        budgetLockedReason,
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
      const extStatuses = (
        snap as { extended?: { statuses?: Record<string, { state?: string; lastError?: string | null }> } }
      ).extended?.statuses
      const extErrors = extStatuses
        ? Object.entries(extStatuses)
            .filter(([, st]) => st?.state === 'error' || Boolean(st?.lastError))
            .map(([ch, st]) => `${ch}: ${st?.lastError ?? st?.state ?? 'error'}`)
        : []
      const extraErr = extErrors.length > 0 ? extErrors.join('; ') : null
      return {
        available: true,
        feishuState: feishuStatus.state,
        feishuError: feishuStatus.lastError ?? extraErr,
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
      const sshStallHints: string[] = []
      if (sshTargets.length > 0) {
        const sshOk = await probeCommandAvailable('ssh', ['-V'])
        if (!sshOk) {
          sshStallHints.push('ssh client executable is missing or unreachable on PATH')
        }
      }
      const isWin = process.platform === 'win32'
      const wslDistros = isWin ? (getCachedWslDistros() ?? []) : []
      let wslRunningCount = 0
      let wslInteropIssue: string | null = null
      if (isWin && wslDistros.length > 0) {
        const running = await listRunningWslDistrosAsync({ requireConfirmed: false }).catch(() => null)
        if (running === null) {
          wslInteropIssue = 'Unable to query running WSL distributions via wsl.exe.'
        } else {
          wslRunningCount = running.length
        }
      }
      return {
        platform: process.platform,
        sshHostCount: sshTargets.length,
        sshStallHints,
        wslDistroCount: wslDistros.length,
        wslRunningCount,
        wslInteropIssue
      }
    },

    collectBrowser: async (): Promise<SupportBrowserProbe> => {
      const [status, profiles] = await Promise.all([
        getControlledBrowserSessionStatus().catch(() => null),
        listDiscoveredControlledBrowserProfileIds().catch(() => [])
      ])
      const available = Boolean(status?.available)
      return {
        available,
        profileCount: Math.max(1, profiles.length),
        hasActiveSession: Boolean(status && (status.signedInDomainCount > 0 || status.activeBotPages > 0)),
        blockedReason: available
          ? null
          : 'Controlled browser host bridge is unavailable in the current runtime session.'
      }
    }
  }
}

const runtimeServices = new WeakMap<OrcaRuntimeService, PelagoSupportService>()

/** Returns the ephemeral in-memory Support Service bound to the given runtime instance. */
export function getRuntimeSupportService(runtime: OrcaRuntimeService): PelagoSupportService {
  let service = runtimeServices.get(runtime)
  if (!service) {
    service = new PelagoSupportService({
      collectors: buildRuntimeSupportCollectors(runtime),
      executeOnlineModel: buildBudgetAwareSupportModelExecutor(runtime)
    })
    runtimeServices.set(runtime, service)
  }
  return service
}
