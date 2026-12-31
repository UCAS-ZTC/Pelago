// Applies paired colleague replies, waiting indicators, merged work durations, and detached
// "Continuing: …" links onto the transcript slots built by `buildNativeChatTranscript`.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatTurnStatus } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'
import {
  buildNativeChatColleagueThreads,
  type ColleagueThreadIndexResult
} from './native-chat-colleague-threads'
import {
  buildColleagueOriginThreads,
  estimateColleagueThreadExtraHeight,
  mergeColleagueTurnStatus
} from './native-chat-colleague-thread-build'

const ORIGIN_CHIP_ESTIMATE_PX = 30

/** Transforms built slots by attaching colleague quote blocks, merging adjacent continuations,
 *  combining turn durations/work disclosures, and adding jump chips on detached continuations. */
export function applyNativeChatColleagueSlots(
  slots: NativeChatTranscriptSlot[],
  input: NativeChatTranscriptSlotsInput,
  index: ColleagueThreadIndexResult
): NativeChatTranscriptSlot[] {
  if (
    index.quotesByOriginTurn.size === 0 &&
    index.pendingByOriginTurn.size === 0 &&
    index.absorbedMessageIds.size === 0
  ) {
    return slots
  }
  const threads = buildColleagueOriginThreads(input, index)
  const scale = input.typography?.spacingScale ?? 1
  // An ask nobody is waiting on any more keeps its own card, or no trace of it would be left.
  const unansweredCards = new Set<string>()
  for (const [originTurnKey, asks] of index.pendingByOriginTurn) {
    const awaited = threads.get(originTurnKey)?.pending ?? []
    for (const ask of asks) {
      if (ask.cardMessageId && !awaited.some((item) => item.refId === ask.refId)) {
        unansweredCards.add(ask.cardMessageId)
      }
    }
  }

  // Collect detached turn statuses before removing their absorbed wake opener slots.
  const detachedTurnChrome = new Map<
    string,
    { status?: NativeChatTurnStatus; turnFolds: boolean; foldedFailedToolCount?: number }
  >()
  for (const slot of slots) {
    if (
      slot.kind === 'message' &&
      slot.turnKey &&
      index.detachedReplyTurns.has(slot.turnKey) &&
      index.absorbedMessageIds.has(slot.message.id) &&
      slot.status
    ) {
      detachedTurnChrome.set(slot.turnKey, {
        status: slot.status,
        turnFolds: slot.turnFolds,
        foldedFailedToolCount: slot.foldedFailedToolCount
      })
    }
  }

  // First pass: drop inline-merged reply turn slots and absorbed wake / botRequest slots.
  const kept: NativeChatTranscriptSlot[] = []
  const placedDetachedStatus = new Set<string>()
  const placedDetachedChip = new Set<string>()
  for (const slot of slots) {
    if (slot.kind !== 'message') {
      kept.push(slot)
      continue
    }
    if (slot.turnKey && index.inlineMergedReplyTurns.has(slot.turnKey)) {
      continue
    }
    if (index.absorbedMessageIds.has(slot.message.id) && !unansweredCards.has(slot.message.id)) {
      continue
    }
    let nextSlot: NativeChatMessageSlot = slot
    // Detached continuation turn: move the dropped wake's status bar above its first visible row,
    // and attach the clickable "Continuing: …" chip onto its answer row.
    if (slot.turnKey && index.detachedReplyTurns.has(slot.turnKey)) {
      const chrome = detachedTurnChrome.get(slot.turnKey)
      if (chrome && !placedDetachedStatus.has(slot.turnKey)) {
        placedDetachedStatus.add(slot.turnKey)
        nextSlot = {
          ...nextSlot,
          status: chrome.status,
          statusAbove: true,
          turnFolds: nextSlot.turnFolds || chrome.turnFolds,
          ...(chrome.foldedFailedToolCount
            ? { foldedFailedToolCount: chrome.foldedFailedToolCount }
            : {})
        }
      }
      if (
        !placedDetachedChip.has(slot.turnKey) &&
        slot.drawsMessage &&
        slot.message.role === 'assistant'
      ) {
        placedDetachedChip.add(slot.turnKey)
        nextSlot = {
          ...nextSlot,
          colleagueOriginLink: index.detachedReplyTurns.get(slot.turnKey),
          estimatedHeight: nextSlot.estimatedHeight + ORIGIN_CHIP_ESTIMATE_PX * scale
        }
      }
    }
    kept.push(nextSlot)
  }

  // Second pass: attach each origin turn's colleagueThread onto its anchor assistant slot and
  // update its turn status bar (merged workedSeconds, live clock, foldability, failed count).
  const anchorSlotByOrigin = new Map<string, number>()
  const exactAnchorFound = new Set<string>()
  const statusSlotByOrigin = new Map<string, number>()
  const lastSlotByOrigin = new Map<string, number>()
  kept.forEach((slot, i) => {
    if (slot.kind !== 'message' || !slot.turnKey || !threads.has(slot.turnKey)) {
      return
    }
    lastSlotByOrigin.set(slot.turnKey, i)
    if (slot.status) {
      statusSlotByOrigin.set(slot.turnKey, i)
    }
    const anchorId = threads.get(slot.turnKey)!.originMessageId
    if (slot.message.id === anchorId) {
      anchorSlotByOrigin.set(slot.turnKey, i)
      exactAnchorFound.add(slot.turnKey)
    } else if (
      !exactAnchorFound.has(slot.turnKey) &&
      slot.drawsMessage &&
      slot.message.role === 'assistant'
    ) {
      anchorSlotByOrigin.set(slot.turnKey, i)
    }
  })

  const output = kept.slice()
  const syntheticAfter = new Map<number, NativeChatMessageSlot>()
  for (const [originTurnKey, thread] of threads) {
    const statusIdx = statusSlotByOrigin.get(originTurnKey)
    if (statusIdx !== undefined) {
      const current = output[statusIdx] as NativeChatMessageSlot
      const mergedStatus = mergeColleagueTurnStatus(current.status, thread)
      const combinedFailed =
        (current.foldedFailedToolCount ?? 0) + thread.foldedFailedToolCount
      output[statusIdx] = {
        ...current,
        status: mergedStatus,
        activeTurnIsWorking:
          current.activeTurnIsWorking || thread.activeContinuationStatus !== undefined,
        turnFolds: current.turnFolds || thread.hasFoldableWork,
        ...(combinedFailed > 0 ? { foldedFailedToolCount: combinedFailed } : {})
      }
    }
    const anchorIdx = anchorSlotByOrigin.get(originTurnKey)
    const activeCont = thread.entries.some(
      (entry) => entry.kind === 'continuation' && entry.continuation.activeTurnIsWorking
    )
    const extraHeight = estimateColleagueThreadExtraHeight(thread, scale)
    if (anchorIdx !== undefined) {
      const current = output[anchorIdx] as NativeChatMessageSlot
      output[anchorIdx] = {
        ...current,
        colleagueThread: thread,
        activeTurnIsWorking: current.activeTurnIsWorking || activeCont,
        endsResponse: true,
        estimatedHeight: current.estimatedHeight + extraHeight
      }
    } else {
      // Origin turn had no drawn assistant prose (tool-only dispatch): place a thread slot right after it.
      const afterIdx = lastSlotByOrigin.get(originTurnKey)
      if (afterIdx !== undefined) {
        const ref = output[afterIdx] as NativeChatMessageSlot
        syntheticAfter.set(afterIdx, {
          kind: 'message',
          message: {
            id: `${originTurnKey}:colleague-thread`,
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
        })
      }
    }
  }
  if (syntheticAfter.size === 0) {
    return output
  }
  const withSynthetic: NativeChatTranscriptSlot[] = []
  output.forEach((slot, i) => {
    withSynthetic.push(slot)
    const synth = syntheticAfter.get(i)
    if (synth) {
      withSynthetic.push(synth)
    }
  })
  return withSynthetic
}

/** Runs colleague-reply thread pairing when enabled on a 1-on-1 employee transcript. */
export function applyColleagueRepliesToSlots(
  slots: NativeChatTranscriptSlot[],
  input: NativeChatTranscriptSlotsInput,
  messages: readonly NativeChatMessage[]
): NativeChatTranscriptSlot[] {
  if (!input.colleagueReplies?.enabled) {
    return slots
  }
  const index = input.colleagueThreadIndex
    ? input.colleagueThreadIndex.update(messages, input.turnKeys, input.colleagueReplies.botNameById)
    : buildNativeChatColleagueThreads(messages, input.turnKeys, input.colleagueReplies.botNameById)
  return applyNativeChatColleagueSlots(slots, { ...input, messages }, index)
}
