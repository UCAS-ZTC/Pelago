// Turn rows persist context facts across restart; writes target open/newest turns and replace their namesake, so newest facts win.

import {
  contextTokensFromUsage,
  type AgentSessionContextUsage,
  type AgentSessionContextUsageCategory,
  type AgentSessionContextUsed,
  type AgentSessionContextWindow
} from './agent-session-context-usage'
import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import type { AgentSessionOptionsResult } from '../options/protocol/agent-session-options-result'
import { readAgentJournalTurn } from '../lifecycle/records/agent-session-turn-record'
import {
  isAgentSessionContextClear,
  latestAgentSessionContextClearSequence
} from './agent-session-context-clear'

export type StructuredAgentContextUsage = {
  /** Null, with the window, when the provider states only a percentage. */
  usedTokens: number | null
  windowTokens: number | null
  /** Rounded and unclamped, so an over-limit session reads above 100. */
  percentage: number
  /** True when the count comes from the last response rather than a report. */
  estimated: boolean
  /** The provider's breakdown; empty for an estimate. */
  categories: readonly AgentSessionContextUsageCategory[]
}

type ContextFactSource = Pick<AgentJournalRenderItem, 'sequence' | 'body'> &
  Partial<Pick<AgentJournalRenderItem, 'itemId' | 'turnScope'>>

/** Resolve each newest fact independently in any iteration order; missing parts stay absent. */
export function latestStructuredAgentContextFacts(
  items: Iterable<ContextFactSource>,
  minimumSequence = 0
): AgentSessionContextUsage {
  let used: { sequence: number; itemId?: string; fact: AgentSessionContextUsed } | null = null
  let window: { sequence: number; fact: AgentSessionContextWindow } | null = null
  let compactionSequence = 0
  let compactionTurnItemId: string | null = null
  for (const item of items) {
    if (isAgentSessionContextClear(item.body) && item.sequence > minimumSequence) {
      minimumSequence = item.sequence
      if (used && used.sequence <= minimumSequence) {
        used = null
      }
      if (window && window.sequence <= minimumSequence) {
        window = null
      }
    }
    if (
      item.body.kind === 'status' &&
      item.body.presentation === 'compaction' &&
      item.sequence > compactionSequence
    ) {
      compactionSequence = item.sequence
      compactionTurnItemId =
        item.turnScope?.kind === 'turn' ? item.turnScope.turnItemId : null
      if (
        used &&
        used.sequence <= compactionSequence &&
        (!compactionTurnItemId || used.itemId !== compactionTurnItemId)
      ) {
        used = null
      }
    }
    if (item.sequence <= minimumSequence) {
      continue
    }
    const facts = readAgentJournalTurn(item.body)?.contextUsage
    const sameCompactionTurn =
      Boolean(compactionTurnItemId) && item.itemId === compactionTurnItemId
    if (
      facts?.used &&
      (item.sequence > compactionSequence || sameCompactionTurn) &&
      (used === null || item.sequence >= used.sequence)
    ) {
      used = { sequence: item.sequence, itemId: item.itemId, fact: facts.used }
    }
    if (facts?.window && (window === null || item.sequence >= window.sequence)) {
      window = { sequence: item.sequence, fact: facts.window }
    }
  }
  return { ...(used ? { used: used.fact } : {}), ...(window ? { window: window.fact } : {}) }
}

/** Loaded rows reach the live head and outrank wholeJournal; use the host answer only for missing parts from older rows. */
export function selectStructuredAgentContextUsage(
  items: readonly AgentJournalRenderItem[],
  wholeJournal?: AgentSessionContextUsage,
  minimumSequence = 0,
  live?: AgentSessionContextUsage | null
): StructuredAgentContextUsage | null {
  const clearedSequence = latestAgentSessionContextClearSequence(items)
  const effectiveMin = Math.max(minimumSequence, clearedSequence)
  const loaded = latestStructuredAgentContextFacts(items, effectiveMin)
  const hasPostMinCompaction = items.some(
    (item) =>
      item.sequence > effectiveMin &&
      item.body.kind === 'status' &&
      item.body.presentation === 'compaction'
  )
  const fallback =
    clearedSequence > minimumSequence
      ? undefined
      : hasPostMinCompaction && !loaded.used && wholeJournal
        ? wholeJournal.window
          ? { window: wholeJournal.window }
          : undefined
        : wholeJournal
  const persisted = { ...fallback, ...loaded }
  return summarizeStructuredAgentContextFacts(mergeLiveContextUsage(persisted, live))
}

/** Fill missing loaded-window facts from the host's whole-journal answer; a floor from another epoch is ignored. */
export function selectStructuredAgentSessionContextUsage(
  journalItems: readonly AgentJournalRenderItem[],
  support: AgentSessionOptionsResult['contextUsage'],
  journalEpoch?: string | null,
  live?: AgentSessionContextUsage | null
): StructuredAgentContextUsage | null {
  return selectStructuredAgentContextUsage(
    journalItems,
    support?.current,
    support?.contextFloor && (!journalEpoch || support.contextFloor.epoch === journalEpoch)
      ? support.contextFloor.sequence
      : 0,
    live
  )
}

function mergeLiveContextUsage(
  persisted: AgentSessionContextUsage,
  live: AgentSessionContextUsage | null | undefined
): AgentSessionContextUsage {
  if (!live) {
    return persisted
  }
  const used =
    live.used && (!persisted.used || live.used.capturedAt >= persisted.used.capturedAt)
      ? live.used
      : persisted.used
  const window =
    live.window && (!persisted.window || live.window.capturedAt >= persisted.window.capturedAt)
      ? live.window
      : persisted.window
  return {
    ...(used ? { used } : {}),
    ...(window ? { window } : {})
  }
}

function summarizeStructuredAgentContextFacts({
  used: fact,
  window
}: AgentSessionContextUsage): StructuredAgentContextUsage | null {
  if (fact?.kind === 'report') {
    return {
      usedTokens: fact.usedTokens,
      windowTokens: fact.windowTokens,
      percentage: fact.percentage,
      estimated: false,
      categories: fact.categories
    }
  }
  if (fact?.kind === 'percentage') {
    return {
      usedTokens: null,
      windowTokens: null,
      percentage: Math.round(fact.percentage),
      estimated: false,
      categories: []
    }
  }
  // `unknown`, or a kind a newer host writes that this client cannot measure.
  if (fact?.kind !== 'estimate') {
    return null
  }
  // The writer holds estimates back across a model change, so the newest window is this model's.
  if (!window) {
    return null
  }
  const usedTokens = contextTokensFromUsage(fact.usage)
  return {
    usedTokens,
    windowTokens: window.tokens,
    percentage: Math.round((usedTokens / window.tokens) * 100),
    estimated: true,
    categories: []
  }
}
