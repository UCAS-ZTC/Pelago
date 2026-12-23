// Fail-closed, policy-compliant Vision model candidate resolution over Model Routing Center.
import { isManagedModelFabricAgent } from '../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  isModelExplicitlyDisabledOnProvider,
  isModelFabricProviderRunnable
} from '../../shared/model-fabric/model-fabric-readiness'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricSelection
} from '../../shared/model-fabric/model-fabric-schemas'
import { parseModelSpecParts } from '../../shared/model-fabric/model-fabric-spec-parser'
import { compareRoutableTiers } from '../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { resolveEffectiveModelClassification } from '../bots/pelago-model-routing/pelago-model-effective-classification'
import {
  readCompanyModelPolicy,
  readModelCatalogOverrides
} from '../bots/pelago-model-routing/pelago-model-registry-store'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../model-fabric/model-fabric-usage-costing'
import { resolveCompanyAllowedTiers } from '../pelago-direct/pelago-direct-model-policy'

const KNOWN_TEXT_ONLY_MODEL_RE =
  /(?:^|[/:-])(?:deepseek-(?:chat|reasoner|r1|v3)|.*coder|.*codex|o3-mini)(?:$|[/:-])/i

export type RankedVisionCandidate = {
  selection: ModelFabricSelection
  tier: PelagoRoutableTier
  agent: 'claude' | 'codex'
  label: string
}

/** Resolves ordered vision-capable Model Routing Center candidates failing closed on policy/override errors. */
export async function resolveVisionOcrCandidates(args: {
  modelFabricService?: Pick<ModelFabricRuntimeService, 'completeIrText' | 'store'>
  activeSelection?: ModelFabricSelection
  allowedTiers?: readonly PelagoRoutableTier[]
}): Promise<RankedVisionCandidate[]> {
  const svc = args.modelFabricService
  if (!svc) { return [] }
  let snapshot: Awaited<ReturnType<typeof svc.store.listProviders>>
  let overrides: Awaited<ReturnType<typeof readModelCatalogOverrides>>
  let policy: Awaited<ReturnType<typeof readCompanyModelPolicy>>
  try {
    ;[snapshot, overrides, policy] = await Promise.all([
      svc.store.listProviders(),
      readModelCatalogOverrides(),
      readCompanyModelPolicy()
    ])
  } catch {
    // Fail closed if policy or override catalog is unreadable/corrupt so excluded models are never bypassed.
    return []
  }

  const companyAllowed = resolveCompanyAllowedTiers(policy)
  const effectiveAllowed = args.allowedTiers
    ? companyAllowed.filter((t) => args.allowedTiers!.includes(t))
    : companyAllowed
  const allowedSet = new Set<PelagoRoutableTier>(effectiveAllowed)
  if (allowedSet.size === 0) { return [] }

  const agent: 'claude' | 'codex' = isManagedModelFabricAgent('claude') ? 'claude' : 'codex'
  const readyProviders = snapshot.providers
    .filter((p) => p.models.length > 0 && isModelFabricProviderRunnable(p))
    .toSorted(
      (a, b) => (isLocalModelFabricProvider(a) ? 0 : 1) - (isLocalModelFabricProvider(b) ? 0 : 1)
    )
  const readyById = new Map(readyProviders.map((p) => [p.id, p]))
  const out: RankedVisionCandidate[] = []
  const seen = new Set<string>()
  const pushCandidate = (providerId: string, modelId: string, tier: PelagoRoutableTier): void => {
    const key = `${providerId}::${modelId}`
    if (seen.has(key) || !allowedSet.has(tier)) { return }
    seen.add(key)
    out.push({ selection: { providerId, modelId }, tier, agent, label: `${providerId}/${modelId}` })
  }

  const inspectProviderModel = (providerId: string, modelId: string) => {
    const provider = readyById.get(providerId)
    const entry = provider?.models.find((m) => m.enabled !== false && m.id === modelId)
    if (!provider || !entry || isModelExplicitlyDisabledOnProvider(provider, modelId)) {
      return { runnable: false, tier: 'excluded' as const, hasVision: false, isRouteGroup: false, isKnownTextOnly: false }
    }
    const isFreeLocal = isLocalModelFabricProvider(provider) && !hasExplicitModelPricing(entry)
    const resolved = resolveEffectiveModelClassification(
      'pelago-direct',
      entry.id,
      overrides,
      provider.id,
      { ...(entry.tier ? { tier: entry.tier } : {}), billingKind: isFreeLocal ? 'local' : 'api' },
      true
    )
    const explicitVision =
      entry.specialties?.includes('vision') === true ||
      resolved.specialties.includes('vision') ||
      /(?:\b(?:vision|vl|llava|bakllava|pixtral|moondream|minicpm-v|internvl|gemma[-_ ]?3|gpt-5-nano)\b|(?:\d|qwen|glm|yi)vl\b)/i.test(
        entry.id
      )
    const isRouteGroup = entry.isRouteGroup === true || entry.id.startsWith('group/')
    const isKnownTextOnly = !explicitVision && KNOWN_TEXT_ONLY_MODEL_RE.test(entry.id)
    return { runnable: true, tier: resolved.tier, hasVision: explicitVision, isRouteGroup, isKnownTextOnly }
  }

  const inspectRouteGroup = (groupId: string) => {
    const grp = snapshot.routeGroups?.find((g) => g.id === groupId && g.enabled)
    if (!grp || grp.targets.length === 0) {
      return { runnable: false, tier: 'excluded' as const, hasVision: false, isRouteGroup: true, isKnownTextOnly: false }
    }
    const groupOverride = resolveEffectiveModelClassification(
      'pelago-direct',
      grp.id,
      overrides,
      PELAGO_ROUTE_GROUP_PROVIDER_ID,
      undefined,
      true
    )
    if (groupOverride.tier === 'excluded') {
      return { runnable: false, tier: 'excluded' as const, hasVision: false, isRouteGroup: true, isKnownTextOnly: false }
    }
    let maxTier: PelagoRoutableTier | null = null
    let runnableCount = 0
    let anyVision = false
    for (const target of grp.targets) {
      if (target.enabled === false) { continue }
      const info = inspectProviderModel(target.providerId, target.modelId)
      if (!info.runnable) { continue }
      if (info.tier === 'excluded' || !allowedSet.has(info.tier)) {
        return { runnable: false, tier: 'excluded' as const, hasVision: false, isRouteGroup: true, isKnownTextOnly: false }
      }
      runnableCount += 1
      if (info.hasVision) { anyVision = true }
      if (!maxTier || compareRoutableTiers(info.tier, maxTier) > 0) { maxTier = info.tier }
    }
    if (runnableCount === 0 || !maxTier) {
      return { runnable: false, tier: 'excluded' as const, hasVision: false, isRouteGroup: true, isKnownTextOnly: false }
    }
    return { runnable: true, tier: maxTier, hasVision: anyVision, isRouteGroup: true, isKnownTextOnly: false }
  }

  const inspectAny = (providerId: string, modelId: string) =>
    providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
      ? inspectRouteGroup(modelId)
      : inspectProviderModel(providerId, modelId)

  // Priority 1: Explicit vision specialty chain from company routing policy.
  const knownProviderIds = new Set([...snapshot.providers.map((p) => p.id), PELAGO_ROUTE_GROUP_PROVIDER_ID])
  for (const chainEntry of policy?.specialtyChains?.vision ?? []) {
    const rawModel = chainEntry.model?.trim()
    if (!rawModel) { continue }
    let providerId = chainEntry.providerId?.trim()
    let modelId = rawModel
    if (!providerId) {
      const parsed = parseModelSpecParts(rawModel, { knownProviderIds })
      providerId = parsed.providerId
      modelId = parsed.modelId ?? rawModel
    }
    if (providerId && modelId) {
      const info = inspectAny(providerId, modelId)
      if (info.runnable && info.tier !== 'excluded') { pushCandidate(providerId, modelId, info.tier) }
    }
  }

  // Priority 2: Employee's active selection if vision-capable or a compliant route group.
  if (args.activeSelection) {
    const { providerId, modelId } = args.activeSelection
    const info = inspectAny(providerId, modelId)
    if (info.runnable && info.tier !== 'excluded' && !info.isKnownTextOnly && (info.hasVision || info.isRouteGroup)) {
      pushCandidate(providerId, modelId, info.tier)
    }
  }

  // Priority 3: Ready vision-capable models in cost-efficient tier order (economy -> balanced -> frontier).
  for (const wantTier of ['economy', 'balanced', 'frontier'] as const) {
    if (!allowedSet.has(wantTier)) { continue }
    for (const provider of readyProviders) {
      for (const model of provider.models) {
        if (model.enabled === false) { continue }
        const info = inspectProviderModel(provider.id, model.id)
        if (info.runnable && info.tier === wantTier && info.hasVision && !info.isKnownTextOnly) {
          pushCandidate(provider.id, model.id, wantTier)
        }
      }
    }
  }

  // Priority 4: Any remaining compliant route groups (provider-side like ztc-fuse/group/gm AND pelago-group/*).
  for (const provider of readyProviders) {
    for (const model of provider.models) {
      if (model.enabled === false) { continue }
      const info = inspectProviderModel(provider.id, model.id)
      if (info.runnable && info.tier !== 'excluded' && info.isRouteGroup) {
        pushCandidate(provider.id, model.id, info.tier)
      }
    }
  }
  for (const grp of snapshot.routeGroups ?? []) {
    if (!grp.enabled) { continue }
    const info = inspectRouteGroup(grp.id)
    if (info.runnable && info.tier !== 'excluded') {
      pushCandidate(PELAGO_ROUTE_GROUP_PROVIDER_ID, grp.id, info.tier)
    }
  }
  return out
}
