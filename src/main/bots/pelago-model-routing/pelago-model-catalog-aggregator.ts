// Aggregates discovered models from agent-model-catalog.db, installed agent detection, live rate-limit
// health, built-in measured pricing tables (Claude/Codex), and user overrides into `PelagoModelCatalogEntry[]`.
import {
  isExternalAgentVisibleInPelago,
  type PelagoAgentVisibilitySettings
} from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bot-types'
import { isBotToolsOffAgent } from '../../../shared/bots/pelago-bot-agent-capabilities'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  formatModelRegistryKey,
  resolveModelClassification
} from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelClassificationOverride,
  PelagoModelHealthStatus
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { summarizePelagoTierHealth, type PelagoTierHealthSummary } from '../../../shared/ztc-bots/pelago-model-tier-health'
import { detectInstalledAgents } from '../../preflight/installed-agent-detection'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { measuredPricingFor } from './pelago-model-budget'
import { appendModelFabricCatalogEntries } from './pelago-model-catalog-fabric'
import { readModelCatalogOverrides } from './pelago-model-registry-store'

type HealthRead = {
  status: PelagoModelHealthStatus
  usedPercent?: number
  resetsAt?: number
}

function rateLimitBucketForAgent(
  state: RateLimitState,
  agent: BotAgent
): ProviderRateLimits | null {
  const buckets: Partial<Record<BotAgent, ProviderRateLimits | null>> = {
    claude: state.claude,
    codex: state.codex,
    opencode2: state.opencodeGo,
    kimi: state.kimi,
    grok: state.grok,
    antigravity: state.antigravity,
    cursor: state.cursor,
    copilot: state.copilot
  }
  return buckets[agent] ?? null
}

function readProviderHealthFromRateLimits(
  state: RateLimitState | null,
  agent: BotAgent,
  installed: boolean
): HealthRead {
  if (!installed) {
    return { status: 'not_installed' }
  }
  if (!state) {
    return { status: 'unknown' }
  }
  const bucket = rateLimitBucketForAgent(state, agent)
  if (!bucket) {
    return { status: 'unknown' }
  }
  const failureKind = bucket.usageMetadata?.failureKind
  if (
    failureKind === 'missing-credentials' ||
    failureKind === 'stale-token' ||
    failureKind === 'refreshable-credentials-without-token' ||
    failureKind === 'missing-scope'
  ) {
    return { status: 'unauthenticated' }
  }
  if (failureKind === 'rate-limited') {
    return { status: 'rate_limited', usedPercent: 100 }
  }
  const errLower = (bucket.error ?? '').toLowerCase()
  if (bucket.status === 'error' && errLower) {
    if (errLower.includes('429') || errLower.includes('rate limit') || errLower.includes('quota')) {
      return { status: 'rate_limited', usedPercent: 100 }
    }
    if (errLower.includes('sign in') || errLower.includes('auth') || errLower.includes('401')) {
      return { status: 'unauthenticated' }
    }
  }
  const percents: number[] = []
  let earliestReset: number | undefined
  const recordWindow = (
    w: { usedPercent?: number; resetsAt?: number | null } | null | undefined
  ) => {
    if (typeof w?.usedPercent === 'number' && Number.isFinite(w.usedPercent)) {
      percents.push(w.usedPercent)
    }
    if (typeof w?.resetsAt === 'number' && Number.isFinite(w.resetsAt)) {
      earliestReset = earliestReset === undefined ? w.resetsAt : Math.min(earliestReset, w.resetsAt)
    }
  }
  recordWindow(bucket.session)
  recordWindow(bucket.weekly)
  recordWindow(bucket.fableWeekly)
  recordWindow(bucket.monthly)
  if (Array.isArray(bucket.buckets)) {
    for (const sub of bucket.buckets) {
      recordWindow(sub)
    }
  }
  if (percents.length === 0) {
    return {
      status: bucket.status === 'ok' ? 'healthy' : 'unknown'
    }
  }
  const maxUsed = Math.max(...percents)
  if (maxUsed >= 98) {
    return { status: 'rate_limited', usedPercent: maxUsed, resetsAt: earliestReset }
  }
  if (maxUsed >= 80) {
    return { status: 'warning', usedPercent: maxUsed, resetsAt: earliestReset }
  }
  return { status: 'healthy', usedPercent: maxUsed, resetsAt: earliestReset }
}

let cachedRateLimitReader: (() => Promise<RateLimitState | null>) | null = null

/** Optional host hook wired at startup so the router reads live `RateLimitService` health without circular deps. */
export function registerPelagoRateLimitReader(reader: () => Promise<RateLimitState | null>): void {
  cachedRateLimitReader = reader
}

export async function readLiveRateLimitState(): Promise<RateLimitState | null> {
  if (!cachedRateLimitReader) {
    return null
  }
  return cachedRateLimitReader().catch(() => null)
}

export type AggregatedModelCatalog = {
  entries: PelagoModelCatalogEntry[]
  overrides: PelagoModelClassificationOverride[]
  installedAgents: BotAgent[]
  newDiscoveryCount: number
  tierHealthSummary: PelagoTierHealthSummary
  generatedAt: number
}

/** Reads discovered models across all 23 `BOT_AGENTS`, merges Layer 0 defaults + Layer 1 user overrides + health. */
export async function buildPelagoModelCatalog(
  runtime: Pick<OrcaRuntimeService, 'ensureStructuredAgentSessionHost'> &
    Partial<Pick<OrcaRuntimeService, 'requireStore'>>,
  options: { refresh?: boolean; includeExcluded?: boolean } = {}
): Promise<AggregatedModelCatalog> {
  let detectOpts: Parameters<typeof detectInstalledAgents>[1]
  let visibility: PelagoAgentVisibilitySettings | null = null
  try {
    const settings = runtime.requireStore?.().getSettings()
    if (settings) {
      visibility = {
        disabledTuiAgents: settings.disabledTuiAgents,
        pelagoEnabledExternalAgents: settings.pelagoEnabledExternalAgents
      }
      const hiddenBotAgents = BOT_AGENTS.filter((a) => !isExternalAgentVisibleInPelago(a, visibility))
      detectOpts = {
        disabledTuiAgents: [...new Set([...(settings.disabledTuiAgents ?? []), ...hiddenBotAgents])],
        agentCmdOverrides: settings.agentCmdOverrides
      }
    }
  } catch {
    detectOpts = undefined
  }
  const [overrides, detectedRaw, rateState, host] = await Promise.all([
    readModelCatalogOverrides(),
    detectInstalledAgents(undefined, detectOpts).catch(() => [] as string[]),
    readLiveRateLimitState(),
    requireStructuredHost(runtime).catch(() => null)
  ])
  const installedSet = new Set<BotAgent>(
    detectedRaw.filter(
      (id): id is BotAgent =>
        (BOT_AGENTS as readonly string[]).includes(id) &&
        isExternalAgentVisibleInPelago(id as BotAgent, visibility)
    )
  )
  const catalogSvc = host?.deps.modelCatalog ?? null

  const discoveredMap = new Map<
    string,
    { agent: BotAgent; modelId: string; displayName: string; unavailableAuth: boolean }
  >()

  if (catalogSvc) {
    const cliAgents = BOT_AGENTS.filter(
      (agent) => agent !== 'pelago-direct' && isExternalAgentVisibleInPelago(agent, visibility)
    )
    const reads = await Promise.all(
      cliAgents.map(async (agent) => {
        try {
          const result = await catalogSvc.read({
            agent,
            savedOnly: options.refresh ? undefined : true,
            ...(options.refresh ? { relist: true as const, waitForListing: false } : {})
          })
          return { agent, result }
        } catch {
          return { agent, result: null }
        }
      })
    )
    for (const { agent, result } of reads) {
      if (!result) {
        continue
      }
      const unauth = result.unavailable?.reason === 'notSignedIn'
      if (result.origin !== 'unknown' && Array.isArray(result.models)) {
        for (const m of result.models) {
          const id = m.id?.trim()
          if (!id) {
            continue
          }
          const key = formatModelRegistryKey(agent, id).toLowerCase()
          discoveredMap.set(key, {
            agent,
            modelId: id,
            displayName: m.label?.trim() || id,
            unavailableAuth: unauth
          })
        }
      }
    }
  }

  // Also include user exact custom entries even if not yet listed by `agent-model-catalog.db`.
  const customOnlyKeys = new Set<string>()
  for (const ov of overrides) {
    if (ov.matchKind !== 'exact') {
      continue
    }
    const sep = ov.pattern.indexOf('::')
    if (sep === -1) {
      continue
    }
    const agent = ov.pattern.slice(0, sep) as BotAgent
    const modelId = ov.pattern.slice(sep + 2).trim()
    if (
      !(BOT_AGENTS as readonly string[]).includes(agent) ||
      !isExternalAgentVisibleInPelago(agent, visibility) ||
      !modelId
    ) {
      continue
    }
    const lowerKey = formatModelRegistryKey(agent, modelId).toLowerCase()
    if (!discoveredMap.has(lowerKey)) {
      discoveredMap.set(lowerKey, { agent, modelId, displayName: modelId, unavailableAuth: false })
      customOnlyKeys.add(lowerKey)
    }
  }

  const entries: PelagoModelCatalogEntry[] = []
  for (const [lowerKey, item] of discoveredMap) {
    const resolved = resolveModelClassification(item.agent, item.modelId, overrides)
    if (options.includeExcluded === false && resolved.tier === 'excluded') {
      continue
    }
    const installed = installedSet.has(item.agent)
    const healthRead = !installed
      ? { status: 'not_installed' as const }
      : item.unavailableAuth
        ? { status: 'unauthenticated' as const }
        : readProviderHealthFromRateLimits(rateState, item.agent, installed)
    const measured =
      resolved.pricingSource !== 'user' && resolved.billingKind !== 'local'
        ? measuredPricingFor(item.agent, item.modelId)
        : undefined
    entries.push({
      key: resolved.key,
      agent: item.agent,
      modelId: item.modelId,
      displayName: item.displayName,
      tier: resolved.tier,
      specialties: resolved.specialties,
      billingKind: resolved.billingKind,
      quotaWeight: resolved.quotaWeight,
      pricing: measured ?? resolved.pricing,
      pricingSource: measured ? 'measured' : resolved.pricingSource,
      ...(resolved.note ? { note: resolved.note } : {}),
      source: resolved.source,
      ...(resolved.matchedPattern ? { matchedPattern: resolved.matchedPattern } : {}),
      isNewDiscovery: resolved.isNewDiscovery,
      isCustomOnly: customOnlyKeys.has(lowerKey),
      defaultTier: resolved.defaults.tier,
      defaultSpecialties: resolved.defaults.specialties,
      defaultBillingKind: resolved.defaults.billingKind,
      defaultQuotaWeight: resolved.defaults.quotaWeight,
      botToolsOff: isBotToolsOffAgent(item.agent),
      installed,
      health: healthRead.status,
      ...(healthRead.usedPercent !== undefined ? { usedPercent: healthRead.usedPercent } : {}),
      ...(healthRead.resetsAt !== undefined ? { resetsAt: healthRead.resetsAt } : {})
    })
  }

  await appendModelFabricCatalogEntries(entries, overrides, installedSet, {
    ...options,
    visibility
  })
  return {
    entries,
    overrides,
    installedAgents: [...installedSet].toSorted(),
    newDiscoveryCount: entries.filter((entry) => entry.isNewDiscovery).length,
    tierHealthSummary: summarizePelagoTierHealth(entries),
    generatedAt: Date.now()
  }
}
