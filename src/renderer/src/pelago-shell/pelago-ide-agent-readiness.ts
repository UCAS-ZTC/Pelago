// Pure Model Fabric readiness and smart agent-ordering helpers for Engineering IDE's AI Coding Agent panel.
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import { isExternalAgentVisibleInPelago } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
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

/** Orders available coding agents while filtering external CLIs and enabling Pelago Direct across Local, WSL 2, and SSH. */
export function resolvePelagoIdeAvailableAgents({
  detectedAgents,
  pelagoDirectReady,
  fabricLoading,
  disabledTuiAgents,
  pelagoEnabledExternalAgents
}: {
  detectedAgents: readonly string[] | null | undefined
  hostId?: ExecutionHostId
  isWslWorktree?: boolean
  pelagoDirectReady: boolean
  fabricLoading: boolean
  disabledTuiAgents?: readonly TuiAgent[] | null
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
}): TuiAgent[] {
  const visibilitySettings =
    pelagoEnabledExternalAgents !== undefined || disabledTuiAgents !== undefined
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
      isExternalAgentVisibleInPelago(id, visibilitySettings)
    ) {
      external.push(id)
    }
  }
  const directAllowed = isExternalAgentVisibleInPelago('pelago-direct', visibilitySettings)
  if (!directAllowed) {
    return external
  }
  if (pelagoDirectReady || (fabricLoading && external.length === 0)) {
    return ['pelago-direct', ...external]
  }
  if (external.length > 0) {
    return [...external, 'pelago-direct']
  }
  return ['pelago-direct']
}
