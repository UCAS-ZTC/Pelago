// Pure Pelago model router: enforces externalMaxTier, maxTier, allowedAgents (including empty disjoint []),
// excluded tier, botToolsOff, health ranking, hallucinated-model fallback, and per-session switch throttle.
import type { BotAgent } from '../../../shared/bot-types'
import { isBotToolsOffAgent } from '../../../shared/bots/pelago-bot-agent-capabilities'
import {
  clampTier,
  compareRoutableTiers,
  isCatalogEntryHealthyForRouting,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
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
  findEntryForModelHint,
  isAgentAllowedByPolicy,
  rankCandidates
} from './pelago-model-candidate-ranking'

export { isAgentAllowedByPolicy } from './pelago-model-candidate-ranking'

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
  model?: string
  effort?: string
  taskKind?: PelagoTaskKind
  requiresTools?: boolean
  actsForOwner: boolean
  excludeKeys?: ReadonlySet<string>
  excludeAgents?: ReadonlySet<BotAgent>
  budgetHardLocked?: boolean
  fallbackAgent: BotAgent
  fallbackModel?: string
  fallbackModelTier?: PelagoModelTier
}

export type ModelRouteResolution = {
  agent: BotAgent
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

  const eligible = entries.filter((entry) => {
    if (!isAgentAllowedByPolicy(policy, entry.agent)) {
      return false
    }
    if (normalizedExcludes?.has(entry.key.toLowerCase())) {
      return false
    }
    if (request.excludeAgents?.has(entry.agent)) {
      return false
    }
    if (entry.tier === 'excluded' || compareRoutableTiers(entry.tier, effectiveCeiling) > 0) {
      return false
    }
    return isCatalogEntryHealthyForRouting(entry, { requiresTools })
  })

  // D4 invariant: autonomous cross-provider runs step down full-access -> ask outside an explicit allowlist.
  const permissionNeedsStepDown = (chosenAgent: BotAgent): boolean =>
    chosenAgent !== request.fallbackAgent &&
    (!policy.allowedAgents || !policy.allowedAgents.includes(chosenAgent))

  let warning: string | undefined

  // 1. Explicit agent/model request (must be authorized, healthy, and within ceiling).
  if (request.agent || request.model) {
    const matched = findEntryForModelHint(
      eligible,
      request.agent,
      request.model,
      targetTier,
      specialty
    )
    if (matched) {
      const exactMatch =
        (!request.agent || matched.agent === request.agent) &&
        (!request.model || matched.modelId.toLowerCase() === request.model.toLowerCase())
      return {
        agent: matched.agent,
        model: matched.modelId,
        ...(request.effort ? { effort: request.effort } : {}),
        tier: matched.tier as PelagoRoutableTier,
        ...(specialty ? { specialty } : {}),
        fallbackUsed: !exactMatch,
        cappedByExternal,
        cappedByBudget,
        permissionStepDownRequired: permissionNeedsStepDown(matched.agent),
        ...(matched.note ? { note: matched.note } : {}),
        ...(!exactMatch && request.model
          ? {
              warning: `Resolved model alias "${request.model}" to "${matched.agent}::${matched.modelId}".`
            }
          : {})
      }
    }
    warning = `Requested ${request.agent ?? 'any'}${request.model ? `::${request.model}` : ''} is unavailable, excluded, or exceeds tier ceiling (${effectiveCeiling}); falling back to ${targetTier} chain.`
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
        return {
          agent: hit.agent,
          model: hit.modelId,
          effort: request.effort ?? ref.effort,
          tier: hit.tier as PelagoRoutableTier,
          specialty,
          fallbackUsed: Boolean(warning),
          cappedByExternal,
          cappedByBudget,
          permissionStepDownRequired: permissionNeedsStepDown(hit.agent),
          ...(hit.note ? { note: hit.note } : {}),
          ...(warning ? { warning } : {})
        }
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
        return {
          agent: hit.agent,
          model: hit.modelId,
          effort: request.effort ?? ref.effort,
          tier: hit.tier as PelagoRoutableTier,
          ...(specialty ? { specialty } : {}),
          fallbackUsed: Boolean(warning) || candidateTier !== targetTier,
          cappedByExternal,
          cappedByBudget,
          permissionStepDownRequired: permissionNeedsStepDown(hit.agent),
          ...(hit.note ? { note: hit.note } : {}),
          ...(warning ? { warning } : {})
        }
      }
    }
    const tierPool = rankCandidates(
      eligible.filter((e) => e.tier === candidateTier),
      specialty
    )
    const chosen = tierPool[0]
    if (chosen) {
      return {
        agent: chosen.agent,
        model: chosen.modelId,
        ...(request.effort ? { effort: request.effort } : {}),
        tier: chosen.tier as PelagoRoutableTier,
        ...(specialty ? { specialty } : {}),
        fallbackUsed: Boolean(warning) || candidateTier !== targetTier,
        cappedByExternal,
        cappedByBudget,
        permissionStepDownRequired: permissionNeedsStepDown(chosen.agent),
        ...(chosen.note ? { note: chosen.note } : {}),
        ...(warning ? { warning } : {})
      }
    }
  }

  // 4. Fail-closed fallback: only fall back to bot's default agent when catalog has no discovered entries for it
  //    AND the agent itself satisfies allowlist, excludeAgents, tools, and fallbackModel ceiling checks.
  const fallbackAgentOk =
    !request.excludeAgents?.has(request.fallbackAgent) &&
    isAgentAllowedByPolicy(policy, request.fallbackAgent) &&
    !(requiresTools && isBotToolsOffAgent(request.fallbackAgent))
  if (fallbackAgentOk && entries.length === 0) {
    const fbModel = request.fallbackModel
    const fbExcluded = Boolean(
      fbModel && normalizedExcludes?.has(`${request.fallbackAgent}::${fbModel}`.toLowerCase())
    )
    const fbTier = fbModel
      ? (request.fallbackModelTier ??
        resolveModelClassification(request.fallbackAgent, fbModel, []).tier)
      : undefined
    const fbOverCeiling =
      fbTier === 'excluded' ||
      (fbTier !== undefined && compareRoutableTiers(fbTier, effectiveCeiling) > 0)
    if (
      fbOverCeiling &&
      (request.budgetHardLocked === true ||
        !request.actsForOwner ||
        cappedByBudget ||
        cappedByExternal)
    ) {
      throw new InvalidArgumentError(
        `No authorized, healthy model within ${effectiveCeiling} ceiling is available for fallback while catalog is empty.`
      )
    }
    return {
      agent: request.fallbackAgent,
      ...(fbModel && !fbExcluded && !fbOverCeiling ? { model: fbModel } : {}),
      ...(request.effort ? { effort: request.effort } : {}),
      tier: targetTier,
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
    `No authorized, healthy model is available within tier ceiling "${effectiveCeiling}"${request.budgetHardLocked ? ' (budget locked to economy)' : ''}. Check Shared Bot Hub -> Model Tiers & Routing.`
  )
}
