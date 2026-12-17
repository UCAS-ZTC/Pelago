// Shared Route Group candidate ordering with Model Hub pricing override loading and Pace backoff.
import type { ModelFabricRouteGroup } from '../../shared/model-fabric/model-fabric-routing-schemas'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { readModelCatalogOverrides } from '../bots/pelago-model-routing/pelago-model-registry-store'
import type { CacheAffinityCoordinator, CacheAffinityEntry } from './model-fabric-cache-affinity'
import type { KeyCooldownTracker } from './model-fabric-key-cooldown'
import { waitCancellable, type KeyHealthTracker } from './model-fabric-key-health'
import type { ActiveKeySecret } from './model-fabric-provider-store'
import {
  selectRouteGroupCandidates,
  type ResolvedRouteGroupTarget
} from './model-fabric-route-group-selector'

export async function orderRouteGroupTargetsWithPace(params: {
  group: ModelFabricRouteGroup
  targets: readonly {
    provider: ModelFabricProvider
    modelId: string
    keys: readonly ActiveKeySecret[]
  }[]
  scopeKey: string | null
  affinity: CacheAffinityCoordinator
  cooldowns: KeyCooldownTracker
  health: KeyHealthTracker
  approxInputTokens: number
  signal: AbortSignal
  onPaceAbort: () => Error
}): Promise<{
  ordered: ResolvedRouteGroupTarget[]
  sticky: CacheAffinityEntry | null
  waitedForPace: boolean
}> {
  let sticky = params.affinity.lookup(params.scopeKey)
  const overrides =
    params.group.strategy === 'cheapest'
      ? await readModelCatalogOverrides().catch(() => [])
      : undefined
  const pick = () =>
    selectRouteGroupCandidates({
      group: params.group,
      resolvedProviders: params.targets,
      sticky,
      cooldowns: params.cooldowns,
      health: params.health,
      approxInputTokens: params.approxInputTokens,
      overrides
    })
  let selected = pick()
  let waitedForPace = false
  if (selected.paceWaitMs > 0) {
    waitedForPace = true
    const ok = await waitCancellable(selected.paceWaitMs, params.signal)
    if (!ok || params.signal.aborted) {
      throw params.onPaceAbort()
    }
    sticky = params.affinity.lookup(params.scopeKey)
    selected = pick()
  }
  return { ordered: selected.ordered, sticky, waitedForPace }
}
