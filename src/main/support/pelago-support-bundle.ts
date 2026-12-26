// User-reviewable sanitized diagnostic JSON/Markdown bundle builder with bidirectional DLP scrubbing.
import {
  SUPPORT_BUNDLE_SCHEMA_VERSION,
  type SupportBundleField,
  type SupportBundleSection,
  type SupportDiagnosticBundle,
  type SupportHealthSnapshot,
  type SupportLocale,
  type SupportSessionMessage
} from '../../shared/support/pelago-support-contract'
import { scrubOutboundWithVaultSecrets } from './pelago-support-dlp'

function loc(locale: SupportLocale, en: string, zh: string, zhHant: string): string {
  return locale === 'zh' ? zh : locale === 'zh-Hant' ? zhHant : en
}

type BuildBundleInput = {
  snapshot: SupportHealthSnapshot
  locale: SupportLocale
  vaultSecrets: readonly string[]
  sessionMessages?: readonly SupportSessionMessage[]
  excludedSectionIds?: readonly string[]
  excludedFieldKeys?: readonly string[]
  now?: number
}

/** Builds a DLP-scrubbed, user-prunable JSON + Markdown diagnostic bundle with zero Vault secret leakage. */
export function buildSanitizedSupportBundle(input: BuildBundleInput): SupportDiagnosticBundle {
  const { snapshot, locale, vaultSecrets } = input
  const excludedSections = new Set(input.excludedSectionIds ?? [])
  const excludedFields = new Set(input.excludedFieldKeys ?? [])
  const generatedAt = input.now ?? Date.now()
  let vaultSecretsScrubbed = 0
  let dlpRedactionCount = snapshot.dlpRedactionCount

  const makeField = (sectionId: string, fieldKey: string, label: string, rawVal: unknown): SupportBundleField | null => {
    const fullKey = `${sectionId}.${fieldKey}`
    if (excludedFields.has(fullKey) || excludedFields.has(fieldKey)) {
      return null
    }
    const rawStr = rawVal === null || rawVal === undefined ? 'null' : String(rawVal)
    const scrubbed = scrubOutboundWithVaultSecrets(rawStr, vaultSecrets, {
      locale,
      scrubPaths: true
    })
    vaultSecretsScrubbed += scrubbed.vaultSecretsScrubbed
    dlpRedactionCount += scrubbed.totalRedactions
    return {
      key: fullKey,
      label,
      value: scrubbed.text,
      redactedCount: scrubbed.totalRedactions
    }
  }

  const rawSections: SupportBundleSection[] = []

  // 1. Runtime & Platform section
  if (!excludedSections.has('runtime')) {
    const fields = [
      makeField('runtime', 'appVersion', loc(locale, 'Pelago Version', 'Pelago 版本', 'Pelago 版本'), snapshot.appVersion),
      makeField('runtime', 'platform', loc(locale, 'Platform', '操作系统平台', '作業系統平台'), `${snapshot.platform} (${snapshot.arch})`),
      makeField('runtime', 'nodeVersion', loc(locale, 'Node Runtime', 'Node 运行时', 'Node 執行階段'), snapshot.nodeVersion),
      makeField('runtime', 'collectedAt', loc(locale, 'Collected At', '采集时间', '採集時間'), new Date(snapshot.collectedAt).toISOString())
    ].filter((f): f is SupportBundleField => f !== null)
    if (fields.length > 0) {
      rawSections.push({
        id: 'runtime',
        title: loc(locale, 'Runtime & Platform', '运行环境与版本', '執行環境與版本'),
        summary: `Pelago ${snapshot.appVersion} · ${snapshot.platform} ${snapshot.arch}`,
        fields
      })
    }
  }

  // 2. Subsystem Health sections
  for (const sub of snapshot.subsystems) {
    if (excludedSections.has(sub.id)) {
      continue
    }
    const fields: SupportBundleField[] = []
    const statusField = makeField(sub.id, 'status', loc(locale, 'Status', '状态', '狀態'), sub.status)
    const summaryField = makeField(sub.id, 'summary', loc(locale, 'Summary', '摘要', '摘要'), sub.summary)
    if (statusField) {
      fields.push(statusField)
    }
    if (summaryField) {
      fields.push(summaryField)
    }
    for (const [k, v] of Object.entries(sub.details)) {
      const f = makeField(sub.id, k, k, v)
      if (f) {
        fields.push(f)
      }
    }
    if (fields.length > 0) {
      rawSections.push({
        id: sub.id,
        title: sub.name,
        summary: `${sub.status} — ${scrubOutboundWithVaultSecrets(sub.summary, vaultSecrets, { locale, scrubPaths: true }).text}`,
        fields
      })
    }
  }

  // 3. Triage findings
  if (!excludedSections.has('triage') && snapshot.triageCards.length > 0) {
    const fields = snapshot.triageCards
      .map((card) =>
        makeField(
          'triage',
          card.category,
          card.title,
          `${card.severity.toUpperCase()}: ${card.rootCause}${card.evidence.length > 0 ? ` [${card.evidence.join('; ')}]` : ''}`
        )
      )
      .filter((f): f is SupportBundleField => f !== null)
    if (fields.length > 0) {
      rawSections.push({
        id: 'triage',
        title: loc(locale, 'Detected Triage Findings', '自动排查发现', '自動排查發現'),
        summary: loc(
          locale,
          `${fields.length} finding(s) detected`,
          `共检测到 ${fields.length} 项排查发现`,
          `共偵測到 ${fields.length} 項排查發現`
        ),
        fields
      })
    }
  }

  // 4. Optional ephemeral session transcript (scrubbed)
  if (!excludedSections.has('session') && input.sessionMessages && input.sessionMessages.length > 0) {
    const fields = input.sessionMessages
      .slice(-12)
      .map((msg, idx) =>
        makeField('session', `turn_${idx + 1}`, `${msg.role} (${msg.mode})`, msg.text.slice(0, 600))
      )
      .filter((f): f is SupportBundleField => f !== null)
    if (fields.length > 0) {
      rawSections.push({
        id: 'session',
        title: loc(locale, 'Ephemeral Support Transcript', '临时排查会话摘录', '暫時排查工作階段摘錄'),
        summary: loc(
          locale,
          `${fields.length} message(s) (redacted)`,
          `${fields.length} 条对话记录（已脱敏）`,
          `${fields.length} 則對話紀錄（已脫敏）`
        ),
        fields
      })
    }
  }

  const jsonPayload = {
    schemaVersion: SUPPORT_BUNDLE_SCHEMA_VERSION,
    generatedAt: new Date(generatedAt).toISOString(),
    locale,
    dlpRedactionCount,
    vaultSecretsScrubbed,
    sections: rawSections.map((s) => ({
      id: s.id,
      title: s.title,
      fields: Object.fromEntries(s.fields.map((f) => [f.key, f.value]))
    }))
  }

  // Final defense-in-depth scrubbing pass over serialized outputs.
  const finalJson = scrubOutboundWithVaultSecrets(JSON.stringify(jsonPayload, null, 2), vaultSecrets, {
    locale,
    scrubPaths: true
  })
  vaultSecretsScrubbed += finalJson.vaultSecretsScrubbed
  dlpRedactionCount += finalJson.totalRedactions

  const mdLines = [
    `# ${loc(locale, 'Pelago Sanitized Diagnostic Bundle', 'Pelago 脱敏诊断包', 'Pelago 脫敏診斷包')}`,
    `- Schema: \`${SUPPORT_BUNDLE_SCHEMA_VERSION}\``,
    `- Generated: ${new Date(generatedAt).toISOString()}`,
    `- DLP Redactions: ${dlpRedactionCount} (Vault Secrets Blocked: ${vaultSecretsScrubbed})`,
    ''
  ]
  for (const section of rawSections) {
    mdLines.push(`## ${section.title}`)
    for (const field of section.fields) {
      mdLines.push(`- **${field.label}**: ${field.value}`)
    }
    mdLines.push('')
  }

  const finalMd = scrubOutboundWithVaultSecrets(mdLines.join('\n'), vaultSecrets, {
    locale,
    scrubPaths: true
  })
  vaultSecretsScrubbed += finalMd.vaultSecretsScrubbed
  dlpRedactionCount += finalMd.totalRedactions

  return {
    schemaVersion: SUPPORT_BUNDLE_SCHEMA_VERSION,
    generatedAt,
    locale,
    dlpRedactionCount,
    vaultSecretsScrubbed,
    sections: rawSections,
    jsonText: finalJson.text,
    markdownText: finalMd.text
  }
}
