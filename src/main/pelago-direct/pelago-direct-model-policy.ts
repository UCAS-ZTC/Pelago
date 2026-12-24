// Enforces effective Company -> Department -> Bot model tier policy (`maxTier` / `allowedTiers`) on Pelago Direct turns.
import { randomUUID } from 'node:crypto'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../shared/agent-session/journal/agent-session-turn-notice'
import type { BotAgent } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import {
  isModelExplicitlyDisabledOnProvider,
  isModelFabricProviderRunnable
} from '../../shared/model-fabric/model-fabric-readiness'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  compareRoutableTiers,
  isFailClosedLocked
} from '../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import {
  PELAGO_ROUTABLE_TIERS,
  type PelagoModelClassificationOverride,
  type PelagoModelPolicy,
  type PelagoModelTier,
  type PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import {
  readCompanyModelPolicy,
  readModelCatalogOverrides
} from '../bots/pelago-model-routing/pelago-model-registry-store'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { isLocalModelFabricProvider } from '../model-fabric/model-fabric-usage-costing'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { PelagoDirectEventSink } from './pelago-direct-stream-iteration'

export type DirectModelPolicyEnforcementResult =
  | { ok: true; selection: ModelFabricSelectionRef; downgraded: false }
  | { ok: true; selection: ModelFabricSelectionRef; downgraded: true; notice: string }
  | { ok: false; error: string }

/** Derives permitted routable tiers from company-level `maxTier` (fail-closed to `economy` if corrupt). */
export function resolveCompanyAllowedTiers(
  companyPolicy: PelagoModelPolicy | null | undefined
): readonly PelagoRoutableTier[] {
  const maxTier: PelagoRoutableTier = isFailClosedLocked(companyPolicy)
    ? 'economy'
    : (companyPolicy?.maxTier ?? 'frontier')
  return PELAGO_ROUTABLE_TIERS.filter((tier) => compareRoutableTiers(tier, maxTier) <= 0)
}

/** True only when `allowedTiers` explicitly restricts at least one routable tier. */
export function isRestrictedAllowedTiers(
  allowedTiers: readonly PelagoRoutableTier[] | undefined
): allowedTiers is readonly PelagoRoutableTier[] {
  return (
    allowedTiers !== undefined &&
    PELAGO_ROUTABLE_TIERS.some((tier) => !allowedTiers.includes(tier))
  )
}

function classifyProviderModelTier(
  provider: ModelFabricProvider | undefined,
  modelId: string,
  overrides: readonly PelagoModelClassificationOverride[]
): PelagoModelTier {
  const lower = modelId.trim().toLowerCase()
  const listed = provider?.models.find((m) => m.id.trim().toLowerCase() === lower)
  return resolveModelClassification('pelago-direct', modelId, overrides, provider?.id, {
    ...(listed?.tier ? { tier: listed.tier } : {}),
    ...(provider ? { billingKind: isLocalModelFabricProvider(provider) ? 'local' : 'api' } : {})
  }).tier
}

function findCompliantModelInProviders(
  providers: readonly ModelFabricProvider[],
  preferredProviderId: string | null,
  orderedAllowed: readonly PelagoRoutableTier[],
  overrides: readonly PelagoModelClassificationOverride[]
): { selection: ModelFabricSelectionRef; tier: PelagoRoutableTier } | null {
  const sortedProviders = preferredProviderId
    ? [
        ...providers.filter((p) => p.id === preferredProviderId),
        ...providers.filter((p) => p.id !== preferredProviderId)
      ]
    : providers
  for (const tierPref of orderedAllowed) {
    for (const provider of sortedProviders) {
      for (const entry of provider.models) {
        const modelId = entry.id.trim()
        if (!modelId || entry.enabled === false) {
          continue
        }
        const tier = classifyProviderModelTier(provider, modelId, overrides)
        if (tier === tierPref) {
          return { selection: { providerId: provider.id, modelId }, tier }
        }
      }
    }
  }
  return null
}

function evaluateRouteGroupSelection(
  group: ModelFabricRouteGroup | undefined,
  byId: ReadonlyMap<string, ModelFabricProvider>,
  allowedSet: ReadonlySet<PelagoRoutableTier>,
  orderedAllowed: readonly PelagoRoutableTier[],
  overrides: readonly PelagoModelClassificationOverride[]
): {
  compliant: boolean
  reasonLabel: string
  groupFallback: { selection: ModelFabricSelectionRef; tier: PelagoRoutableTier } | null
} {
  if (!group || !group.enabled) {
    return { compliant: false, reasonLabel: 'unavailable route group', groupFallback: null }
  }
  const runnableTargets: { providerId: string; modelId: string; tier: PelagoModelTier }[] = []
  for (const target of group.targets) {
    if (target.enabled === false) {
      continue
    }
    const provider = byId.get(target.providerId)
    if (
      !provider ||
      !isModelFabricProviderRunnable(provider) ||
      isModelExplicitlyDisabledOnProvider(provider, target.modelId)
    ) {
      continue
    }
    runnableTargets.push({
      providerId: provider.id,
      modelId: target.modelId,
      tier: classifyProviderModelTier(provider, target.modelId, overrides)
    })
  }
  if (runnableTargets.length === 0) {
    return { compliant: false, reasonLabel: 'unavailable route group', groupFallback: null }
  }
  const disallowed = runnableTargets.find(
    (t) => t.tier === 'excluded' || !allowedSet.has(t.tier)
  )
  if (!disallowed) {
    return { compliant: true, reasonLabel: '', groupFallback: null }
  }
  for (const tierPref of orderedAllowed) {
    const hit = runnableTargets.find((t) => t.tier === tierPref)
    if (hit) {
      return {
        compliant: false,
        reasonLabel: `route group includes ${disallowed.tier}`,
        groupFallback: {
          selection: { providerId: hit.providerId, modelId: hit.modelId },
          tier: tierPref
        }
      }
    }
  }
  return {
    compliant: false,
    reasonLabel: `route group includes ${disallowed.tier}`,
    groupFallback: null
  }
}

export type DirectPolicyProviderSnapshot = {
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
}

export type DirectPolicyProviderStore = {
  listProviders: () => Promise<DirectPolicyProviderSnapshot>
}

/**
 * Validates `selection` against `allowedTiers` (or company `maxTier`) and org-excluded overrides
 * before streaming. Disallowed or excluded selections downgrade to the highest permitted runnable
 * model or fail closed clearly — for both bot and non-bot Pelago Direct sessions.
 */
export async function enforcePelagoDirectModelPolicy(input: {
  selection: ModelFabricSelectionRef
  allowedTiers?: readonly PelagoRoutableTier[]
  companyPolicy?: PelagoModelPolicy | null
  providerStore?: DirectPolicyProviderStore
  overrides?: readonly PelagoModelClassificationOverride[]
}): Promise<DirectModelPolicyEnforcementResult> {
  const effectiveAllowedTiers =
    input.allowedTiers ??
    resolveCompanyAllowedTiers(
      input.companyPolicy !== undefined
        ? input.companyPolicy
        : await readCompanyModelPolicy().catch(() => null)
    )
  const allowedSet = new Set(effectiveAllowedTiers)
  const orderedAllowed = [...allowedSet].sort((a, b) => compareRoutableTiers(b, a))
  const store: DirectPolicyProviderStore = input.providerStore ?? getHostModelFabricProviderStore()
  const emptySnapshot: DirectPolicyProviderSnapshot = { providers: [], routeGroups: [] }
  let overrides: readonly PelagoModelClassificationOverride[]
  if (input.overrides !== undefined) {
    overrides = input.overrides
  } else {
    try {
      overrides = await readModelCatalogOverrides()
    } catch {
      return {
        ok: false,
        error:
          'Organization model classification overrides could not be read; failing closed while model policy enforcement is active. Fix or reset overrides in Settings → Model Routing Center.'
      }
    }
  }
  if (
    input.allowedTiers === undefined &&
    !isRestrictedAllowedTiers(effectiveAllowedTiers) &&
    !overrides.some((entry) => entry.tier === 'excluded')
  ) {
    return { ok: true, selection: input.selection, downgraded: false }
  }
  const snapshot = await store.listProviders().catch(() => emptySnapshot)
  const byId = new Map<string, ModelFabricProvider>(
    snapshot.providers.map((p): [string, ModelFabricProvider] => [p.id, p])
  )
  const runnableProviders = snapshot.providers.filter(isModelFabricProviderRunnable)
  const { selection } = input

  let selectedTierLabel = 'disallowed'
  let fallback: { selection: ModelFabricSelectionRef; tier: PelagoRoutableTier } | null = null

  if (selection.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    const group = snapshot.routeGroups.find((g) => g.id === selection.modelId)
    const checked = evaluateRouteGroupSelection(group, byId, allowedSet, orderedAllowed, overrides)
    if (checked.compliant) {
      return { ok: true, selection, downgraded: false }
    }
    selectedTierLabel = checked.reasonLabel
    fallback =
      checked.groupFallback ??
      findCompliantModelInProviders(runnableProviders, null, orderedAllowed, overrides)
  } else {
    const provider = byId.get(selection.providerId)
    const tier = classifyProviderModelTier(provider, selection.modelId, overrides)
    if (tier !== 'excluded' && allowedSet.has(tier)) {
      return { ok: true, selection, downgraded: false }
    }
    selectedTierLabel = tier
    fallback = findCompliantModelInProviders(
      runnableProviders,
      selection.providerId,
      orderedAllowed,
      overrides
    )
  }

  if (fallback) {
    const reasonClause = selectedTierLabel.includes('excluded')
      ? 'excluded model'
      : `maxTier: ${orderedAllowed[0] ?? 'economy'}`
    return {
      ok: true,
      selection: fallback.selection,
      downgraded: true,
      notice: `Model downgraded by organization policy (${reasonClause}): ${selection.providerId}/${selection.modelId} (${selectedTierLabel}) → ${fallback.selection.providerId}/${fallback.selection.modelId} (${fallback.tier}).`
    }
  }
  const allowedDesc = orderedAllowed.length > 0 ? orderedAllowed.join(', ') : 'none'
  return {
    ok: false,
    error: `Model "${selection.providerId}/${selection.modelId}" (${selectedTierLabel}) is blocked by organization model policy (allowed tiers: ${allowedDesc}). No runnable Model Routing Center model satisfies this policy; adjust the bot/department/company model policy or enable a compliant model in Settings → Model Routing Center.`
  }
}

/** Enforces model policy inside `runPelagoDirectTurnLoop` and emits a downgrade notice if rewritten. */
export async function resolveDirectLoopPolicySelection(
  input: {
    sessionId: string
    agent: BotAgent
    turnScope: AgentJournalTurnScope
    sink: PelagoDirectEventSink
    selection: ModelFabricSelectionRef
    explicitSelection?: boolean
    allowedTiers?: readonly PelagoRoutableTier[]
    policyVerified?: boolean
    modelFabricService: { store?: DirectPolicyProviderStore }
  },
  secrets: readonly string[]
): Promise<
  | { ok: true; selection: ModelFabricSelectionRef; explicitSelection: boolean | undefined }
  | { ok: false; error: string }
> {
  if (input.policyVerified) {
    return { ok: true, selection: input.selection, explicitSelection: input.explicitSelection }
  }
  const enforced = await enforcePelagoDirectModelPolicy({
    selection: input.selection,
    allowedTiers: input.allowedTiers,
    providerStore: input.modelFabricService.store
  })
  if (!enforced.ok) {
    return { ok: false, error: scrubDirectToolText(enforced.error, secrets) }
  }
  if (enforced.downgraded) {
    input.sink.appendItem(
      buildDirectJournalIdentity(input.agent, input.sessionId, `pd-policy:${randomUUID()}`),
      {
        kind: 'status',
        tone: 'notice',
        presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
        text: scrubDirectToolText(enforced.notice, secrets)
      },
      { turnScope: input.turnScope }
    )
    input.sink.publish()
    return { ok: true, selection: enforced.selection, explicitSelection: false }
  }
  return { ok: true, selection: enforced.selection, explicitSelection: input.explicitSelection }
}
