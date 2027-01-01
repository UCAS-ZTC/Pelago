// Read-only listing and pagination queries over persisted automation runs.
import type {
  AutomationRun,
  ReadonlyAutomationRun
} from '../../../shared/automations/history/automation-run'
import {
  compareAutomationRunsNewestFirst,
  paginateAutomationRuns
} from '../../../shared/automations/history/automation-run-cursor'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import { normalizeAutomationPrecheckResult } from './automation-context-migration'

function normalizedNewestFirst(runs: readonly AutomationRun[]): readonly ReadonlyAutomationRun[] {
  return runs
    .map((run) => ({
      ...run,
      precheckResult: normalizeAutomationPrecheckResult(run.precheckResult)
    }))
    .sort(compareAutomationRunsNewestFirst)
}

export function listAutomationRuns(state: PersistedState, automationId?: string) {
  const runs = state.automationRuns ?? []
  return normalizedNewestFirst(
    automationId ? runs.filter((run) => run.automationId === automationId) : runs
  )
}

/** Each named automation's runs, newest first, from one pass over the run history. */
export function listAutomationRunsByAutomation(
  state: PersistedState,
  automationIds: readonly string[]
) {
  const wanted = new Set(automationIds)
  if (wanted.size === 0) {
    return new Map<string, readonly ReadonlyAutomationRun[]>()
  }
  const grouped = Map.groupBy(
    (state.automationRuns ?? []).filter((run) => wanted.has(run.automationId)),
    (run) => run.automationId
  )
  return new Map([...grouped].map(([id, runs]) => [id, normalizedNewestFirst(runs)]))
}

export function listAutomationRunsPage(
  state: PersistedState,
  automationId: string | undefined,
  limit = 100,
  cursor?: string
) {
  return paginateAutomationRuns(listAutomationRuns(state, automationId), limit, cursor)
}
