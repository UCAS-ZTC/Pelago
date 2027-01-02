// A report that was handed in again before anybody accepted it. The replaced report stays in `revisionHistory`; which
// version stands now, when it was corrected and what changed are read from there, so no column says it a second time.
import type { PelagoDelegationRecord, PelagoDelegationRevisionEntry } from './pelago-delegation-contract'

/** After this many on one task the employee has to talk to whoever gave it. */
export const MAX_REPORT_CORRECTIONS = 5
export const MAX_CORRECTION_NOTE_CHARS = 200
/** The RPC error of an acceptance that named an older report, or none. */
export const DELEGATION_REPORT_CORRECTED_CODE = 'delegation_report_corrected'
/** Written in lists of reports and read back by `pelago-colleague-reply-parse.ts`. */
export const DELEGATION_CORRECTED_ROW_NOTE = 'Note: Corrected report replacing the earlier one.'

type ReportedTask = Pick<PelagoDelegationRecord, 'revisionCount' | 'revisionHistory'>

export type DelegationReportCorrection = {
  /** The version that stands now. */
  version: number
  correctedAt: number
  changeNote: string | null
  /** What it took the place of was the host's note at the end of a turn, not a report of the employee. */
  replacedHostNote: boolean
}

/** What was a report of this task once; not what came in too late. */
function reportsBefore(task: Pick<ReportedTask, 'revisionHistory'>): PelagoDelegationRevisionEntry[] {
  return (task.revisionHistory ?? []).filter((entry) => entry.isTooLate !== true)
}

/** Every report that was corrected or sent back is kept, so their number names the one that stands now. */
export function delegationReportVersion(task: Pick<ReportedTask, 'revisionHistory'>): number {
  return reportsBefore(task).length + 1
}

/** The reports of this round that another one took the place of, oldest first, also those that were only reworded. */
function replacedInRound(task: ReportedTask): PelagoDelegationRevisionEntry[] {
  return reportsBefore(task).filter(
    (entry) => entry.correctedAt !== undefined && entry.revision === task.revisionCount
  )
}

/** Null when the report that stands now is the first of its round. Whoever accepts it has to have seen this one. */
export function delegationReportReplacement(
  task: ReportedTask
): { version: number; replacedAt: number } | null {
  const replaced = replacedInRound(task).at(-1)
  return replaced ? { version: delegationReportVersion(task), replacedAt: replaced.correctedAt! } : null
}

/** What the mark "corrected" says; null when the report of this round was never corrected, or only reworded. */
export function delegationReportCorrection(task: ReportedTask): DelegationReportCorrection | null {
  const replaced = replacedInRound(task).findLast((entry) => entry.isReworded !== true)
  return replaced
    ? {
        version: delegationReportVersion(task),
        correctedAt: replaced.correctedAt!,
        changeNote: replaced.changeNote?.trim() || null,
        replacedHostNote: replaced.autoCaptured === true
      }
    : null
}

/** The reports that were corrected, oldest first; not those that were sent back or only reworded. */
export function correctedReports(
  task: Pick<ReportedTask, 'revisionHistory'>
): PelagoDelegationRevisionEntry[] {
  return reportsBefore(task).filter((entry) => entry.correctedAt !== undefined && entry.isReworded !== true)
}

/** What was handed in after the task had been sent back. */
export function lateReports(
  task: Pick<ReportedTask, 'revisionHistory'>
): PelagoDelegationRevisionEntry[] {
  return (task.revisionHistory ?? []).filter((entry) => entry.isTooLate === true)
}

export function countRewordings(task: ReportedTask): number {
  return replacedInRound(task).filter((entry) => entry.isReworded === true).length
}

/** Replacing the host's note is the first report, and following a change no correction. */
export function countReportCorrections(task: Pick<ReportedTask, 'revisionHistory'>): number {
  return correctedReports(task).filter((entry) => entry.autoCaptured !== true && entry.answersChange !== true).length
}

/** When the employee first handed in this round: a correction is no news of its own. */
export function firstHandedInAt(
  task: ReportedTask & Pick<PelagoDelegationRecord, 'settledAt' | 'updatedAt'>
): number {
  const first = replacedInRound(task).find((entry) => entry.autoCaptured !== true)
  return first?.settledAt ?? task.settledAt ?? task.updatedAt
}

/** "14:32", with the day in front when it is not today. */
export function reportCorrectionTime(at: number, now = Date.now()): string {
  const time = new Date(at)
  const two = (value: number): string => String(value).padStart(2, '0')
  const clock = `${two(time.getHours())}:${two(time.getMinutes())}`
  return time.toDateString() === new Date(now).toDateString()
    ? clock
    : `${two(time.getMonth() + 1)}-${two(time.getDate())} ${clock}`
}
