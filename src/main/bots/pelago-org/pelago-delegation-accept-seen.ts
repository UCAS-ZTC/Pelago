// Whoever accepts a report accepts the one they saw. A report that was corrected meanwhile is shown instead, and the
// next yes, which names that version, accepts it.
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  DELEGATION_REPORT_CORRECTED_CODE,
  delegationReportCorrection,
  delegationReportReplacement,
  delegationReportVersion
} from '../../../shared/ztc-bots/pelago-delegation-correction'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { formatDelegationDeliverableRefLines } from './pelago-delegation-batch-complete-prompt'
import { acceptWithVersionWords } from './pelago-delegation-correction-prompts'

const MAX_SHOWN_REPORT_CHARS = 2_400

export class DelegationReportCorrectedError extends Error {
  readonly code = DELEGATION_REPORT_CORRECTED_CODE
  /** The window shows this report in place of the one that was clicked. */
  readonly data: { code: string; delegation: PelagoDelegationRecord }

  constructor(
    readonly delegation: PelagoDelegationRecord,
    usesNativeTools: boolean
  ) {
    const correction = delegationReportCorrection(delegation)
    const files = formatDelegationDeliverableRefLines(delegation, '', undefined, false)
    super(
      [
        `Not accepted: ${delegation.delegationId} has a newer report than the one you saw. This is it:`,
        ...(correction?.changeNote ? [`What changed: ${inlineUntrusted(correction.changeNote)}`] : []),
        fenceQuotedText((delegation.summary ?? '(no summary)').slice(0, MAX_SHOWN_REPORT_CHARS)),
        ...files,
        `Look at it first. ${acceptWithVersionWords(delegation, usesNativeTools)}`
      ].join('\n')
    )
    this.name = 'DelegationReportCorrectedError'
    this.data = { code: DELEGATION_REPORT_CORRECTED_CODE, delegation }
  }
}

/** A caller that names no version saw the first report of this round. */
export function assertSawReport(
  record: PelagoDelegationRecord,
  seenVersion: number | undefined,
  caller: Pick<Bot, 'agent'> | null,
  callerSessionId?: string
): void {
  const isSeen =
    seenVersion === undefined
      ? delegationReportReplacement(record) === null
      : seenVersion === delegationReportVersion(record)
  if (!isSeen) {
    throw new DelegationReportCorrectedError(record, callsPelagoTools(caller?.agent, callerSessionId))
  }
}
