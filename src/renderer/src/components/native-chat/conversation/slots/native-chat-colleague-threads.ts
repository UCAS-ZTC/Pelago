// Incremental colleague-reply thread pairing index.
// Matches colleague replies back to the originating turn using `pelago-colleague-ask.v1` first,
// then `botRequest` cards, then strict unambiguous legacy heuristics.
// Appending messages to a long conversation scans only the new tail (O(1) per appended row).
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { readMessageColleagueFacts } from './native-chat-colleague-message-facts'
import { buildColleagueOriginPreview } from './native-chat-colleague-match-helpers'
import type { NativeChatColleagueQuote } from './native-chat-colleague-thread-types'
import {
  canInlineMergeColleagueTurn,
  createColleagueThreadState,
  ensureColleagueTurnEntry,
  registerColleagueAskRecord,
  resetColleagueThreadState,
  resolveColleagueReplyOrigin,
  snapshotColleagueThreadState,
  type ColleagueThreadIndexResult,
  type ColleagueThreadState,
  type IndexedAskRecord,
  type IndexedTurnEntry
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
  if (facts.askNotice && !turn.disallowedOrigin) {
    registerColleagueAskRecord(state, {
      refId: facts.askNotice.refId,
      originTurnKey: effectiveTurnKey,
      colleagueBotId: facts.askNotice.colleagueBotId,
      colleagueName: facts.askNotice.colleagueName,
      title: facts.askNotice.title,
      sentAt: facts.askNotice.sentAt ?? message.timestamp,
      clearEpoch: state.clearEpoch,
      sourceMessageId: message.id,
      sourceKind: 'ask-frame'
    })
  }
  if (facts.peerAskCard?.messageId && !turn.disallowedOrigin) {
    registerColleagueAskRecord(state, {
      refId: facts.peerAskCard.messageId,
      originTurnKey: effectiveTurnKey,
      colleagueBotId: facts.peerAskCard.toBotId,
      colleagueName: facts.peerAskCard.toBotName,
      title: facts.peerAskCard.subject,
      sentAt: message.timestamp,
      clearEpoch: state.clearEpoch,
      sourceMessageId: message.id,
      sourceKind: 'bot-request'
    })
  }
  if (facts.legacyDispatches.length > 0 && !turn.disallowedOrigin) {
    turn.legacyDispatches.push(...facts.legacyDispatches)
    for (const dispatch of facts.legacyDispatches) {
      for (const id of dispatch.delegationIds) {
        if (!state.legacyRefIdToTurn.has(id)) {
          state.legacyRefIdToTurn.set(id, {
            turnKey: effectiveTurnKey,
            clearEpoch: state.clearEpoch
          })
        }
      }
    }
  }
  if (facts.replies.length === 0 || turnKey === undefined) {
    return
  }
  // Two-pass resolution so multi-origin batches decide inline vs detached uniformly across items.
  const resolvedItems: {
    idx: number
    reply: (typeof facts.replies)[number]
    originTurn: IndexedTurnEntry
    matchedAsk?: IndexedAskRecord
  }[] = []
  const matchedOrigins = new Set<string>()
  let primaryOrigin: IndexedTurnEntry | null = null
  let allMatched = true
  for (let idx = 0; idx < facts.replies.length; idx += 1) {
    const reply = facts.replies[idx]!
    const resolved = resolveColleagueReplyOrigin(state, reply, turnKey, message.timestamp, botNameById)
    if (!resolved) {
      allMatched = false
      continue
    }
    matchedOrigins.add(resolved.originTurn.turnKey)
    primaryOrigin = resolved.originTurn
    resolvedItems.push({ idx, reply, ...resolved })
  }
  const isInline =
    allMatched &&
    primaryOrigin !== null &&
    matchedOrigins.size === 1 &&
    canInlineMergeColleagueTurn(state, primaryOrigin, turn)

  for (const { idx, reply, originTurn, matchedAsk } of resolvedItems) {
    const refKey = matchedAsk?.refId ?? reply.refId
    if (refKey && !matchedAsk) {
      state.consumedLegacyTurnByRef.set(refKey, originTurn.turnKey)
    }
    const quote: NativeChatColleagueQuote = {
      quoteKey: `${originTurn.turnKey}:${refKey ?? `${message.id}:${idx}`}`,
      refId: refKey,
      colleagueBotId: matchedAsk?.colleagueBotId ?? reply.colleagueBotId,
      colleagueName: matchedAsk?.colleagueName || reply.colleagueName,
      botAvatar: reply.botAvatar,
      badge: reply.badge,
      body: reply.body,
      timestamp: message.timestamp,
      sourceMessageId: message.id,
      journalPosition: message.journalPosition
    }
    let list = state.quotesByOrigin.get(originTurn.turnKey)
    if (!list) {
      list = []
      state.quotesByOrigin.set(originTurn.turnKey, list)
    }
    const existingIndex =
      reply.replacesEarlier && refKey
        ? list.findIndex((item) => item.quote.refId === refKey)
        : -1
    if (existingIndex >= 0) {
      list[existingIndex] = { quote, replyTurnKey: turnKey, inline: isInline }
    } else {
      list.push({ quote, replyTurnKey: turnKey, inline: isInline })
    }
    if (refKey) {
      let answered = state.answeredRefsByOrigin.get(originTurn.turnKey)
      if (!answered) {
        answered = new Set()
        state.answeredRefsByOrigin.set(originTurn.turnKey, answered)
      }
      answered.add(refKey)
    }
  }
  if (allMatched && primaryOrigin) {
    turn.hasReplyLink = true
    state.absorbed.add(message.id)
    if (isInline) {
      state.inlineMerged.set(turnKey, primaryOrigin.turnKey)
    } else {
      state.detached.set(turnKey, {
        originTurnKey: primaryOrigin.turnKey,
        originMessageId: primaryOrigin.lastProseMessageId ?? primaryOrigin.turnKey,
        preview: buildColleagueOriginPreview(primaryOrigin)
      })
    }
  }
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
