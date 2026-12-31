// Trilingual plain-language report formatter for Chief of Staff `company_checkup` / `pelago bot checkup`.
// Reads the exact same PelagoRestartCheckReport used by Home Inbox and truthfully lists every unchecked part.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoRestartCheckReport } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import {
  formatRestartCheckFindingHost,
  formatRestartCheckUncheckedLabelsHost
} from './pelago-restart-check-host-copy'
import { sanitizeRestartCheckText } from './pelago-restart-check-sanitize'

/** Formats the shared restart & readiness check-up report for Chief of Staff (never exposes secrets/URLs/paths). */
export function formatRestartCheckupToolReport(
  report: PelagoRestartCheckReport,
  locale: PelagoDigestLocale = 'en'
): string {
  const isZh = locale === 'zh'
  const isHant = locale === 'zh-Hant'
  const checkedAt =
    report.checkedAt > 0
      ? new Date(report.checkedAt).toISOString()
      : isZh
        ? '尚未检查'
        : isHant
          ? '尚未檢查'
          : 'not checked yet'

  const header = isZh
    ? `开工前体检（检查时间：${checkedAt}）`
    : isHant
      ? `開工前體檢（檢查時間：${checkedAt}）`
      : `Company Pre-Work Check-up (checked: ${checkedAt})`

  const active = report.findings
  const dismissedCount = report.counts.dismissed
  const uncheckedLabels = formatRestartCheckUncheckedLabelsHost(
    report.uncheckedParts,
    report.skippedDatabases,
    locale
  )

  const lines: string[] = [header]
  if (active.length === 0 && uncheckedLabels.length === 0) {
    lines.push(
      isZh
        ? '全部正常，目前没有发现需要处理的问题。'
        : isHant
          ? '全部正常，目前沒有發現需要處理的問題。'
          : 'All clear. No active issues found.'
    )
  } else {
    lines.push(
      isZh
        ? `发现 ${active.length} 处问题，${uncheckedLabels.length} 项没查成。`
        : isHant
          ? `發現 ${active.length} 處問題，${uncheckedLabels.length} 項沒查成。`
          : `Found ${active.length} issue(s) and ${uncheckedLabels.length} unchecked area(s).`
    )
  }

  if (active.length > 0) {
    lines.push(isZh ? '\n需要处理：' : isHant ? '\n需要處理：' : '\nNeeds attention:')
    for (const finding of active) {
      const copy = formatRestartCheckFindingHost(
        finding,
        (raw, max) => sanitizeRestartCheckText(raw, max ?? 60),
        locale
      )
      lines.push(
        isZh || isHant
          ? `- ${copy.subject}：${copy.problem}（${copy.whereToFix}）`
          : `- ${copy.subject}: ${copy.problem} (${copy.whereToFix})`
      )
    }
  }

  if (dismissedCount > 0) {
    lines.push(
      isZh
        ? `\n另有 ${dismissedCount} 条已点“知道了”的提醒暂未显示。`
        : isHant
          ? `\n另有 ${dismissedCount} 條已點「知道了」的提醒暫未顯示。`
          : `\n(${dismissedCount} previously acknowledged item(s) hidden.)`
    )
  }

  if (uncheckedLabels.length > 0) {
    lines.push(isZh ? '\n没查成的项目：' : isHant ? '\n沒查成的項目：' : '\nUnchecked:')
    for (const label of uncheckedLabels) {
      lines.push(`- ${sanitizeRestartCheckText(label, 80)}`)
    }
  }

  return lines.join('\n')
}
