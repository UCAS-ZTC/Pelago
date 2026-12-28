// Employees that cannot work yet because no usable AI model is connected to their host.
import { isModelFabricReady } from '@/pelago-shell/pelago-ide-agent-readiness'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useModelFabricProviders } from './use-model-fabric-providers'

/** Claude, Codex and the others bring their own model; only Pelago Direct needs one connected here. */
export function useBotsWaitingForModel(
  bots: readonly Pick<Bot, 'agent'>[],
  hostId: ExecutionHostId
): number {
  const directCount = bots.filter((bot) => bot.agent === 'pelago-direct').length
  const { providers, routeGroups, known } = useModelFabricProviders({
    hostId,
    enabled: directCount > 0
  })
  return known && !isModelFabricReady(providers, routeGroups) ? directCount : 0
}
