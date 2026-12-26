// Read-only, DLP-scrubbed health snapshot collector across Pelago subsystems (100% Electron-free).
import type {
  SupportFailureCategory,
  SupportHealthSnapshot,
  SupportLocale,
  SupportSubsystemHealth,
  SupportTriageCard
} from '../../shared/support/pelago-support-contract'
import { scrubOutboundWithVaultSecrets } from './pelago-support-dlp'
import { buildCardFromCategory } from './pelago-support-triage-catalog'

const MIB = 1024 * 1024
const GIB = 1024 ** 3
const RECLAIM_WARN_BYTES = 64 * MIB
const WAL_WARN_BYTES = 128 * MIB
const DISK_LOW_BYTES = 5 * GIB

export type SupportEnvironmentProbe = {
  gitAvailable: boolean | null
  freeDiskBytes: number | null
  failedChecks: string[]
  warnChecks: string[]
  http1CompatibilityMode?: boolean
  proxyConfigured?: boolean
}

export type SupportModelRoutingProbe = {
  gatewayListening: boolean
  totalProviders: number
  enabledProviders: number
  providersMissingKeys: string[]
  ollamaProvidersConfigured: string[]
  ollamaReachable: boolean | null
  rateLimitedProviders: string[]
  budgetLockedReason: string | null
  keyVaultProtection: string | null
}

export type SupportImBridgeProbe = {
  available: boolean
  feishuState: string
  feishuError: string | null
  telegramState: string
  telegramError: string | null
  pendingReplies: number
}

export type SupportStorageProbe = {
  available: boolean
  databaseCount: number
  totalBytes: number
  walBytes: number
  reclaimableBytes: number
}

export type SupportSshWslProbe = {
  platform: string
  sshHostCount: number
  sshStallHints: string[]
  wslDistroCount: number
  wslRunningCount: number
  wslInteropIssue: string | null
}

export type SupportBrowserProbe = {
  available: boolean
  profileCount: number
  hasActiveSession: boolean
  blockedReason: string | null
}

export type SupportHealthCollectors = {
  appVersion: () => string
  platform?: () => string
  arch?: () => string
  nodeVersion?: () => string
  now?: () => number
  collectVaultSecrets: () => Promise<string[]>
  collectEnvironment: () => Promise<SupportEnvironmentProbe>
  collectModelRouting: () => Promise<SupportModelRoutingProbe>
  collectImBridge: () => Promise<SupportImBridgeProbe>
  collectStorage: () => Promise<SupportStorageProbe>
  collectSshWsl: () => Promise<SupportSshWslProbe>
  collectBrowser: () => Promise<SupportBrowserProbe>
}

const DEFAULT_ENV: SupportEnvironmentProbe = {
  gitAvailable: null,
  freeDiskBytes: null,
  failedChecks: [],
  warnChecks: []
}
const DEFAULT_MODEL: SupportModelRoutingProbe = {
  gatewayListening: false,
  totalProviders: 0,
  enabledProviders: 0,
  providersMissingKeys: [],
  ollamaProvidersConfigured: [],
  ollamaReachable: null,
  rateLimitedProviders: [],
  budgetLockedReason: null,
  keyVaultProtection: null
}
const DEFAULT_IM: SupportImBridgeProbe = {
  available: false,
  feishuState: 'unavailable',
  feishuError: null,
  telegramState: 'unavailable',
  telegramError: null,
  pendingReplies: 0
}
const DEFAULT_STORAGE: SupportStorageProbe = {
  available: false,
  databaseCount: 0,
  totalBytes: 0,
  walBytes: 0,
  reclaimableBytes: 0
}
const DEFAULT_BROWSER: SupportBrowserProbe = {
  available: false,
  profileCount: 0,
  hasActiveSession: false,
  blockedReason: null
}

const loc = (locale: SupportLocale, en: string, zh: string, zhHant: string): string =>
  locale === 'zh' ? zh : locale === 'zh-Hant' ? zhHant : en

/** Collects a read-only, bidirectional-DLP-scrubbed health snapshot across all core Pelago subsystems. */
export async function collectSupportHealthSnapshot(
  collectors: SupportHealthCollectors,
  locale: SupportLocale = 'en'
): Promise<SupportHealthSnapshot> {
  const now = collectors.now?.() ?? Date.now()
  const platform = collectors.platform?.() ?? process.platform
  const arch = collectors.arch?.() ?? process.arch
  const nodeVersion = collectors.nodeVersion?.() ?? process.versions.node
  const secrets = await collectors.collectVaultSecrets().catch(() => [])
  let redactions = 0

  const scrub = (raw: string): string => {
    const res = scrubOutboundWithVaultSecrets(raw, secrets, { locale, scrubPaths: true })
    redactions += res.totalRedactions
    return res.text
  }
  const scrubMap = (details: Record<string, string | number | boolean | null>) =>
    Object.fromEntries(
      Object.entries(details).map(([k, v]) => [k, typeof v === 'string' ? scrub(v) : v])
    )

  const [env, model, im, storage, sshWsl, browser] = await Promise.all([
    collectors.collectEnvironment().catch(() => DEFAULT_ENV),
    collectors.collectModelRouting().catch(() => DEFAULT_MODEL),
    collectors.collectImBridge().catch(() => DEFAULT_IM),
    collectors.collectStorage().catch(() => DEFAULT_STORAGE),
    collectors.collectSshWsl().catch(
      (): SupportSshWslProbe => ({
        platform,
        sshHostCount: 0,
        sshStallHints: [],
        wslDistroCount: 0,
        wslRunningCount: 0,
        wslInteropIssue: null
      })
    ),
    collectors.collectBrowser().catch(() => DEFAULT_BROWSER)
  ])

  const evidenceByCategory = new Map<SupportFailureCategory, string[]>()
  const addIssue = (list: SupportFailureCategory[], cat: SupportFailureCategory, note: string) => {
    if (!list.includes(cat)) { list.push(cat) }
    const clean = scrub(note)
    const bucket = evidenceByCategory.get(cat) ?? []
    if (!bucket.includes(clean)) { bucket.push(clean) }
    evidenceByCategory.set(cat, bucket)
  }

  const envIssues: SupportFailureCategory[] = []
  if (env.freeDiskBytes !== null && env.freeDiskBytes < DISK_LOW_BYTES) {
    addIssue(envIssues, 'disk_sqlite_bloat', `freeDiskGiB=${(env.freeDiskBytes / GIB).toFixed(2)}`)
  }
  if (env.failedChecks.some((c) => /proxy|tls|ssl|cert|network/i.test(c))) {
    addIssue(envIssues, 'proxy_tls', env.failedChecks.join('; '))
  }
  if (env.failedChecks.some((c) => /hook|gate|policy/i.test(c))) {
    addIssue(envIssues, 'hook_gate_blocked', env.failedChecks.join('; '))
  }

  const modelIssues: SupportFailureCategory[] = []
  if (model.enabledProviders === 0 || model.providersMissingKeys.length > 0) {
    addIssue(
      modelIssues,
      'missing_api_key',
      model.providersMissingKeys.length > 0
        ? `providersMissingKeys=${model.providersMissingKeys.join(',')}`
        : `enabledProviders=${model.enabledProviders}`
    )
  }
  if (model.ollamaProvidersConfigured.length > 0 && model.ollamaReachable === false) {
    addIssue(modelIssues, 'ollama_unreachable', `ollama=${model.ollamaProvidersConfigured.join(',')}`)
  }
  if (model.rateLimitedProviders.length > 0 || model.budgetLockedReason) {
    addIssue(modelIssues, 'hook_gate_blocked', model.budgetLockedReason ?? `rateLimited=${model.rateLimitedProviders.join(',')}`)
  }

  const imIssues: SupportFailureCategory[] = []
  const imErr = [im.feishuError, im.telegramError].filter(Boolean).join(' | ')
  if (imErr || im.feishuState === 'error' || im.telegramState === 'error') {
    addIssue(imIssues, 'im_token_expired', imErr || `feishu=${im.feishuState}, telegram=${im.telegramState}`)
  }

  const storageIssues: SupportFailureCategory[] = []
  if (storage.available && (storage.reclaimableBytes >= RECLAIM_WARN_BYTES || storage.walBytes >= WAL_WARN_BYTES)) {
    addIssue(storageIssues, 'disk_sqlite_bloat', `reclaimableMiB=${(storage.reclaimableBytes / MIB).toFixed(1)}, walMiB=${(storage.walBytes / MIB).toFixed(1)}`)
  }

  const sshWslIssues: SupportFailureCategory[] = []
  if (sshWsl.sshStallHints.length > 0) { addIssue(sshWslIssues, 'windows_openssh_stall', sshWsl.sshStallHints.join('; ')) }
  if (sshWsl.wslInteropIssue) { addIssue(sshWslIssues, 'wsl_readiness', sshWsl.wslInteropIssue) }

  const browserIssues: SupportFailureCategory[] = []
  if (browser.blockedReason) { addIssue(browserIssues, 'browser_readiness', browser.blockedReason) }

  const subsystems: SupportSubsystemHealth[] = [
    {
      id: 'environment',
      name: loc(locale, 'Environment Doctor', '环境体检', '環境體檢'),
      status: env.failedChecks.length > 0 || envIssues.length > 0 ? 'degraded' : 'healthy',
      summary: env.failedChecks.length > 0 ? scrub(env.failedChecks.slice(0, 3).join('; ')) : loc(locale, 'Core local tooling checks passed.', '本机基础环境检查正常。', '本機基礎環境檢查正常。'),
      details: scrubMap({ gitAvailable: env.gitAvailable, freeDiskGiB: env.freeDiskBytes !== null ? Number((env.freeDiskBytes / GIB).toFixed(2)) : null, proxyConfigured: Boolean(env.proxyConfigured), http1CompatibilityMode: Boolean(env.http1CompatibilityMode), failedCount: env.failedChecks.length, warnCount: env.warnChecks.length }),
      detectedIssues: envIssues
    },
    {
      id: 'model-routing',
      name: loc(locale, 'Model Routing Center', '模型路由中心', '模型路由中心'),
      status: model.totalProviders === 0 ? 'unconfigured' : modelIssues.length > 0 ? 'degraded' : 'healthy',
      summary: model.totalProviders === 0 ? loc(locale, 'No model providers configured yet (offline triage ready).', '尚未配置模型 Provider（离线 0-Token 排查可直接工作）。', '尚未設定模型 Provider（離線 0-Token 排查可直接運作）。') : loc(locale, `${model.enabledProviders}/${model.totalProviders} providers enabled`, `已启用 ${model.enabledProviders}/${model.totalProviders} 个 Provider`, `已啟用 ${model.enabledProviders}/${model.totalProviders} 個 Provider`),
      details: scrubMap({ gatewayListening: model.gatewayListening, totalProviders: model.totalProviders, enabledProviders: model.enabledProviders, missingKeysCount: model.providersMissingKeys.length, rateLimitedCount: model.rateLimitedProviders.length, budgetLocked: Boolean(model.budgetLockedReason), ollamaReachable: model.ollamaReachable, keyVaultProtection: model.keyVaultProtection }),
      detectedIssues: modelIssues
    },
    {
      id: 'im-bridge',
      name: loc(locale, 'IM Bridge', 'IM 远程桥接', 'IM 遠端橋接'),
      status: !im.available ? 'unavailable' : imIssues.length > 0 ? 'error' : im.feishuState === 'disabled' && im.telegramState === 'disabled' ? 'unconfigured' : 'healthy',
      summary: imErr ? scrub(imErr) : `Feishu: ${im.feishuState} · Telegram: ${im.telegramState}`,
      details: scrubMap({ feishuState: im.feishuState, telegramState: im.telegramState, pendingReplies: im.pendingReplies }),
      detectedIssues: imIssues
    },
    {
      id: 'storage',
      name: loc(locale, 'SQLite Storage', 'SQLite 存储健康', 'SQLite 儲存健康'),
      status: !storage.available ? 'unavailable' : storageIssues.length > 0 ? 'degraded' : 'healthy',
      summary: storage.available ? `${storage.databaseCount} DBs · ${(storage.totalBytes / MIB).toFixed(1)} MiB (${(storage.reclaimableBytes / MIB).toFixed(1)} MiB reclaimable)` : loc(locale, 'Storage stats unavailable.', '暂不可读取存储统计。', '暫無法讀取儲存統計。'),
      details: { databaseCount: storage.databaseCount, totalMiB: Number((storage.totalBytes / MIB).toFixed(1)), walMiB: Number((storage.walBytes / MIB).toFixed(1)), reclaimableMiB: Number((storage.reclaimableBytes / MIB).toFixed(1)) },
      detectedIssues: storageIssues
    },
    {
      id: 'ssh-wsl',
      name: loc(locale, 'SSH & WSL Readiness', 'SSH 与 WSL 就绪状态', 'SSH 與 WSL 就緒狀態'),
      status: sshWslIssues.length > 0 ? 'degraded' : 'healthy',
      summary: `SSH hosts: ${sshWsl.sshHostCount} · WSL running: ${sshWsl.wslRunningCount}/${sshWsl.wslDistroCount}`,
      details: scrubMap({ platform: sshWsl.platform, sshHostCount: sshWsl.sshHostCount, wslDistroCount: sshWsl.wslDistroCount, wslRunningCount: sshWsl.wslRunningCount, wslInteropIssue: sshWsl.wslInteropIssue }),
      detectedIssues: sshWslIssues
    },
    {
      id: 'controlled-browser',
      name: loc(locale, 'Controlled Browser', '受控浏览器', '受控瀏覽器'),
      status: !browser.available ? 'unavailable' : browserIssues.length > 0 ? 'degraded' : 'healthy',
      summary: browser.blockedReason ? scrub(browser.blockedReason) : loc(locale, `${browser.profileCount} profiles · session ${browser.hasActiveSession ? 'active' : 'idle'}`, `${browser.profileCount} 个隔离配置 · 会话${browser.hasActiveSession ? '活跃' : '空闲'}`, `${browser.profileCount} 個隔離設定檔 · 工作階段${browser.hasActiveSession ? '活躍' : '閒置'}`),
      details: { available: browser.available, profileCount: browser.profileCount, hasActiveSession: browser.hasActiveSession },
      detectedIssues: browserIssues
    }
  ]

  const triageCards: SupportTriageCard[] = [...evidenceByCategory.entries()].map(
    ([category, evidence]) => buildCardFromCategory(category, locale, evidence)
  )

  return { collectedAt: now, appVersion: collectors.appVersion(), platform, arch, nodeVersion, subsystems, triageCards, dlpRedactionCount: redactions }
}
