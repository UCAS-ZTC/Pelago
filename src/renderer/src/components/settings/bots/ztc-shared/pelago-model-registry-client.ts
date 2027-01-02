// Typed renderer RPC client for Pelago customizable model classification registry & 3-layer routing policy.
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  resolveBrowserTimeZone,
  type PelagoLocalDayRange
} from '../../../../../../shared/ztc-bots/pelago-briefing-dates'
import {
  startOfLocalWeekMs,
  type FinopsPeriod
} from '../../../../../../shared/ztc-bots/pelago-finops-period'
import type { EffectivePelagoModelPolicy } from '../../../../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelFinopsDailySummary,
  PelagoModelFinopsSummary
} from '../../../../../../shared/ztc-bots/pelago-model-finops-types'
import type {
  PelagoTierHealthAdvisory,
  PelagoTierHealthSummary
} from '../../../../../../shared/ztc-bots/pelago-model-tier-health'
import {
  PELAGO_MAX_OVERRIDES,
  PelagoModelClassificationOverrideSchema,
  PelagoModelPolicySchema,
  type PelagoBillingKind,
  type PelagoModelCatalogEntry,
  type PelagoModelClassificationOverride,
  type PelagoModelPolicy,
  type PelagoModelPricing,
  type PelagoModelSpecialty,
  type PelagoModelTier,
  type PelagoRoutableTier
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const defaultTarget = (): ZtcSharedRuntimeTarget => ownBotHost().target

export type PelagoModelCatalogSnapshot = {
  entries: PelagoModelCatalogEntry[]
  overrides: PelagoModelClassificationOverride[]
  installedAgents: string[]
  newDiscoveryCount: number
  tierHealthSummary?: PelagoTierHealthSummary
  tierHealthAdvisory?: PelagoTierHealthAdvisory | null
  companyPolicy?: PelagoModelPolicy | null
  botId?: string
  botName?: string
  effectivePolicy?: EffectivePelagoModelPolicy
  tierCeiling?: PelagoRoutableTier
  actsForOwner?: boolean
}

export function fetchPelagoModelCatalog(
  options: { botId?: string; includeExcluded?: boolean; refresh?: boolean } = {},
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<PelagoModelCatalogSnapshot> {
  return callRuntimeRpc<PelagoModelCatalogSnapshot>(target, 'pelago.models.catalog', options)
}

export function setPelagoModelOverride(
  params: {
    pattern: string
    matchKind: 'exact' | 'glob'
    tier?: PelagoModelTier
    specialties?: PelagoModelSpecialty[]
    billingKind?: PelagoBillingKind
    quotaWeight?: number
    pricingOverride?: PelagoModelPricing | null
    note?: string | null
  },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ ok: true; overrides: PelagoModelClassificationOverride[] }> {
  return callRuntimeRpc(target, 'pelago.models.setOverride', params)
}

export function deletePelagoModelOverride(
  pattern: string,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ ok: true; overrides: PelagoModelClassificationOverride[] }> {
  return callRuntimeRpc(target, 'pelago.models.deleteOverride', { pattern })
}

export function resetPelagoModelOverrides(
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ ok: true; overrides: PelagoModelClassificationOverride[] }> {
  return callRuntimeRpc(target, 'pelago.models.resetOverrides', {})
}

export function importPelagoModelOverrides(
  params: {
    mode?: 'merge' | 'replace'
    overrides: PelagoModelClassificationOverride[]
    policy?: PelagoModelPolicy
  },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ ok: true; overrides: PelagoModelClassificationOverride[]; importedCount?: number }> {
  return callRuntimeRpc(target, 'pelago.models.importOverrides', params)
}

export function fetchPelagoModelPolicy(
  params: {
    scope?: 'company' | 'department' | 'bot' | 'effective'
    deptId?: string
    botId?: string
  },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{
  scope: string
  deptId?: string
  botId?: string
  policy: PelagoModelPolicy | EffectivePelagoModelPolicy | null
}> {
  return callRuntimeRpc(target, 'pelago.models.policyGet', params)
}

export function savePelagoModelPolicy(
  params: {
    scope: 'company' | 'department' | 'bot'
    deptId?: string
    botId?: string
    policy: PelagoModelPolicy | null
  },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ ok: true; scope: string; policy: PelagoModelPolicy | null }> {
  return callRuntimeRpc(target, 'pelago.models.policySet', params)
}

/** An older host refuses a start it does not know; the last 7 days are the nearest it can say. */
function knowsNoStart(error: unknown): boolean {
  return error instanceof Error && /sinceMs|unrecognized key/i.test(error.message)
}

/** Costs of one period; `finopsPeriodOf` tells which period the answer is about. */
export async function fetchPelagoModelFinopsSummary(
  params: {
    period?: FinopsPeriod
    windowDays?: number
    botId?: string
    deptId?: string
    scope?: 'all' | 'company' | 'engineering'
    includeRecentRoutes?: boolean
  } = {},
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<PelagoModelFinopsSummary> {
  const { period, ...rest } = params
  const ask = (when: { windowDays?: number; sinceMs?: number }): Promise<PelagoModelFinopsSummary> =>
    callRuntimeRpc<PelagoModelFinopsSummary>(target, 'pelago.models.finopsSummary', { ...rest, ...when })
  if (period !== 'week') {
    return ask(period === undefined ? {} : { windowDays: period })
  }
  try {
    return await ask({ sinceMs: startOfLocalWeekMs(Date.now(), resolveBrowserTimeZone()) })
  } catch (error) {
    if (knowsNoStart(error)) {
      return ask({ windowDays: 7 })
    }
    throw error
  }
}

export function fetchPelagoModelFinopsDaily(
  params: {
    dayRanges: readonly PelagoLocalDayRange[]
    scope?: 'all' | 'company' | 'engineering'
  },
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<PelagoModelFinopsDailySummary> {
  return callRuntimeRpc<PelagoModelFinopsDailySummary>(target, 'pelago.models.finopsDaily', params)
}

export function clearPelagoModelFinopsLedger(
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{ ok: true; deleted: number }> {
  return callRuntimeRpc<{ ok: true; deleted: number }>(target, 'pelago.models.clearLedger', {})
}

export function autoRecommendPelagoModels(
  apply = true,
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<{
  ok: true
  applied: boolean
  recommended: Pick<PelagoModelPolicy, 'tierChains' | 'specialtyChains'>
  policy: PelagoModelPolicy | null
}> {
  return callRuntimeRpc(target, 'pelago.models.autoRecommend', { apply })
}

export function parsePelagoModelImportJson(
  text: string,
  invalidMessage: string
): { overrides: PelagoModelClassificationOverride[]; policy?: PelagoModelPolicy } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(invalidMessage)
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray((parsed as { overrides?: unknown }).overrides)
  ) {
    throw new Error(invalidMessage)
  }
  const raw = parsed as { overrides: unknown[]; policy?: unknown }
  if (raw.overrides.length > PELAGO_MAX_OVERRIDES) {
    throw new Error(invalidMessage)
  }
  const now = Date.now()
  const overrides: PelagoModelClassificationOverride[] = raw.overrides.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(invalidMessage)
    }
    const rec = item as Record<string, unknown>
    const candidate = {
      ...rec,
      updatedAt:
        typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : now
    }
    const check = PelagoModelClassificationOverrideSchema.safeParse(candidate)
    if (!check.success) {
      throw new Error(check.error.issues[0]?.message ?? invalidMessage)
    }
    return check.data
  })
  if (raw.policy === undefined) {
    return { overrides }
  }
  const checked = PelagoModelPolicySchema.safeParse(raw.policy)
  if (!checked.success) {
    throw new Error(checked.error.issues[0]?.message ?? invalidMessage)
  }
  return { overrides, policy: checked.data }
}
