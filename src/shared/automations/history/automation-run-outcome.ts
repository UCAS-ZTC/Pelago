// Structured outcome reported by an employee for a completed scheduled/event automation run.
import { automationDayKey } from '../automation-limits'
import type { AutomationRun } from './automation-run'
import { wasRunStopped } from './automation-run-stopped'

/**
 * What the run achieved (separate from `status`, which tracks whether the run executed to completion):
 * - `achieved`: employee reports the task succeeded (UI renders as "Employee says done", not Pelago-verified).
 * - `nothing_to_do`: employee checked and found no work to do.
 * - `needs_owner`: employee hit something requiring owner action (pauses further scheduled runs today).
 * - `not_said`: run finished cleanly without the employee reporting an outcome even after follow-up.
 */
export const AUTOMATION_RUN_OUTCOMES = [
  'achieved',
  'nothing_to_do',
  'needs_owner',
  'not_said'
] as const

/** What a run is shown as in place of `needs_owner` once its owner answered. The host says so when it is asked for a
 *  run; it is never stored, and no employee can report it. */
export const ANSWERED_RUN_OUTCOME = 'answered'

export type AutomationRunOutcome =
  | (typeof AUTOMATION_RUN_OUTCOMES)[number]
  | typeof ANSWERED_RUN_OUTCOME

/** Wire vocabulary accepted by both Pelago Direct `run_result` and CLI `pelago bot run-result`. */
export const AUTOMATION_RUN_RESULT_INPUTS = ['done', 'nothing', 'needs-owner'] as const

export type AutomationRunResultInput = (typeof AUTOMATION_RUN_RESULT_INPUTS)[number]

export type AutomationRunDeliverable = {
  /** Display name (basename) of the file produced during this run. */
  readonly name: string
  /** Workspace-relative or absolute file path for opening/previewing. */
  readonly path: string
}

/** Active scheduled-task item waiting on the owner for the current calendar day. */
export type PelagoAutomationNeedsOwnerRecord = {
  automationId: string
  automationName: string
  botId: string | null
  botName: string | null
  runId: string
  sessionId: string | null
  dayKey: string
  summary: string
  needs: string
  createdAt: number
  otherTasksPausedToday: boolean
  /** True when the employee reported needs_owner during an external-trigger (non-owner) run. */
  fromExternalTrigger?: boolean
}

export function isAutomationRunOutcome(value: unknown): value is AutomationRunOutcome {
  return (
    value === 'achieved' ||
    value === 'nothing_to_do' ||
    value === 'needs_owner' ||
    value === 'not_said'
  )
}

export function mapRunResultInputToOutcome(input: AutomationRunResultInput): AutomationRunOutcome {
  switch (input) {
    case 'done':
      return 'achieved'
    case 'nothing':
      return 'nothing_to_do'
    case 'needs-owner':
      return 'needs_owner'
  }
}

export function mapOutcomeToRunResultInput(
  outcome: AutomationRunOutcome
): AutomationRunResultInput | null {
  switch (outcome) {
    case 'achieved':
      return 'done'
    case 'nothing_to_do':
      return 'nothing'
    case 'needs_owner':
      return 'needs-owner'
    case 'not_said':
    case 'answered':
      return null
  }
}

export type AutomationTodaySummary = {
  dayKey: string
  total: number
  achieved: number
  nothingToDo: number
  needsOwner: number
  notSaid: number
  failed: number
  totalCostUsd: number | null
}

/**
 * Summarizes today's automation runs for the Automations header strip and Home summary.
 * Runs stopped by someone are excluded from `failed`, matching `wasRunStopped`.
 */
export function summarizeTodayAutomationRuns(
  runs: readonly Pick<
    AutomationRun,
    'status' | 'errorCode' | 'outcome' | 'createdAt' | 'dispatchedAt' | 'startedAt' | 'usage' | 'trial'
  >[],
  options?: { now?: number; timezone?: string }
): AutomationTodaySummary {
  const now = options?.now ?? Date.now()
  const dayKey = automationDayKey(options?.timezone, now)
  let total = 0
  let achieved = 0
  let nothingToDo = 0
  let needsOwner = 0
  let notSaid = 0
  let failed = 0
  let costSum = 0
  let hasCost = false

  for (const run of runs) {
    const at = run.dispatchedAt ?? run.startedAt ?? run.createdAt
    if (automationDayKey(options?.timezone, at) !== dayKey) {
      continue
    }
    if (run.usage?.status === 'known' && typeof run.usage.estimatedCostUsd === 'number') {
      costSum += run.usage.estimatedCostUsd
      hasCost = true
    }
    if (run.trial === true) {
      continue
    }
    if (
      run.status === 'skipped_precheck' ||
      run.status === 'skipped_missed' ||
      run.status === 'skipped_unavailable' ||
      run.status === 'skipped_needs_interactive_auth'
    ) {
      continue
    }
    total += 1
    if (run.status === 'dispatch_failed' && !wasRunStopped(run)) {
      failed += 1
    } else if (run.status === 'completed') {
      switch (run.outcome) {
        case 'achieved':
          achieved += 1
          break
        case 'nothing_to_do':
          nothingToDo += 1
          break
        case 'needs_owner':
          needsOwner += 1
          break
        case 'not_said':
          notSaid += 1
          break
        default:
          break
      }
    }
  }

  return {
    dayKey,
    total,
    achieved,
    nothingToDo,
    needsOwner,
    notSaid,
    failed,
    totalCostUsd: hasCost ? Math.round(costSum * 10_000) / 10_000 : null
  }
}
