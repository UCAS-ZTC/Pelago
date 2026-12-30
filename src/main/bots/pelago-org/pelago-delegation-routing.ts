// Which model a task runs on: the employee's own. Starts its session and says so in the task's record.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import {
  MAIN_AGENT_ROUTING_SOURCE,
  type PelagoDelegationRecord,
  type PelagoDelegationRoutingMeta
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { DELEGATION_DISPATCH_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import {
  rememberFoundingSessionTurnRouting,
  type TurnRoutingHint
} from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { startBotSession } from '../bot-chat-session'
import { mayRetryOnMainAgent } from '../pelago-model-routing/pelago-auto-escalation'
import { resolveTaskRouteForBot } from '../pelago-model-routing/pelago-auto-routing'

export type DelegationSessionRouteBinding = {
  bot: Bot
  modelFabric?: ModelFabricSelection
  routingHint?: TurnRoutingHint
  meta: PelagoDelegationRoutingMeta
}

export function inferDelegationTaskKind(input: {
  taskKind?: 'delegation_code' | 'delegation_general'
  specialty?: PelagoModelSpecialty
  title: string
  body: string
}): 'delegation_code' | 'delegation_general' {
  if (input.taskKind) {
    return input.taskKind
  }
  if (input.specialty === 'coding' || input.specialty === 'debugging') {
    return 'delegation_code'
  }
  const hint = inferLocalTaskHint({ text: `${input.title}\n${input.body}` })
  if (hint?.specialty === 'coding' || hint?.specialty === 'debugging') {
    return 'delegation_code'
  }
  return 'delegation_general'
}

/** The task as the assignee takes it on: on the program and model it already runs on. */
function mainAgentMeta(
  taskKind: 'delegation_code' | 'delegation_general',
  bot: Bot,
  asked: { tier?: PelagoRoutableTier; specialty?: PelagoModelSpecialty },
  escalationCount: number
): PelagoDelegationRoutingMeta {
  const model = bot.modelFabric?.modelId ?? bot.launch?.model
  return {
    taskKind,
    ...(asked.tier ? { requestedTier: asked.tier } : {}),
    ...(asked.specialty ? { requestedSpecialty: asked.specialty } : {}),
    agent: bot.agent,
    ...(bot.modelFabric ? { providerId: bot.modelFabric.providerId } : {}),
    ...(model ? { model } : {}),
    routingSource: MAIN_AGENT_ROUTING_SOURCE,
    escalationCount
  }
}

/**
 * A task goes to the employee itself, so it runs on the employee's own program and model. A tier or
 * specialty named with the task says which sub-agents fit it (see the directive), never who answers.
 */
export async function resolvePelagoDelegationRoute(
  runtime: OrcaRuntimeService,
  target: Bot,
  input: {
    taskKind?: 'delegation_code' | 'delegation_general'
    tier?: PelagoRoutableTier
    specialty?: PelagoModelSpecialty
    title: string
    body: string
  }
): Promise<DelegationSessionRouteBinding> {
  const taskKind = inferDelegationTaskKind(input)
  const main = mainAgentMeta(taskKind, target, input, 0)
  const limited = await resolveTaskRouteForBot(runtime, target, {
    role: 'main',
    taskKind,
    actsForOwner: true,
    requiresTools: true
  })
  if (!limited) {
    return { bot: target, meta: main }
  }
  const { decision, routingHint } = limited
  return {
    bot: limited.routedBot,
    modelFabric: limited.modelFabric,
    routingHint,
    meta: {
      ...main,
      tier: decision.tier,
      ...(decision.providerId ? { providerId: decision.providerId } : {}),
      ...(decision.model ? { model: decision.model } : {}),
      routingSource: routingHint.routingSource ?? 'policy',
      ...(routingHint.routingReason ? { routingReason: routingHint.routingReason } : {})
    }
  }
}

/** One more try after a failure or a stall, by the same employee on the same model; `null` for none. */
export async function resolvePelagoDelegationRetry(
  runtime: OrcaRuntimeService,
  target: Bot,
  record: PelagoDelegationRecord,
  errorText: string
): Promise<DelegationSessionRouteBinding | null> {
  const before = record.routing
  const tried = before?.escalationCount ?? 0
  if (!(await mayRetryOnMainAgent(runtime, target, { tried, errorText }))) {
    return null
  }
  const binding = await resolvePelagoDelegationRoute(runtime, target, {
    ...(before?.taskKind ? { taskKind: before.taskKind } : {}),
    ...(before?.requestedTier ? { tier: before.requestedTier } : {}),
    ...(before?.requestedSpecialty ? { specialty: before.requestedSpecialty } : {}),
    title: record.title,
    body: record.body
  })
  return { ...binding, meta: { ...binding.meta, escalationCount: tried + 1 } }
}

export async function startRoutedSubordinateSession(
  runtime: OrcaRuntimeService,
  bot: Bot,
  prompt: string,
  route?: DelegationSessionRouteBinding | null
): Promise<string> {
  const effectiveBot = route?.bot ?? bot
  const preSessionId = randomUUID()
  if (route?.routingHint) {
    rememberFoundingSessionTurnRouting(preSessionId, effectiveBot.agent, route.routingHint)
  }
  const actualSessionId = await startBotSession(runtime, effectiveBot, {
    sessionId: preSessionId,
    actsFor: { actsFor: [...OWNER_ACTS_FOR] },
    ...(route?.modelFabric !== undefined ? { modelFabric: route.modelFabric } : {}),
    message: {
      text: prompt,
      clientMessageId: `pelago-del-${randomUUID()}`,
      run: { memorySource: DELEGATION_DISPATCH_SOURCE }
    }
  })
  if (actualSessionId !== preSessionId && route?.routingHint) {
    rememberFoundingSessionTurnRouting(actualSessionId, effectiveBot.agent, route.routingHint)
  }
  return actualSessionId
}
