// A schedule's run that needed the owner keeps that outcome for good; whether the owner has answered is noted in the
// day's guard of the schedule, which Home reads too.
import type { Automation } from '../../../shared/automations/automation-definition'
import { automationDayKey } from '../../../shared/automations/automation-limits'
import {
  getAutomationRunLastRunAt,
  type ReadonlyAutomationRun
} from '../../../shared/automations/history/automation-run'
import { ANSWERED_RUN_OUTCOME } from '../../../shared/automations/history/automation-run-outcome'
import type { AutomationListItem } from '../../../shared/automations/ownership/automation-list-scope'
import type { AutomationNeedOfRun } from '../../bots/pelago-org/pelago-automation-guard-queries'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

export function createAnsweredRuns(
  needs: readonly AutomationNeedOfRun[]
): (run: ReadonlyAutomationRun, automation: Automation | undefined) => boolean {
  const byRun = new Map(needs.flatMap((need) => (need.runId ? [[need.runId, need] as const] : [])))
  const byDay = new Map(needs.map((need) => [`${need.automationId}:${need.dayKey}`, need]))
  return (run, automation) => {
    const own = byRun.get(run.id)
    if (own) {
      return own.settled
    }
    // One question a day is kept for each schedule: a later run that day asked again in place of this one.
    const day = automationDayKey(automation?.timezone, getAutomationRunLastRunAt(run) || run.createdAt)
    return byDay.has(`${run.automationId}:${day}`)
  }
}

type ShownRuns = <Run extends ReadonlyAutomationRun>(
  run: Run,
  automation: Automation | undefined
) => Run

/** Runs as every page and list shows them: one whose owner answered is no longer one that waits for the owner. */
export async function readShownRuns(
  runtime: Partial<Pick<OrcaRuntimeService, 'pelagoOrg'>>
): Promise<ShownRuns> {
  const needs =
    (await runtime.pelagoOrg?.automationGuards?.listNeedsOfRuns?.().catch(() => [])) ?? []
  const isAnswered = createAnsweredRuns(needs)
  return (run, automation) =>
    run.outcome === 'needs_owner' && isAnswered(run, automation)
      ? { ...run, outcome: ANSWERED_RUN_OUTCOME }
      : run
}

/** The last run each automation is listed with, the same way. `runs` are as `readShownRuns` gave them. */
export function withShownLastRuns<Item extends AutomationListItem>(
  items: readonly Item[],
  runs: readonly ReadonlyAutomationRun[]
): Item[] {
  const last = new Map<string, ReadonlyAutomationRun>()
  for (const run of runs) {
    const known = last.get(run.automationId)
    if (!known || run.createdAt > known.createdAt) {
      last.set(run.automationId, run)
    }
  }
  return items.map((item) =>
    item.usageSummary?.lastRunOutcome === 'needs_owner' &&
    last.get(item.automationId)?.outcome === ANSWERED_RUN_OUTCOME
      ? { ...item, usageSummary: { ...item.usageSummary, lastRunOutcome: ANSWERED_RUN_OUTCOME } }
      : item
  )
}
