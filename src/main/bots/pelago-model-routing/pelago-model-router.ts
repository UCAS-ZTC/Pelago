// Pure Pelago model router: enforces externalMaxTier, maxTier, allowedAgents (including empty disjoint []),
// excluded tier, botToolsOff, health ranking, hallucinated-model fallback, and per-session switch throttle.
import type { BotAgent } from '../../../shared/bot-types'
import { isBotToolsOffAgent } from '../../../shared/bots/pelago-bot-agent-capabilities'
import { isManagedModelFabricAgent } from '../../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  clampTier,
  compareRoutableTiers,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import {
  formatModelRegistryKey,
  resolveModelClassification
} from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelSpecialty,
  PelagoModelTier,
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  entryMatchesRef,
  filterEligibleCatalogEntries,
  findEntryForModelHint,
  isAgentAllowedByPolicy,
  modelRouteProviderScope,
  rankCandidates
} from './pelago-model-candidate-ranking'

export { isAgentAllowedByPolicy, modelRouteProviderScope } from './pelago-model-candidate-ranking'

export {
  canAutoSwitch,
  checkAndRecordAutoSwitch,
  MAX_AUTO_SWITCHES_PER_WINDOW,
  recordAutoSwitch,
  resetAutoSwitchCounterForTest
} from './pelago-model-switch-throttle'

export type ModelRouteRequest = {
  tier?: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  agent?: BotAgent
  providerId?: string
  model?: string
  effort?: string
  taskKind?: PelagoTaskKind
  requiresTools?: boolean
  /** Explicitly controls whether uninstalled Model Fabric entries may run via direct in-process HTTP. */
  allowHttpDirect?: boolean
  actsForOwner: boolean
  excludeKeys?: ReadonlySet<string>
  excludeAgents?: ReadonlySet<BotAgent>
  excludeProviders?: ReadonlySet<string>
  budgetHardLocked?: boolean
  fallbackAgent: BotAgent
  fallbackProviderId?: string
  fallbackModel?: string
  fallbackModelTier?: PelagoModelTier
}

export type ModelRouteResolution = {
  agent: BotAgent
  providerId?: string
  model?: string
  effort?: string
  tier: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  fallbackUsed: boolean
  cappedByExternal: boolean
  cappedByBudget: boolean
  permissionStepDownRequired: boolean
  note?: string
  warning?: string
}

/** Resolves the best healthy authorized model for a request, enforcing all Pelago cost & security bounds. */
export function resolveModelRoute(
  request: ModelRouteRequest,
  policy: EffectivePelagoModelPolicy,
  entries: readonly PelagoModelCatalogEntry[]
): ModelRouteResolution {
  const requiresTools = request.requiresTools !== false
  const taskRule = request.taskKind ? policy.taskRules[request.taskKind] : undefined
  const rawTier: PelagoRoutableTier = request.tier ?? taskRule?.tier ?? 'balanced'
  const specialty = request.specialty ?? taskRule?.specialty

  const ownerCeiling = policy.maxTier
  const externalCeiling = request.actsForOwner
    ? ownerCeiling
    : clampTier(policy.externalMaxTier, ownerCeiling)
  const effectiveCeiling: PelagoRoutableTier = request.budgetHardLocked
    ? 'economy'
    : externalCeiling
  const cappedByExternal =
    !request.actsForOwner && compareRoutableTiers(rawTier, externalCeiling) > 0
  const cappedByBudget = Boolean(request.budgetHardLocked && rawTier !== 'economy')
  const targetTier = clampTier(rawTier, effectiveCeiling)

  const normalizedExcludes = request.excludeKeys
    ? new Set([...request.excludeKeys].map((k) => k.toLowerCase()))
    : undefined

  const eligible = filterEligibleCatalogEntries({
    entries,
    policy,
    effectiveCeiling,
    requiresTools,
    allowHttpDirect: request.allowHttpDirect,
    preferredAgent: request.fallbackAgent,
    normalizedExcludes,
    excludeAgents: request.excludeAgents,
    excludeProviders: request.excludeProviders
  })

  // D4 invariant: autonomous cross-provider runs step down full-access -> ask outside an explicit allowlist.
  const permissionNeedsStepDown = (chosenAgent: BotAgent): boolean =>
    chosenAgent !== request.fallbackAgent &&
    (!policy.allowedAgents || !policy.allowedAgents.includes(chosenAgent))

  let warning: string | undefined

  const toResolution = (
    entry: PelagoModelCatalogEntry,
    extra: {
      agentOverride?: BotAgent
      effort?: string
      fallbackUsed: boolean
      spec?: PelagoModelSpecialty
      warn?: string
    }
  ): ModelRouteResolution => {
    const resolvedAgent = extra.agentOverride ?? entry.agent
    return {
      agent: resolvedAgent,
      ...(entry.providerId ? { providerId: entry.providerId } : {}),
      model: entry.modelId,
      ...(extra.effort ? { effort: extra.effort } : {}),
      tier: entry.tier as PelagoRoutableTier,
      ...(extra.spec ? { specialty: extra.spec } : {}),
      fallbackUsed: extra.fallbackUsed,
      cappedByExternal,
      cappedByBudget,
      permissionStepDownRequired: permissionNeedsStepDown(resolvedAgent),
      ...(entry.note ? { note: entry.note } : {}),
      ...(extra.warn ? { warning: extra.warn } : {})
    }
  }

  // 1. Explicit agent/provider/model request (must be authorized, healthy, and within ceiling).
  const reqProviderId = request.providerId?.trim() || undefined
  const reqModel = request.model?.trim() || undefined
  if (request.agent || reqProviderId || reqModel) {
    const matched = findEntryForModelHint(
      eligible,
      request.agent,
      reqModel,
      targetTier,
      specialty,
      reqProviderId
    )
    if (matched) {
      const boundAgent =
        request.agent && matched.compatibleAgents?.includes(request.agent)
          ? request.agent
          : matched.agent
      const exactMatch =
        (!request.agent || boundAgent === request.agent) &&
        (!reqProviderId || matched.providerId === reqProviderId) &&
        (!reqModel || matched.modelId.toLowerCase() === reqModel.toLowerCase())
      return toResolution(matched, {
        agentOverride: boundAgent,
        effort: request.effort,
        spec: specialty,
        fallbackUsed: !exactMatch,
        warn:
          !exactMatch && reqModel
            ? `Resolved model alias "${reqModel}" to "${matched.key}".`
            : undefined
      })
    }
    const reqScope = `${request.agent ?? 'any'}${reqProviderId ? `@${reqProviderId}` : ''}`
    warning = `Requested ${reqScope}${reqModel ? `::${reqModel}` : ''} is unavailable, excluded, or exceeds tier ceiling (${effectiveCeiling}); falling back to ${targetTier} chain.`
  }

  const tierOrder: PelagoRoutableTier[] =
    targetTier === 'frontier'
      ? ['frontier', 'balanced', 'economy']
      : targetTier === 'balanced'
        ? ['balanced', 'economy']
        : ['economy']

  // 2. Specialty priority chain bounded by `targetTier` (never upgrades `--tier economy --specialty coding` to frontier!).
  if (specialty) {
    const specChain = policy.specialtyChains[specialty] ?? []
    for (const ref of specChain) {
      const hit = eligible.find(
        (e) =>
          entryMatchesRef(e, ref) &&
          e.tier !== 'excluded' &&
          compareRoutableTiers(e.tier, targetTier) <= 0
      )
      if (hit) {
        return toResolution(hit, {
          agentOverride: hit.compatibleAgents?.includes(ref.agent) ? ref.agent : hit.agent,
          effort: request.effort ?? ref.effort,
          spec: specialty,
          fallbackUsed: Boolean(warning),
          warn: warning
        })
      }
    }
  }

  // 3. Tier priority chain (primary -> cross-provider fallback, strictly <= candidateTier) & ranked catalog pool.
  for (const candidateTier of tierOrder) {
    const chain = policy.tierChains[candidateTier] ?? []
    for (const ref of chain) {
      const hit = eligible.find(
        (e) =>
          entryMatchesRef(e, ref) &&
          e.tier !== 'excluded' &&
          compareRoutableTiers(e.tier, candidateTier) <= 0
      )
      if (hit) {
        return toResolution(hit, {
          agentOverride: hit.compatibleAgents?.includes(ref.agent) ? ref.agent : hit.agent,
          effort: request.effort ?? ref.effort,
          spec: specialty,
          fallbackUsed: Boolean(warning) || candidateTier !== targetTier,
          warn: warning
        })
      }
    }
    const chosen = rankCandidates(
      eligible.filter((e) => e.tier === candidateTier),
      specialty
    )[0]
    if (chosen) {
      return toResolution(chosen, {
        effort: request.effort,
        spec: specialty,
        fallbackUsed: Boolean(warning) || candidateTier !== targetTier,
        warn: warning
      })
    }
  }

  // 4. Fail-closed fallback: only fall back to bot's default agent when catalog has no discovered entries for it
  //    AND the agent itself satisfies allowlist, excludeAgents, tools, and fallbackModel ceiling checks.
  const fallbackScope = modelRouteProviderScope(request.fallbackAgent, request.fallbackProviderId)
  const fallbackAgentOk =
    !request.excludeAgents?.has(request.fallbackAgent) &&
    !request.excludeProviders?.has(fallbackScope) &&
    isAgentAllowedByPolicy(policy, request.fallbackAgent) &&
    !(requiresTools && isBotToolsOffAgent(request.fallbackAgent))
  if (fallbackAgentOk && entries.length === 0) {
    const fbModel = request.fallbackModel
    const fbKey = fbModel
      ? formatModelRegistryKey(request.fallbackAgent, fbModel, request.fallbackProviderId)
      : ''
    const fbExcluded = Boolean(fbKey && normalizedExcludes?.has(fbKey.toLowerCase()))
    const fbTier = fbModel
      ? (request.fallbackModelTier ??
        resolveModelClassification(request.fallbackAgent, fbModel, [], request.fallbackProviderId)
          .tier)
      : undefined
    const fbOverCeiling =
      fbTier === 'excluded' ||
      (fbTier !== undefined && compareRoutableTiers(fbTier, effectiveCeiling) > 0)
    if (fbOverCeiling) {
      throw new InvalidArgumentError(
        `No authorized, healthy model within ${effectiveCeiling} ceiling is available for fallback while catalog is empty.`
      )
    }
    const validFbProvider =
      !request.fallbackProviderId || isManagedModelFabricAgent(request.fallbackAgent)
    const useFbModel = Boolean(fbModel && !fbExcluded && validFbProvider)
    return {
      agent: request.fallbackAgent,
      ...(useFbModel && request.fallbackProviderId
        ? { providerId: request.fallbackProviderId }
        : {}),
      ...(useFbModel && fbModel ? { model: fbModel } : {}),
      ...(request.effort ? { effort: request.effort } : {}),
      tier: useFbModel && fbTier ? fbTier : targetTier,
      ...(specialty ? { specialty } : {}),
      fallbackUsed: true,
      cappedByExternal,
      cappedByBudget,
      permissionStepDownRequired: false,
      warning:
        warning ?? `Model catalog is empty; falling back to default agent ${request.fallbackAgent}.`
    }
  }
  const bestRemaining = rankCandidates(eligible, specialty)[0]
  if (bestRemaining) {
    return {
      agent: bestRemaining.agent,
      ...(bestRemaining.providerId ? { providerId: bestRemaining.providerId } : {}),
      model: bestRemaining.modelId,
      ...(request.effort ? { effort: request.effort } : {}),
      tier: bestRemaining.tier as PelagoRoutableTier,
      ...(specialty ? { specialty } : {}),
      fallbackUsed: true,
      cappedByExternal,
      cappedByBudget,
      permissionStepDownRequired: permissionNeedsStepDown(bestRemaining.agent),
      ...(bestRemaining.note ? { note: bestRemaining.note } : {}),
      warning:
        warning ?? `No healthy model matched tier "${targetTier}"; selected ${bestRemaining.key}.`
    }
  }
  throw new InvalidArgumentError(
    `No authorized, healthy model is available within tier ceiling "${effectiveCeiling}"${request.budgetHardLocked ? ' (budget locked to economy)' : ''}. Check Model Routing Center -> Model Tiers & Routing.`
  )
}
