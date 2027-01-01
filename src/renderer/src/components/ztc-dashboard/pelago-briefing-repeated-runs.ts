// A schedule that ran well several times in a row is one line: its newest run, and how many went well.
import type { BriefingRecentResultRow } from './pelago-briefing-recent-results-helpers'

const scheduleOf = (row: BriefingRecentResultRow): string | null =>
  row.unifiedRun?.openTarget.kind === 'automation_run' ? row.unifiedRun.openTarget.automationId : null

/** `rows` in the order they are shown, a schedule's newest run before its older ones. */
export function joinRepeatedRuns(rows: readonly BriefingRecentResultRow[]): BriefingRecentResultRow[] {
  /** The line each schedule's fine runs go into; null from its first run that was not fine. */
  const lines = new Map<string, BriefingRecentResultRow | null>()
  const shown: BriefingRecentResultRow[] = []
  for (const row of rows) {
    const schedule = scheduleOf(row)
    const line = schedule === null ? null : lines.get(schedule)
    if (schedule === null || row.outcome !== 'done' || line === null) {
      if (schedule !== null) {
        lines.set(schedule, null)
      }
      shown.push(row)
    } else if (line) {
      line.fineRuns = (line.fineRuns ?? 1) + 1
    } else {
      const first = { ...row }
      lines.set(schedule, first)
      shown.push(first)
    }
  }
  return shown
}
