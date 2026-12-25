// Route Group projection & shared provider-health helpers for Model Fabric catalog entries.
import {
  isExternalAgentVisibleInPelago,
  type PelagoAgentVisibilitySettings
} from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bot-types'
import { isBotToolsOffAgent } from '../../../shared/bots/pelago-bot-agent-capabilities'
import {
  isHarnessCompatibleWithProtocol,
  isManagedModelFabricAgent
} from '../../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import { compareRoutableTiers } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelClassificationOverride,
  PelagoModelHealthStatus,
  PelagoModelTier,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../../model-fabric/model-fabric-usage-costing'
import { isModelToolsKnownUnsupported } from '../../pelago-direct/pelago-direct-error-recovery'

export function providerHealth(provider: ModelFabricProvider): PelagoModelHealthStatus {
  if (provider.authHeaderMode === 'none') {
    return 'healthy'
  }
  return provider.keys.some((k) => k.enabled) ? 'healthy' : 'unauthenticated'
}

export function compatibleHarnessesForProtocol(
  protocol: ModelFabricProvider['protocol'],
  installedManaged: ReadonlySet<BotAgent>,
  visibility?: PelagoAgentVisibilitySettings | null
): BotAgent[] {
  const all = BOT_AGENTS.filter(
    (a) =>
      isManagedModelFabricAgent(a) &&
      isHarnessCompatibleWithProtocol(a, protocol) &&
      isExternalAgentVisibleInPelago(a, visibility)
  )
  const installed = all.filter((a) => installedManaged.has(a))
  return installed.length > 0 ? installed : all
}

function highestRoutableTier(tiers: readonly PelagoModelTier[]): PelagoModelTier {
  let max: PelagoRoutableTier | null = null
  for (const tier of tiers) {
    if (tier === 'excluded') {
      continue
    }
    if (max === null || compareRoutableTiers(tier, max) > 0) {
      max = tier
    }
  }
  return max ?? 'excluded'
}

export function buildRouteGroupCatalogEntries(input: {
  routeGroups: readonly ModelFabricRouteGroup[]
  providerById: ReadonlyMap<string, ModelFabricProvider>
  overrides: readonly PelagoModelClassificationOverride[]
  pickHarness: (protocol: ModelFabricProvider['protocol']) => BotAgent
  installedManaged: ReadonlySet<BotAgent>
  effectiveInstalled: ReadonlySet<BotAgent>
  directVisible: boolean
  includeExcluded?: boolean
  visibility?: PelagoAgentVisibilitySettings | null
}): PelagoModelCatalogEntry[] {
  const {
    routeGroups,
    providerById,
    overrides,
    pickHarness,
    installedManaged,
    effectiveInstalled,
    directVisible,
    includeExcluded,
    visibility
  } = input
  const entries: PelagoModelCatalogEntry[] = []

  for (const group of routeGroups) {
    if (!group.enabled || group.targets.length === 0) {
      continue
    }
    const activeTargets = group.targets
      .filter((t) => t.enabled !== false)
      .map((t) => {
        const provider = providerById.get(t.providerId)
        if (!provider) {
          return null
        }
        const modelEntry = provider.models.find(
          (m) => m.id.trim().toLowerCase() === t.modelId.trim().toLowerCase()
        )
        if (modelEntry?.enabled === false) {
          return null
        }
        return { provider, modelId: t.modelId, modelEntry }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
    if (activeTargets.length === 0) {
      continue
    }
    const primary =
      activeTargets.find((t) => providerHealth(t.provider) === 'healthy') ?? activeTargets[0]!
    const agent = pickHarness(primary.provider.protocol)
    const compatibleAgents = compatibleHarnessesForProtocol(
      primary.provider.protocol,
      installedManaged,
      visibility
    )
    const installed = agent === 'pelago-direct' ? directVisible : effectiveInstalled.has(agent)
    const allFreeLocal = activeTargets.every(
      (t) => isLocalModelFabricProvider(t.provider) && !hasExplicitModelPricing(t.modelEntry)
    )
    const anyHealthy = activeTargets.some((t) => providerHealth(t.provider) === 'healthy')
    const healthyTargets = activeTargets.filter((t) => providerHealth(t.provider) === 'healthy')
    const tierTargets = healthyTargets.length > 0 ? healthyTargets : activeTargets
    // Take MAX effective tier across routable targets so a mixed group never bypasses ceilings.
    const memberTiers = tierTargets.map((t) => {
      const memberAgent = pickHarness(t.provider.protocol)
      const memberFreeLocal =
        isLocalModelFabricProvider(t.provider) && !hasExplicitModelPricing(t.modelEntry)
      return resolveModelClassification(memberAgent, t.modelId, overrides, t.provider.id, {
        ...(t.modelEntry?.tier ? { tier: t.modelEntry.tier } : {}),
        billingKind: memberFreeLocal ? 'local' : 'api'
      }).tier
    })
    const defaultTier = highestRoutableTier(memberTiers)
    const resolved = resolveModelClassification(
      agent,
      group.id,
      overrides,
      PELAGO_ROUTE_GROUP_PROVIDER_ID,
      {
        tier: defaultTier,
        specialties:
          primary.modelEntry?.specialties && primary.modelEntry.specialties.length > 0
            ? primary.modelEntry.specialties
            : ['tool_use'],
        billingKind: allFreeLocal ? 'local' : 'api',
        ...(primary.modelEntry?.pricing && !allFreeLocal
          ? { pricing: primary.modelEntry.pricing, pricingSource: 'user' as const }
          : {})
      }
    )
    if (includeExcluded === false && resolved.tier === 'excluded') {
      continue
    }
    const allTargetsToolsOff =
      activeTargets.length > 0 &&
      activeTargets.every(
        (t) =>
          t.modelEntry?.supportsTools === false ||
          (t.modelEntry?.supportsTools !== true &&
            isModelToolsKnownUnsupported(t.provider.id, t.modelId))
      )
    entries.push({
      key: resolved.key,
      agent,
      compatibleAgents,
      providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
      modelId: group.id,
      displayName: `${group.label} (${group.strategy})`,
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
      botToolsOff: isBotToolsOffAgent(agent) || allTargetsToolsOff,
      installed,
      health: anyHealthy ? 'healthy' : 'unauthenticated'
    })
  }

  return entries
}
