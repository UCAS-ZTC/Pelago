// Incremental colleague-reply thread pairing index.
// Matches colleague replies back to the originating turn using `pelago-colleague-ask.v1` first,
// then `botRequest` cards, then strict unambiguous legacy dispatch+title matching.
// Appending messages to a long conversation scans only the new tail (O(1) per appended row).
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { readMessageColleagueFacts } from './native-chat-colleague-message-facts'
import { resolveRootOriginTurnKey } from './native-chat-colleague-match-helpers'
import { attachColleagueRepliesToOrigin } from './native-chat-colleague-reply-attach'
import {
  createColleagueThreadState,
  ensureColleagueTurnEntry,
  registerColleagueAskRecord,
  resetColleagueThreadState,
  snapshotColleagueThreadState,
  type ColleagueThreadIndexResult,
  type ColleagueThreadState
} from './native-chat-colleague-thread-state'

export type {
  AttachedQuoteEntry,
  ColleagueThreadIndexResult,
  IndexedAskRecord
} from './native-chat-colleague-thread-state'

export type NativeChatColleagueThreadIndex = {
  update: (
    messages: readonly NativeChatMessage[],
    turnKeys: readonly (string | undefined)[],
    botNameById?: ReadonlyMap<string, string>
  ) => ColleagueThreadIndexResult
}

function isSimpleTailAssistantUpdate(
  prior: NativeChatMessage,
  next: NativeChatMessage,
  priorTurn: string | undefined,
  nextTurn: string | undefined
): boolean {
  return (
    prior.id === next.id &&
    prior.role === 'assistant' &&
    next.role === 'assistant' &&
    priorTurn === nextTurn &&
    priorTurn !== undefined
  )
}

function processMessageAt(
  state: ColleagueThreadState,
  message: NativeChatMessage,
  turnKey: string | undefined,
  botNameById?: ReadonlyMap<string, string>
): void {
  const facts = readMessageColleagueFacts(message)
  for (const canceledId of facts.canceledRefIds) {
    state.canceledRefIds.add(canceledId)
  }
  if (facts.isContextClear) {
    state.clearEpoch += 1
    state.lastTurnKey = undefined
    return
  }
  const effectiveTurnKey =
    turnKey ?? (facts.askNotice || facts.peerAskCard ? state.lastTurnKey : undefined)
  if (effectiveTurnKey === undefined) {
    return
  }
  const turn = ensureColleagueTurnEntry(state, effectiveTurnKey, message, facts)
  if (turnKey !== undefined) {
    state.lastTurnKey = turnKey
  }
  const askOriginKey = resolveRootOriginTurnKey(state, effectiveTurnKey)
  const askOriginTurn = state.turnsByKey.get(askOriginKey) ?? turn
  if (facts.askNotice && !askOriginTurn.disallowedOrigin) {
    registerColleagueAskRecord(state, {
      refId: facts.askNotice.refId,
      originTurnKey: askOriginTurn.turnKey,
      colleagueBotId: facts.askNotice.colleagueBotId,
      colleagueName: facts.askNotice.colleagueName,
      title: facts.askNotice.title,
      sentAt: facts.askNotice.sentAt ?? message.timestamp,
      clearEpoch: state.clearEpoch,
      sourceMessageId: message.id,
      sourceKind: 'ask-frame'
    })
  }
  if (facts.peerAskCard?.messageId && !askOriginTurn.disallowedOrigin) {
    registerColleagueAskRecord(state, {
      refId: facts.peerAskCard.messageId,
      originTurnKey: askOriginTurn.turnKey,
      colleagueBotId: facts.peerAskCard.toBotId,
      colleagueName: facts.peerAskCard.toBotName,
      title: facts.peerAskCard.subject,
      sentAt: message.timestamp,
      clearEpoch: state.clearEpoch,
      sourceMessageId: message.id,
      sourceKind: 'bot-request'
    })
  }
  if (facts.legacyDispatches.length > 0 && !askOriginTurn.disallowedOrigin) {
    askOriginTurn.legacyDispatches.push(...facts.legacyDispatches)
    for (const dispatch of facts.legacyDispatches) {
      for (const id of dispatch.delegationIds) {
        if (!state.legacyRefIdToTurn.has(id)) {
          state.legacyRefIdToTurn.set(id, {
            turnKey: askOriginTurn.turnKey,
            clearEpoch: state.clearEpoch
          })
        }
      }
    }
  }
  if (facts.replies.length === 0 || turnKey === undefined) {
    return
  }
  attachColleagueRepliesToOrigin(state, message, turnKey, turn, facts.replies, botNameById)
}

export function createNativeChatColleagueThreadIndex(): NativeChatColleagueThreadIndex {
  let prevMessages: readonly NativeChatMessage[] = []
  let prevTurnKeys: readonly (string | undefined)[] = []
  let prevBotNameById: ReadonlyMap<string, string> | undefined
  let lastResult: ColleagueThreadIndexResult | null = null
  const state = createColleagueThreadState()

  return {
    update(messages, turnKeys, botNameById) {
      const sameBotMap = botNameById === prevBotNameById
      let startIndex = 0
      let incremental = false
      if (sameBotMap && prevMessages.length > 0 && messages.length >= prevMessages.length) {
        let prefixOk = true
        const lastPrev = prevMessages.length - 1
        for (let i = 0; i < lastPrev; i += 1) {
          if (messages[i] !== prevMessages[i] || turnKeys[i] !== prevTurnKeys[i]) {
            prefixOk = false
            break
          }
        }
        if (prefixOk) {
          if (
            messages[lastPrev] === prevMessages[lastPrev] &&
            turnKeys[lastPrev] === prevTurnKeys[lastPrev]
          ) {
            if (messages.length === prevMessages.length && lastResult) {
              return lastResult
            }
            incremental = true
            startIndex = prevMessages.length
          } else if (
            isSimpleTailAssistantUpdate(
              prevMessages[lastPrev]!,
              messages[lastPrev]!,
              prevTurnKeys[lastPrev],
              turnKeys[lastPrev]
            )
          ) {
            incremental = true
            startIndex = lastPrev
          }
        }
      }
      if (!incremental) {
        resetColleagueThreadState(state)
      }
      for (let i = startIndex; i < messages.length; i += 1) {
        processMessageAt(state, messages[i]!, turnKeys[i], botNameById)
      }
      prevMessages = messages
      prevTurnKeys = turnKeys
      prevBotNameById = botNameById
      lastResult = snapshotColleagueThreadState(state, messages.length - startIndex, incremental)
      return lastResult
    }
  }
}

export function buildNativeChatColleagueThreads(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | undefined)[],
  botNameById?: ReadonlyMap<string, string>
): ColleagueThreadIndexResult {
  return createNativeChatColleagueThreadIndex().update(messages, turnKeys, botNameById)
}
