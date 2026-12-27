// Parses and localizes Pelago Direct manual/automatic compaction & tool-clearing notices (3-locale parity).
import type { Translate } from '@/i18n/use-translate'

const COMPACTION_MANUAL_MESSAGES_METRICS_RE =
  /^Compacted (\d+) earlier (?:session )?message\(s\) \(([^)\s]+)\s*->\s*([^)\s]+)\s*tokens,\s*-(\d+)%\)\.$/
const COMPACTION_MANUAL_TOOLS_METRICS_RE =
  /^Cleared (\d+) earlier tool output\(s\) \(([^)\s]+)\s*->\s*([^)\s]+)\s*tokens,\s*-(\d+)%\)\.$/
const COMPACTION_MANUAL_GENERIC_METRICS_RE =
  /^Compacted conversation context \(([^)\s]+)\s*->\s*([^)\s]+)\s*tokens,\s*-(\d+)%\)\.$/
const COMPACTION_MANUAL_MESSAGES_LEGACY_RE =
  /^Compacted (\d+) earlier message\(s\) to free context window\.$/
const COMPACTION_MANUAL_TOOLS_LEGACY_RE =
  /^Cleared (\d+) earlier tool output\(s\) to free context window\.$/
const COMPACTION_INTURN_TOOLS_RE =
  /^Cleared (\d+) earlier tool output\(s\) to stay within context limits\.$/
const COMPACTION_SESSION_RE =
  /^Compacted (\d+) earlier session message\(s\) into a concise context summary\.$/
const COMPACTION_INTURN_RE =
  /^Compacted (\d+) earlier message\(s\) in-turn to stay within context limits\.$/
const COMPACTION_EMERGENCY_RE =
  /^Context window reached; automatically compacted (\d+) earlier message\(s\) to continue\.$/
const COMPACTION_TRIMMED_RE =
  /^Context window reached; automatically trimmed older context to continue\.$/
const COMPACTION_SKIPPED_RE =
  /^Nothing to compact(?:\s+yet\s*(?:—|--|-)\s*conversation history is already concise)?\.?$/i
const COMPACTION_PERSIST_FAILED_RE =
  /^Manual compaction could not be persisted; keeping existing conversation context\.$/

export type ParsedCompactionMetrics =
  | { kind: 'messages'; count: number; before: string; after: string; percent: number }
  | { kind: 'tools'; count: number; before: string; after: string; percent: number }
  | { kind: 'generic'; before: string; after: string; percent: number }

/** Extracts structured before/after token metrics from Pelago Direct manual compaction notices. */
export function parseCompactionNoticeMetrics(text: string): ParsedCompactionMetrics | null {
  const trimmed = text.trim()
  const msgMatch = COMPACTION_MANUAL_MESSAGES_METRICS_RE.exec(trimmed)
  if (msgMatch?.[1] && msgMatch[2] && msgMatch[3] && msgMatch[4]) {
    return {
      kind: 'messages',
      count: Number(msgMatch[1]),
      before: msgMatch[2],
      after: msgMatch[3],
      percent: Number(msgMatch[4])
    }
  }
  const toolMatch = COMPACTION_MANUAL_TOOLS_METRICS_RE.exec(trimmed)
  if (toolMatch?.[1] && toolMatch[2] && toolMatch[3] && toolMatch[4]) {
    return {
      kind: 'tools',
      count: Number(toolMatch[1]),
      before: toolMatch[2],
      after: toolMatch[3],
      percent: Number(toolMatch[4])
    }
  }
  const genMatch = COMPACTION_MANUAL_GENERIC_METRICS_RE.exec(trimmed)
  if (genMatch?.[1] && genMatch[2] && genMatch[3]) {
    return {
      kind: 'generic',
      before: genMatch[1],
      after: genMatch[2],
      percent: Number(genMatch[3])
    }
  }
  return null
}

/** Formats the inline divider label shown directly in the transcript compaction separator row. */
export function formatCompactionDividerLabel(
  text: string,
  baseLabel: string,
  t: Translate
): string {
  const metrics = parseCompactionNoticeMetrics(text)
  if (metrics) {
    if (metrics.kind === 'messages') {
      return t(
        metrics.count === 1
          ? 'pelago.direct.compactionDividerMessagesMetricsOne'
          : 'pelago.direct.compactionDividerMessagesMetrics',
        metrics.count === 1
          ? '{{base}} · {{count}} earlier message ({{before}} → {{after}}, -{{percent}}%)'
          : '{{base}} · {{count}} earlier messages ({{before}} → {{after}}, -{{percent}}%)',
        {
          base: baseLabel,
          count: metrics.count,
          before: metrics.before,
          after: metrics.after,
          percent: metrics.percent
        }
      )
    }
    if (metrics.kind === 'tools') {
      return t(
        metrics.count === 1
          ? 'pelago.direct.compactionDividerToolsMetricsOne'
          : 'pelago.direct.compactionDividerToolsMetrics',
        metrics.count === 1
          ? '{{base}} · {{count}} earlier tool output ({{before}} → {{after}}, -{{percent}}%)'
          : '{{base}} · {{count}} earlier tool outputs ({{before}} → {{after}}, -{{percent}}%)',
        {
          base: baseLabel,
          count: metrics.count,
          before: metrics.before,
          after: metrics.after,
          percent: metrics.percent
        }
      )
    }
    return t(
      'pelago.direct.compactionDividerMetrics',
      '{{base}} · {{before}} → {{after}} (-{{percent}}%)',
      {
        base: baseLabel,
        before: metrics.before,
        after: metrics.after,
        percent: metrics.percent
      }
    )
  }
  const msgCountMatch = /\b(\d+)\s+earlier\s+(?:session\s+)?message/i.exec(text)
  const msgCount = msgCountMatch?.[1] ? Number(msgCountMatch[1]) : 0
  if (msgCount > 0) {
    return t(
      msgCount === 1 ? 'pelago.direct.compactionCountOne' : 'pelago.direct.compactionCount',
      msgCount === 1
        ? '{{base}} · {{count}} earlier message'
        : '{{base}} · {{count}} earlier messages',
      { base: baseLabel, count: msgCount }
    )
  }
  const toolCountMatch = /\b(\d+)\s+earlier\s+tool\s+output/i.exec(text)
  const toolCount = toolCountMatch?.[1] ? Number(toolCountMatch[1]) : 0
  if (toolCount > 0) {
    return t(
      toolCount === 1
        ? 'pelago.direct.compactionToolClearedOne'
        : 'pelago.direct.compactionToolCleared',
      toolCount === 1
        ? '{{base}} · {{count}} earlier tool output cleared'
        : '{{base}} · {{count}} earlier tool outputs cleared',
      { base: baseLabel, count: toolCount }
    )
  }
  return baseLabel
}

/** Localizes Pelago Direct compaction / L1 tool-clearing / compaction-skipped / failure notices; returns null if unmatched. */
export function localizePelagoDirectCompactionNotice(
  trimmed: string,
  t: Translate
): string | null {
  const metrics = parseCompactionNoticeMetrics(trimmed)
  if (metrics) {
    if (metrics.kind === 'messages') {
      return t(
        'pelago.direct.compactionManualMessagesTooltip',
        'Compacted {{count}} earlier message(s) ({{before}} → {{after}} tokens, -{{percent}}%).',
        {
          count: metrics.count,
          before: metrics.before,
          after: metrics.after,
          percent: metrics.percent
        }
      )
    }
    if (metrics.kind === 'tools') {
      return t(
        'pelago.direct.compactionManualToolsTooltip',
        'Cleared {{count}} earlier tool output(s) ({{before}} → {{after}} tokens, -{{percent}}%).',
        {
          count: metrics.count,
          before: metrics.before,
          after: metrics.after,
          percent: metrics.percent
        }
      )
    }
    return t(
      'pelago.direct.compactionManualGenericTooltip',
      'Compacted conversation context ({{before}} → {{after}} tokens, -{{percent}}%).',
      { before: metrics.before, after: metrics.after, percent: metrics.percent }
    )
  }
  const manualMsgLegacy = COMPACTION_MANUAL_MESSAGES_LEGACY_RE.exec(trimmed)
  if (manualMsgLegacy?.[1]) {
    return t(
      'pelago.direct.compactionManualMessagesLegacyTooltip',
      'Compacted {{count}} earlier message(s) to free context window.',
      { count: Number(manualMsgLegacy[1]) }
    )
  }
  const manualToolLegacy = COMPACTION_MANUAL_TOOLS_LEGACY_RE.exec(trimmed)
  if (manualToolLegacy?.[1]) {
    return t(
      'pelago.direct.compactionManualToolsLegacyTooltip',
      'Cleared {{count}} earlier tool output(s) to free context window.',
      { count: Number(manualToolLegacy[1]) }
    )
  }
  const inTurnTools = COMPACTION_INTURN_TOOLS_RE.exec(trimmed)
  if (inTurnTools?.[1]) {
    return t(
      'pelago.direct.compactionInTurnToolsTooltip',
      'Cleared {{count}} earlier tool output(s) to stay within context limits.',
      { count: Number(inTurnTools[1]) }
    )
  }
  const sessionCompact = COMPACTION_SESSION_RE.exec(trimmed)
  if (sessionCompact?.[1]) {
    return t(
      'pelago.direct.compactionSessionTooltip',
      'Compacted {{count}} earlier session message(s) into a concise context summary.',
      { count: Number(sessionCompact[1]) }
    )
  }
  const inTurnCompact = COMPACTION_INTURN_RE.exec(trimmed)
  if (inTurnCompact?.[1]) {
    return t(
      'pelago.direct.compactionInTurnTooltip',
      'Compacted {{count}} earlier message(s) in-turn to stay within context limits.',
      { count: Number(inTurnCompact[1]) }
    )
  }
  const emergencyCompact = COMPACTION_EMERGENCY_RE.exec(trimmed)
  if (emergencyCompact?.[1]) {
    return t(
      'pelago.direct.compactionEmergencyTooltip',
      'Context window reached; automatically compacted {{count}} earlier message(s) to continue.',
      { count: Number(emergencyCompact[1]) }
    )
  }
  if (COMPACTION_TRIMMED_RE.test(trimmed)) {
    return t(
      'pelago.direct.compactionTrimmedTooltip',
      'Context window reached; automatically trimmed older context to continue.'
    )
  }
  if (COMPACTION_SKIPPED_RE.test(trimmed)) {
    return t(
      'pelago.direct.compactionSkippedNotice',
      'Nothing to compact yet — conversation history is already concise.'
    )
  }
  if (COMPACTION_PERSIST_FAILED_RE.test(trimmed)) {
    return t(
      'pelago.direct.compactionPersistFailedNotice',
      'Manual compaction could not be persisted; keeping existing conversation context.'
    )
  }
  return null
}

/** True when `text` is a standard "nothing to compact" skipped notice without extra provider prose. */
export function isGenericCompactionSkippedNotice(text: string): boolean {
  return COMPACTION_SKIPPED_RE.test(text.trim())
}
