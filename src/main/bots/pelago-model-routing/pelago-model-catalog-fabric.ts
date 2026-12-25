// Projects enabled Model Fabric BYOK providers & cross-provider Route Groups into PelagoModelCatalogEntry[].
import {
  isExternalAgentVisibleInPelago,
  type PelagoAgentVisibilitySettings
} from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bot-types'
import { isBotToolsOffAgent } from '../../../shared/bots/pelago-bot-agent-capabilities'
import {
  isHarnessCompatibleWithProtocol,
  isManagedModelFabricAgent,
  pickDefaultHarnessForProtocol
} from '../../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider
} from '../../../shared/model-fabric/model-fabric-schemas'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelClassificationOverride
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import {
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../../model-fabric/model-fabric-usage-costing'
import {
  ensureUnsupportedToolsCacheLoaded,
  isModelToolsKnownUnsupported
} from '../../pelago-direct/pelago-direct-error-recovery'
import {
  buildRouteGroupCatalogEntries,
  compatibleHarnessesForProtocol,
  providerHealth
} from './pelago-model-catalog-route-groups'

/** Converts enabled Model Fabric providers & Route Groups into normalized 5-layer catalog entries. */
export async function buildModelFabricCatalogEntries(
  overrides: readonly PelagoModelClassificationOverride[],
  installedSet: ReadonlySet<BotAgent>,
  options: { includeExcluded?: boolean; visibility?: PelagoAgentVisibilitySettings | null } = {}
): Promise<PelagoModelCatalogEntry[]> {
  await ensureUnsupportedToolsCacheLoaded()
  let snapshot: Awaited<
    ReturnType<ReturnType<typeof getHostModelFabricProviderStore>['listProviders']>
  >
  try {
    snapshot = await getHostModelFabricProviderStore().listProviders()
  } catch {
    return []
  }
  const visibility = options.visibility
  const directVisible = isExternalAgentVisibleInPelago('pelago-direct', visibility)
  const hasReadyProvider = snapshot.providers.some(
    (p) =>
      p.enabled &&
      providerHealth(p) === 'healthy' &&
      p.models.some((m) => m.id.trim().length > 0 && m.enabled !== false)
  )
  const effectiveInstalled = new Set(
    [...installedSet].filter((agent) => isExternalAgentVisibleInPelago(agent, visibility))
  )
  if (hasReadyProvider && directVisible) {
    effectiveInstalled.add('pelago-direct')
  }
  const installedManaged = new Set([...effectiveInstalled].filter(isManagedModelFabricAgent))
  const visibleManaged = new Set(
    BOT_AGENTS.filter(
      (a) => isManagedModelFabricAgent(a) && isExternalAgentVisibleInPelago(a, visibility)
    )
  )
  const pickHarness = (protocol: ModelFabricProvider['protocol']): BotAgent =>
    directVisible && isHarnessCompatibleWithProtocol('pelago-direct', protocol)
      ? 'pelago-direct'
      : (pickDefaultHarnessForProtocol(protocol, installedManaged) ??
        pickDefaultHarnessForProtocol(protocol, visibleManaged) ??
        'pelago-direct')
  const providerById = new Map<string, ModelFabricProvider>()
  const entries: PelagoModelCatalogEntry[] = []

  for (const provider of snapshot.providers) {
    if (!provider.enabled) {
      continue
    }
    providerById.set(provider.id, provider)
    const agent = pickHarness(provider.protocol)
    const compatibleAgents = compatibleHarnessesForProtocol(
      provider.protocol,
      installedManaged,
      visibility
    )
    const installed = agent === 'pelago-direct' ? directVisible : effectiveInstalled.has(agent)
    const isLocal = isLocalModelFabricProvider(provider)
    const health = providerHealth(provider)

    for (const model of provider.models) {
      const modelId = model.id.trim()
      if (!modelId || model.enabled === false) {
        continue
      }
      const isFreeLocal = isLocal && !hasExplicitModelPricing(model)
      const resolved = resolveModelClassification(agent, modelId, overrides, provider.id, {
        ...(model.tier ? { tier: model.tier } : {}),
        ...(model.specialties && model.specialties.length > 0
          ? { specialties: model.specialties }
          : {}),
        billingKind: isFreeLocal ? 'local' : 'api',
        ...(model.pricing ? { pricing: model.pricing, pricingSource: 'user' as const } : {})
      })
      if (options.includeExcluded === false && resolved.tier === 'excluded') {
        continue
      }
      entries.push({
        key: resolved.key,
        agent,
        compatibleAgents,
        providerId: provider.id,
        modelId,
        displayName: model.displayName?.trim() || modelId,
        tier: resolved.tier,
        specialties: resolved.specialties,
        billingKind: resolved.billingKind,
        quotaWeight: resolved.quotaWeight,
        pricing: resolved.pricing,
        pricingSource: resolved.pricingSource,
        ...(resolved.note ? { note: resolved.note } : {}),
        source: resolved.source,
        ...(resolved.matchedPattern ? { matchedPattern: resolved.matchedPattern } : {}),
        isNewDiscovery: false,
        isCustomOnly: false,
        defaultTier: resolved.defaults.tier,
        defaultSpecialties: resolved.defaults.specialties,
        defaultBillingKind: resolved.defaults.billingKind,
        defaultQuotaWeight: resolved.defaults.quotaWeight,
        botToolsOff:
          isBotToolsOffAgent(agent) ||
          model.supportsTools === false ||
          (model.supportsTools !== true && isModelToolsKnownUnsupported(provider.id, modelId)),
        installed,
        health
      })
    }
  }

  entries.push(
    ...buildRouteGroupCatalogEntries({
      routeGroups: snapshot.routeGroups,
      providerById,
      overrides,
      pickHarness,
      installedManaged,
      effectiveInstalled,
      directVisible,
      includeExcluded: options.includeExcluded,
      visibility
    })
  )

  return entries
}

export async function appendModelFabricCatalogEntries(
  entries: PelagoModelCatalogEntry[],
  overrides: readonly PelagoModelClassificationOverride[],
  installedSet: ReadonlySet<BotAgent>,
  options: { includeExcluded?: boolean; visibility?: PelagoAgentVisibilitySettings | null } = {}
): Promise<void> {
  const fabricEntries = await buildModelFabricCatalogEntries(overrides, installedSet, options)
  const fabricMirrors = new Set<string>()
  for (const entry of fabricEntries) {
    if (entry.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
      fabricMirrors.add(entry.modelId.toLowerCase())
    }
    if (entry.providerId) {
      fabricMirrors.add(`${entry.providerId}/${entry.modelId}`.toLowerCase())
    }
  }
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const existing = entries[i]!
    if (existing.agent === 'pelago-direct' && !existing.providerId && fabricMirrors.has(existing.modelId.trim().toLowerCase())) {
      entries.splice(i, 1)
    }
  }
  const seenKeys = new Set(entries.map((e) => e.key.toLowerCase()))
  for (const entry of fabricEntries) {
    const key = entry.key.toLowerCase()
    if (!seenKeys.has(key)) {
      entries.push(entry)
      seenKeys.add(key)
    }
  }
  entries.sort(
    (a, b) =>
      a.agent.localeCompare(b.agent) ||
      (a.providerId ?? '').localeCompare(b.providerId ?? '') ||
      a.modelId.localeCompare(b.modelId)
  )
}
