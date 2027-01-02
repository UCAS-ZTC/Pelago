// The report the chief employee gets from `company_checkup` / `pelago bot checkup`: the same findings as the
// owner's inbox, and every part that could not be checked, with the reason.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoRestartCheckReport } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import { formatRestartCheckFindingHost } from './pelago-restart-check-host-copy'
import { fillReadinessCopy } from './pelago-restart-check-host-readiness-format'
import { RESTART_CHECK_READINESS_COPY } from './pelago-restart-check-host-readiness-tables'
import { sanitizeRestartCheckText } from './pelago-restart-check-sanitize'
import { restartCheckUncheckedLines } from './pelago-restart-check-unchecked-words'

/** "2026-12-31 14:05 (UTC+08:00)": the clock of this computer, and which one that is. */
function localTime(at: number, timeZone?: string): string {
  const parts = new Map(
    new Intl.DateTimeFormat('en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
      ...(timeZone ? { timeZone } : {})
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value])
  )
  const zone = (parts.get('timeZoneName') ?? 'GMT').replace('GMT', 'UTC')
  return `${parts.get('year')}-${parts.get('month')}-${parts.get('day')} ${parts.get('hour')}:${parts.get('minute')} (${zone})`
}

/** Never holds a key, an address or a path. */
export function formatRestartCheckupToolReport(
  report: PelagoRestartCheckReport,
  locale: PelagoDigestLocale = 'en',
  /** Of this computer when left out. */
  timeZone?: string
): string {
  const copy = RESTART_CHECK_READINESS_COPY[locale].report
  const active = report.findings
  const unchecked = restartCheckUncheckedLines(report, locale)
  const when = report.checkedAt > 0 ? localTime(report.checkedAt, timeZone) : copy.neverChecked
  const lines = [
    fillReadinessCopy(copy.title, { when }),
    active.length === 0 && unchecked.length === 0
      ? copy.clear
      : fillReadinessCopy(copy.summary, { issues: active.length, unchecked: unchecked.length })
  ]
  if (unchecked.length > 0) {
    lines.push('', copy.unchecked)
    lines.push(...unchecked.map((line) => `- ${line}`))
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
