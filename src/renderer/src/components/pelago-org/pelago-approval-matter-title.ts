// What an approval is about in one line, as its dialog says it: "Delete or change: draft.txt", never the command.
import type { Translate } from '@/i18n/use-translate'
import {
  readPelagoApprovalBoundary,
  readPelagoApprovalBoundaryDetail,
  readPelagoApprovalBoundaryTarget
} from '../../../../shared/ztc-bots/pelago-approval-boundary'
import { formatBoundaryCrossing } from '../../../../shared/ztc-bots/pelago-approval-boundary-copy'
import { parsePelagoApprovalPayload } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import { formatGovernanceRecordDisplay } from './pelago-governance-format'

/** A request that cannot say what it is about keeps the words it came in. */
const SAYS_NOTHING: ReadonlySet<string> = new Set(['workspace_work', 'unclear'])

export function approvalMatterTitle(
  record: Parameters<typeof formatGovernanceRecordDisplay>[0],
  t: Translate
): string {
  const payload = parsePelagoApprovalPayload(record.payloadJson)
  const detail = readPelagoApprovalBoundaryDetail(payload)
  const target = readPelagoApprovalBoundaryTarget(payload) ?? detail?.target ?? null
  return detail && target && !SAYS_NOTHING.has(detail.actionKind)
    ? formatBoundaryCrossing(detail, readPelagoApprovalBoundary(payload), target, t)
    : formatGovernanceRecordDisplay(record, t).title
}
