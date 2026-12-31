// Mutable incremental state and matching helpers for colleague-reply thread indexing.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { isQuietBotResult } from '../../../../../../shared/bot-quiet-result'
import type { ParsedColleagueReply } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'
import {
  readColleagueFactsParseCount,
  type LegacyToolDispatchHint,
  type MessageColleagueFacts
} from './native-chat-colleague-message-facts'
import { resolveLegacyOriginTurn } from './native-chat-colleague-match-helpers'
import type {
  NativeChatColleagueOriginLink,
  NativeChatColleaguePending,
  NativeChatColleagueQuote,
  NativeChatColleagueThreadStats
} from './native-chat-colleague-thread-types'

export type IndexedAskRecord = Readonly<{
  refId: string
  originTurnKey: string
  colleagueBotId: string
  colleagueName: string
  title: string
  sentAt: number | null
  clearEpoch: number
  sourceMessageId: string
  sourceKind: 'ask-frame' | 'bot-request'
}>

export type IndexedTurnEntry = {
  turnKey: string
  order: number
  clearEpoch: number
  disallowedOrigin: boolean
  firstTimestamp: number | null
  lastTimestamp: number | null
  openerMessageId: string | null
  lastProseMessageId: string | null
  lastProseText: string
  openerText: string
  asks: IndexedAskRecord[]
  legacyDispatches: LegacyToolDispatchHint[]
  hasReplyLink: boolean
}

export type AttachedQuoteEntry = Readonly<{
  quote: NativeChatColleagueQuote
  replyTurnKey: string
  inline: boolean
}>

export type ColleagueThreadIndexResult = Readonly<{
  quotesByOriginTurn: ReadonlyMap<string, readonly AttachedQuoteEntry[]>
  pendingByOriginTurn: ReadonlyMap<string, readonly NativeChatColleaguePending[]>
  inlineMergedReplyTurns: ReadonlyMap<string, string>
  detachedReplyTurns: ReadonlyMap<string, NativeChatColleagueOriginLink>
  absorbedMessageIds: ReadonlySet<string>
  originAnchorMessageId: ReadonlyMap<string, string>
  stats: NativeChatColleagueThreadStats
}>

export type ColleagueThreadState = {
  clearEpoch: number
  lastTurnKey: string | undefined
  turnCounter: number
  turnsByKey: Map<string, IndexedTurnEntry>
  turnOrderList: string[]
  askByRefId: Map<string, IndexedAskRecord>
  cardMessageIdByRef: Map<string, string>
  legacyRefIdToTurn: Map<string, { turnKey: string; clearEpoch: number }>
  quotesByOrigin: Map<string, AttachedQuoteEntry[]>
  answeredRefsByOrigin: Map<string, Set<string>>
  inlineMerged: Map<string, string>
  detached: Map<string, NativeChatColleagueOriginLink>
  absorbed: Set<string>
  consumedLegacyTurnByRef: Map<string, string>
}

export function createColleagueThreadState(): ColleagueThreadState {
  return {
    clearEpoch: 0,
    lastTurnKey: undefined,
    turnCounter: 0,
    turnsByKey: new Map(),
    turnOrderList: [],
    askByRefId: new Map(),
    cardMessageIdByRef: new Map(),
    legacyRefIdToTurn: new Map(),
    quotesByOrigin: new Map(),
    answeredRefsByOrigin: new Map(),
    inlineMerged: new Map(),
    detached: new Map(),
    absorbed: new Set(),
    consumedLegacyTurnByRef: new Map()
  }
}

export function resetColleagueThreadState(state: ColleagueThreadState): void {
  state.clearEpoch = 0
  state.lastTurnKey = undefined
  state.turnCounter = 0
  state.turnsByKey.clear()
  state.turnOrderList.length = 0
  state.askByRefId.clear()
  state.cardMessageIdByRef.clear()
  state.legacyRefIdToTurn.clear()
  state.quotesByOrigin.clear()
  state.answeredRefsByOrigin.clear()
  state.inlineMerged.clear()
  state.detached.clear()
  state.absorbed.clear()
  state.consumedLegacyTurnByRef.clear()
}

export function ensureColleagueTurnEntry(
  state: ColleagueThreadState,
  turnKey: string,
  message: NativeChatMessage,
  facts: MessageColleagueFacts
): IndexedTurnEntry {
  let entry = state.turnsByKey.get(turnKey)
  if (!entry) {
    entry = {
      turnKey,
      order: state.turnCounter++,
      clearEpoch: state.clearEpoch,
      disallowedOrigin: false,
      firstTimestamp: message.timestamp,
      lastTimestamp: message.timestamp,
      openerMessageId: null,
      lastProseMessageId: null,
      lastProseText: '',
      openerText: '',
      asks: [],
      legacyDispatches: [],
      hasReplyLink: false
    }
    state.turnsByKey.set(turnKey, entry)
    state.turnOrderList.push(turnKey)
  }
  if (message.timestamp !== null) {
    entry.firstTimestamp ??= message.timestamp
    entry.lastTimestamp = Math.max(entry.lastTimestamp ?? message.timestamp, message.timestamp)
  }
  if (message.id === turnKey || (entry.openerMessageId === null && message.role === 'user')) {
    entry.openerMessageId = message.id
    if (facts.isDisallowedOrigin) {
      entry.disallowedOrigin = true
    }
    if (facts.plainProse) {
      entry.openerText = facts.plainProse
    }
  }
  if (message.role === 'assistant' && facts.plainProse && !isQuietBotResult(facts.plainProse)) {
    entry.lastProseMessageId = message.id
    entry.lastProseText = facts.plainProse
  }
  return entry
}

export function registerColleagueAskRecord(
  state: ColleagueThreadState,
  record: IndexedAskRecord
): void {
  if (record.sourceKind === 'bot-request') {
    state.cardMessageIdByRef.set(record.refId, record.sourceMessageId)
  }
  const existing = state.askByRefId.get(record.refId)
  if (existing && existing.sourceKind === 'ask-frame' && record.sourceKind === 'bot-request') {
    state.absorbed.add(record.sourceMessageId)
    return
  }
  if (existing && existing.sourceKind === 'bot-request' && record.sourceKind === 'ask-frame') {
    state.absorbed.add(existing.sourceMessageId)
    const prevTurn = state.turnsByKey.get(existing.originTurnKey)
    if (prevTurn) {
      prevTurn.asks = prevTurn.asks.filter((item) => item.refId !== record.refId)
    }
  }
  state.askByRefId.set(record.refId, record)
  const origin = state.turnsByKey.get(record.originTurnKey)
  if (origin && !origin.asks.some((item) => item.refId === record.refId)) {
    origin.asks.push(record)
  }
  if (record.sourceKind === 'bot-request') {
    state.absorbed.add(record.sourceMessageId)
  }
}

export function resolveColleagueReplyOrigin(
  state: ColleagueThreadState,
  reply: ParsedColleagueReply,
  replyTurnKey: string,
  replyTimestamp: number | null,
  botNameById?: ReadonlyMap<string, string>
): { originTurn: IndexedTurnEntry; matchedAsk?: IndexedAskRecord } | null {
  for (const candidateId of [reply.refId, reply.secondaryRefId]) {
    if (!candidateId) {
      continue
    }
    const ask = state.askByRefId.get(candidateId)
    if (ask && ask.clearEpoch === state.clearEpoch && ask.originTurnKey !== replyTurnKey) {
      const originTurn = state.turnsByKey.get(ask.originTurnKey)
      if (originTurn && !originTurn.disallowedOrigin) {
        return { originTurn, matchedAsk: ask }
      }
    }
  }
  for (const candidateId of [reply.refId, reply.secondaryRefId]) {
    if (!candidateId) {
      continue
    }
    const hit = state.legacyRefIdToTurn.get(candidateId)
    if (hit && hit.clearEpoch === state.clearEpoch && hit.turnKey !== replyTurnKey) {
      const originTurn = state.turnsByKey.get(hit.turnKey)
      if (originTurn && !originTurn.disallowedOrigin) {
        return { originTurn }
      }
    }
  }
  if (reply.refId) {
    const priorKey = state.consumedLegacyTurnByRef.get(reply.refId)
    const prior = priorKey && priorKey !== replyTurnKey ? state.turnsByKey.get(priorKey) : undefined
    if (prior && prior.clearEpoch === state.clearEpoch && !prior.disallowedOrigin) {
      return { originTurn: prior }
    }
  }
  const candidates: IndexedTurnEntry[] = []
  for (const key of state.turnOrderList) {
    if (key === replyTurnKey) {
      break
    }
    const turn = state.turnsByKey.get(key)
    if (turn && turn.clearEpoch === state.clearEpoch) {
      candidates.push(turn)
    }
  }
  const legacy = resolveLegacyOriginTurn(candidates, reply, replyTimestamp, botNameById)
  return legacy ? { originTurn: legacy } : null
}

export function canInlineMergeColleagueTurn(
  state: ColleagueThreadState,
  origin: IndexedTurnEntry,
  reply: IndexedTurnEntry
): boolean {
  for (let i = origin.order + 1; i < reply.order; i += 1) {
    const betweenKey = state.turnOrderList[i]
    if (betweenKey && state.inlineMerged.get(betweenKey) !== origin.turnKey) {
      return false
    }
  }
  return true
}

export function snapshotColleagueThreadState(
  state: ColleagueThreadState,
  lastProcessedMessages: number,
  incremental: boolean
): ColleagueThreadIndexResult {
  const pendingByOriginTurn = new Map<string, readonly NativeChatColleaguePending[]>()
  const originAnchorMessageId = new Map<string, string>()
  for (const [turnKey, turn] of state.turnsByKey) {
    if (turn.lastProseMessageId) {
      originAnchorMessageId.set(turnKey, turn.lastProseMessageId)
    }
    if (turn.asks.length === 0) {
      continue
    }
    const answered = state.answeredRefsByOrigin.get(turnKey)
    const pending = turn.asks
      .filter((ask) => !answered?.has(ask.refId))
      .map(({ refId, colleagueBotId, colleagueName, title, sentAt }) => ({
        refId,
        colleagueBotId,
        colleagueName,
        title,
        sentAt,
        cardMessageId: state.cardMessageIdByRef.get(refId)
      }))
    if (pending.length > 0) {
      pendingByOriginTurn.set(turnKey, pending)
    }
  }
  const quotesSnapshot = new Map<string, readonly AttachedQuoteEntry[]>()
  for (const [turnKey, list] of state.quotesByOrigin) {
    quotesSnapshot.set(turnKey, list.slice())
  }
  return {
    quotesByOriginTurn: quotesSnapshot,
    pendingByOriginTurn,
    inlineMergedReplyTurns: new Map(state.inlineMerged),
    detachedReplyTurns: new Map(state.detached),
    absorbedMessageIds: new Set(state.absorbed),
    originAnchorMessageId,
    stats: {
      lastProcessedMessages,
      totalParsedMessages: readColleagueFactsParseCount(),
      incremental
    }
  }
}
