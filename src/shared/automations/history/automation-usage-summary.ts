import {
  getAutomationRunLastRunAt,
  getAutomationRunListedAt,
  type AutomationRun,
  type AutomationRunOutcome,
  type AutomationRunStatus,
  type AutomationRunUsageUnavailableReason
} from './automation-run'
import { wasRunStopped } from './automation-run-stopped'
import type { SetupTrustMismatch } from '../../worktree/create-types'

export type AutomationUsageSummary = {
  knownRuns: number
  unavailableRuns: number
  inputTokens: number
  outputTokens: number
  cacheTokens: number
  reasoningOutputTokens: number
  totalTokens: number
  estimatedCostUsd: number | null
  /** Newest retained run's status, so list filters never fetch run history. Optional: older projections omit it. */
  lastRunStatus?: AutomationRunStatus | null
  /** Somebody stopped that run; its status alone reads as a failure. */
  lastRunStopped?: true
  lastRunAt?: number | null
  /** The newest run's listed time (its scheduled slot); older projections omit it. */
  lastRunListedAt?: number | null
  /** The newest run skipped setup because its branch's setup differs from the approved one. */
  lastRunSetupSkipped?: true
  /** That skipped content, when the host recorded it. */
  lastRunSetupSkippedContent?: SetupTrustMismatch
  /** Employee-reported outcome of the newest retained run (absent on legacy runs). */
  lastRunOutcome?: AutomationRunOutcome | null
  lastRunOutcomeSummary?: string | null
  lastRunOutcomeNeeds?: string | null
  /** Cost of the newest retained run when measured, or null when unavailable. */
  lastRunCostUsd?: number | null
  lastRunCostUnavailableReason?: AutomationRunUsageUnavailableReason | null
}

/** Bounded aggregate over an authority's retained runs; never fetches history. */
export function summarizeAutomationRunUsage(
  runs: readonly AutomationRun[]
): AutomationUsageSummary {
  let knownRuns = 0
  let unavailableRuns = 0
  let inputTokens = 0
  let outputTokens = 0
  let cacheTokens = 0
  let reasoningOutputTokens = 0
  let totalTokens = 0
  let estimatedCostUsd = 0
  let hasKnownCost = false
  let latest: AutomationRun | null = null

  for (const run of runs) {
    if (!latest || run.createdAt > latest.createdAt) {
      latest = run
    }
    const usage = run.usage
    if (!usage || usage.status !== 'known') {
      unavailableRuns++
      continue
    }
    knownRuns++
    inputTokens += usage.inputTokens ?? 0
    outputTokens += usage.outputTokens ?? 0
    cacheTokens += (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
    reasoningOutputTokens += usage.reasoningOutputTokens ?? 0
    totalTokens += usage.totalTokens ?? 0
    if (usage.estimatedCostUsd !== null) {
      estimatedCostUsd += usage.estimatedCostUsd
      hasKnownCost = true
    }
  }

  return {
    knownRuns,
    unavailableRuns,
    inputTokens,
    outputTokens,
    cacheTokens,
    reasoningOutputTokens,
    totalTokens,
    estimatedCostUsd: hasKnownCost ? estimatedCostUsd : null,
    lastRunStatus: latest?.status ?? null,
    ...(latest && wasRunStopped(latest) ? { lastRunStopped: true } : {}),
    lastRunAt: latest ? getAutomationRunLastRunAt(latest) : null,
    lastRunListedAt: latest ? getAutomationRunListedAt(latest) : null,
    ...(latest?.setupSkippedReason === 'setup-changed'
      ? {
          lastRunSetupSkipped: true,
          ...(latest.setupSkippedContent
            ? { lastRunSetupSkippedContent: latest.setupSkippedContent }
            : {})
        }
      : {}),
    ...(latest?.outcome ? { lastRunOutcome: latest.outcome } : {}),
    ...(latest?.outcomeSummary ? { lastRunOutcomeSummary: latest.outcomeSummary } : {}),
    ...(latest?.outcomeNeeds ? { lastRunOutcomeNeeds: latest.outcomeNeeds } : {}),
    ...(latest?.usage?.status === 'known' && latest.usage.estimatedCostUsd !== null
      ? { lastRunCostUsd: latest.usage.estimatedCostUsd }
      : latest?.usage?.unavailableReason
        ? { lastRunCostUnavailableReason: latest.usage.unavailableReason }
        : {})
  }
}
