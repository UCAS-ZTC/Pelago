// Which model a worker runs on. A worker is a helper an employee started, not the employee, so the rules for
// sub-agents pick its model unless one was named.
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { isBotAgent } from '../../../../../../shared/bot-types'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../../../../../bots/pelago-model-routing/pelago-auto-routing'
import { rememberFoundingSessionTurnRouting } from '../../../../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../../../orca-runtime'

type WorkerOptions = Readonly<Record<string, string>> | undefined

export async function workerModelOf<O extends WorkerOptions>(args: {
  runtime: OrcaRuntimeService
  agent: TuiAgent
  sessionId: string
  personaBotId?: string | null
  options?: O
}): Promise<{
  options: O | Record<string, string> | undefined
  modelFabric?: { providerId: string; modelId: string }
}> {
  const { runtime, agent, sessionId, options } = args
  const employee =
    args.personaBotId && !options?.model && isBotAgent(agent)
      ? runtime.bots.list().find((bot) => bot.id === args.personaBotId)
      : undefined
  if (!employee || !isBotAgent(agent)) {
    return { options }
  }
  const routed = await resolveTaskRouteForBot(runtime, employee, {
    role: 'sub-agent',
    taskKind: 'delegation_code',
    actsForOwner: true,
    requiresTools: true,
    activeAgent: agent
  }).catch((error: unknown) => {
    if (error instanceof PelagoPolicyRouteBlockedError) {
      throw error
    }
    return null
  })
  if (!routed?.applied) {
    return { options }
  }
  rememberFoundingSessionTurnRouting(sessionId, agent, routed.routingHint)
  return {
    options: routed.turnModelId ? { ...options, model: routed.turnModelId } : options,
    ...(routed.modelFabric ? { modelFabric: routed.modelFabric } : {})
  }
}
