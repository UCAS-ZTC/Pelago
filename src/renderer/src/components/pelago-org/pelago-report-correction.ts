// What the owner is told when an employee corrected a report: its mark, and the yes that met a newer report.
import type { Translate } from '@/i18n/use-translate'
import { hasRuntimeRpcErrorCode, RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import {
  DELEGATION_REPORT_CORRECTED_CODE,
  delegationReportCorrection,
  delegationReportVersion,
  reportCorrectionTime
} from '../../../../shared/ztc-bots/pelago-delegation-correction'
import type { ZtcCardAction } from '../../../../shared/ztc-cards/ztc-card-types'

/** A list may put the new report under the pointer just before the click. It shows it up to three seconds after it came. */
const UNDER_THE_CLICK_MS = 6_000

const told = new BoundedMap<string, true>({ maxEntries: 200 })

export type ShownCorrection = { version: number; replacedAt: number }

export function correctedLabel(item: PelagoDelegationRecord, t: Translate): string | null {
  const correction = delegationReportCorrection(item)
  return correction
    ? t('pelago.org.delegation.corrected', 'Corrected · {{time}}', {
        time: reportCorrectionTime(correction.correctedAt)
      })
    : null
}

export function reportCorrectedWords(t: Translate): string {
  return t(
    'pelago.org.delegation.correctedMeanwhile',
    'This report was just corrected. Here is the new one: look at it, then accept it.'
  )
}

/** True once per version: it came so shortly ago that the click was most likely meant for the one before. */
export function cameUnderTheClick(
  delegationId: string,
  { version, replacedAt }: ShownCorrection,
  now = Date.now()
): boolean {
  const key = `${delegationId}:${version}`
  if (told.has(key) || Math.abs(now - replacedAt) > UNDER_THE_CLICK_MS) {
    return false
  }
  told.set(key, true)
  return true
}

/** The report that stands now, when the host refused a yes to an older one. */
export function correctedReportOf(error: unknown): PelagoDelegationRecord | null {
  if (
    !(error instanceof RuntimeRpcCallError) ||
    !hasRuntimeRpcErrorCode(error, DELEGATION_REPORT_CORRECTED_CODE)
  ) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the host sends the task with this code.
  const delegation = (error.response.error.data as { delegation?: PelagoDelegationRecord } | undefined)
    ?.delegation
  if (!delegation?.delegationId) {
    return null
  }
  told.set(`${delegation.delegationId}:${delegationReportVersion(delegation)}`, true)
  return delegation
}

/** Which corrected report a Home card shows; its accept button carries it. */
export function shownCorrectionOf(action: ZtcCardAction): ShownCorrection | null {
  const { reportVersion, correctedAt } = action.payload ?? {}
  return typeof reportVersion === 'number' && typeof correctedAt === 'number'
    ? { version: reportVersion, replacedAt: correctedAt }
    : null
}
