// Replays Pelago Direct IR conversation history directly from `session.journal.reads` with deterministic compaction.
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import { replayBehindFold } from './chat-folding/chat-fold-replay'
import { opensChatTurn } from './chat-folding/chat-turns'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'
import {
  applyCompactionCheckpointToReplayResult,
  extractCheckpointUserText,
  isCompactionCheckpointApplicable,
  loadSessionCompactionCheckpoint
} from './pelago-direct-compaction-checkpoint-store'
import {
  buildCompactedHistoryDigest,
  DEFAULT_COMPACTION_DIGEST_MAX_BYTES,
  scrubReplayedIrMessages
} from './pelago-direct-context-compaction'
import {
  buildReplayUnitsFromJournalItems,
  DEFAULT_MAX_REPLAY_BYTES,
  isReplayedStop,
  MAX_TOOL_ARGS_JSON_BYTES,
  PER_MESSAGE_REPLAY_BYTES,
  PER_TOOL_REPLAY_BYTES,
  pushMergedMessage,
  type ReplayUnit
} from './pelago-direct-journal-replay-units'
import {
  hydrateRecentReplayImages,
  type DirectJournalImageReplayOptions
} from './pelago-direct-replay-images'
import { downgradeIrMessagesForVisionCapability } from './pelago-direct-vision-gate'

export { scrubReplayedIrMessages, type DirectJournalImageReplayOptions }

export type DirectJournalReplayResult = {
  messages: ModelFabricIrMessage[]
  compactedMessages: number
  /** Canonical floor key observed during the exact replay read (eliminates TOCTOU). */
  floorKey?: string
  /** Journal epoch observed during replay (used to bind persisted compaction checkpoints). */
  epoch?: string | null
  /** Highest post-floor journal sequence folded into this replay. */
  maxSequence?: number
  /** Highest compacted-message count already recorded in a post-floor compaction divider (avoids duplicate dividers on restart). */
  priorCompactionCount?: number
  /** Post-floor root user message texts captured BEFORE compaction (preserves attachment allowlists). */
  postFloorUserTexts?: string[]
  /** For a new message that is about a matter shown only as an overview: which one, and how to open it. */
  hintFor?: (message: string) => string | null
}

type JournalToIrOptions = {
  maxBytes?: number
  maxTokens?: number
  perMessageMaxBytes?: number
  perToolMaxBytes?: number
  digestMaxBytes?: number
  skipItemIds?: ReadonlySet<string>
  supportsVision?: boolean
}

/** Converts post-floor root journal rows into alternating canonical IR messages with deterministic compaction on overflow. */
export function journalItemsToIrMessagesWithMeta(
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[],
  options: JournalToIrOptions = {}
): DirectJournalReplayResult {
  const tokenLimit =
    options.maxTokens !== undefined && Number.isFinite(options.maxTokens) && options.maxTokens > 0
      ? Math.max(128, Math.floor(options.maxTokens))
      : null
  const maxBytes =
    options.maxBytes !== undefined && Number.isFinite(options.maxBytes)
      ? Math.max(64, Math.floor(options.maxBytes))
      : tokenLimit === null
        ? DEFAULT_MAX_REPLAY_BYTES
        : Math.max(512, tokenLimit * 4)
  const byteLimit =
    options.maxBytes !== undefined && Number.isFinite(options.maxBytes)
      ? Math.max(64, Math.floor(options.maxBytes))
      : tokenLimit === null
        ? DEFAULT_MAX_REPLAY_BYTES
        : null
  const baseMsgCap = options.perMessageMaxBytes ?? PER_MESSAGE_REPLAY_BYTES
  const baseToolCap = options.perToolMaxBytes ?? PER_TOOL_REPLAY_BYTES
  const tokenMsgCap = tokenLimit !== null ? Math.max(192, Math.floor(tokenLimit * 2)) : baseMsgCap
  const tokenToolCap =
    tokenLimit !== null ? Math.max(128, Math.floor(tokenLimit * 0.8)) : baseToolCap
  const msgCap = Math.min(baseMsgCap, tokenMsgCap, Math.max(64, maxBytes - 48))
  const toolCap = Math.min(baseToolCap, tokenToolCap, Math.max(64, Math.floor((maxBytes - 96) / 2)))
  const toolArgsCap = Math.min(MAX_TOOL_ARGS_JSON_BYTES, Math.max(256, toolCap))
  const maxDigestBytes = options.digestMaxBytes ?? DEFAULT_COMPACTION_DIGEST_MAX_BYTES

  const { units, postFloorUserTexts } = buildReplayUnitsFromJournalItems(items, {
    msgCap,
    toolCap,
    toolArgsCap,
    skipItemIds: options.skipItemIds
  })

  const totalTokens = units.reduce((acc, u) => acc + u.tokens, 0)
  const totalBytes = units.reduce((acc, u) => acc + u.bytes, 0)
  const exceeded =
    (tokenLimit !== null && totalTokens > tokenLimit) ||
    (byteLimit !== null && totalBytes > byteLimit)
  const refLimitBytes = byteLimit ?? tokenLimit! * 3
  const digestBudgetBytes = exceeded
    ? Math.min(maxDigestBytes, Math.floor(refLimitBytes * 0.25))
    : 0
  const recentTokBudget =
    tokenLimit !== null
      ? Math.max(
          64,
          tokenLimit -
            (exceeded
              ? Math.min(Math.floor(tokenLimit * 0.25), Math.ceil(digestBudgetBytes / 3))
              : 0)
        )
      : null
  const recentByteBudget =
    byteLimit !== null ? Math.max(64, byteLimit - (exceeded ? digestBudgetBytes : 0)) : null

  const keptUnits: ReplayUnit[] = []
  let usedTokens = 0
  let usedBytes = 0
  let cutIndex = units.length
  for (let i = units.length - 1; i >= 0; i -= 1) {
    const unit = units[i]!
    const wouldExceed =
      (recentTokBudget !== null && usedTokens + unit.tokens > recentTokBudget) ||
      (recentByteBudget !== null && usedBytes + unit.bytes > recentByteBudget)
    if (keptUnits.length > 0 && wouldExceed) {
      break
    }
    if (keptUnits.length === 0 && wouldExceed && unit.messages.length === 2) {
      break
    }
    keptUnits.push(unit)
    usedTokens += unit.tokens
    usedBytes += unit.bytes
    cutIndex = i
  }
  keptUnits.reverse()

  const droppedMessages = units.slice(0, cutIndex).flatMap((u) => u.messages)
  const flat = keptUnits.flatMap((u) => u.messages)
  const willCompact = droppedMessages.length > 0 && digestBudgetBytes >= 128

  // When a compaction digest (user role) is prepended, kept assistant/tool pairs right after it are valid alternating IR.
  while (flat.length > 0) {
    const first = flat[0]!
    const isOrphanToolResult = first.parts.some((p) => p.kind === 'tool_result')
    if (isOrphanToolResult || (!willCompact && first.role !== 'user')) {
      droppedMessages.push(flat.shift()!)
      continue
    }
    break
  }

  const digestText =
    droppedMessages.length > 0 && digestBudgetBytes >= 128
      ? buildCompactedHistoryDigest(droppedMessages, digestBudgetBytes)
      : null

  const merged: ModelFabricIrMessage[] = []
  if (digestText) {
    pushMergedMessage(merged, 'user', [{ kind: 'text', text: digestText }])
  }
  for (const msg of flat) {
    pushMergedMessage(merged, msg.role, msg.parts)
  }
  if (options.supportsVision !== true) {
    downgradeIrMessagesForVisionCapability(merged, options.supportsVision)
  }
  return {
    messages: merged,
    compactedMessages: digestText ? droppedMessages.length : 0,
    postFloorUserTexts
  }
}

export function journalItemsToIrMessages(
  items: readonly Pick<AgentJournalRenderItem, 'itemId' | 'body' | 'agentId'>[],
  options: JournalToIrOptions = {}
): ModelFabricIrMessage[] {
  return journalItemsToIrMessagesWithMeta(items, options).messages
}

/** Reads root journal rows strictly after `contextFloor()` in `sequence` order with compaction stats. */
export async function replayJournalToIrMessagesWithMeta(
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
    Partial<Pick<AgentSessionJournalReads, 'cursor'>>,
  options: {
    sessionId?: string
    compactionStorageRoot?: string
    maxBytes?: number
    maxTokens?: number
    perMessageMaxBytes?: number
    perToolMaxBytes?: number
    digestMaxBytes?: number
    signal?: AbortSignal
    skipItemIds?: ReadonlySet<string>
    supportsVision?: boolean
    imageReplay?: DirectJournalImageReplayOptions
    /** Show earlier matters as overviews. Only for a model with tools, which can open them. */
    foldEarlier?: boolean
  } = {}
): Promise<DirectJournalReplayResult> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const beforeEpoch = (await reads.cursor?.())?.epoch
    const floor = await reads.contextFloor()
    const floorSeq = floor && (!beforeEpoch || floor.epoch === beforeEpoch) ? floor.sequence : 0
    const floorKey = floorSeq > 0 && floor ? `${floor.epoch}:${floor.sequence}` : '0'
    const rawCk = options.sessionId
      ? await loadSessionCompactionCheckpoint(options.sessionId, options.compactionStorageRoot)
      : null
    const checkpoint = isCompactionCheckpointApplicable(rawCk, { floorKey, floorSeq, epoch: beforeEpoch })
      ? rawCk
      : null
    const collected: AgentJournalRenderItem[] = []
    const preCheckpointUserTexts: string[] = []
    let priorCompactionCount = 0
    let maxSequence = floorSeq
    let turnsBefore = 0
    await reads.visitItems(
      { kinds: ['message', 'tool-call', 'status'], ...(options.signal ? { signal: options.signal } : {}) },
      (_itemId, sequence, body, _attribution, item) => {
        if (sequence <= Math.max(floorSeq, checkpoint?.throughSequence ?? 0) && opensChatTurn(item)) { turnsBefore += 1 }
        if (floorSeq > 0 && sequence <= floorSeq) { return }
        if (body.kind === 'status') {
          if (isRootAgentJournalItem(item) && body.presentation === 'compaction') {
            const match = /\b(\d+)\s+earlier\s+(?:session\s+)?message/i.exec(body.text)
            priorCompactionCount = Math.max(priorCompactionCount, match?.[1] ? Math.max(1, Number(match[1])) : 1)
          }
          if (isReplayedStop(item) && !(checkpoint && sequence <= checkpoint.throughSequence)) { collected.push(item) }
          return
        }
        if (!options.skipItemIds?.has(item.itemId) && sequence > maxSequence) { maxSequence = sequence }
        if (checkpoint && sequence <= checkpoint.throughSequence) {
          if (isRootAgentJournalItem(item) && body.kind === 'message' && body.role === 'user') {
            const userText = extractCheckpointUserText(body.blocks)
            if (userText) { preCheckpointUserTexts.push(userText) }
          }
          return
        }
        collected.push(item)
      }
    )
    const afterEpoch = (await reads.cursor?.())?.epoch
    if (beforeEpoch && afterEpoch && beforeEpoch !== afterEpoch && attempt === 0) { continue }
    collected.sort((a, b) => a.sequence - b.sequence || (a.sequenceIndex ?? 0) - (b.sequenceIndex ?? 0))
    const { result, items: inFull, hintFor } = replayBehindFold(collected, { ...options, turnsBefore }, journalItemsToIrMessagesWithMeta)
    if (checkpoint) {
      maxSequence = applyCompactionCheckpointToReplayResult({
        checkpoint, result, preCheckpointUserTexts, maxSequence,
        supportsVision: options.supportsVision, merge: pushMergedMessage,
        downgradeVision: downgradeIrMessagesForVisionCapability
      })
    }
    if (options.imageReplay && result.messages.length > 0) {
      const effectiveSupportsVision =
        options.supportsVision ?? options.imageReplay.supportsVision
      if (effectiveSupportsVision !== true) {
        downgradeIrMessagesForVisionCapability(result.messages, effectiveSupportsVision)
        const placeholderLimit = Math.max(1, options.imageReplay.maxImages ?? 2)
        await hydrateRecentReplayImages({
          items: inFull,
          messages: result.messages,
          skipItemIds: options.skipItemIds,
          imageReplay: {
            ...options.imageReplay,
            supportsVision: effectiveSupportsVision,
            maxImages: placeholderLimit,
            signal: options.imageReplay.signal ?? options.signal
          }
        })
      } else {
        const usedReplayTok = result.messages.reduce((s, m) => s + estimateIrMessageTokens(m), 0)
        const maxImgByBudget =
          options.maxTokens !== undefined &&
          Number.isFinite(options.maxTokens) &&
          options.maxTokens > 0
            ? Math.max(0, Math.floor((options.maxTokens - usedReplayTok) / 1_600))
            : (options.imageReplay.maxImages ?? 2)
        const effectiveMaxImages = Math.min(options.imageReplay.maxImages ?? 2, maxImgByBudget)
        if (effectiveMaxImages > 0) {
          await hydrateRecentReplayImages({
            items: inFull,
            messages: result.messages,
            skipItemIds: options.skipItemIds,
            imageReplay: {
              ...options.imageReplay,
              supportsVision: true,
              maxImages: effectiveMaxImages,
              signal: options.imageReplay.signal ?? options.signal
            }
          })
        }
      }
    }
    return {
      ...result,
      floorKey,
      epoch: beforeEpoch ?? null,
      maxSequence,
      hintFor,
      ...(priorCompactionCount > 0 ? { priorCompactionCount } : {})
    }
  }
  return { messages: [], compactedMessages: 0, floorKey: '0', epoch: null, maxSequence: 0, postFloorUserTexts: [] }
}

export async function replayJournalToIrMessages(
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems'> &
    Partial<Pick<AgentSessionJournalReads, 'cursor'>>,
  options: { maxBytes?: number; signal?: AbortSignal; skipItemIds?: ReadonlySet<string> } = {}
): Promise<ModelFabricIrMessage[]> {
  return (await replayJournalToIrMessagesWithMeta(reads, options)).messages
}
