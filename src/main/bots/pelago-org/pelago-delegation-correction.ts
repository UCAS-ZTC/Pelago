// An employee hands in again before its report was accepted: the new report takes the place of the old one, which stays
// in the task's history. What already used the old one is told once; nothing is started a second time.
import type { Bot } from '../../../shared/bot-types'
import { CLAIMS_ASKED_KEY } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  countReportCorrections,
  MAX_CORRECTION_NOTE_CHARS,
  MAX_REPORT_CORRECTIONS
} from '../../../shared/ztc-bots/pelago-delegation-correction'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { parseDelegationDeliverables, parseDelegationResultObject } from './pelago-delegation-deliverables'
import { closeAndWithdrawDelegationQuestions } from './pelago-delegation-question-lifecycle'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { maybePersistFullDelegationReport } from './pelago-delegation-turn-helpers'
import {
  notifySuperiorOnDelegationSettlement,
  REPORTABLE_DELEGATION_STATUSES
} from './pelago-delegation-wake'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'
import { normalizeDeliverablePathKey } from './pelago-deliverable-file-facts'

type ReportingCaller = Pick<Bot, 'id'> | null

function whoGaveIt(bots: readonly Bot[], record: PelagoDelegationRecord): string {
  const issuer = bots.find((bot) => bot.id === record.issuerBotId)
  return issuer ? `${issuer.name}, who gave you this task,` : 'the owner'
}

/** Throws with what the employee can do instead, when this task takes no report any more. */
export function assertTakesReport(
  bots: readonly Bot[],
  record: PelagoDelegationRecord,
  caller: ReportingCaller
): void {
  const closed = `Delegation ${record.delegationId} is already in status "${record.status}" and cannot accept a new report.`
  if (record.status === 'accepted' || record.status === 'canceled') {
    throw new Error(
      `${closed} Nothing was saved. Tell ${whoGaveIt(bots, record)} in plain words what is wrong in your report and which files are right, or ask for a follow-up task.`
    )
  }
  if (record.status !== 'submitted') {
    if (!REPORTABLE_DELEGATION_STATUSES.includes(record.status)) {
      throw new Error(closed)
    }
    return
  }
  // The host's own note at the end of a turn gives way to the report of whoever may report.
  if (record.autoCaptured) {
    return
  }
  if (!caller) {
    throw new Error(`${closed} Only the employee who handed it in can correct it.`)
  }
  if (countReportCorrections(record) >= MAX_REPORT_CORRECTIONS) {
    throw new Error(
      `This report was already corrected ${MAX_REPORT_CORRECTIONS} times, so nothing was saved. Tell ${whoGaveIt(bots, record)} what is still wrong and let them decide.`
    )
  }
}

/** What an employee says in a report: its words, files with their content, own checks; not when it was measured. */
function reportContent(
  delegationId: string,
  summary: string | null,
  resultJson: string | null
): string {
  const { artifactIds, deliverablePaths, codeDeliveries } = parseDelegationDeliverables(resultJson)
  const ledger = parseDeliverableChecksLedger(resultJson)
  const {
    artifactIds: _ids,
    deliverablePaths: _paths,
    files: _files,
    fullReportPath: _full,
    codeDelivery: _code,
    codeDeliveries: _codes,
    deliverableChecks: _checks,
    verification: _verification,
    // Whether it was asked about is no word of the employee; a hint that is gone is a change.
    [CLAIMS_ASKED_KEY]: _asked,
    ...own
  } = parseDelegationResultObject(resultJson)
  const facts = (ledger?.fileFacts ?? []).map(
    (fact) => `${normalizeDeliverablePathKey(fact.path)} ${fact.sha256 ?? 'unread'}`
  )
  return JSON.stringify([
    (summary ?? '').replace(/\s+/g, ' ').trim(),
    deliverablePaths.map(normalizeDeliverablePathKey).toSorted(),
    facts.toSorted(),
    (ledger?.reportChecks ?? [])
      .filter((entry) => entry.delegationId === delegationId)
      .flatMap((entry) => entry.checks),
    artifactIds.toSorted(),
    codeDeliveries.map((code) => [
      code.worktreeId, code.branch, code.headCommit ?? null, code.changedFileCount, code.addedLines, code.removedLines
    ]),
    Object.entries(own).toSorted(([a], [b]) => a.localeCompare(b))
  ])
}

function receiptWords(before: PelagoDelegationRecord, after: PelagoDelegationRecord): string {
  const filesOf = (task: PelagoDelegationRecord): number =>
    parseDelegationDeliverables(task.resultJson).deliverablePaths.length
  const lost = filesOf(after) === 0 ? filesOf(before) : 0
  const left = MAX_REPORT_CORRECTIONS - countReportCorrections(after)
  return [
    `Corrected: this report took the place of the earlier one, which stays in the task's history. You can correct it ${left} more time(s) until it is accepted.`,
    ...(lost > 0
      ? [`It names no files, the earlier one named ${lost}. If they still belong to it, report again with all files.`]
      : [])
  ].join(' ')
}

/** `record` is the handed-in task as read under its lock; the store checks once more that it still waits. */
export async function handInReportAgain(args: {
  deps: PelagoSupervisorDeps
  record: PelagoDelegationRecord
  callerBot: ReportingCaller
  summary: string
  resultPayload: Record<string, unknown> | undefined
  changeNote: string | undefined
  vaultSecrets: readonly string[]
  now: number
}): Promise<PelagoDelegationRecord> {
  const { deps, record, summary, vaultSecrets, now } = args
  const store = deps.store()
  const replacesHostNote = record.autoCaptured
  const payloadJson = args.resultPayload ? JSON.stringify(args.resultPayload) : null
  if (
    !replacesHostNote &&
    reportContent(record.delegationId, summary, payloadJson) ===
      reportContent(record.delegationId, record.summary, record.resultJson)
  ) {
    return {
      ...record,
      reportReceipt: {
        outcome: 'unchanged',
        message: 'Nothing was changed: this is the same report as the one you already handed in.'
      }
    }
  }
  const fullReportPath =
    args.resultPayload?.fullReportPath ??
    (await maybePersistFullDelegationReport(deps, record, summary, vaultSecrets))
  const resultPayload = fullReportPath ? { ...args.resultPayload, fullReportPath } : args.resultPayload
  const changeNote = scrubDirectToolText(args.changeNote ?? '', vaultSecrets).replace(/\s+/g, ' ').trim()
  const { outcome, delegation: updated } = await store.replaceSubmittedReport(
    {
      delegationId: record.delegationId,
      summary,
      resultJson: resultPayload ? JSON.stringify(resultPayload) : null,
      changeNote: changeNote.slice(0, MAX_CORRECTION_NOTE_CHARS) || null
    },
    now
  )
  if (!updated) {
    throw new Error('No active delegation found for this report.')
  }
  if (outcome !== 'replaced') {
    assertTakesReport(deps.listBots(), updated, args.callerBot)
    throw new Error(`Delegation ${record.delegationId} changed while you reported. Nothing was saved; report again.`)
  }
  if (updated.parentDelegationId) {
    await store.touchDelegationActivity(updated.parentDelegationId, now)
  }
  if (replacesHostNote) {
    await closeAndWithdrawDelegationQuestions(deps, updated.delegationId, 'closed', 'delegation_settled', now)
  }
  deps.notifyChanged()
  await deps.syncDelegationBriefingCard?.(updated).catch(() => undefined)
  if (replacesHostNote) {
    // The first real report. A correction sends no such event: rules and phone messages would start from it again.
    await deps.emitEvent({
      type: 'delegation.reported',
      source: `bot:${updated.assigneeBotId}`,
      subject: updated.delegationId,
      actorBotId: updated.assigneeBotId,
      payload: {
        delegationId: updated.delegationId,
        batchId: updated.batchId,
        issuerBotId: updated.issuerBotId,
        autoCaptured: false
      },
      result: { ...resultPayload, status: 'submitted', summary }
    })
  }
  await notifySuperiorOnDelegationSettlement(deps, updated, now, {
    previousStatus: 'submitted',
    replacesEarlierReport: true,
    wasBatchNotifiedBefore: record.batchNotifiedAt !== null
  })
  return replacesHostNote
    ? updated
    : { ...updated, reportReceipt: { outcome: 'corrected', message: receiptWords(record, updated) } }
}
