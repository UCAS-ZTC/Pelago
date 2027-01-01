// A schedule's run that needed the owner keeps that outcome for good; whether the owner has answered is noted in the
// day's guard of the schedule, which Home reads too.
import type { Automation } from '../../../shared/automations/automation-definition'
import { automationDayKey } from '../../../shared/automations/automation-limits'
import {
  getAutomationRunLastRunAt,
  type ReadonlyAutomationRun
} from '../../../shared/automations/history/automation-run'
import type { AutomationNeedOfRun } from '../../bots/pelago-org/pelago-automation-guard-queries'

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
