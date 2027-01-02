// What the check-up report says about each part it could not check: what it is, and why. Names only.
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type {
  PelagoRestartCheckReport,
  PelagoRestartCheckSkippedDb,
  PelagoRestartCheckUncheckedItem,
  PelagoRestartCheckUncheckedPart,
  PelagoRestartCheckUncheckedReason
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import {
  formatRestartCheckDbAreaHost,
  formatRestartCheckUncheckedLabelsHost
} from './pelago-restart-check-host-copy'
import { fillReadinessCopy } from './pelago-restart-check-host-readiness-format'
import { sanitizeRestartCheckText } from './pelago-restart-check-sanitize'

type ReasonKey =
  | PelagoRestartCheckUncheckedReason
  | PelagoRestartCheckUncheckedItem['reason']
  | PelagoRestartCheckSkippedDb['reason']

type UncheckedWords = {
  line: string
  lineWithFile: string
  reasons: Readonly<Record<ReasonKey, string>>
  items: Readonly<Record<PelagoRestartCheckUncheckedItem['kind'], string>>
}

export const RESTART_CHECK_UNCHECKED_WORDS: Readonly<Record<PelagoDigestLocale, UncheckedWords>> = {
  en: {
    line: '{{what}}: {{why}}',
    lineWithFile: '{{what}}: {{why}} ({{file}})',
    reasons: {
      disabled: 'switched off',
      read_failed: 'could not be read',
      unreadable: 'could not be read',
      timeout: 'the check timed out',
      truncated: 'only the newest entries were checked',
      unverified: 'could not be confirmed',
      unreachable: 'the connection failed',
      busy: 'the file was in use'
    },
    items: {
      tool: 'Tool "{{name}}"',
      web_service: 'Web service "{{name}}"',
      server: 'Server "{{name}}"',
      employee_tool: 'Tool "{{name}}" of employee "{{employee}}"',
      employee_tools: 'Tools of employee "{{employee}}"',
      shared_list: 'List of shared web services and servers',
      connected_list: 'List of connected tools',
      last_states: 'Last check results of the company tools',
      google: 'Google accounts'
    }
  },
  zh: {
    line: '{{what}}：{{why}}',
    lineWithFile: '{{what}}：{{why}}（{{file}}）',
    reasons: {
      disabled: '未启用',
      read_failed: '读取失败',
      unreadable: '读取失败',
      timeout: '检查超时',
      truncated: '数量过多，只检查了最新的部分',
      unverified: '无法确认',
      unreachable: '连接失败',
      busy: '文件正被占用'
    },
    items: {
      tool: '外部工具「{{name}}」',
      web_service: '共用接口「{{name}}」',
      server: '共用服务器「{{name}}」',
      employee_tool: '员工「{{employee}}」的工具「{{name}}」',
      employee_tools: '员工「{{employee}}」的工具',
      shared_list: '共用接口和服务器的清单',
      connected_list: '连接的工具的清单',
      last_states: '公司工具的上次检查结果',
      google: 'Google 账号'
    }
  },
  'zh-Hant': {
    line: '{{what}}：{{why}}',
    lineWithFile: '{{what}}：{{why}}（{{file}}）',
    reasons: {
      disabled: '未啟用',
      read_failed: '讀取失敗',
      unreadable: '讀取失敗',
      timeout: '檢查逾時',
      truncated: '數量過多，只檢查了最新的部分',
      unverified: '無法確認',
      unreachable: '連線失敗',
      busy: '檔案正被佔用'
    },
    items: {
      tool: '外部工具「{{name}}」',
      web_service: '共用介面「{{name}}」',
      server: '共用伺服器「{{name}}」',
      employee_tool: '員工「{{employee}}」的工具「{{name}}」',
      employee_tools: '員工「{{employee}}」的工具',
      shared_list: '共用介面和伺服器的清單',
      connected_list: '連接的工具的清單',
      last_states: '公司工具的上次檢查結果',
      google: 'Google 帳號'
    }
  }
}

const fileLabel = (name: string): string =>
  sanitizeRestartCheckText(name.replace(/\.(?:sqlite3?|db)$/i, ''), 48)

function databaseLines(report: PelagoRestartCheckReport, locale: PelagoDigestLocale): string[] {
  const words = RESTART_CHECK_UNCHECKED_WORDS[locale]
  return report.skippedDatabases.map((db) =>
    fillReadinessCopy(words.lineWithFile, {
      what: formatRestartCheckDbAreaHost(db.dbArea, locale),
      why: words.reasons[db.reason],
      file: fileLabel(db.name)
    })
  )
}

function partLines(part: PelagoRestartCheckUncheckedPart, locale: PelagoDigestLocale): string[] {
  const words = RESTART_CHECK_UNCHECKED_WORDS[locale]
  const line = (what: string, why: ReasonKey): string =>
    fillReadinessCopy(words.line, { what, why: words.reasons[why] })
  if (part.items && part.items.length > 0) {
    return part.items.map((item) =>
      line(
        fillReadinessCopy(words.items[item.kind], {
          name: sanitizeRestartCheckText(item.name, 48),
          employee: sanitizeRestartCheckText(item.employeeName, 48)
        }),
        item.reason
      )
    )
  }
  return formatRestartCheckUncheckedLabelsHost([part], [], locale).map((label) => line(label, part.reason))
}

/** One line for each part, tool or data file that was not checked. */
export function restartCheckUncheckedLines(
  report: PelagoRestartCheckReport,
  locale: PelagoDigestLocale
): string[] {
  const lines = report.uncheckedParts.flatMap((part) =>
    part.source === 'databases' && report.skippedDatabases.length > 0
      ? databaseLines(report, locale)
      : partLines(part, locale)
  )
  return [...new Set(lines)]
}
