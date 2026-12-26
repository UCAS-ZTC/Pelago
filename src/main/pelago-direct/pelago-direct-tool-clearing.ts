// L1 persistent monotonic tool-output clearing watermark (cache-stable >=8K token gate + scrubbed 0o600 archive).
import type {
  ModelFabricIrMessage,
  ModelFabricIrToolResultPart
} from '../model-fabric/model-fabric-ir-types'
import { estimateTextTokens } from './pelago-direct-context-budget'
import {
  archiveClearedToolOutputsToDisk,
  clearSessionToolClearingWatermark,
  createEmptyToolClearingWatermark,
  loadSessionToolClearingWatermark,
  resetToolClearingWatermarksForTests,
  resolveSessionCompactionDir,
  sanitizeCompactionSessionId,
  saveSessionToolClearingWatermark,
  type SessionToolClearingWatermark
} from './pelago-direct-tool-clearing-store'

export {
  archiveClearedToolOutputsToDisk,
  clearSessionToolClearingWatermark,
  createEmptyToolClearingWatermark,
  loadSessionToolClearingWatermark,
  resetToolClearingWatermarksForTests,
  resolveSessionCompactionDir,
  sanitizeCompactionSessionId,
  saveSessionToolClearingWatermark,
  type SessionToolClearingWatermark
}

export const TOOL_CLEARING_MIN_CHARS = 600
export const TOOL_CLEARING_KEEP_LAST_RESULTS = 3
export const TOOL_CLEARING_MIN_SAVED_TOKENS = 8_000
export const TOOL_CLEARING_MAX_PROTECT_TOKENS = 40_000
const POINTER_OVERHEAD_TOKENS = 48

export type ToolOutputEntry = {
  toolIndex: number
  callId: string
  name: string
  tokens: number
  clearableChars: number | null
}

export type ToolClearingPlan = {
  boundaryIndex: number
  throughCallId: string
  clearedCallIds: Set<string>
  savedTokens: number
}

export type ClearToolOutputsWithWatermarkOptions = {
  sessionId: string
  targetTokenLimit?: number
  vaultSecrets?: readonly string[]
  storageRoot?: string
  persist?: boolean
  archiveToDisk?: boolean
  priorWatermark?: SessionToolClearingWatermark | null
  now?: number
}

export type ClearToolOutputsWithWatermarkResult = {
  messages: ModelFabricIrMessage[]
  watermark: SessionToolClearingWatermark
  advanced: boolean
  appliedExisting: boolean
  savedTokens: number
  clearedCount: number
  archivePath: string | null
}

export function toolOutputProtectTokens(targetTokenLimit: number | undefined): number {
  if (!targetTokenLimit || !Number.isFinite(targetTokenLimit) || targetTokenLimit <= 0) {
    return Number.POSITIVE_INFINITY
  }
  return Math.max(1, Math.min(TOOL_CLEARING_MAX_PROTECT_TOKENS, Math.floor(targetTokenLimit * 0.25)))
}

export function formatClearedToolPointer(
  chars: number,
  callId: string,
  archivePath?: string | null
): string {
  const hint = archivePath
    ? ` Full scrubbed output archived at ${archivePath} (search for ${callId}).`
    : ' Run the tool again if you need the full output.'
  return `[Tool output cleared to save context: ${chars} chars, callId=${callId}.${hint}]`
}

function isClearableToolResult(part: ModelFabricIrToolResultPart): number | null {
  if (part.images && part.images.length > 0) {
    return null
  }
  if (part.text.startsWith('[Tool output cleared to save context:')) {
    return null
  }
  return part.text.length >= TOOL_CLEARING_MIN_CHARS ? part.text.length : null
}

export function collectToolOutputEntries(
  messages: readonly ModelFabricIrMessage[]
): ToolOutputEntry[] {
  const entries: ToolOutputEntry[] = []
  let toolIndex = 0
  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.kind !== 'tool_result') {
        continue
      }
      entries.push({
        toolIndex,
        callId: part.callId,
        name: part.name ?? 'tool',
        tokens: estimateTextTokens(part.text) + 12,
        clearableChars: isClearableToolResult(part)
      })
      toolIndex += 1
    }
  }
  return entries
}

function resolveExistingBoundary(
  entries: readonly ToolOutputEntry[],
  prior: SessionToolClearingWatermark | null | undefined
): { boundary: number; unmatched: boolean } {
  if (!prior || prior.toolOutputsClearedThrough < 0) {
    return { boundary: -1, unmatched: false }
  }
  const maxSafeBoundary = entries.length - 1 - TOOL_CLEARING_KEEP_LAST_RESULTS
  if (prior.toolOutputsClearedThroughCallId) {
    const idx = entries.findIndex((e) => e.callId === prior.toolOutputsClearedThroughCallId)
    if (idx === -1) {
      return { boundary: -1, unmatched: true }
    }
    return {
      boundary: maxSafeBoundary < 0 ? -1 : Math.min(idx, maxSafeBoundary),
      unmatched: false
    }
  }
  return { boundary: -1, unmatched: true }
}

/** Plans a monotonic watermark advance; returns null when reclaimable savings are below 8,000 tokens. */
export function planToolOutputClearing(
  entries: readonly ToolOutputEntry[],
  protectTokens: number,
  priorBoundaryIndex = -1
): ToolClearingPlan | null {
  let kept = 0
  let keptTokens = 0
  let boundary = -1
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!
    if (kept < TOOL_CLEARING_KEEP_LAST_RESULTS || keptTokens + entry.tokens <= protectTokens) {
      kept += 1
      keptTokens += entry.tokens
      continue
    }
    boundary = i
    break
  }
  if (boundary < 0 || boundary <= priorBoundaryIndex) {
    return null
  }
  let throughCallId: string | null = null
  const clearedCallIds = new Set<string>()
  let savedTokens = 0
  for (let i = boundary; i > priorBoundaryIndex; i -= 1) {
    const entry = entries[i]!
    if (entry.clearableChars === null) {
      continue
    }
    throughCallId ??= entry.callId
    clearedCallIds.add(entry.callId)
    savedTokens += Math.max(0, entry.tokens - POINTER_OVERHEAD_TOKENS)
  }
  if (!throughCallId || savedTokens < TOOL_CLEARING_MIN_SAVED_TOKENS) {
    return null
  }
  return { boundaryIndex: boundary, throughCallId, clearedCallIds, savedTokens }
}

export function applyToolOutputWatermark(
  messages: readonly ModelFabricIrMessage[],
  boundaryIndex: number,
  archiveByCallId: Readonly<Record<string, string>> = {}
): { messages: ModelFabricIrMessage[]; clearedCount: number } {
  const totalToolResults = messages.reduce(
    (sum, m) => sum + m.parts.filter((p) => p.kind === 'tool_result').length,
    0
  )
  const safeBoundary = Math.min(boundaryIndex, totalToolResults - 1 - TOOL_CLEARING_KEEP_LAST_RESULTS)
  if (safeBoundary < 0) {
    return { messages: messages.map((m) => ({ role: m.role, parts: [...m.parts] })), clearedCount: 0 }
  }
  let toolIndex = 0
  let clearedCount = 0
  const out = messages.map((msg) => ({
    role: msg.role,
    parts: msg.parts.map((part) => {
      if (part.kind !== 'tool_result') { return part }
      const curIdx = toolIndex++
      const chars = curIdx <= safeBoundary ? isClearableToolResult(part) : null
      if (chars === null) { return part }
      clearedCount += 1
      return { ...part, text: formatClearedToolPointer(chars, part.callId, archiveByCallId[part.callId]) }
    })
  }))
  return { messages: out, clearedCount }
}

/** Applies persistent L1 monotonic tool-output clearing watermark with scrubbed 0o600 archiving. */
export async function clearIrToolOutputsWithWatermark(
  messages: readonly ModelFabricIrMessage[],
  options: ClearToolOutputsWithWatermarkOptions
): Promise<ClearToolOutputsWithWatermarkResult> {
  const now = options.now ?? Date.now()
  const persist = options.persist !== false
  const prior =
    options.priorWatermark ??
    (persist
      ? await loadSessionToolClearingWatermark(options.sessionId, options.storageRoot)
      : createEmptyToolClearingWatermark(options.sessionId, now))
  const entries = collectToolOutputEntries(messages)
  const { boundary: existingBoundary, unmatched } = resolveExistingBoundary(entries, prior)
  const plan = planToolOutputClearing(
    entries,
    toolOutputProtectTokens(options.targetTokenLimit),
    existingBoundary
  )

  if (!plan) {
    const activeWatermark: SessionToolClearingWatermark = unmatched
      ? {
          ...createEmptyToolClearingWatermark(options.sessionId, now),
          archiveByCallId: { ...prior.archiveByCallId }
        }
      : prior
    if (unmatched && persist) {
      await saveSessionToolClearingWatermark(activeWatermark, options.storageRoot, {
        reset: true
      }).catch(() => undefined)
    }
    const applied = applyToolOutputWatermark(messages, existingBoundary, activeWatermark.archiveByCallId)
    return {
      messages: applied.messages,
      watermark: activeWatermark,
      advanced: false,
      appliedExisting: existingBoundary >= 0 && applied.clearedCount > 0,
      savedTokens: 0,
      clearedCount: applied.clearedCount,
      archivePath: null
    }
  }

  const toArchive: { callId: string; name: string; text: string; isError: boolean }[] = []
  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.kind === 'tool_result' && plan.clearedCallIds.has(part.callId)) {
        toArchive.push({
          callId: part.callId,
          name: part.name ?? 'tool',
          text: part.text,
          isError: part.isError
        })
      }
    }
  }
  const archivePath =
    options.archiveToDisk !== false
      ? await archiveClearedToolOutputsToDisk({
          sessionId: options.sessionId,
          outputs: toArchive,
          vaultSecrets: options.vaultSecrets,
          storageRoot: options.storageRoot,
          now
        }).catch(() => null)
      : null

  const nextArchiveMap: Record<string, string> = { ...prior.archiveByCallId }
  if (archivePath) {
    for (const callId of plan.clearedCallIds) {
      nextArchiveMap[callId] = archivePath
    }
  }
  const nextWatermark: SessionToolClearingWatermark = {
    version: 1,
    sessionId: options.sessionId,
    toolOutputsClearedThrough: unmatched
      ? plan.boundaryIndex
      : Math.max(prior.toolOutputsClearedThrough, plan.boundaryIndex),
    toolOutputsClearedThroughCallId: plan.throughCallId,
    archiveByCallId: nextArchiveMap,
    updatedAt: now
  }
  if (persist) {
    await saveSessionToolClearingWatermark(
      nextWatermark,
      options.storageRoot,
      unmatched ? { reset: true } : undefined
    ).catch(() => undefined)
  }
  const applied = applyToolOutputWatermark(messages, plan.boundaryIndex, nextArchiveMap)
  return {
    messages: applied.messages,
    watermark: nextWatermark,
    advanced: true,
    appliedExisting: existingBoundary >= 0,
    savedTokens: plan.savedTokens,
    clearedCount: applied.clearedCount,
    archivePath
  }
}
