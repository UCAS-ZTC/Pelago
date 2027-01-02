import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { botTurnFailureText } from '../../shared/bots/bot-group'
import { botGroupRoomOfSession, markBotGroupRoomUnread } from './bot-group-runtime'
import type { BotGroupRoomOfSession } from '../runtime/agent-session/lifecycle/structured-agent-session-mobile-attention'
import type { BotRecentChatsSection } from './bot-recent-chats'
import {
  type BotActiveWorkSection,
  botIdleItemsNote,
  type BotTurnNoteRead,
  joinedTurnSections,
  type TurnSectionsMemo
} from './bot-active-work'
import { lookAroundIdleItemFacts } from './bot-look-around-prompt'
import { isRegisteredLookOpening } from './bot-look-around-runtime'
import { BOT_WORK_NOTE_TIMEOUT_MS } from './bot-work-record'
import { withTimeout } from '../../shared/concurrency/promise-timeout-fallback'
import type { Bot } from '../../shared/bot-types'
import { createBotLookupIndex } from '../../shared/bots/bot-lookup-index'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import type { BotItemMail } from './bot-items-schema'
import { unlessOnlyRefused } from './bot-refused-message'
import {
  botNeedsYouInChatNote,
  createBotOwnerChatCheck,
  createBotUnansweredQuestionNote
} from './bot-unanswered-question-note'
import type { TurnEndedVerdict } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { StructuredAgentSessionRequestFailure } from '../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { createBotIdleItemChatRouter } from './bot-idle-item-chat'
import { noteBotGroupMemberReply } from './bot-group-latest'
import { emitBotTurnEndedToZtcEvents } from './ztc-events/ztc-event-producers'
import { changeModelAfterTurn } from './pelago-model-routing/pelago-session-model-stand-in'
import { toolEntranceTurnEnded } from '../pelago-tools/entrance/tool-entrance-runtime'
import { withWorkElsewhere } from './pelago-org/pelago-work-elsewhere-note'
import { flushPendingModelSubrunWakesForSession } from './pelago-model-routing/pelago-model-subrun-wake'
import {
  ensurePelagoModelRuntimeHooks,
  handleBotRequestFailureFailover,
  recordAndHandleBotTurnEnd
} from './pelago-model-routing/pelago-model-runtime-hooks'

/** A bot session's turn ended, its work too: settle the request it answered. */
export function botTurnEnded(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string,
  ended?: TurnEndedVerdict
): void {
  changeModelAfterTurn(sessionId)
  toolEntranceTurnEnded(runtime, sessionId, turnId, ended)
  const settleDownstream = (failureText?: string): void => {
    void flushPendingModelSubrunWakesForSession(runtime, sessionId).catch(() => undefined)
    emitBotTurnEndedToZtcEvents(runtime, sessionId, turnId, ended, failureText)
    void import('../runtime/rpc/methods/orchestration/messaging/bot-request-outcome')
      .then(({ settleBotRequestTurn }) => settleBotRequestTurn(runtime, sessionId, turnId, ended))
      .catch((error: unknown) => console.warn('[bots] could not settle a bot request turn', error))
  }
  if (ended?.outcome === 'failure') {
    // Coordinate with quota failover first so delegations/pipelines do not fail/double-spawn while a 429 retry is already running in-place.
    void recordAndHandleBotTurnEnd(runtime, sessionId, turnId, ended)
      .then(({ failoverAutoRetried, failureText }) => {
        if (!failoverAutoRetried) {
          settleDownstream(failureText)
        }
      })
      .catch(() => settleDownstream())
    return
  }
  void recordAndHandleBotTurnEnd(runtime, sessionId, turnId, ended)
  settleDownstream()
}

/** A bot session's reply is final: raise its group room and note the reply there. */
function botTurnReplied(runtime: OrcaRuntimeService, sessionId: string, turnId: string): void {
  markBotGroupRoomUnread(runtime, sessionId)
  void noteBotGroupMemberReply(runtime, sessionId, turnId).catch((error: unknown) =>
    console.warn('[bot-groups] could not note a reply for the sidebar', error)
  )
}

/** Bot session work the runtime base needs but only the whole runtime can do. */
export type BotSessionHooks = {
  turnEnded: (sessionId: string, turnId: string, ended?: TurnEndedVerdict) => void
  turnReplied: (sessionId: string, turnId: string) => void
  /** A chat's request failed; only a bot's tells its senders why. */
  requestFailed: (failure: StructuredAgentSessionRequestFailure) => void
  groupRoomOf: (sessionId: string) => BotGroupRoomOfSession | null
  /** What a bot's other chats did lately, for a turn of one of its chats. */
  recentChats: (botId: string, sessionId: string) => Promise<BotRecentChatsSection | null>
  /** The every-fifth-turn note on questions the owner left unanswered, and the notes on an owner
   *  chat's own Needs you items and on In progress items nothing runs for (each once per chat until
   *  it changes), for a turn starting now. */
  unansweredQuestionNote: BotTurnNoteRead
  /** A bot's chats on this host, closed ones too, each with whether it takes mail. */
  chatsOf: (bot: Bot, sessionId: string) => Promise<BotChatRow[]>
  /** Stores an owner item change's mail for its chat; true once nothing is owed. */
  sendItemMail: (mail: BotItemMail) => Promise<boolean>
}

/** The turn's live-work slot; a slow or failed read keeps what the chat last got (undefined). */
function activeWorkSlot(
  runtime: OrcaRuntimeService,
  botId: string
): Promise<BotActiveWorkSection | undefined> {
  return withTimeout<BotActiveWorkSection | undefined>(
    import('./bot-active-work-read').then(({ readBotActiveWork }) =>
      readBotActiveWork(runtime, botId)
    ),
    BOT_WORK_NOTE_TIMEOUT_MS,
    undefined
  )
}

/** Resolves a structured, diagnostic error text for a failed bot turn instead of raw "Agent <id> failure.". */
export async function resolveRequestFailureErrorText(
  failure: StructuredAgentSessionRequestFailure
): Promise<string> {
  const deathReason = failure.death?.reason?.trim()
  if (deathReason) {
    return deathReason
  }
  if (typeof failure.read === 'function') {
    const snapshot = await failure.read().catch(() => null)
    const journalDetail = snapshot ? botTurnFailureText(snapshot.items)?.trim() : null
    if (journalDetail) {
      return journalDetail
    }
  }
  return failure.outcome === 'interruption'
    ? 'pelago_turn_interrupted: Turn interrupted before completion.'
    : 'pelago_turn_failed: Turn failed before completion.'
}

export function botSessionHooks(runtime: OrcaRuntimeService): BotSessionHooks {
  const isOwnerChat = createBotOwnerChatCheck({
    getOrchestrationDb: () => runtime.getOrchestrationDb(),
    listAutomationRuns: () => runtime.listAutomationRuns(),
    showAutomation: (id) => runtime.showAutomation(id),
    lookAround: {
      botOfLook: (sessionId) => runtime.lookAround.botOfLook(sessionId),
      botOfTidyUp: (sessionId) => runtime.lookAround.botOfTidyUp(sessionId)
    }
  })
  // A failed read means no Needs you note this turn, never a lost turn note.
  const ownerChat = (sessionId: string): boolean => {
    try {
      return isOwnerChat(sessionId)
    } catch {
      return false
    }
  }
  const unansweredQuestionNote = createBotUnansweredQuestionNote(isOwnerChat, async (sessionId) => {
    const { requireStructuredHost } = await import('./bot-chat-session')
    return (await (await requireStructuredHost(runtime)).journalReads(sessionId)).endedTurnCount()
  })
  const sections: TurnSectionsMemo = new Map()
  const idleSaid = new Map<string, Map<number, string>>()
  const needsYouSaid = new Map<string, string>()
  const bots = createBotLookupIndex(() => runtime.bots.list())
  const routeIdleItem = createBotIdleItemChatRouter()
  ensurePelagoModelRuntimeHooks(runtime)
  return {
    turnEnded: (sessionId, turnId, ended) => botTurnEnded(runtime, sessionId, turnId, ended),
    turnReplied: (sessionId, turnId) => botTurnReplied(runtime, sessionId, turnId),
    requestFailed: unlessOnlyRefused(runtime, (failure) => {
      toolEntranceTurnEnded(runtime, failure.sessionId, undefined, failure)
      const settleFailedDownstream = (failureText?: string): void => {
        void flushPendingModelSubrunWakesForSession(runtime, failure.sessionId).catch(() => undefined)
        void runtime.pelagoOrg.onBotRequestFailed(failure, failureText)
        void (failureText ? Promise.resolve(failureText) : resolveRequestFailureErrorText(failure))
          .catch(() =>
            failure.outcome === 'interruption'
              ? 'pelago_turn_interrupted: Turn interrupted before completion.'
              : 'pelago_turn_failed: Turn failed before completion.'
          )
          .then((errorText) => {
            runtime.pelagoPipelines.engine.onSessionTurnSettled({
              sessionId: failure.sessionId,
              ok: false,
              text: '',
              error: errorText
            })
            void import('./bot-group-runtime')
              .then(({ settleBotGroupFailedRequest }) =>
                settleBotGroupFailedRequest(runtime, failure.sessionId, errorText)
              )
              .catch((error: unknown) =>
                console.warn('[bot-groups] could not settle failed group turn', error)
              )
          })
        void import('../runtime/rpc/methods/orchestration/messaging/bot-request-outcome')
          .then(({ settleBotRequestFailure }) => settleBotRequestFailure(runtime, failure))
          .catch((error: unknown) =>
            console.warn('[bots] could not settle a failed bot request', error)
          )
      }
      void handleBotRequestFailureFailover(runtime, failure)
        .then(({ failoverAutoRetried, failureText }) => {
          if (!failoverAutoRetried) {
            settleFailedDownstream(failureText)
          }
        })
        .catch(() => settleFailedDownstream())
    }),
    groupRoomOf: (sessionId) => botGroupRoomOfSession(runtime, sessionId),
    // A stalled read never holds a message back: past the bound, this turn goes without it.
    // With the bot's live work, which rides the same resend-on-change key; a slow live-work read
    // keeps what the chat last got.
    recentChats: async (botId, sessionId) =>
      joinedTurnSections(
        sections,
        sessionId,
        await Promise.all([
          // A slow read drops the recent chats (null).
          withTimeout(
            import('./bot-recent-chats').then(({ readBotRecentChats }) =>
              readBotRecentChats(runtime, botId, sessionId)
            ),
            BOT_WORK_NOTE_TIMEOUT_MS,
            null
          ),
          activeWorkSlot(runtime, botId)
        ])
      ),
    // Like the recent chats: a failed or stalled read means no note this turn, never a held message.
    unansweredQuestionNote: withWorkElsewhere(runtime, async (sessionId, botId, { automationRun }, clientMessageId) => {
      const [unanswered, work] = await Promise.all([
        automationRun
          ? null
          : withTimeout(
              unansweredQuestionNote(sessionId).catch(() => null),
              BOT_WORK_NOTE_TIMEOUT_MS,
              null
            ),
        activeWorkSlot(runtime, botId)
      ])
      const needsYou =
        !automationRun && work?.needsYou && ownerChat(sessionId)
          ? botNeedsYouInChatNote(needsYouSaid, sessionId, work.needsYou)
          : null
      const items = work?.idle
      const lookItems = clientMessageId && work?.idleLookItems?.length ? work.idleLookItems : null
      let idle: ReturnType<typeof botIdleItemsNote> = null
      return unanswered || needsYou || work
        ? {
            get text() {
              // Other turn reads may have waited. Use the current chat placement when assembling it.
              try {
                const bot = work ? bots.byId(botId) : undefined
                const records = bot ? readAgentSessionRecordStore() : null
                if (bot && records) {
                  const candidates = items ?? []
                  const route = routeIdleItem(
                    bot,
                    records,
                    sessionId,
                    candidates,
                    runtime.bots.list()
                  )
                  idle = botIdleItemsNote(idleSaid, sessionId, candidates, route)
                }
              } catch {
                idle = null
              }
              const lookFacts =
                lookItems &&
                clientMessageId &&
                isRegisteredLookOpening(runtime, botId, sessionId, clientMessageId)
                  ? lookAroundIdleItemFacts(lookItems)
                  : null
              return [unanswered, needsYou?.text, idle?.text, lookFacts]
                .filter(Boolean)
                .join('\n\n')
            },
            given: () => {
              needsYou?.given()
              idle?.given()
            }
          }
        : null
    }),
    chatsOf: async (bot, sessionId) => {
      const { readBotChats } = await import('../runtime/rpc/methods/bots-chats')
      return readBotChats(runtime, bot, sessionId, true)
    },
    sendItemMail: async (mail) => {
      const { sendBotItemMail } = await import('../runtime/rpc/methods/bots-items-mail')
      return sendBotItemMail(runtime, mail)
    }
  }
}
