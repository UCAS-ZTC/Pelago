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
import { readAutomationRunOwnTurn } from './run-own-turn'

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
  const turn = await readAutomationRunOwnTurn(run, Boolean(automation.bot)).catch(() => null)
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
  const sinceMs = turn.startedAt ?? run.startedAt ?? run.createdAt
  const untilMs = turn.completedAt === null ? collectedAt : turn.completedAt + GATEWAY_USAGE_WAIT_MS
  const ledger = getHostModelLedgerRemote()
  const used = await ledger.readSessionUsage(run.chatSessionId, sinceMs, untilMs, turn.turnId).catch(() => null)
  const childSessions = descendantSessionsOf(run.chatSessionId, {
    sinceMs: sinceMs - 1_000,
    untilMs
  }).filter((id) => id !== run.chatSessionId)
  const childUsed =
    childSessions.length > 0 && typeof ledger.readSessionsUsage === 'function'
      ? await ledger.readSessionsUsage(childSessions, sinceMs, untilMs).catch(() => null)
      : null
  const countedCalls = (used?.countedCalls ?? 0) + (childUsed?.countedCalls ?? 0)
  if (!countedCalls) {
    return null
  }
  const inputTokens = (used?.inputTokens ?? 0) + (childUsed?.inputTokens ?? 0)
  const outputTokens = (used?.outputTokens ?? 0) + (childUsed?.outputTokens ?? 0)
  const cacheReadTokens = (used?.cacheReadTokens ?? 0) + (childUsed?.cacheReadTokens ?? 0)
  const cacheWriteTokens = (used?.cacheWriteTokens ?? 0) + (childUsed?.cacheWriteTokens ?? 0)
  const costUsd = Math.round(((used?.costUsd ?? 0) + (childUsed?.costUsd ?? 0)) * 10_000) / 10_000
  const model = used?.model ?? childUsed?.model ?? null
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
