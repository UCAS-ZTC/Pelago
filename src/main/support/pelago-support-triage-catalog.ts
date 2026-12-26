// Combined 3-locale deterministic triage card catalog & locale detection helpers.
import type {
  SupportFailureCategory,
  SupportLocale,
  SupportTriageCard
} from '../../shared/support/pelago-support-contract'
import {
  INFRA_FAILURE_CATALOG,
  type FailureCatalogEntry
} from './pelago-support-triage-catalog-infra'
import { OPS_FAILURE_CATALOG } from './pelago-support-triage-catalog-ops'

export const SUPPORT_FAILURE_CATALOG: readonly FailureCatalogEntry[] = [
  ...INFRA_FAILURE_CATALOG,
  ...OPS_FAILURE_CATALOG
]

export function buildCardFromCategory(
  category: SupportFailureCategory,
  locale: SupportLocale,
  evidence: string[] = []
): SupportTriageCard {
  const entry = SUPPORT_FAILURE_CATALOG.find((item) => item.category === category)
  if (!entry) {
    return buildGeneralCard(locale, evidence)
  }
  const localized = entry[locale]
  return {
    id: `triage_${category}`,
    category,
    severity: entry.severity,
    title: localized.title,
    rootCause: localized.rootCause,
    evidence,
    steps: [...localized.steps],
    ...(localized.settingsHint ? { settingsHint: localized.settingsHint } : {}),
    ...(localized.readonlyCommand ? { readonlyCommand: localized.readonlyCommand } : {})
  }
}

export function buildGeneralCard(
  locale: SupportLocale,
  evidence: string[] = []
): SupportTriageCard {
  if (locale === 'zh') {
    return {
      id: 'triage_general',
      category: 'general',
      severity: 'info',
      title: '离线 0-Token 通用排查引导',
      rootCause:
        '当前未匹配到单一特定故障模式，可按系统分层快速缩小范围，或导出脱敏诊断包进行核查。',
      evidence,
      steps: [
        '描述具体现象（如报错文字、超时、断连或卡住）以及最近修改过的配置。',
        '切换到「系统健康」标签页，查看模型路由中心、IM 桥接、存储、SSH/WSL 与受控浏览器的实时只读状态。',
        '如需向团队或社区提交问题，可在「审查与导出诊断包」中勾选字段并导出经双向 DLP 脱敏后的诊断包。'
      ],
      readonlyCommand: 'pelago status'
    }
  }
  if (locale === 'zh-Hant') {
    return {
      id: 'triage_general',
      category: 'general',
      severity: 'info',
      title: '離線 0-Token 通用排查引導',
      rootCause:
        '目前未匹配到單一特定故障模式，可依系統分層快速縮小範圍，或匯出脫敏診斷包進行核查。',
      evidence,
      steps: [
        '描述具體現象（例如錯誤文字、逾時、斷線或卡住）與近期變更過的設定。',
        '切換至「系統健康」分頁，檢視模型路由中心、IM 橋接、儲存、SSH／WSL 與受控瀏覽器的即時唯讀狀態。',
        '如需向團隊或社群回報問題，可在「審查與匯出診斷包」勾選欄位並匯出經雙向 DLP 脫敏的診斷包。'
      ],
      readonlyCommand: 'pelago status'
    }
  }
  return {
    id: 'triage_general',
    category: 'general',
    severity: 'info',
    title: 'Offline 0-Token Guided Troubleshooting',
    rootCause:
      'No single failure signature matched yet. Narrow down the subsystem layer or export a DLP-scrubbed diagnostic bundle.',
    evidence,
    steps: [
      'Describe the symptom (exact error message, timeout, disconnect, or stall) and any recent changes.',
      'Check the System Health tab for read-only status across Model Routing Center, IM Bridge, Storage, SSH/WSL, and Controlled Browser.',
      'Use Review & Export Bundle to inspect every field, uncheck anything private, and export a sanitized diagnostic report.'
    ],
    readonlyCommand: 'pelago status'
  }
}

export function detectLocaleFromText(text: string, fallback: SupportLocale = 'en'): SupportLocale {
  const cjkMatches = text.match(/[\u4e00-\u9fff]/g)
  if (!cjkMatches || cjkMatches.length < 2) {
    return fallback
  }
  if (
    /[\u91d1\u9470\u6191\u8b49\u9023\u7dda\u98db\u66f8\u700f\u89bd\u5668\u78c1\u789f\u903e\u6642\u8a2d\u5b9a\u9032\u968e]/.test(
      text
    )
  ) {
    return 'zh-Hant'
  }
  return fallback === 'zh-Hant' ? 'zh-Hant' : 'zh'
}
