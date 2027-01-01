// What a run used, as the Model Routing Center counted it, whichever engine asked.
import type { Automation } from '../../../shared/automations/automation-definition'
import type {
  AutomationRun,
  AutomationRunUsage
} from '../../../shared/automations/history/automation-run'
import { ANSWERED_TOGETHER_NOTICE } from '../../../shared/automations/history/automation-run-answered-together'
import { getHostModelLedgerRemote } from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import { descendantSessionsOf } from '../../bots/pelago-model-routing/pelago-model-subrun-slots'
import { GATEWAY_USAGE_WAIT_MS } from '../../bots/pelago-model-routing/pelago-model-usage-recorder'
import { readAutomationRunOwnTurn, type AutomationRunTurnSlice } from './run-own-turn'

type DisjointTurnWindow = {
  turnId: string
  sinceMs: number
  untilMs: number
}

function buildDisjointTurnWindows(
  slices: readonly AutomationRunTurnSlice[],
  fallbackStartMs: number,
  collectedAt: number
): DisjointTurnWindow[] {
  const uniqueByTurnId = new Map<string, AutomationRunTurnSlice>()
  for (const slice of slices) {
    if (!uniqueByTurnId.has(slice.turnId)) {
      uniqueByTurnId.set(slice.turnId, slice)
    }
  }
  const ordered = [...uniqueByTurnId.values()].sort(
    (a, b) => (a.startedAt ?? fallbackStartMs) - (b.startedAt ?? fallbackStartMs)
  )
  const windows: DisjointTurnWindow[] = []
  let prevUntilMs: number | null = null
  for (let i = 0; i < ordered.length; i += 1) {
    const slice = ordered[i]!
    const rawSince = slice.startedAt ?? fallbackStartMs
    const rawUntil =
      slice.completedAt === null ? collectedAt : slice.completedAt + GATEWAY_USAGE_WAIT_MS
    const nextStart = ordered[i + 1]?.startedAt ?? null
    // Clamp adjacent windows to strictly disjoint intervals so gateway calls landing within
    // GATEWAY_USAGE_WAIT_MS of the next turn's start are never double-counted.
    const clampedUntil =
      nextStart !== null ? Math.min(rawUntil, nextStart - 1) : rawUntil
    const clampedSince = prevUntilMs !== null ? Math.max(rawSince, prevUntilMs + 1) : rawSince
    windows.push({
      turnId: slice.turnId,
      sinceMs: clampedSince,
      untilMs: clampedUntil
    })
    prevUntilMs = Math.max(prevUntilMs ?? Number.NEGATIVE_INFINITY, clampedUntil)
  }
  return windows
}

export function createUnavailableAutomationUsage(
  collectedAt: number,
  provider: AutomationRunUsage['provider'],
  unavailableReason: AutomationRunUsage['unavailableReason'],
  unavailableMessage: string | null
): AutomationRunUsage {
  return {
    status: 'unavailable',
    provider,
    model: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningOutputTokens: null,
    totalTokens: null,
    estimatedCostUsd: null,
    estimatedCostSource: null,
    providerSessionId: null,
    attribution: null,
    collectedAt,
    unavailableReason,
    unavailableMessage
  }
}

export function getAutomationUsageProvider(
  automation: Automation | undefined
): AutomationRunUsage['provider'] {
  if (
    automation?.agentId === 'codex' ||
    automation?.agentId === 'claude' ||
    automation?.agentId === 'pelago-direct' ||
    automation?.agentId === 'antigravity'
  ) {
    return automation.agentId
  }
  return null
}

/** The Model Routing Center records every call it makes for a chat. An engine on its own login makes its calls
 *  elsewhere: how full its window is says nothing about what the run used, so that is never given as a count. */
export async function collectRoutedRunUsage(
  automation: Automation,
  run: AutomationRun,
  collectedAt: number
): Promise<AutomationRunUsage | null> {
  if (run.sessionKind !== 'chat' || !run.chatSessionId) {
    return null
  }
  const provider = getAutomationUsageProvider(automation)
  // The chat may answer others before, between and after this run, so only its own turn counts.
  let turn: Awaited<ReturnType<typeof readAutomationRunOwnTurn>> = null
  try {
    turn = (await readAutomationRunOwnTurn(run, Boolean(automation.bot))) ?? null
  } catch {
    turn = null
  }
  if (!turn) {
    return null
  }
  if (turn.kind === 'shared') {
    return createUnavailableAutomationUsage(
      collectedAt,
      provider,
      'ambiguous_session',
      ANSWERED_TOGETHER_NOTICE
    )
  }
  const fallbackStartMs = run.startedAt ?? run.createdAt
  const turnSlices: AutomationRunTurnSlice[] = [
    { turnId: turn.turnId, startedAt: turn.startedAt, completedAt: turn.completedAt },
    ...(turn.additionalTurns ?? [])
  ]
  const windows = buildDisjointTurnWindows(turnSlices, fallbackStartMs, collectedAt)
  const ledger = getHostModelLedgerRemote()

  let countedCalls = 0
  let inputTokens = 0
  let outputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let rawCostUsd = 0
  let model: string | null = null
  let bestModelCalls = -1

  for (const win of windows) {
    const used = await ledger
      .readSessionUsage(run.chatSessionId, win.sinceMs, win.untilMs, win.turnId)
      .catch(() => null)
    const childSessions =
      win.sinceMs <= win.untilMs
        ? descendantSessionsOf(run.chatSessionId, {
            sinceMs: win.sinceMs - 1_000,
            untilMs: win.untilMs
          }).filter((id) => id !== run.chatSessionId)
        : []
    const childUsed =
      childSessions.length > 0 && typeof ledger.readSessionsUsage === 'function'
        ? await ledger.readSessionsUsage(childSessions, win.sinceMs, win.untilMs).catch(() => null)
        : null

    for (const part of [used, childUsed]) {
      if (!part) {
        continue
      }
      countedCalls += part.countedCalls ?? 0
      inputTokens += part.inputTokens ?? 0
      outputTokens += part.outputTokens ?? 0
      cacheReadTokens += part.cacheReadTokens ?? 0
      cacheWriteTokens += part.cacheWriteTokens ?? 0
      rawCostUsd += part.costUsd ?? 0
      const partCalls = part.calls ?? part.countedCalls ?? 0
      if (part.model && partCalls > bestModelCalls) {
        bestModelCalls = partCalls
        model = part.model
      }
    }
  }

  if (!countedCalls) {
    return null
  }
  const costUsd = Math.round(rawCostUsd * 10_000) / 10_000
  return {
    status: 'known',
    provider: provider ?? 'pelago-direct',
    model,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningOutputTokens: null,
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    estimatedCostUsd: costUsd,
    estimatedCostSource: 'api_equivalent',
    providerSessionId: run.chatSessionId,
    attribution: 'provider_session_time_window',
    collectedAt,
    unavailableReason: null,
    unavailableMessage: null
  }
}
