// Model Fabric tier-aware selection helper for source-grounded artifact extraction.
import type { BotAgent } from '../../shared/bot-types'
import {
  isSafeModelFabricModelId,
  isSafeModelFabricProviderId
} from '../../shared/model-fabric/model-fabric-identifiers'
import { parseModelSpecParts } from '../../shared/model-fabric/model-fabric-spec-parser'
import type { ModelFabricSelection } from '../../shared/model-fabric/model-fabric-schemas'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { resolveEffectiveModelClassification } from '../bots/pelago-model-routing/pelago-model-effective-classification'
import { readModelCatalogOverrides } from '../bots/pelago-model-routing/pelago-model-registry-store'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../model-fabric/model-fabric-usage-costing'

const TIER_MODEL_SPEC_RE = /^tier:(economy|balanced|frontier)$/i

export function buildPreferredTierOrder(
  preferredTier?: PelagoRoutableTier,
  allowedTiers?: readonly PelagoRoutableTier[]
): PelagoRoutableTier[] {
  if (preferredTier) {
    const base: readonly PelagoRoutableTier[] =
      preferredTier === 'frontier'
        ? ['frontier', 'balanced', 'economy']
        : preferredTier === 'balanced'
          ? ['balanced', 'economy']
          : ['economy']
    return allowedTiers ? base.filter((t) => allowedTiers.includes(t)) : [...base]
  }
  if (allowedTiers) {
    return [...new Set(allowedTiers)]
  }
  return ['economy', 'balanced', 'frontier']
}

export async function resolveExtractionModelSelection(
  svc: ModelFabricRuntimeService,
  modelSpec?: string,
  allowedTiers?: readonly PelagoRoutableTier[],
  preferredTier?: PelagoRoutableTier
): Promise<{
  selection: ModelFabricSelection
  tier: PelagoRoutableTier
  agent: BotAgent
}> {
  const [snapshot, overrides] = await Promise.all([
    svc.store.listProviders(),
    readModelCatalogOverrides().catch(() => [])
  ])
  const readyProviders = snapshot.providers
    .filter(
      (p) =>
        p.enabled &&
        p.models.length > 0 &&
        (p.authHeaderMode === 'none' || p.keys.some((k) => k.enabled))
    )
    .toSorted(
      (a, b) => (isLocalModelFabricProvider(a) ? 0 : 1) - (isLocalModelFabricProvider(b) ? 0 : 1)
    )
  const agent: BotAgent = 'pelago-direct'
  const tierAllowed = (tier: PelagoRoutableTier): boolean =>
    !allowedTiers || allowedTiers.includes(tier)

  const rawSpec = modelSpec?.trim()
  const tierMatch = rawSpec ? TIER_MODEL_SPEC_RE.exec(rawSpec) : null
  const effectivePreferredTier: PelagoRoutableTier | undefined = tierMatch
    ? (tierMatch[1]!.toLowerCase() as PelagoRoutableTier)
    : preferredTier
  const trimmedSpec = tierMatch ? undefined : rawSpec
  if (trimmedSpec) {
    const knownProviderIds = new Set(snapshot.providers.map((p) => p.id))
    const knownSlashModelIds = new Set(
      readyProviders.flatMap((p) =>
        p.models.filter((m) => m.enabled !== false && m.id.includes('/')).map((m) => m.id)
      )
    )
    const parsedSpec = parseModelSpecParts(trimmedSpec, { knownProviderIds, knownSlashModelIds })
    if (parsedSpec.providerId) {
      const providerId = parsedSpec.providerId
      const modelId = parsedSpec.modelId ?? ''
      if (!isSafeModelFabricProviderId(providerId) || !isSafeModelFabricModelId(modelId)) {
        throw new Error(`Invalid modelSpec "${trimmedSpec}".`)
      }
      const provider = readyProviders.find((p) => p.id === providerId)
      if (!provider) {
        throw new Error(`Model Routing Center provider "${providerId}" is not enabled or ready.`)
      }
      const listed = provider.models.find((m) => m.id === modelId)
      if (!listed || listed.enabled === false) {
        throw new Error(
          `Model "${modelId}" on provider "${providerId}" is unavailable or disabled.`
        )
      }
      const isFreeLocal = isLocalModelFabricProvider(provider) && !hasExplicitModelPricing(listed)
      const resolved = resolveEffectiveModelClassification(
        agent,
        modelId,
        overrides,
        provider.id,
        {
          ...(listed?.tier ? { tier: listed.tier } : {}),
          billingKind: isFreeLocal ? 'local' : 'api'
        },
        true
      )
      if (resolved.tier === 'excluded' || !tierAllowed(resolved.tier)) {
        throw new Error(
          `Model "${trimmedSpec}" (${resolved.tier}) is disallowed by bot model policy.`
        )
      }
      return { selection: { providerId: provider.id, modelId }, tier: resolved.tier, agent }
    }
    const targetModelId = parsedSpec.modelId ?? trimmedSpec
    if (!isSafeModelFabricModelId(targetModelId)) {
      throw new Error(`Invalid modelSpec "${trimmedSpec}".`)
    }
    for (const provider of readyProviders) {
      const hit = provider.models.find((m) => m.enabled !== false && m.id === targetModelId)
      if (hit) {
        const isFreeLocal = isLocalModelFabricProvider(provider) && !hasExplicitModelPricing(hit)
        const resolved = resolveEffectiveModelClassification(
          agent,
          hit.id,
          overrides,
          provider.id,
          {
            ...(hit.tier ? { tier: hit.tier } : {}),
            billingKind: isFreeLocal ? 'local' : 'api'
          },
          true
        )
        if (resolved.tier === 'excluded' || !tierAllowed(resolved.tier)) {
          throw new Error(
            `Model "${trimmedSpec}" (${resolved.tier}) is disallowed by bot model policy.`
          )
        }
        return {
          selection: { providerId: provider.id, modelId: hit.id },
          tier: resolved.tier,
          agent
        }
      }
    }
    throw new Error(
      `Requested modelSpec "${trimmedSpec}" was not found on any ready Model Routing Center provider.`
    )
  }

  const tierSearchOrder = buildPreferredTierOrder(effectivePreferredTier, allowedTiers)
  for (const tierPref of tierSearchOrder) {
    if (!tierAllowed(tierPref)) {
      continue
    }
    for (const provider of readyProviders) {
      const isLocal = isLocalModelFabricProvider(provider)
      const hit = provider.models.find((m) => {
        if (m.enabled === false || !m.id.trim()) {
          return false
        }
        const resolved = resolveEffectiveModelClassification(
          agent,
          m.id,
          overrides,
          provider.id,
          {
            ...(m.tier ? { tier: m.tier } : {}),
            billingKind: isLocal && !hasExplicitModelPricing(m) ? 'local' : 'api'
          },
          true
        )
        return resolved.tier === tierPref
      })
      if (hit) {
        return { selection: { providerId: provider.id, modelId: hit.id }, tier: tierPref, agent }
      }
    }
  }

  throw new Error(
    'No ready Model Routing Center provider matching the bot model policy is configured for LLM extraction. Configure a provider in Shared Brain -> Model Routing, or use 0-Token verification (`pelago.artifacts.verify`).'
  )
}
