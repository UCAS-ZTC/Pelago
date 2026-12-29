// Compact bucket helpers for FinOps aggregation (taskKind, usageScope, and legacy scope inference).
import type {
  PelagoModelScopeUsageRow,
  PelagoModelTaskKindUsageRow,
  PelagoUsageScope
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'

export function resolveRowUsageScope(row: {
  usage_scope?: string | null
  bot_id: string
  routing_source: string
}): PelagoUsageScope {
  if (
    row.usage_scope === 'company' ||
    row.usage_scope === 'engineering' ||
    row.usage_scope === 'system'
  ) {
    return row.usage_scope
  }
  if (row.routing_source === 'avatar-generation' || row.routing_source === 'pelago-vision-probe') {
    return 'system'
  }
  if (row.bot_id === '__direct__' || row.bot_id === '__engineering__') {
    return 'engineering'
  }
  return 'company'
}

export function accumulateTaskKindAndScope(args: {
  taskKindMap: Map<string, PelagoModelTaskKindUsageRow>
  scopeMap: Map<PelagoUsageScope, PelagoModelScopeUsageRow>
  taskKind: string | null | undefined
  scope: PelagoUsageScope
  tier: PelagoRoutableTier
  callCount: number
  measured: number
  estimated: number
  isUnmetered: boolean
  isLocalFree: boolean
}): void {
  const {
    taskKindMap,
    scopeMap,
    taskKind,
    scope,
    tier,
    callCount,
    measured,
    estimated,
    isUnmetered,
    isLocalFree
  } = args
  const tk = typeof taskKind === 'string' && taskKind.trim() ? taskKind.trim() : null
  if (tk) {
    const row = taskKindMap.get(tk) ?? {
      taskKind: tk,
      calls: 0,
      measuredCostUsd: 0,
      estimatedCostUsd: 0,
      unmeteredCalls: 0,
      tierCalls: {}
    }
    row.calls += callCount
    row.measuredCostUsd += measured
    row.estimatedCostUsd += estimated
    if (isUnmetered) {
      row.unmeteredCalls += callCount
    }
    row.tierCalls[tier] = (row.tierCalls[tier] ?? 0) + callCount
    taskKindMap.set(tk, row)
  }
  const sb = scopeMap.get(scope) ?? {
    scope,
    calls: 0,
    measuredCostUsd: 0,
    estimatedCostUsd: 0,
    unmeteredCalls: 0,
    localFreeCalls: 0
  }
  sb.calls += callCount
  sb.measuredCostUsd += measured
  sb.estimatedCostUsd += estimated
  if (isUnmetered) {
    sb.unmeteredCalls += callCount
  }
  if (isLocalFree) {
    sb.localFreeCalls += callCount
  }
  scopeMap.set(scope, sb)
}
