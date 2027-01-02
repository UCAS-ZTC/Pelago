// 3-tier context compaction facade: L0 0-token rule fallback + L1 cache-stable watermark + L2 4-part anchored compaction.
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import {
  ANCHORED_CHECKPOINT_PREFIX,
  finalizeSummary,
  gapCandidates,
  runThreeTierContextCompaction,
  type ThreeTierCompactionOptions,
  type ThreeTierCompactionResult
} from './pelago-direct-anchored-compaction'
import {
  buildCompactedHistoryDigest,
  DEFAULT_COMPACTION_DIGEST_MAX_BYTES,
  estimateIrMessageBytes,
  isDigestTextPart,
  scrubReplayedIrMessages
} from './pelago-direct-compaction-digest'
import { compactBesidesChatFold } from './chat-folding/chat-fold-carry'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'
import { boundUtf8HeadTail } from './pelago-direct-output-sanitizer'
import { clearIrToolOutputsWithWatermark } from './pelago-direct-tool-clearing'

export {
  ANCHORED_CHECKPOINT_PREFIX,
  buildCompactedHistoryDigest,
  clearIrToolOutputsWithWatermark,
  DEFAULT_COMPACTION_DIGEST_MAX_BYTES,
  estimateIrMessageBytes,
  finalizeSummary,
  gapCandidates,
  scrubReplayedIrMessages,
  type ThreeTierCompactionOptions,
  type ThreeTierCompactionResult
}
export const DEFAULT_LIVE_TURN_MAX_BYTES = 220 * 1024

/** 3-tier context compaction (L1 persistent watermark -> L2 4-part anchored -> L0 0-token rule fallback). */
export function compactDirectContextThreeTier(
  messages: readonly ModelFabricIrMessage[],
  options: Omit<ThreeTierCompactionOptions, 'l0Fallback'>
): Promise<ThreeTierCompactionResult> {
  const full: ThreeTierCompactionOptions = { ...options, l0Fallback: compactLiveTurnMessages }
  return compactBesidesChatFold(messages, full, runThreeTierContextCompaction)
}

function mergeIntoRoleList(
  out: ModelFabricIrMessage[],
  role: 'user' | 'assistant',
  parts: readonly ModelFabricIrPart[]
): void {
  if (parts.length === 0) {
    return
  }
  const prev = out.at(-1)
  if (prev && prev.role === role) {
    prev.parts.push(...parts)
    return
  }
  out.push({ role, parts: [...parts] })
}

export type CompactLiveTurnOptions = {
  maxBytes?: number
  maxTokens?: number
  digestMaxBytes?: number
  /** Index of the current turn's user message in `messages` (pinned so it is never dropped). */
  pinnedCurrentTurnIndex?: number
}

export type CompactLiveTurnResult = {
  messages: ModelFabricIrMessage[]
  compactedMessages: number
  trimmedToolResults: number
  pinnedCurrentTurnIndex: number
}

type TurnUnit = {
  messages: ModelFabricIrMessage[]
  startIndex: number
  endIndex: number
  tokens: number
  bytes: number
}

function buildAtomicUnits(messages: readonly ModelFabricIrMessage[]): TurnUnit[] {
  const units: TurnUnit[] = []
  for (let i = 0; i < messages.length; i += 1) {
    const cur = messages[i]!
    const next = messages[i + 1]
    const isToolPair =
      cur.role === 'assistant' &&
      cur.parts.some((p) => p.kind === 'tool_call') &&
      next?.role === 'user' &&
      next.parts.some((p) => p.kind === 'tool_result')
    const group = isToolPair && next ? [cur, next] : [cur]
    units.push({
      messages: group,
      startIndex: i,
      endIndex: i + group.length - 1,
      tokens: group.reduce((s, m) => s + estimateIrMessageTokens(m), 0),
      bytes: group.reduce((s, m) => s + estimateIrMessageBytes(m), 0)
    })
    if (group.length === 2) {
      i += 1
    }
  }
  return units
}

function shrinkOlderToolOutputsInPlace(units: TurnUnit[], perResultCapBytes: number): number {
  let trimmed = 0
  for (let u = 0; u < units.length - 1; u += 1) {
    const unit = units[u]!
    let changed = false
    const nextMessages = unit.messages.map((msg) => {
      if (msg.role !== 'user' || !msg.parts.some((p) => p.kind === 'tool_result')) {
        return msg
      }
      const nextParts = msg.parts.map((part) => {
        if (part.kind !== 'tool_result') {
          return part
        }
        const origBytes = Buffer.byteLength(part.text, 'utf8')
        const hasImages = Boolean(part.images?.length)
        if (origBytes <= perResultCapBytes && !hasImages) {
          return part
        }
        changed = true
        trimmed += 1
        const note = `[earlier ${part.name ?? 'tool'} output trimmed from ${origBytes} bytes to fit context]`
        const noteBytes = Buffer.byteLength(note, 'utf8') + 1
        const bodyBudget = Math.max(96, perResultCapBytes - noteBytes)
        const bounded =
          origBytes > bodyBudget ? boundUtf8HeadTail(part.text, bodyBudget).text : part.text
        const { images: _dropped, ...rest } = part
        return { ...rest, text: `${bounded}\n${note}` }
      })
      return { role: msg.role, parts: nextParts }
    })
    if (changed) {
      unit.messages = nextMessages
      unit.tokens = nextMessages.reduce((s, m) => s + estimateIrMessageTokens(m), 0)
      unit.bytes = nextMessages.reduce((s, m) => s + estimateIrMessageBytes(m), 0)
    }
  }
  return trimmed
}

/** Two-stage in-turn compaction: Stage 1 shrinks older tool outputs; Stage 2 pins current user prompt & latest unit. */
export function compactLiveTurnMessages(
  messages: readonly ModelFabricIrMessage[],
  limitOrOptions: number | CompactLiveTurnOptions = DEFAULT_LIVE_TURN_MAX_BYTES
): CompactLiveTurnResult {
  const opts: CompactLiveTurnOptions =
    typeof limitOrOptions === 'number' ? { maxBytes: limitOrOptions } : limitOrOptions
  const tokenLimit =
    opts.maxTokens !== undefined && Number.isFinite(opts.maxTokens) && opts.maxTokens > 0
      ? Math.max(256, Math.floor(opts.maxTokens))
      : null
  const byteLimit =
    opts.maxBytes !== undefined && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? Math.max(512, Math.floor(opts.maxBytes))
      : tokenLimit === null
        ? DEFAULT_LIVE_TURN_MAX_BYTES
        : null
  const digestMaxBytes = opts.digestMaxBytes ?? DEFAULT_COMPACTION_DIGEST_MAX_BYTES
  const pinnedRaw =
    opts.pinnedCurrentTurnIndex !== undefined &&
    opts.pinnedCurrentTurnIndex >= 0 &&
    opts.pinnedCurrentTurnIndex < messages.length
      ? opts.pinnedCurrentTurnIndex
      : -1
  const cloned = messages.map((m) => ({ role: m.role, parts: [...m.parts] }))
  const units = buildAtomicUnits(cloned)
  const overBudget = () => {
    const tok = units.reduce((s, u) => s + u.tokens, 0)
    const byt = units.reduce((s, u) => s + u.bytes, 0)
    return (tokenLimit !== null && tok > tokenLimit) || (byteLimit !== null && byt > byteLimit)
  }
  if (!overBudget() || units.length <= 1) {
    return {
      messages: cloned,
      compactedMessages: 0,
      trimmedToolResults: 0,
      pinnedCurrentTurnIndex: pinnedRaw >= 0 ? pinnedRaw : Math.max(0, cloned.length - 1)
    }
  }
  const stage1Cap =
    tokenLimit !== null ? Math.min(4_096, Math.max(512, Math.floor(tokenLimit * 0.12 * 3))) : 1_200
  const trimmedToolResults = shrinkOlderToolOutputsInPlace(units, stage1Cap)
  if (!overBudget()) {
    const out = units.flatMap((u) => u.messages)
    return {
      messages: out,
      compactedMessages: 0,
      trimmedToolResults,
      pinnedCurrentTurnIndex: pinnedRaw >= 0 ? pinnedRaw : Math.max(0, out.length - 1)
    }
  }
  // Extract any prior compacted digest from `units[0]` so repeated cycles fold into ONE digest (never duplicating).
  const priorDigestParts: ModelFabricIrPart[] = []
  let standalonePriorDigestUnit = false
  const firstUnitMsg = units[0]?.messages[0]
  if (firstUnitMsg?.role === 'user' && firstUnitMsg.parts.some(isDigestTextPart)) {
    const remaining: ModelFabricIrPart[] = []
    for (const p of firstUnitMsg.parts) {
      if (isDigestTextPart(p)) {
        priorDigestParts.push(p)
      } else {
        remaining.push(p)
      }
    }
    if (remaining.length > 0) {
      units[0]!.messages[0] = { role: 'user', parts: remaining }
      units[0]!.tokens = units[0]!.messages.reduce((s, m) => s + estimateIrMessageTokens(m), 0)
      units[0]!.bytes = units[0]!.messages.reduce((s, m) => s + estimateIrMessageBytes(m), 0)
    } else if (units[0]!.messages.length === 1 && units.length > 1) {
      standalonePriorDigestUnit = true
    }
  }
  const pinnedUnitIdx =
    pinnedRaw >= 0
      ? units.findIndex((u) => pinnedRaw >= u.startIndex && pinnedRaw <= u.endIndex)
      : -1
  const lastUnitIdx = units.length - 1
  const refLimitBytes = byteLimit ?? tokenLimit! * 3
  const digestBudgetBytes = Math.min(digestMaxBytes, Math.max(128, Math.floor(refLimitBytes * 0.22)))
  const keepTokBudget =
    tokenLimit !== null
      ? Math.max(256, tokenLimit - Math.min(Math.floor(tokenLimit * 0.25), Math.ceil(digestBudgetBytes / 3)))
      : null
  const keepByteBudget =
    byteLimit !== null
      ? Math.max(256, byteLimit - Math.min(digestMaxBytes, Math.floor(byteLimit * 0.25)))
      : null

  const keptIndices = new Set<number>([lastUnitIdx])
  let usedTok = units[lastUnitIdx]!.tokens
  let usedBytes = units[lastUnitIdx]!.bytes
  if (pinnedUnitIdx >= 0 && pinnedUnitIdx !== lastUnitIdx && !(standalonePriorDigestUnit && pinnedUnitIdx === 0)) {
    keptIndices.add(pinnedUnitIdx)
    usedTok += units[pinnedUnitIdx]!.tokens
    usedBytes += units[pinnedUnitIdx]!.bytes
  }
  const minKeepIdx = standalonePriorDigestUnit ? 1 : 0
  for (let i = lastUnitIdx - 1; i >= minKeepIdx; i -= 1) {
    if (keptIndices.has(i)) {
      continue
    }
    const u = units[i]!
    if ((keepTokBudget !== null && usedTok + u.tokens > keepTokBudget) || (keepByteBudget !== null && usedBytes + u.bytes > keepByteBudget)) {
      break
    }
    keptIndices.add(i)
    usedTok += u.tokens
    usedBytes += u.bytes
  }
  const droppedMessages: ModelFabricIrMessage[] =
    priorDigestParts.length > 0 ? [{ role: 'user', parts: priorDigestParts }] : []
  const keptMessages: ModelFabricIrMessage[] = []
  const nextPinnedMsgRef =
    pinnedUnitIdx >= 0
      ? (units[pinnedUnitIdx]!.messages[pinnedRaw - units[pinnedUnitIdx]!.startIndex] ?? units[pinnedUnitIdx]!.messages[0]!)
      : null
  for (let i = minKeepIdx; i < units.length; i += 1) {
    if (keptIndices.has(i)) {
      keptMessages.push(...units[i]!.messages)
    } else {
      droppedMessages.push(...units[i]!.messages)
    }
  }
  const willCompact = droppedMessages.length > 0 && digestBudgetBytes >= 128
  while (keptMessages.length > 1) {
    const first = keptMessages[0]!
    if (first.parts.some((p) => p.kind === 'tool_result') || (!willCompact && first.role !== 'user')) {
      droppedMessages.push(keptMessages.shift()!)
      continue
    }
    break
  }
  const droppedCount = droppedMessages.length - (priorDigestParts.length > 0 ? 1 : 0)
  if (droppedCount <= 0 && priorDigestParts.length === 0) {
    return {
      messages: keptMessages,
      compactedMessages: 0,
      trimmedToolResults,
      pinnedCurrentTurnIndex: nextPinnedMsgRef
        ? Math.max(0, keptMessages.indexOf(nextPinnedMsgRef))
        : Math.max(0, keptMessages.length - 1)
    }
  }
  const digestText = willCompact ? buildCompactedHistoryDigest(droppedMessages, digestBudgetBytes) : null
  const compacted: ModelFabricIrMessage[] = []
  if (digestText) {
    mergeIntoRoleList(compacted, 'user', [{ kind: 'text', text: digestText }])
  }
  let resolvedPinnedIdx = 0
  for (const msg of keptMessages) {
    mergeIntoRoleList(compacted, msg.role, msg.parts)
    if (nextPinnedMsgRef && msg === nextPinnedMsgRef) {
      resolvedPinnedIdx = Math.max(0, compacted.length - 1)
    }
  }
  return {
    messages: compacted,
    compactedMessages: Math.max(0, droppedCount),
    trimmedToolResults,
    pinnedCurrentTurnIndex: resolvedPinnedIdx
  }
}
