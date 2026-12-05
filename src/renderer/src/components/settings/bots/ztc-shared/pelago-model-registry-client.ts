// Typed renderer RPC client for Pelago customizable model classification registry & 3-layer routing policy.
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { EffectivePelagoModelPolicy } from '../../../../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoModelFinopsSummary } from '../../../../../../shared/ztc-bots/pelago-model-finops-types'
import {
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

export function fetchPelagoModelFinopsSummary(
  params: { windowDays?: number; botId?: string; deptId?: string } = {},
  target: ZtcSharedRuntimeTarget = defaultTarget()
): Promise<PelagoModelFinopsSummary> {
  return callRuntimeRpc<PelagoModelFinopsSummary>(target, 'pelago.models.finopsSummary', params)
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
  const raw = parsed as { overrides: Record<string, unknown>[]; policy?: unknown }
  const now = Date.now()
  const overrides = raw.overrides.map((item) => ({
    ...item,
    updatedAt:
      typeof item?.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : now
  })) as PelagoModelClassificationOverride[]
  if (raw.policy === undefined) {
    return { overrides }
  }
  const checked = PelagoModelPolicySchema.safeParse(raw.policy)
  if (!checked.success) {
    throw new Error(checked.error.issues[0]?.message ?? invalidMessage)
  }
  return { overrides, policy: checked.data }
}
