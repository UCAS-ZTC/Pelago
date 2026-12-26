// Offline 0-Token Deterministic Triage Engine (100% Electron-free, 0 tools, 0 network calls).
import type {
  SupportFailureCategory,
  SupportHealthSnapshot,
  SupportLocale,
  SupportTriageCard
} from '../../shared/support/pelago-support-contract'
import {
  buildCardFromCategory,
  buildGeneralCard,
  detectLocaleFromText,
  SUPPORT_FAILURE_CATALOG
} from './pelago-support-triage-catalog'

export {
  collectSupportHealthSnapshot,
  type SupportBrowserProbe,
  type SupportEnvironmentProbe,
  type SupportHealthCollectors,
  type SupportImBridgeProbe,
  type SupportModelRoutingProbe,
  type SupportSshWslProbe,
  type SupportStorageProbe
} from './pelago-support-health-snapshot'

export type OfflineTriageOutput = {
  locale: SupportLocale
  matchedCategories: SupportFailureCategory[]
  cards: SupportTriageCard[]
  replyText: string
}

function localized(locale: SupportLocale, en: string, zh: string, zhHant: string): string {
  return locale === 'zh' ? zh : locale === 'zh-Hant' ? zhHant : en
}

/** Deterministic 0-token, 0-tool offline triage engine combining user symptoms + live read-only health snapshot. */
export function runOfflineDeterministicTriage(input: {
  userText: string
  snapshot?: SupportHealthSnapshot | null
  locale?: SupportLocale
}): OfflineTriageOutput {
  const effectiveLocale = detectLocaleFromText(input.userText, input.locale ?? 'en')
  const matched: SupportFailureCategory[] = []
  const cards: SupportTriageCard[] = []
  const seen = new Set<SupportFailureCategory>()

  const snapshotCardMap = new Map<SupportFailureCategory, SupportTriageCard>()
  for (const card of input.snapshot?.triageCards ?? []) {
    snapshotCardMap.set(card.category, card)
  }

  for (const entry of SUPPORT_FAILURE_CATALOG) {
    if (entry.pattern.test(input.userText) && !seen.has(entry.category)) {
      seen.add(entry.category)
      matched.push(entry.category)
      const liveEvidence = snapshotCardMap.get(entry.category)?.evidence ?? []
      cards.push(buildCardFromCategory(entry.category, effectiveLocale, liveEvidence))
    }
  }

  if (cards.length === 0 && input.snapshot && input.snapshot.triageCards.length > 0) {
    for (const liveCard of input.snapshot.triageCards.slice(0, 3)) {
      if (!seen.has(liveCard.category)) {
        seen.add(liveCard.category)
        matched.push(liveCard.category)
        cards.push(buildCardFromCategory(liveCard.category, effectiveLocale, liveCard.evidence))
      }
    }
  }

  if (cards.length === 0) {
    matched.push('general')
    cards.push(buildGeneralCard(effectiveLocale))
  }

  const header = localized(
    effectiveLocale,
    'Offline 0-Token Triage Diagnosis (zero tools, read-only local checks):',
    '离线 0-Token 确定性排查诊断（零权限工具，仅基于本机只读健康快照）：',
    '離線 0-Token 確定性排查診斷（零權限工具，僅基於本機唯讀健康快照）：'
  )

  const sections = cards.map((card) => {
    const lines = [`### ${card.title}`, card.rootCause]
    if (card.evidence.length > 0) {
      lines.push(
        localized(
          effectiveLocale,
          `Observed signal: ${card.evidence.join('; ')}`,
          `检测到的信号：${card.evidence.join('；')}`,
          `偵測到的訊號：${card.evidence.join('；')}`
        )
      )
    }
    lines.push(...card.steps.map((step, idx) => `${idx + 1}. ${step}`))
    if (card.settingsHint) {
      lines.push(
        localized(
          effectiveLocale,
          `Location: ${card.settingsHint}`,
          `设置位置：${card.settingsHint}`,
          `設定位置：${card.settingsHint}`
        )
      )
    }
    return lines.join('\n')
  })

  return {
    locale: effectiveLocale,
    matchedCategories: matched,
    cards,
    replyText: `${header}\n\n${sections.join('\n\n')}`
  }
}
