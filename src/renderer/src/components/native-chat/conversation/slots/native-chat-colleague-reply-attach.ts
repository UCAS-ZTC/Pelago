// Attaches parsed colleague replies onto their matched origin turns (same-turn, inline, detached,
// and chronological correction/unanswered-replacement superseding).
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { ParsedColleagueReply } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'
import {
  buildColleagueOriginPreview,
  canInlineMergeColleagueTurn,
  resolveColleagueReplyOrigin
} from './native-chat-colleague-match-helpers'
import type {
  ColleagueThreadState,
  IndexedAskRecord,
  IndexedTurnEntry
} from './native-chat-colleague-thread-state'
import type {
  NativeChatColleagueLocalImage,
  NativeChatColleagueQuote
} from './native-chat-colleague-thread-types'

function extractLocalQuoteImages(
  message: NativeChatMessage
): readonly NativeChatColleagueLocalImage[] {
  const images: NativeChatColleagueLocalImage[] = []
  for (const block of message.blocks) {
    if (block.type !== 'image-ref') {
      continue
    }
    const source = block.url?.trim() || block.path?.trim() || ''
    if (!block.path || /^(?:https?|data|blob):/i.test(source)) {
      continue
    }
    images.push(block)
  }
  return images
}

function markAnswered(state: ColleagueThreadState, originTurnKey: string, refId: string): void {
  let answered = state.answeredRefsByOrigin.get(originTurnKey)
  if (!answered) {
    answered = new Set()
    state.answeredRefsByOrigin.set(originTurnKey, answered)
  }
  answered.add(refId)
}

export function attachColleagueRepliesToOrigin(
  state: ColleagueThreadState,
  message: NativeChatMessage,
  turnKey: string,
  turn: IndexedTurnEntry,
  replies: readonly ParsedColleagueReply[],
  botNameById?: ReadonlyMap<string, string>
): void {
  // Two-pass resolution so multi-origin batches decide inline vs detached uniformly across items.
  const resolvedItems: {
    idx: number
    reply: ParsedColleagueReply
    originTurn: IndexedTurnEntry
    matchedAsk?: IndexedAskRecord
  }[] = []
  const matchedOrigins = new Set<string>()
  let primaryOrigin: IndexedTurnEntry | null = null
  let allMatched = true
  for (let idx = 0; idx < replies.length; idx += 1) {
    const reply = replies[idx]!
    const resolved = resolveColleagueReplyOrigin(
      state,
      reply,
      turnKey,
      message.timestamp,
      botNameById
    )
    if (!resolved) {
      allMatched = false
      continue
    }
    matchedOrigins.add(resolved.originTurn.turnKey)
    primaryOrigin = resolved.originTurn
    resolvedItems.push({ idx, reply, ...resolved })
  }
  if (!allMatched) {
    // Quoting takes the notice's own row away, and with it the part nobody here asked for: it stays whole.
    for (const { reply, originTurn, matchedAsk } of resolvedItems) {
      const refId = matchedAsk?.refId ?? reply.refId
      if (refId) {
        markAnswered(state, originTurn.turnKey, refId)
      }
    }
    return
  }
  const sameTurnAll =
    primaryOrigin !== null &&
    matchedOrigins.size === 1 &&
    primaryOrigin.turnKey === turnKey
  const isInline =
    !sameTurnAll &&
    primaryOrigin !== null &&
    matchedOrigins.size === 1 &&
    canInlineMergeColleagueTurn(state, primaryOrigin, turn, message.id)
  const localImages = extractLocalQuoteImages(message)

  for (const { idx, reply, originTurn, matchedAsk } of resolvedItems) {
    const refKey = matchedAsk?.refId ?? reply.refId
    if (refKey && !matchedAsk) {
      state.consumedLegacyTurnByRef.set(refKey, originTurn.turnKey)
    }
    let list = state.quotesByOrigin.get(originTurn.turnKey)
    if (!list) {
      list = []
      state.quotesByOrigin.set(originTurn.turnKey, list)
    }
    const existingIndex =
      refKey && reply.replacesEarlier
        ? list.findLastIndex((item) => item.quote.refId === refKey && !item.quote.superseded)
        : refKey && reply.badge === 'reply'
          ? list.findLastIndex(
              (item) =>
                item.quote.refId === refKey &&
                !item.quote.superseded &&
                item.quote.isSystemUnanswered === true
            )
          : -1
    const baseQuoteKey = `${originTurn.turnKey}:${refKey ?? `${message.id}:${idx}`}`
    const quoteKey =
      existingIndex >= 0 || list.some((item) => item.quote.quoteKey === baseQuoteKey)
        ? `${baseQuoteKey}:${message.id}`
        : baseQuoteKey
    const quote: NativeChatColleagueQuote = {
      quoteKey,
      refId: refKey,
      colleagueBotId: matchedAsk?.colleagueBotId ?? reply.colleagueBotId,
      colleagueName: matchedAsk?.colleagueName || reply.colleagueName,
      botAvatar: reply.botAvatar,
      badge: existingIndex >= 0 ? 'corrected' : reply.badge,
      body: reply.body,
      timestamp: message.timestamp,
      sourceMessageId: message.id,
      journalPosition: message.journalPosition,
      ...(reply.isSystemUnanswered ? { isSystemUnanswered: true } : {}),
      ...(localImages.length > 0 ? { localImages } : {})
    }
    if (existingIndex >= 0) {
      const prior = list[existingIndex]!
      list[existingIndex] = { ...prior, quote: { ...prior.quote, superseded: true } }
    }
    const itemSameTurn = originTurn.turnKey === turnKey
    list.push({
      quote,
      replyTurnKey: turnKey,
      inline: isInline,
      sameTurn: itemSameTurn,
      beforeMessageId: itemSameTurn ? originTurn.lastProseMessageId : null
    })
    if (refKey) {
      markAnswered(state, originTurn.turnKey, refKey)
    }
  }
  if (primaryOrigin) {
    state.absorbed.add(message.id)
    if (isInline) {
      turn.hasReplyLink = true
      state.inlineMerged.set(turnKey, primaryOrigin.turnKey)
    } else if (!sameTurnAll && turn.openedByColleagueReply && turn.openerMessageId === message.id) {
      turn.hasReplyLink = true
      state.detached.set(turnKey, {
        originTurnKey: primaryOrigin.turnKey,
        originMessageId: primaryOrigin.lastProseMessageId ?? primaryOrigin.turnKey,
        preview: buildColleagueOriginPreview(primaryOrigin)
      })
    }
  }
}
