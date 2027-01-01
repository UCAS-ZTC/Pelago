// What an agent reads about a corrected report: that it replaces the earlier one, what changed, and how to accept it.
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  DELEGATION_CORRECTED_ROW_NOTE,
  delegationReportCorrection,
  delegationReportReplacement,
  delegationReportVersion
} from '../../../shared/ztc-bots/pelago-delegation-correction'

export function acceptWithVersionWords(
  delegation: PelagoDelegationRecord,
  usesNativeTools: boolean
): string {
  const version = delegationReportVersion(delegation)
  const how = usesNativeTools ? `report_version: ${version}` : `--report-version ${version}`
  return `To accept this report, accept ${delegation.delegationId} with \`${how}\`.`
}

/** Empty while the report that stands is the first of its round. */
export function acceptVersionWords(
  delegation: PelagoDelegationRecord,
  usesNativeTools: boolean
): string {
  return delegationReportReplacement(delegation) && delegation.status !== 'accepted'
    ? acceptWithVersionWords(delegation, usesNativeTools)
    : ''
}

/** Under the heading of the message that brings a corrected report. */
export function correctedReportNoteLine(delegation: PelagoDelegationRecord): string {
  const correction = delegationReportCorrection(delegation)
  if (!correction || correction.replacedHostNote) {
    return 'Note: This is a corrected formal report replacing the earlier auto-captured summary.'
  }
  const change = correction.changeNote ? ` What changed: ${inlineUntrusted(correction.changeNote)}` : ''
  return `Note: This corrected report replaces the earlier one.${change} If you already used the earlier one, correct what you built on it.`
}

/** The same inside a list of several reports. */
export function correctedRowLines(
  delegation: PelagoDelegationRecord,
  usesNativeTools: boolean
): string[] {
  if (!delegationReportReplacement(delegation)) {
    return []
  }
  const correction = delegationReportCorrection(delegation)
  const change = correction?.changeNote ? ` What changed: ${inlineUntrusted(correction.changeNote)}` : ''
  return [
    ...(!correction || correction.replacedHostNote ? [] : [`  ${DELEGATION_CORRECTED_ROW_NOTE}${change}`]),
    `  ${acceptVersionWords(delegation, usesNativeTools)}`
  ]
}
