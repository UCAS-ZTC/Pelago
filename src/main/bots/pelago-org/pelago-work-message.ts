// Sends an employee a message Pelago wrote: work that came back, or a request for them to answer.
import type { Bot } from '../../../shared/bot-types'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { TurnRoutingHint } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../pelago-model-routing/pelago-auto-routing'
import { homeChatWakeMessageId, isDeliveredTurnAccepted } from './pelago-delegation-wake-guard'

export type WorkMessageRouting = {
  taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'
  tier?: 'economy' | 'balanced' | 'frontier'
  messageId?: string
  turnModelId?: string
  routingHint?: TurnRoutingHint
  /** What the chat reads to know Pelago wrote it; must be one `pelago-work-notice.ts` knows. */
  source?: string
}

type TurnRoute = { executionOptions?: Record<string, string>; routingHint?: TurnRoutingHint }

async function turnRouteFor(
  runtime: OrcaRuntimeService,
  bot: Bot,
  routing: WorkMessageRouting | undefined
): Promise<TurnRoute | undefined> {
  if (routing?.turnModelId || routing?.routingHint) {
    return {
      ...(routing.turnModelId ? { executionOptions: { model: routing.turnModelId } } : {}),
      ...(routing.routingHint ? { routingHint: routing.routingHint } : {})
    }
  }
  let reportRoute: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
  try {
    // Never pass untrusted subordinate summary/rework text as `textHint` to prevent `/tier` injection.
    reportRoute = await resolveTaskRouteForBot(runtime, bot, {
      taskKind: routing?.taskKind ?? 'report_upward',
      ...(routing?.tier ? { tier: routing.tier } : {}),
      actsForOwner: true,
      requiresTools: true,
      sameAgentOnly: true
    })
  } catch (err) {
    if (err instanceof PelagoPolicyRouteBlockedError) {
      throw err
    }
  }
  return reportRoute?.applied
    ? {
        executionOptions: reportRoute.turnModelId ? { model: reportRoute.turnModelId } : undefined,
        routingHint: reportRoute.routingHint
      }
    : undefined
}

/** Tries `sessionId` first, then the employee's own chat. `delivered` is false when both refused it. */
export async function sendWorkMessageToBot(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string | null,
  prompt: string,
  routing?: WorkMessageRouting
): Promise<{ sessionId: string; delivered: boolean }> {
  const chats = runtimeBotChats(runtime)
  const turnRoute = await turnRouteFor(runtime, bot, routing)
  const runFields = {
    memorySource: routing?.source ?? DELEGATION_UPDATE_SOURCE,
    ...(routing?.messageId ? { messageId: routing.messageId } : {})
  }
  // Deliver directly to the bound session unless it is a group room (which rejects person-origin injects).
  if (sessionId && !botGroupRoomOfSession(runtime, sessionId)) {
    try {
      const sent = await chats.sendToSession(
        bot.id,
        sessionId,
        prompt,
        runFields,
        undefined,
        turnRoute
      )
      if (isDeliveredTurnAccepted(sent.outcome)) {
        return { sessionId: sent.sessionId, delivered: true }
      }
    } catch {
      // Fall back to Home Chat if original session was closed or unavailable.
    }
  }
  const fallback = await chats.sendToChat(
    bot.id,
    prompt,
    undefined,
    routing?.messageId
      ? { ...runFields, messageId: homeChatWakeMessageId(routing.messageId) }
      : runFields,
    turnRoute
  )
  const delivered = isDeliveredTurnAccepted(fallback.outcome)
  if (!delivered) {
    console.warn(
      `[pelago-org] message to ${bot.id} was not delivered: ${fallback.outcome.kind === 'refused' ? fallback.outcome.refusal.message : 'rejected'}`
    )
  }
  return { sessionId: fallback.sessionId, delivered }
}
