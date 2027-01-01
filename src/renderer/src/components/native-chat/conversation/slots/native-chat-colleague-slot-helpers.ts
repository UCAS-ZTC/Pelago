// Slot-level safety helpers for colleague-reply anchoring and row-by-row absorption.
import { isQuietBotResult } from '../../../../../../shared/bot-quiet-result'
import { nativeChatBotMessageCardOf } from '../../../../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { isNativeChatOrcaCard } from '../../../../../../shared/native-chat/native-chat-orca-card'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'
import type {
  AttachedQuoteEntry,
  ColleagueThreadIndexResult
} from './native-chat-colleague-thread-state'
import type { NativeChatColleagueThread } from './native-chat-colleague-thread-types'

function hasProviderFrameBlock(message: NativeChatMessage): boolean {
  return message.blocks.some((block) => block.type === 'text' && block.providerFrame !== undefined)
}

/** True ONLY for rows that actually render via `NativeChatAssistantMessageRow` (the sole renderer of `colleagueThread`). */
export function canSlotDrawColleagueThread(
  slot: NativeChatTranscriptSlot
): slot is NativeChatMessageSlot {
  if (slot.kind !== 'message') {
    return false
  }
  if (!slot.drawsMessage || slot.receipt !== undefined || slot.itemNotes !== undefined) {
    return false
  }
  const { message } = slot
  if (message.role !== 'assistant') {
    return false
  }
  if (
    message.automationSaved !== undefined ||
    message.automationRunNotStarted !== undefined ||
    message.waitEnded !== undefined ||
    message.botItemNote !== undefined ||
    message.orcaNotice !== undefined ||
    (message.agentStart && message.from !== undefined) ||
    nativeChatBotMessageCardOf(message) != null ||
    hasProviderFrameBlock(message)
  ) {
    return false
  }
  return true
}

/** True when a continuation row can be rendered faithfully inside `NativeChatColleagueThreadSection`. */
export function isContinuationAbsorbableRow(message: NativeChatMessage): boolean {
  if (message.role === 'user') {
    return false
  }
  if (
    message.automationSaved !== undefined ||
    message.automationRunNotStarted !== undefined ||
    message.waitEnded !== undefined ||
    message.botItemNote !== undefined ||
    message.orcaNotice !== undefined ||
    (message.agentStart && message.from !== undefined) ||
    isNativeChatOrcaCard(message) ||
    nativeChatBotMessageCardOf(message) != null ||
    hasProviderFrameBlock(message)
  ) {
    return false
  }
  if (message.role === 'reasoning') {
    return deriveNativeChatRowContent(message.blocks).markdown.trim().length > 0
  }
  if (message.role !== 'assistant') {
    return false
  }
  const content = deriveNativeChatRowContent(message.blocks)
  const hasProse = content.markdown.trim().length > 0 && !isQuietBotResult(content.markdown)
  return (
    hasProse ||
    content.hasImages ||
    content.tools.length > 0 ||
    content.backgroundTasks.length > 0 ||
    content.subagentGroups.length > 0
  )
}

/** True when an assistant slot renders visible non-quiet prose or images. */
export function isSlotAssistantProse(slot: NativeChatMessageSlot): boolean {
  const content = deriveNativeChatRowContent(slot.message.blocks)
  return (
    (content.markdown.trim().length > 0 && !isQuietBotResult(content.markdown)) ||
    content.hasImages
  )
}

/** Filters a slot row-by-row against `absorbedIds`; never drops unabsorbed workRun members. */
export function filterAbsorbedMessageSlot(
  slot: NativeChatMessageSlot,
  absorbedIds: ReadonlySet<string>
): NativeChatMessageSlot | null {
  if (slot.itemNotes) {
    return slot
  }
  if (slot.workRun && slot.workRun.length > 0) {
    const remaining = slot.workRun.filter((member) => !absorbedIds.has(member.id))
    if (remaining.length === 0) {
      return null
    }
    if (remaining.length === slot.workRun.length) {
      return slot
    }
    return {
      ...slot,
      message: remaining[0]!,
      workRun: remaining.length > 1 ? remaining : undefined
    }
  }
  return absorbedIds.has(slot.message.id) ? null : slot
}

export function createSyntheticColleagueSlot(
  id: string,
  ref: NativeChatMessageSlot,
  originTurnKey: string,
  thread: NativeChatColleagueThread,
  extraHeight: number,
  activeCont: boolean
): NativeChatMessageSlot {
  return {
    kind: 'message',
    message: {
      id,
      role: 'assistant',
      source: ref.message.source,
      timestamp: ref.message.timestamp,
      blocks: [],
      journalPosition: ref.message.journalPosition
    },
    turnKey: originTurnKey,
    activeTurnIsWorking: activeCont,
    trailingRun: activeCont,
    receipt: undefined,
    status: undefined,
    folded: false,
    drawsMessage: true,
    turnFolds: false,
    endsResponse: true,
    turnDiff: undefined,
    colleagueThread: thread,
    estimatedHeight: Math.max(48, extraHeight)
  }
}

export function mergeColleagueThreadsOnSlot(
  earlier: NativeChatColleagueThread,
  later: NativeChatColleagueThread
): NativeChatColleagueThread {
  const absorbed = new Set<string>([...earlier.absorbedMessageIds, ...later.absorbedMessageIds])
  const canceled = [...(earlier.canceled ?? []), ...(later.canceled ?? [])]
  return {
    originTurnKey: later.originTurnKey,
    originMessageId: later.originMessageId,
    entries: [...earlier.entries, ...later.entries],
    pending: [...earlier.pending, ...later.pending],
    ...(canceled.length > 0 ? { canceled } : {}),
    absorbedMessageIds: [...absorbed],
    addedWorkedSeconds: earlier.addedWorkedSeconds + later.addedWorkedSeconds,
    ...(later.activeContinuationStatus ?? earlier.activeContinuationStatus
      ? { activeContinuationStatus: later.activeContinuationStatus ?? earlier.activeContinuationStatus }
      : {}),
    hasFoldableWork: earlier.hasFoldableWork || later.hasFoldableWork,
    foldedFailedToolCount: earlier.foldedFailedToolCount + later.foldedFailedToolCount
  }
}

export function findSameTurnAnchorIndex(
  kept: readonly NativeChatTranscriptSlot[],
  originTurnKey: string
): number {
  for (let j = kept.length - 1; j >= 0; j -= 1) {
    const candidate = kept[j]!
    if (candidate.kind !== 'message') {
      continue
    }
    if (candidate.turnKey !== originTurnKey) {
      break
    }
    if (canSlotDrawColleagueThread(candidate) && isSlotAssistantProse(candidate)) {
      return j
    }
  }
  return -1
}

export function makeSameTurnQuoteThread(
  originTurnKey: string,
  originMessageId: string,
  items: readonly AttachedQuoteEntry[]
): NativeChatColleagueThread {
  return {
    originTurnKey,
    originMessageId,
    entries: items.map((item) => ({ kind: 'quote' as const, quote: item.quote })),
    pending: [],
    absorbedMessageIds: items.map((item) => item.quote.sourceMessageId),
    addedWorkedSeconds: 0,
    hasFoldableWork: false,
    foldedFailedToolCount: 0
  }
}

/** Builds the exact row-by-row absorbed id set and same-turn quote index; never drops unrepresented rows. */
export function collectColleagueAbsorbedRowIds(
  index: ColleagueThreadIndexResult,
  threads: ReadonlyMap<string, NativeChatColleagueThread>,
  sameTurnQuotesByOrigin: ReadonlyMap<string, readonly AttachedQuoteEntry[]>
): { absorbedRowIds: Set<string>; sameTurnBySourceId: Map<string, AttachedQuoteEntry[]> } {
  const unansweredCards = new Set<string>()
  for (const [originTurnKey, asks] of index.pendingByOriginTurn) {
    const thread = threads.get(originTurnKey)
    const awaited = thread?.pending ?? []
    const canceled = thread?.canceled ?? []
    for (const ask of asks) {
      if (
        ask.cardMessageId &&
        !awaited.some((item) => item.refId === ask.refId) &&
        !canceled.some((item) => item.refId === ask.refId)
      ) {
        unansweredCards.add(ask.cardMessageId)
      }
    }
  }

  const absorbedRowIds = new Set<string>()
  const sameTurnBySourceId = new Map<string, AttachedQuoteEntry[]>()
  for (const items of sameTurnQuotesByOrigin.values()) {
    for (const item of items) {
      absorbedRowIds.add(item.quote.sourceMessageId)
      let bucket = sameTurnBySourceId.get(item.quote.sourceMessageId)
      if (!bucket) {
        bucket = []
        sameTurnBySourceId.set(item.quote.sourceMessageId, bucket)
      }
      bucket.push(item)
    }
  }
  for (const thread of threads.values()) {
    for (const id of thread.absorbedMessageIds) {
      absorbedRowIds.add(id)
    }
  }
  const replyWakeIds = new Set<string>()
  for (const list of index.quotesByOriginTurn.values()) {
    for (const entry of list) {
      replyWakeIds.add(entry.quote.sourceMessageId)
    }
  }
  for (const id of index.absorbedMessageIds) {
    if (!unansweredCards.has(id) && !replyWakeIds.has(id)) {
      absorbedRowIds.add(id)
    }
  }
  return { absorbedRowIds, sameTurnBySourceId }
}
