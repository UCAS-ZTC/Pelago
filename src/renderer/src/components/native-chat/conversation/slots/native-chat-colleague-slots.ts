// Applies paired colleague replies, waiting/canceled indicators, merged work durations, and
// detached "Continuing: …" links onto the transcript slots built by `buildNativeChatTranscript`.
// Ironclad invariant: rows are filtered strictly row-by-row (never by whole turn) and threads
// attach ONLY to assistant slots that actually render them (else a synthetic assistant row).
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
import {
  canSlotDrawColleagueThread,
  collectColleagueAbsorbedRowIds,
  createSyntheticColleagueSlot,
  filterAbsorbedMessageSlot,
  findSameTurnAnchorIndex,
  isSlotAssistantProse,
  makeSameTurnQuoteThread,
  mergeColleagueThreadsOnSlot
} from './native-chat-colleague-slot-helpers'
import type { NativeChatColleagueThread } from './native-chat-colleague-thread-types'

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
  const { threads, sameTurnQuotesByOrigin } = buildColleagueOriginThreads(input, index)
  const scale = input.typography?.spacingScale ?? 1

  // Only origins present in the built slots can host threads; never drop rows for an absent origin.
  const presentTurns = new Set<string>()
  for (const slot of slots) {
    if (slot.kind === 'message' && slot.turnKey) {
      presentTurns.add(slot.turnKey)
    }
  }
  for (const originKey of threads.keys()) {
    if (!presentTurns.has(originKey)) {
      threads.delete(originKey)
    }
  }
  for (const originKey of sameTurnQuotesByOrigin.keys()) {
    if (!presentTurns.has(originKey)) {
      sameTurnQuotesByOrigin.delete(originKey)
    }
  }

  const { absorbedRowIds, sameTurnBySourceId } = collectColleagueAbsorbedRowIds(
    index,
    threads,
    sameTurnQuotesByOrigin
  )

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
      absorbedRowIds.has(slot.message.id) &&
      slot.status
    ) {
      detachedTurnChrome.set(slot.turnKey, {
        status: slot.status,
        turnFolds: slot.turnFolds,
        foldedFailedToolCount: slot.foldedFailedToolCount
      })
    }
  }

  // First pass: drop strictly row-by-row and place same-turn quotes right where they arrived.
  const kept: NativeChatTranscriptSlot[] = []
  const placedDetachedStatus = new Set<string>()
  const placedDetachedChip = new Set<string>()
  for (const slot of slots) {
    if (slot.kind !== 'message') {
      kept.push(slot)
      continue
    }
    const sameTurnQuotes = sameTurnBySourceId.get(slot.message.id)
    if (sameTurnQuotes && slot.turnKey) {
      const originTurnKey = slot.turnKey
      const anchorIdx = findSameTurnAnchorIndex(kept, originTurnKey)
      if (anchorIdx >= 0) {
        const current = kept[anchorIdx] as NativeChatMessageSlot
        const quoteThread = makeSameTurnQuoteThread(
          originTurnKey,
          current.message.id,
          sameTurnQuotes
        )
        const merged = current.colleagueThread
          ? mergeColleagueThreadsOnSlot(current.colleagueThread, quoteThread)
          : quoteThread
        kept[anchorIdx] = {
          ...current,
          colleagueThread: merged,
          estimatedHeight:
            current.estimatedHeight + estimateColleagueThreadExtraHeight(quoteThread, scale)
        }
      } else {
        const synthId = `${originTurnKey}:colleague-quote:${slot.message.id}`
        const quoteThread = makeSameTurnQuoteThread(originTurnKey, synthId, sameTurnQuotes)
        kept.push(
          createSyntheticColleagueSlot(
            synthId,
            slot,
            originTurnKey,
            quoteThread,
            estimateColleagueThreadExtraHeight(quoteThread, scale),
            false
          )
        )
      }
      continue
    }
    const filtered = filterAbsorbedMessageSlot(slot, absorbedRowIds)
    if (filtered === null) {
      continue
    }
    let nextSlot: NativeChatMessageSlot = filtered
    const detachedTurnKey = nextSlot.turnKey
    if (detachedTurnKey && index.detachedReplyTurns.has(detachedTurnKey)) {
      const chrome = detachedTurnChrome.get(detachedTurnKey)
      if (chrome && !placedDetachedStatus.has(detachedTurnKey)) {
        placedDetachedStatus.add(detachedTurnKey)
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
      if (!placedDetachedChip.has(detachedTurnKey) && canSlotDrawColleagueThread(nextSlot)) {
        placedDetachedChip.add(detachedTurnKey)
        nextSlot = {
          ...nextSlot,
          colleagueOriginLink: index.detachedReplyTurns.get(detachedTurnKey),
          estimatedHeight: nextSlot.estimatedHeight + ORIGIN_CHIP_ESTIMATE_PX * scale
        }
      }
    }
    kept.push(nextSlot)
  }

  // Second pass: attach each origin turn's colleagueThread ONLY onto a thread-drawable assistant
  // slot (else synthesize a dedicated assistant row at the end of that origin turn).
  const exactAnchorByOrigin = new Map<string, number>()
  const proseAnchorByOrigin = new Map<string, number>()
  const anyDrawableAnchorByOrigin = new Map<string, number>()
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
    if (!canSlotDrawColleagueThread(slot)) {
      return
    }
    anyDrawableAnchorByOrigin.set(slot.turnKey, i)
    if (isSlotAssistantProse(slot)) {
      proseAnchorByOrigin.set(slot.turnKey, i)
    }
    const preferredId = index.originAnchorMessageId.get(slot.turnKey)
    if (preferredId && slot.message.id === preferredId) {
      exactAnchorByOrigin.set(slot.turnKey, i)
    }
  })

  const output = kept.slice()
  const syntheticAfter = new Map<number, NativeChatMessageSlot>()
  const resolvedAnchorIdByOrigin = new Map<string, string>()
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
    const anchorIdx =
      exactAnchorByOrigin.get(originTurnKey) ??
      proseAnchorByOrigin.get(originTurnKey) ??
      anyDrawableAnchorByOrigin.get(originTurnKey)
    const activeCont = thread.entries.some(
      (entry) => entry.kind === 'continuation' && entry.continuation.activeTurnIsWorking
    )
    const extraHeight = estimateColleagueThreadExtraHeight(thread, scale)
    if (anchorIdx !== undefined) {
      const current = output[anchorIdx] as NativeChatMessageSlot
      const normalizedThread: NativeChatColleagueThread = {
        ...thread,
        originMessageId: current.message.id
      }
      const combined = current.colleagueThread
        ? mergeColleagueThreadsOnSlot(current.colleagueThread, normalizedThread)
        : normalizedThread
      output[anchorIdx] = {
        ...current,
        colleagueThread: combined,
        activeTurnIsWorking: current.activeTurnIsWorking || activeCont,
        endsResponse: true,
        estimatedHeight: current.estimatedHeight + extraHeight
      }
      resolvedAnchorIdByOrigin.set(originTurnKey, current.message.id)
    } else {
      const afterIdx = lastSlotByOrigin.get(originTurnKey)
      if (afterIdx !== undefined) {
        const ref = output[afterIdx] as NativeChatMessageSlot
        const synthId = `${originTurnKey}:colleague-thread`
        const normalizedThread: NativeChatColleagueThread = { ...thread, originMessageId: synthId }
        syntheticAfter.set(
          afterIdx,
          createSyntheticColleagueSlot(
            synthId,
            ref,
            originTurnKey,
            normalizedThread,
            extraHeight,
            activeCont
          )
        )
        resolvedAnchorIdByOrigin.set(originTurnKey, synthId)
      }
    }
  }

  // Point detached jump chips at the actual rendered anchor slot (including synthetic thread rows).
  for (let i = 0; i < output.length; i += 1) {
    const slot = output[i]!
    if (slot.kind === 'message' && slot.colleagueOriginLink) {
      const actualId = resolvedAnchorIdByOrigin.get(slot.colleagueOriginLink.originTurnKey)
      if (actualId && actualId !== slot.colleagueOriginLink.originMessageId) {
        output[i] = {
          ...slot,
          colleagueOriginLink: { ...slot.colleagueOriginLink, originMessageId: actualId }
        }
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
