// Shared helpers for `.pelago.json` v2 AI Employee roster listing, topological manager ordering, and fabric eligibility.
import type { Bot } from '../../../../shared/bot-types'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../../../shared/model-fabric/model-fabric-schemas'
import type { PelagoSnapshotBot } from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

type BotsListRpcResponse = { bots?: Bot[] }

export async function listLiveHostBotsForSnapshot(target: PelagoOrgRpcTarget): Promise<Bot[]> {
  try {
    const res = await callRuntimeRpc<BotsListRpcResponse>(target, 'bots.list', {})
    return Array.isArray(res?.bots) ? res.bots : []
  } catch {
    return []
  }
}

/** Orders imported bots topologically so chiefs and managers are assigned before their reports. */
export function orderBotsManagersFirst(
  entries: readonly { spec: PelagoSnapshotBot; botId: string }[]
): { spec: PelagoSnapshotBot; botId: string }[] {
  const byLowerName = new Map(entries.map((e) => [e.spec.name.trim().toLowerCase(), e]))
  const visited = new Set<string>()
  const visiting = new Set<string>()
  const ordered: { spec: PelagoSnapshotBot; botId: string }[] = []

  const visit = (entry: { spec: PelagoSnapshotBot; botId: string }): void => {
    const key = entry.spec.name.trim().toLowerCase()
    if (visited.has(key) || visiting.has(key)) {
      return
    }
    visiting.add(key)
    const mgrKey = entry.spec.managerName?.trim().toLowerCase()
    if (mgrKey && mgrKey !== key) {
      const mgr = byLowerName.get(mgrKey)
      if (mgr) {
        visit(mgr)
      }
    }
    visiting.delete(key)
    visited.add(key)
    ordered.push(entry)
  }

  // Chiefs first so single-chief demotion runs before subordinate edge assignment.
  for (const entry of entries) {
    if (entry.spec.role === 'chief') {
      visit(entry)
    }
  }
  for (const entry of entries) {
    visit(entry)
  }
  return ordered
}

export function canApplyModelFabricSelection(
  selection: NonNullable<PelagoSnapshotBot['modelFabric']>,
  knownProviderIds?: ReadonlySet<string> | null,
  knownRouteGroupIds?: ReadonlySet<string> | null
): boolean {
  if (selection.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    return knownRouteGroupIds ? knownRouteGroupIds.has(selection.modelId) : false
  }
  return knownProviderIds ? knownProviderIds.has(selection.providerId) : false
}
