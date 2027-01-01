// Batch accept for reported delegations issued by the caller, executing single-accept checks and events one by one.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationBatchAcceptResult,
  PelagoDelegationBatchSkipReason,
  PelagoDelegationBatchSkippedItem,
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationReportCorrection } from '../../../shared/ztc-bots/pelago-delegation-correction'
import type { MatterStopResult, OpenPartsChoice } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { DelegationReportCorrectedError } from './pelago-delegation-accept-seen'
import { actOnPelagoDelegation } from './pelago-delegation-actions'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { DelegationOpenPartsError } from './pelago-matter-open-parts'

function skipReasonForStatus(
  status: PelagoDelegationStatus
): { reasonCode: PelagoDelegationBatchSkipReason; reason: string } {
  switch (status) {
    case 'accepted':
      return { reasonCode: 'already_accepted', reason: 'already accepted' }
    case 'failed':
      return { reasonCode: 'failed', reason: 'failed' }
    case 'canceled':
      return { reasonCode: 'canceled', reason: 'canceled' }
    case 'escalated':
      return { reasonCode: 'escalated', reason: 'escalated (needs individual review)' }
    case 'stalled':
      return { reasonCode: 'stalled', reason: 'stalled (needs individual review)' }
    case 'assigned':
    case 'in_progress':
    case 'rejected':
    default:
      return { reasonCode: 'in_progress', reason: 'still in progress' }
  }
}

export async function acceptPelagoDelegationBatch(
  deps: PelagoSupervisorDeps,
  now: () => number,
  withDelegationLock: <T>(delegationId: string, fn: () => Promise<T>) => Promise<T>,
  input: {
    callerBot: Bot | null
    batchId: string
    feedback?: string
    note?: string
    openParts?: OpenPartsChoice
    onStopped?: (result: MatterStopResult) => void
  }
): Promise<PelagoDelegationBatchAcceptResult> {
  const batchId = input.batchId.trim()
  if (!batchId) {
    throw new Error('Missing batchId.')
  }
  if (input.callerBot) {
    if (input.callerBot.paused) {
      throw new Error(`Paused bot "${input.callerBot.name}" cannot accept batch ${batchId}.`)
    }
    const { policy } = await deps.readPolicy()
    if (!effectiveBotAuthority(input.callerBot, policy).manageSubordinates) {
      throw new Error(
        `${input.callerBot.name} does not hold subordinate supervision authority to accept batch ${batchId}.`
      )
    }
  }
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const rows = (await deps.store().listDelegations({ batchId, limit: 200 })).toSorted(
    (a, b) => a.createdAt - b.createdAt
  )
  if (rows.length === 0) {
    throw new Error(`Delegation batch not found: ${batchId}`)
  }

  const accepted: PelagoDelegationRecord[] = []
  const skipped: PelagoDelegationBatchSkippedItem[] = []

  for (const row of rows) {
    // Accept delegations issued by this caller, or issued by a paused/deleted subordinate when caller is an org ancestor.
    if (input.callerBot && row.issuerBotId !== input.callerBot.id) {
      const issuer = row.issuerBotId ? bots.find((b) => b.id === row.issuerBotId) : null
      const fallbackAuthorized =
        row.issuerBotId !== null &&
        (!issuer || issuer.paused) &&
        isOrgAncestor(bots, input.callerBot.id, row.assigneeBotId, departments)
      if (!fallbackAuthorized) {
        skipped.push({
          delegationId: row.delegationId,
          status: row.status,
          reasonCode: 'not_issued_by_caller',
          reason: 'not issued by you'
        })
        continue
      }
    }
    if (row.status !== 'submitted') {
      const { reasonCode, reason } = skipReasonForStatus(row.status)
      skipped.push({ delegationId: row.delegationId, status: row.status, reasonCode, reason })
      continue
    }
    // What stood in "Batch Complete" was seen; a correction after it was not.
    const correction = delegationReportCorrection(row)
    const reportVersion =
      correction && correction.correctedAt < (row.batchNotifiedAt ?? 0) ? correction.version : undefined
    try {
      const settled = await withDelegationLock(row.delegationId, () =>
        actOnPelagoDelegation(deps, now(), {
          callerBot: input.callerBot,
          delegationId: row.delegationId,
          action: 'accept',
          feedback: input.feedback,
          note: input.note,
          allowedStatuses: ['submitted'],
          reportVersion,
          openParts: input.openParts,
          onStopped: input.onStopped,
          lock: withDelegationLock
        })
      )
      accepted.push(settled)
    } catch (err) {
      if (err instanceof DelegationOpenPartsError) {
        skipped.push({
          delegationId: row.delegationId,
          status: row.status,
          reasonCode: 'open_parts',
          reason: err.message
        })
        continue
      }
      if (err instanceof DelegationReportCorrectedError) {
        skipped.push({
          delegationId: row.delegationId,
          status: err.delegation.status,
          reasonCode: 'report_corrected',
          reason: err.message
        })
        continue
      }
      const latest = await deps.store().getDelegation(row.delegationId).catch(() => null)
      if (latest && latest.status !== 'submitted') {
        const { reasonCode, reason } = skipReasonForStatus(latest.status)
        skipped.push({
          delegationId: row.delegationId,
          status: latest.status,
          reasonCode,
          reason
        })
        continue
      }
      throw err
    }
  }

  return {
    batchId,
    acceptedCount: accepted.length,
    skippedCount: skipped.length,
    accepted,
    skipped
  }
}
