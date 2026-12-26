// Bounded read-only local probes for Support Assistant live health collectors (100% Electron-free).
import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { resolveExtractBudgetGuard } from '../bots/pelago-model-routing/pelago-extract-budget-guard'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir
} from '../model-fabric/model-fabric-key-vault'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-vault-secrets'
import { resolveExtractionModelSelection } from '../pelago-grounding/pelago-grounded-model-selection'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { SupportOnlineModelExecutor } from './pelago-support-service'

const execFileAsync = promisify(execFile)
const EXT_IM_VAULT_FILE = 'pelago-im-bridge-ext-keys.enc'
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

export function readSupportAppVersion(runtime: OrcaRuntimeService): string {
  const candidate = runtime as unknown as { environment?: { getVersion?: () => string } }
  const fromEnv = candidate.environment?.getVersion?.()
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return fromEnv.trim()
  }
  return process.env.ORCA_APP_VERSION ?? process.env.npm_package_version ?? '0.1.33'
}

export async function readFreeDiskBytes(targetPath: string): Promise<number | null> {
  try {
    const stats = await statfs(targetPath)
    const avail = Number(stats.bavail) * Number(stats.bsize)
    return Number.isFinite(avail) ? avail : null
  } catch {
    return null
  }
}

export function buildBudgetAwareSupportModelExecutor(
  runtime: OrcaRuntimeService
): SupportOnlineModelExecutor {
  return async ({ sessionId, ir, tools }) => {
    if (ir.tools.length !== 0 || Object.keys(tools).length !== 0) {
      throw new Error('Zero-privilege invariant violated: tools must remain empty.')
    }
    const budgetGuard = await resolveExtractBudgetGuard(
      runtime as unknown as Pick<OrcaRuntimeService, 'pelagoOrg' | 'bots'>,
      null
    ).catch(() => null)
    if (budgetGuard) {
      const lockReason = await budgetGuard.checkBudgetHardLocked().catch(() => null)
      if (lockReason) {
        return { ok: false, reason: 'budget_locked' }
      }
    }
    const svc = getHostModelFabricService()
    let selection: { providerId: string; modelId: string } | null = null
    try {
      const picked = await resolveExtractionModelSelection(
        svc,
        'tier:economy',
        budgetGuard?.allowedTiers ?? ['economy', 'balanced', 'frontier'],
        'economy'
      )
      selection = picked.selection
    } catch {
      const snapshot = await svc.store.listProviders().catch(() => null)
      const cooldowns = svc.gateway?.inProcessDeps?.().cooldowns
      const now = Date.now()
      const provider = snapshot?.providers.find((p) => {
        if (!p.enabled || p.models.length === 0) { return false }
        const enabledKeys = p.keys.filter((k) => k.enabled)
        if (p.authHeaderMode !== 'none' && enabledKeys.length === 0) { return false }
        return !(
          cooldowns &&
          enabledKeys.length > 0 &&
          enabledKeys.every((k) => cooldowns.cooldownRemainingMs(p.id, k.keyId, now) > 0)
        )
      })
      if (provider) {
        selection = { providerId: provider.id, modelId: provider.models[0]!.id }
      }
    }
    if (!selection) {
      return { ok: false, reason: 'no_model' }
    }
    try {
      const result = await svc.completeIrText(
        {
          sessionId: `support:${sessionId}`,
          agent: 'pelago-direct',
          selection,
          routingSource: 'pelago-support-zero-privilege'
        },
        { ...ir, model: selection.modelId, tools: [], toolChoice: { kind: 'none' } }
      )
      return { ok: true, text: result.text }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return /budget\s+hard\s+cap/i.test(message)
        ? { ok: false, reason: 'budget_locked' }
        : { ok: false, reason: 'model_failed' }
    }
  }
}

/** Collects ALL live Vault secrets across Model Fabric, Feishu/Telegram, DingTalk/Weixin/Email, A2A, Vault & Speech. */
export async function collectAllSupportVaultSecrets(runtime?: OrcaRuntimeService): Promise<string[]> {
  const combined = new Set<string>()
  const addAll = (items: readonly string[]) => {
    for (const raw of items) {
      const trimmed = raw.trim()
      if (trimmed.length >= 3) {
        combined.add(trimmed)
      }
    }
  }
  const [baseSecrets, liveExtendedSecrets, diskExtendedSecrets] = await Promise.all([
    collectActiveModelFabricVaultSecrets().catch(() => []),
    runtime?.imBridge?.extended?.allSecrets?.().catch(() => []) ?? Promise.resolve([]),
    (async () => {
      try {
        const extVault = createModelFabricKeyVault(join(defaultModelFabricDataDir(), EXT_IM_VAULT_FILE))
        return extVault.listAllSecrets ? await extVault.listAllSecrets() : []
      } catch {
        return []
      }
    })()
  ])
  addAll(baseSecrets)
  addAll(liveExtendedSecrets)
  addAll(diskExtendedSecrets)
  return [...combined]
}

/** Runs a bounded read-only binary version probe (never invokes a shell). */
export async function probeCommandAvailable(command: string, args: readonly string[], timeoutMs = 2_000): Promise<boolean> {
  try {
    await execFileAsync(command, [...args], { timeout: timeoutMs, windowsHide: true })
    return true
  } catch {
    return false
  }
}

/** Probes loopback-only Ollama endpoints (`/api/tags`) with a strict 1.5s timeout; returns null if none are loopback. */
export async function probeLoopbackOllamaReachable(
  baseUrls: readonly string[],
  fetchFn: typeof fetch = fetch
): Promise<boolean | null> {
  const loopbackOrigins: string[] = []
  for (const raw of baseUrls) {
    try {
      const parsed = new URL(raw)
      const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && LOOPBACK_HOSTS.has(host)) {
        loopbackOrigins.push(parsed.origin)
      }
    } catch {
      // Skip malformed endpoint.
    }
  }
  if (loopbackOrigins.length === 0) {
    return null
  }
  for (const origin of new Set(loopbackOrigins)) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1_500)
    timer.unref?.()
    try {
      const res = await fetchFn(`${origin}/api/tags`, { signal: controller.signal })
      if (res.ok) {
        return true
      }
    } catch {
      // Try next loopback Ollama origin.
    } finally {
      clearTimeout(timer)
    }
  }
  return false
}

/** Validates proxy & TLS environment settings for read-only Environment Doctor checks. */
export function inspectProxyAndTlsEnv(env: NodeJS.ProcessEnv = process.env): {
  proxyConfigured: boolean
  failedChecks: string[]
  warnChecks: string[]
} {
  const failedChecks: string[] = []
  const warnChecks: string[] = []
  const proxyEntries = [
    ['HTTPS_PROXY', env.HTTPS_PROXY],
    ['HTTP_PROXY', env.HTTP_PROXY],
    ['https_proxy', env.https_proxy],
    ['http_proxy', env.http_proxy]
  ].filter(([, val]) => Boolean(val && val.trim())) as [string, string][]
  for (const [name, raw] of proxyEntries) {
    try {
      const parsed = new URL(raw.trim())
      if (!['http:', 'https:', 'socks5:', 'socks5h:', 'socks4:'].includes(parsed.protocol)) {
        failedChecks.push(`proxy:${name} uses unsupported protocol ${parsed.protocol}`)
      }
    } catch {
      failedChecks.push(`proxy:${name} contains a malformed URL`)
    }
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    warnChecks.push('tls:NODE_TLS_REJECT_UNAUTHORIZED=0 disables certificate verification')
  }
  return { proxyConfigured: proxyEntries.length > 0, failedChecks, warnChecks }
}
