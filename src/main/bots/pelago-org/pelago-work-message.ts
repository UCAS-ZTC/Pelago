// Sends an employee a message Pelago wrote: work that came back, or a request for them to answer.
import type { Bot } from '../../../shared/bot-types'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { TurnRoutingHint } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import {
  currentRecordedTurnOfSession,
  markNextTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../pelago-model-routing/pelago-auto-routing'
import { isStoppedTaskChat } from './pelago-stopped-task-chats'
import { homeChatWakeMessageId, isDeliveredTurnAccepted } from './pelago-delegation-wake-guard'

export type WorkMessageRouting = {
  taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'
  messageId?: string
  /** What the chat reads to know Pelago wrote it; must be one `pelago-work-notice.ts` knows. */
  source?: string
  /** `'now'` steers an active turn; defaults to `'queue'`. */
  delivery?: 'queue' | 'now'
  /** Propagates external-content taint onto the woken turn when the source work read web/email content. */
  readExternalContent?: boolean
}

type TurnRoute = { executionOptions?: Record<string, string>; routingHint?: TurnRoutingHint }

async function turnRouteFor(
  runtime: OrcaRuntimeService,
  bot: Bot,
  routing: WorkMessageRouting | undefined
): Promise<TurnRoute | undefined> {
  let reportRoute: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
  try {
    reportRoute = await resolveTaskRouteForBot(runtime, bot, {
      role: 'main',
      taskKind: routing?.taskKind ?? 'report_upward',
      actsForOwner: true,
      requiresTools: true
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
): Promise<{ sessionId: string; delivered: boolean; fingerprint: string }> {
  if (isStoppedTaskChat(sessionId)) {
    // Its task was stopped: a result that comes later wakes nobody, here or in the employee's own chat.
    return { sessionId: sessionId!, delivered: false, fingerprint: '' }
  }
  const chats = runtimeBotChats(runtime)
  const turnRoute = await turnRouteFor(runtime, bot, routing)
  const runFields = {
    memorySource: routing?.source ?? DELEGATION_UPDATE_SOURCE,
    ...(routing?.messageId ? { messageId: routing.messageId } : {}),
    ...(routing?.delivery ? { delivery: routing.delivery } : {})
  }
  // Deliver directly to the bound session unless it is a group room (which rejects person-origin injects).
  if (sessionId && !botGroupRoomOfSession(runtime, sessionId)) {
    const priorSessionTurnId = routing?.readExternalContent
      ? currentRecordedTurnOfSession(sessionId)
      : null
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
        if (routing?.readExternalContent) {
          markNextTurnReadExternalContent(sent.sessionId, { priorTurnId: priorSessionTurnId })
        }
        return { sessionId: sent.sessionId, delivered: true, fingerprint: sent.fingerprint }
      }
    } catch {
      // Fall back to Home Chat if original session was closed or unavailable.
    }
  }
  const priorHomeTurnId =
    routing?.readExternalContent && bot.chatSessionId
      ? currentRecordedTurnOfSession(bot.chatSessionId)
      : null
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
  if (delivered && routing?.readExternalContent) {
    markNextTurnReadExternalContent(fallback.sessionId, { priorTurnId: priorHomeTurnId })
  }
  if (!delivered) {
    console.warn(
      `[pelago-org] message to ${bot.id} was not delivered: ${fallback.outcome.kind === 'refused' ? fallback.outcome.refusal.message : 'rejected'}`
    )
  }
  return { sessionId: fallback.sessionId, delivered, fingerprint: fallback.fingerprint }
}
