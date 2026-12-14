// Pure Model Fabric readiness and smart agent-ordering helpers for Engineering IDE's AI Coding Agent panel.
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { isExternalAgentVisibleInPelago } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import {
  isModelFabricProviderRunnable,
  isModelFabricRouteGroupRunnable
} from '../../../shared/model-fabric/model-fabric-readiness'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'

export const PELAGO_IDE_STRUCTURED_AGENT_CANDIDATES: readonly TuiAgent[] = [
  'pelago-direct',
  'claude',
  'codex',
  'opencode',
  'antigravity',
  'cursor'
]

export function isPelagoIdeStructuredCandidate(id: string): id is TuiAgent {
  return PELAGO_IDE_STRUCTURED_AGENT_CANDIDATES.some((candidate) => candidate === id)
}

export function isModelFabricProviderReady(provider: ModelFabricProvider): boolean {
  return isModelFabricProviderRunnable(provider)
}

/** True when at least one enabled Model Fabric provider or route group can serve Pelago Direct turns. */
export function isModelFabricReady(
  providers: readonly ModelFabricProvider[],
  routeGroups: readonly ModelFabricRouteGroup[]
): boolean {
  if (providers.some(isModelFabricProviderRunnable)) {
    return true
  }
  const byId = new Map(providers.map((provider) => [provider.id, provider]))
  return routeGroups.some((group) => isModelFabricRouteGroupRunnable(group, byId))
}

/** Orders available coding agents while filtering local external CLIs through the user's opt-in setting and excluding Pelago Direct on remote/WSL targets. */
export function resolvePelagoIdeAvailableAgents({
  detectedAgents,
  hostId,
  isWslWorktree = false,
  pelagoDirectReady,
  fabricLoading,
  disabledTuiAgents,
  pelagoEnabledExternalAgents
}: {
  detectedAgents: readonly string[] | null | undefined
  hostId: ExecutionHostId
  isWslWorktree?: boolean
  pelagoDirectReady: boolean
  fabricLoading: boolean
  disabledTuiAgents?: readonly TuiAgent[] | null
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
}): TuiAgent[] {
  const isNativeLocal = hostId === LOCAL_EXECUTION_HOST_ID && !isWslWorktree
  const visibilitySettings =
    isNativeLocal && (pelagoEnabledExternalAgents !== undefined || disabledTuiAgents !== undefined)
      ? {
          ...(disabledTuiAgents !== undefined
            ? { disabledTuiAgents: disabledTuiAgents ? [...disabledTuiAgents] : [] }
            : {}),
          ...(pelagoEnabledExternalAgents !== undefined
            ? {
                pelagoEnabledExternalAgents: pelagoEnabledExternalAgents
                  ? [...pelagoEnabledExternalAgents]
                  : []
              }
            : {})
        }
      : undefined
  const detected = (detectedAgents ?? []).filter(isPelagoIdeStructuredCandidate)
  const external: TuiAgent[] = []
  for (const id of detected) {
    if (
      id !== 'pelago-direct' &&
      !external.includes(id) &&
      (!isNativeLocal || isExternalAgentVisibleInPelago(id, visibilitySettings))
    ) {
      external.push(id)
    }
  }
  if (!isNativeLocal) {
    return external.length > 0 ? external : ['claude']
  }
  const directAllowed = isExternalAgentVisibleInPelago('pelago-direct', visibilitySettings)
  if (!directAllowed) {
    return external.length > 0 ? external : ['pelago-direct']
  }
  if (pelagoDirectReady || (fabricLoading && external.length === 0)) {
    return ['pelago-direct', ...external]
  }
  if (external.length > 0) {
    return [...external, 'pelago-direct']
  }
  return ['pelago-direct']
}
