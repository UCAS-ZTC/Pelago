// Wakes an employee for an event rule.
//
// The rule is the company's own: the owner or a manager set it up, as they set up a schedule. So the employee works
// under their usual limits. The event's data may be a stranger's: then the turn counts as one that has read something
// from outside, like a turn that read a web page. Treating the whole turn as a stranger's left the employee unable to
// look at anything, to report it or to ask their manager.
import { randomUUID } from 'node:crypto'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { EVENT_RULE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { rememberFoundingSessionTurnRouting } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats, startBotSession } from '../bot-chat-session'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../pelago-model-routing/pelago-auto-routing'

export type ZtcEventBotWakeOutcome = {
  summary: string
  botId: string
  sessionId: string
  target: 'chat' | 'new_chat'
  /** The message it sent, by which the turn it opened is found again. */
  messageId?: string
}

/** Kinds of event only Pelago itself writes; neither an employee nor an outside program can send one. */
const OWN_EVENT_RE = /^(?:automation|bot\.turn|delegation|pipeline|worker|proposal|audit)\./

/** Whether the words in an event may be a stranger's. */
export function eventHoldsOutsideWords(event: Pick<ZtcEventEnvelope, 'type' | 'source'>): boolean {
  return event.source === 'local.webhook' || !OWN_EVENT_RE.test(event.type)
}

export async function wakeBotFromZtcEvent(
  runtime: OrcaRuntimeService,
  input: {
    botId: string
    prompt: string
    target: 'chat' | 'new_chat'
    event: ZtcEventEnvelope
  }
): Promise<ZtcEventBotWakeOutcome> {
  const departments = await runtime.pelagoOrg.listDepartments()
  const bot = resolveDynamicOrgBotTarget(
    runtime.bots.list(),
    input.botId,
    input.event.actorBotId,
    departments
  )
  if (!bot) {
    throw new Error(`Target bot not found: ${input.botId}`)
  }
  if (bot.paused) {
    throw new Error(`Target bot "${bot.name}" is paused.`)
  }
  const memorySource = eventHoldsOutsideWords(input.event)
    ? markOutsideWords(EVENT_RULE_SOURCE)
    : EVENT_RULE_SOURCE
  // `actsForOwner: false` keeps an event from choosing an expensive model (`externalMaxTier`). Never pass untrusted event payload text as `textHint` (prevents `/tier` prompt injection).
  let routed: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
  try {
    routed = await resolveTaskRouteForBot(runtime, bot, {
      role: 'main',
      taskKind: 'report_upward',
      actsForOwner: false,
      requiresTools: true
    })
  } catch (err) {
    if (err instanceof PelagoPolicyRouteBlockedError) {
      throw err
    }
    routed = null
  }
  if (input.target === 'new_chat') {
    const effectiveBot = routed?.applied ? routed.routedBot : bot
    const preSessionId = randomUUID()
    const messageId = `ztc-evt-${randomUUID()}`
    if (routed?.applied) {
      rememberFoundingSessionTurnRouting(preSessionId, effectiveBot.agent, routed.routingHint)
    }
    const sessionId = await startBotSession(runtime, effectiveBot, {
      sessionId: preSessionId,
      background: true,
      ...(routed?.applied && routed.modelFabric !== undefined
        ? { modelFabric: routed.modelFabric }
        : {}),
      message: {
        text: input.prompt,
        clientMessageId: messageId,
        run: { memorySource }
      }
    })
    if (sessionId !== preSessionId && routed?.applied) {
      rememberFoundingSessionTurnRouting(sessionId, effectiveBot.agent, routed.routingHint)
    }
    return {
      summary: `Started chat ${sessionId} for bot ${bot.name}`,
      botId: bot.id,
      sessionId,
      target: 'new_chat',
      messageId
    }
  }
  const delivered = await runtimeBotChats(runtime).sendToChat(
    bot.id,
    input.prompt,
    undefined,
    { memorySource },
    routed?.applied
      ? {
          executionOptions: routed.turnModelId ? { model: routed.turnModelId } : undefined,
          routingHint: routed.routingHint
        }
      : undefined
  )
  return {
    summary: `Sent to ${bot.name} chat (${delivered.sessionId})`,
    botId: bot.id,
    sessionId: delivered.sessionId,
    target: 'chat',
    ...(delivered.outcome.kind === 'refused'
      ? {}
      : { messageId: delivered.outcome.clientMessageId })
  }
}
