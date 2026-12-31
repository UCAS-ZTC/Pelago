// The report the chief employee gets from `company_checkup` / `pelago bot checkup`: the same findings as the
// owner's inbox, and every part that could not be checked.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoRestartCheckReport } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import {
  formatRestartCheckFindingHost,
  formatRestartCheckUncheckedLabelsHost
} from './pelago-restart-check-host-copy'
import { fillReadinessCopy } from './pelago-restart-check-host-readiness-format'
import { RESTART_CHECK_READINESS_COPY } from './pelago-restart-check-host-readiness-tables'
import { sanitizeRestartCheckText } from './pelago-restart-check-sanitize'

/** Never holds a key, an address or a path. */
export function formatRestartCheckupToolReport(
  report: PelagoRestartCheckReport,
  locale: PelagoDigestLocale = 'en'
): string {
  const copy = RESTART_CHECK_READINESS_COPY[locale].report
  const active = report.findings
  const unchecked = formatRestartCheckUncheckedLabelsHost(
    report.uncheckedParts,
    report.skippedDatabases,
    locale
  )
  const when = report.checkedAt > 0 ? new Date(report.checkedAt).toISOString() : copy.neverChecked
  const lines = [
    fillReadinessCopy(copy.title, { when }),
    active.length === 0 && unchecked.length === 0
      ? copy.clear
      : fillReadinessCopy(copy.summary, { issues: active.length, unchecked: unchecked.length })
  ]
  if (unchecked.length > 0) {
    lines.push('', copy.unchecked)
    for (const label of unchecked) {
      lines.push(`- ${sanitizeRestartCheckText(label, 80)}`)
    }
  }
  if (active.length > 0) {
    lines.push('', copy.issues)
    for (const finding of active) {
      const { subject, problem, whereToFix } = formatRestartCheckFindingHost(
        finding,
        (raw, max) => sanitizeRestartCheckText(raw, max ?? 60),
        locale
      )
      lines.push(fillReadinessCopy(copy.line, { subject, problem, fix: whereToFix }))
    }
  }
  if (report.counts.dismissed > 0) {
    lines.push('', fillReadinessCopy(copy.dismissed, { count: report.counts.dismissed }))
  }
  return lines.join('\n')
}
