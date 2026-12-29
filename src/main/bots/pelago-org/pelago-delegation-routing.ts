// Delegation three-tier auto-routing & failure auto-escalation helpers (isolated session binding + SQLite metadata).
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import type {
  PelagoDelegationRecord,
  PelagoDelegationRoutingMeta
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
import {
  resolveAutoEscalationRoute,
  resolveTaskRouteForBot,
  type ResolvedTaskRoute
} from '../pelago-model-routing/pelago-auto-routing'

export type DelegationSessionRouteBinding = {
  bot: Bot
  modelFabric?: ModelFabricSelection
  turnModelId?: string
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

function buildDelegationRoutingMeta(
  taskKind: 'delegation_code' | 'delegation_general',
  resolved: ResolvedTaskRoute,
  opts: {
    requestedTier?: PelagoRoutableTier
    requestedSpecialty?: PelagoModelSpecialty
    escalatedFromTier?: PelagoRoutableTier
    escalationCount?: number
  }
): PelagoDelegationRoutingMeta {
  const { decision, routingHint } = resolved
  return {
    taskKind,
    ...(opts.requestedTier ? { requestedTier: opts.requestedTier } : {}),
    ...(opts.requestedSpecialty ? { requestedSpecialty: opts.requestedSpecialty } : {}),
    tier: decision.tier,
    agent: decision.agent,
    ...(decision.providerId ? { providerId: decision.providerId } : {}),
    ...(decision.model ? { model: decision.model } : {}),
    routingSource: routingHint.routingSource ?? 'auto-route',
    ...(routingHint.routingReason ? { routingReason: routingHint.routingReason } : {}),
    ...(opts.escalatedFromTier ? { escalatedFromTier: opts.escalatedFromTier } : {}),
    ...(opts.escalationCount !== undefined ? { escalationCount: opts.escalationCount } : {})
  }
}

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
): Promise<DelegationSessionRouteBinding | null> {
  const taskKind = inferDelegationTaskKind(input)
  const hint = !input.tier
    ? inferLocalTaskHint({ text: `${input.title}\n${input.body}` })
    : null
  const inferredDelegationTier =
    !input.tier && taskKind === 'delegation_general' && hint?.tierSource === 'heuristic'
      ? hint.inferredTier
      : undefined
  const resolved = await resolveTaskRouteForBot(runtime, target, {
    taskKind,
    tier: input.tier,
    ...(inferredDelegationTier ? { inferredTier: inferredDelegationTier } : {}),
    specialty: input.specialty,
    actsForOwner: true,
    requiresTools: true,
    textHint: `${input.title}\n${input.body}`
  })
  if (!resolved) {
    return null
  }
  return {
    bot: resolved.routedBot,
    modelFabric: resolved.modelFabric,
    turnModelId: resolved.turnModelId,
    routingHint: resolved.routingHint,
    meta: buildDelegationRoutingMeta(taskKind, resolved, {
      requestedTier: input.tier,
      requestedSpecialty: input.specialty,
      escalationCount: 0
    })
  }
}

export async function resolvePelagoDelegationEscalation(
  runtime: OrcaRuntimeService,
  target: Bot,
  record: PelagoDelegationRecord,
  errorText: string,
  trigger: 'failure' | 'rework_rejected' = 'failure'
): Promise<DelegationSessionRouteBinding | null> {
  const currentMeta = record.routing
  const taskKind =
    currentMeta?.taskKind ??
    inferDelegationTaskKind({ title: record.title, body: record.body })
  const currentTier: PelagoRoutableTier = currentMeta?.tier ?? 'balanced'
  const escalationCount = currentMeta?.escalationCount ?? 0
  const resolved = await resolveAutoEscalationRoute(runtime, target, {
    taskKind,
    currentTier,
    escalationCount,
    actsForOwner: true,
    errorText,
    trigger,
    specialty: currentMeta?.requestedSpecialty,
    requiresTools: true,
    failedAgent: (currentMeta?.agent as Bot['agent'] | undefined) ?? target.agent,
    failedProviderId: currentMeta?.providerId ?? target.modelFabric?.providerId,
    failedModel: currentMeta?.model ?? target.modelFabric?.modelId ?? target.launch?.model
  })
  if (!resolved) {
    return null
  }
  return {
    bot: resolved.routedBot,
    modelFabric: resolved.modelFabric,
    turnModelId: resolved.turnModelId,
    routingHint: resolved.routingHint,
    meta: buildDelegationRoutingMeta(taskKind, resolved, {
      requestedTier: currentMeta?.requestedTier,
      requestedSpecialty: currentMeta?.requestedSpecialty,
      escalatedFromTier: currentTier,
      escalationCount: escalationCount + 1
    })
  }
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
