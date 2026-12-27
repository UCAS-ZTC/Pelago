// Timeout and atomic turn-group split/merge helpers for L2 anchored iterative compaction.
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import { isAnchoredCheckpointPart } from './pelago-direct-anchored-compaction-format'
import {
  buildCompactedHistoryDigest,
  DEFAULT_COMPACTION_DIGEST_MAX_BYTES
} from './pelago-direct-compaction-digest'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'

export {
  ANCHORED_CHECKPOINT_PREFIX,
  ANCHORED_COMPACTION_SYSTEM_PROMPT,
  ANCHORED_COMPACTION_UPDATE_SYSTEM_PROMPT,
  buildAnchoredCheckpointMessageText,
  buildEmptyThreeTierResult,
  formatMessagesForEconomySummary,
  isAnchoredCheckpointPart,
  type EconomyCompactionRunner,
  type L0FallbackCompactor,
  type ThreeTierCompactionOptions,
  type ThreeTierCompactionResult
} from './pelago-direct-anchored-compaction-format'

export async function runCompactionCallWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T | null> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | null = null
  const task = Promise.resolve()
    .then(() => fn(controller.signal))
    .catch(() => null)
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, Math.max(50, timeoutMs))
  })
  try {
    return await Promise.race([task, timeout])
  } finally {
    if (timer !== null) {
      clearTimeout(timer)
    }
  }
}

function extractArchivePathsFromBlock(checkpointText: string): string[] {
  const paths: string[] = []
  for (const block of checkpointText.matchAll(/<compaction_archives>([\s\S]*?)<\/compaction_archives>/g)) {
    for (const m of (block[1] ?? '').matchAll(/^- `([^`\n]+)`/gm)) {
      if (m[1] && !paths.includes(m[1])) {
        paths.push(m[1])
      }
    }
  }
  return paths
}

type AtomicAnchoredUnit = {
  messages: ModelFabricIrMessage[]
  startIdx: number
  endIdx: number
  tokens: number
}

function buildAtomicAnchoredUnits(messages: readonly ModelFabricIrMessage[]): AtomicAnchoredUnit[] {
  const units: AtomicAnchoredUnit[] = []
  for (let i = 0; i < messages.length; i += 1) {
    const cur = messages[i]!
    const group: ModelFabricIrMessage[] = [cur]
    if (cur.role === 'assistant' && cur.parts.some((p) => p.kind === 'tool_call')) {
      while (i + 1 < messages.length) {
        const next = messages[i + 1]!
        if (next.role === 'user' && next.parts.some((p) => p.kind === 'tool_result')) {
          group.push(next)
          i += 1
          continue
        }
        break
      }
    }
    units.push({
      messages: group,
      startIdx: i - group.length + 1,
      endIdx: i,
      tokens: group.reduce((s, m) => s + estimateIrMessageTokens(m), 0)
    })
  }
  return units
}

export function splitEvictedAndKeptForAnchored(
  messages: readonly ModelFabricIrMessage[],
  maxTokens: number,
  pinnedIndex: number,
  keepRecentUnits: number
): {
  previousCheckpoint: string | null
  priorArchivePaths: string[]
  evicted: ModelFabricIrMessage[]
  kept: ModelFabricIrMessage[]
  pinnedMsgRef: ModelFabricIrMessage | null
  evictedStrictlyPreTurn: boolean
  preTurnKept: ModelFabricIrMessage[] | null
} {
  const working: ModelFabricIrMessage[] = messages.map((m) => ({ role: m.role, parts: [...m.parts] }))
  let pinnedWorkingIdx = pinnedIndex >= 0 && pinnedIndex < working.length ? pinnedIndex : -1
  let previousCheckpoint: string | null = null
  const priorArchivePaths: string[] = []

  const first = working[0]
  if (first?.role === 'user' && first.parts.some(isAnchoredCheckpointPart)) {
    const keptParts: ModelFabricIrPart[] = []
    for (const part of first.parts) {
      if (isAnchoredCheckpointPart(part) && part.kind === 'text') {
        const nl = part.text.indexOf('\n')
        const body = (nl !== -1 ? part.text.slice(nl + 1) : part.text)
          .replace(/<compaction_archives>[\s\S]*?<\/compaction_archives>/g, '')
          .trim()
        if (body) {
          previousCheckpoint = body
        }
        for (const p of extractArchivePathsFromBlock(part.text)) {
          if (!priorArchivePaths.includes(p)) {
            priorArchivePaths.push(p)
          }
        }
      } else {
        keptParts.push(part)
      }
    }
    if (keptParts.length > 0) {
      working[0] = { role: 'user', parts: keptParts }
    } else {
      working.shift()
      pinnedWorkingIdx = pinnedWorkingIdx === 0 ? -1 : pinnedWorkingIdx > 0 ? pinnedWorkingIdx - 1 : -1
    }
  }

  const pinnedMsgRef =
    pinnedWorkingIdx >= 0 && pinnedWorkingIdx < working.length ? working[pinnedWorkingIdx]! : null
  const units = buildAtomicAnchoredUnits(working)
  if (units.length <= 1) {
    return {
      previousCheckpoint,
      priorArchivePaths,
      evicted: [],
      kept: working,
      pinnedMsgRef,
      evictedStrictlyPreTurn: false,
      preTurnKept: null
    }
  }

  const tailBudget = Math.max(256, Math.floor(maxTokens * 0.55))
  const minKeep = Math.max(1, keepRecentUnits)
  const keptUnits = new Set<number>([units.length - 1])
  let usedTokens = units.at(-1)!.tokens
  let keptCount = 1
  for (let u = units.length - 2; u >= 0; u -= 1) {
    const unit = units[u]!
    if (keptCount >= minKeep && usedTokens + unit.tokens > tailBudget) {
      break
    }
    keptUnits.add(u)
    usedTokens += unit.tokens
    keptCount += 1
  }
  const pinnedUnitIdx =
    pinnedWorkingIdx >= 0
      ? units.findIndex((u) => pinnedWorkingIdx >= u.startIdx && pinnedWorkingIdx <= u.endIdx)
      : -1
  if (pinnedUnitIdx >= 0 && !keptUnits.has(pinnedUnitIdx) && keptUnits.size + 1 < units.length) {
    keptUnits.add(pinnedUnitIdx)
  }

  const evicted: ModelFabricIrMessage[] = []
  const kept: ModelFabricIrMessage[] = []
  let evictedPinnedOrAfter = pinnedUnitIdx <= 0
  for (let u = 0; u < units.length; u += 1) {
    if (keptUnits.has(u)) {
      kept.push(...units[u]!.messages)
    } else {
      if (u >= pinnedUnitIdx) {
        evictedPinnedOrAfter = true
      }
      evicted.push(...units[u]!.messages)
    }
  }
  const keptCallIds = new Set<string>()
  for (const msg of kept) {
    for (const part of msg.parts) {
      if (part.kind === 'tool_call') {
        keptCallIds.add(part.id)
      }
    }
  }
  while (
    kept.length > 1 &&
    kept[0]!.parts.some((p) => p.kind === 'tool_result' && !keptCallIds.has(p.callId))
  ) {
    const popped = kept.shift()!
    if (pinnedMsgRef && popped === pinnedMsgRef) {
      evictedPinnedOrAfter = true
    }
    evicted.push(popped)
  }
  const pinnedKeptIdx = pinnedMsgRef ? kept.indexOf(pinnedMsgRef) : -1
  const evictedStrictlyPreTurn =
    !evictedPinnedOrAfter && evicted.length > 0 && pinnedUnitIdx > 0 && pinnedKeptIdx >= 0
  return {
    previousCheckpoint,
    priorArchivePaths,
    evicted,
    kept,
    pinnedMsgRef,
    evictedStrictlyPreTurn,
    preTurnKept: evictedStrictlyPreTurn ? kept.slice(0, pinnedKeptIdx) : null
  }
}

export function mergeCheckpointAndKeptMessages(
  checkpointText: string,
  kept: readonly ModelFabricIrMessage[],
  pinnedMsgRef: ModelFabricIrMessage | null
): { messages: ModelFabricIrMessage[]; pinnedCurrentTurnIndex: number } {
  const merged: ModelFabricIrMessage[] = [{ role: 'user', parts: [{ kind: 'text', text: checkpointText }] }]
  let nextPinned = 0
  for (const msg of kept) {
    const cleanParts = msg.parts.filter((p) => !isAnchoredCheckpointPart(p))
    if (cleanParts.length === 0) {
      continue
    }
    const prev = merged.at(-1)
    if (prev && prev.role === msg.role) {
      prev.parts.push(...cleanParts)
    } else {
      merged.push({ role: msg.role, parts: [...cleanParts] })
    }
    if (pinnedMsgRef && msg === pinnedMsgRef) {
      nextPinned = Math.max(0, merged.length - 1)
    }
  }
  return { messages: merged, pinnedCurrentTurnIndex: nextPinned }
}

export function builtinAnchoredL0Fallback(
  messages: readonly ModelFabricIrMessage[],
  opts: { maxTokens?: number; digestMaxBytes?: number; pinnedCurrentTurnIndex?: number }
) {
  const split = splitEvictedAndKeptForAnchored(
    messages,
    opts.maxTokens ?? 4_096,
    opts.pinnedCurrentTurnIndex ?? Math.max(0, messages.length - 1),
    1
  )
  const digest = buildCompactedHistoryDigest(
    split.evicted,
    opts.digestMaxBytes ?? DEFAULT_COMPACTION_DIGEST_MAX_BYTES
  )
  if (!digest || split.evicted.length === 0) {
    return {
      messages: messages.map((m) => ({ role: m.role, parts: [...m.parts] })),
      compactedMessages: 0,
      trimmedToolResults: 0,
      pinnedCurrentTurnIndex: opts.pinnedCurrentTurnIndex ?? Math.max(0, messages.length - 1)
    }
  }
  const merged = mergeCheckpointAndKeptMessages(digest, split.kept, split.pinnedMsgRef)
  return {
    messages: merged.messages,
    compactedMessages: split.evicted.length,
    trimmedToolResults: 0,
    pinnedCurrentTurnIndex: merged.pinnedCurrentTurnIndex
  }
}
