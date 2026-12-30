// Pure rules for automation-result notes: quiet filtering, notification body selection, and rate-limit keys.
// 100% ASCII-safe regexes (\uXXXX escapes) and zero Electron imports so headless runtime & orcad stay clean.

import type { AgentJournalItemBody } from '../agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionLatestRequest as LatestRequest } from '../agent-session/requests/structured-agent-session-latest-request'
import { quietBotResultText } from '../bot-quiet-result'
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'
import { isQuietScheduledBriefing } from '../ztc-bots/pelago-attention-triage'
import {
  automationResultNoteOf,
  automationResultNoteText,
  type AutomationResultNote
} from './bot-automation-result-note'

/** One desktop/mobile notification per automation every 10 minutes; unread still marks every result. */
export const AUTOMATION_RESULT_NOTIFICATION_COOLDOWN_MS = 10 * 60 * 1000

export const AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS = 180

export type AutomationResultNotificationPayload = {
  automationId: string
  automationName: string
  botName: string
  outcome: AutomationResultNote['outcome']
  result: string
}

const CODE_FENCE_RE = /^```.*$/
const HORIZONTAL_RULE_RE = /^(?:-{3,}|\*{3,}|_{3,})$/
const TABLE_SEPARATOR_RE = /^\|?[\s:|-]+\|?$/
const MD_LEAD_RE = /^(?:#{1,6}\s+|>\s*|[-*+\u2022]\s+|\d+[.)]\s+|\[[ xX]\]\s+)+/
const MD_IMAGE_OR_LINK_RE = /!?\[([^\]]*)\]\([^)]*\)/g
const MD_INLINE_CODE_RE = /`([^`]*)`/g
const MD_STRONG_RE = /\*\*([^*]+)\*\*|__([^_]+)__/g
const MD_STRIKE_RE = /~~([^~]+)~~/g
const MD_EM_STAR_RE = /\*([^*\s][^*]*?)\*/g
const MD_EM_UNDER_RE = /(^|[\s(])_([^_\s][^_]*?)_(?=$|[\s),.!?;:\u3002\uFF0C\uFF1A\uFF1B\uFF01\uFF1F])/g
const MD_STRAY_TOKENS_RE = /\*\*|__|~~|`/g

// Matches lines opening with "提醒", "注意", "⚠", "Warning", or "Alert" (optional opening bracket).
const ALERT_LINE_RE =
  /^(?:[[\u3010])?(?:\u63D0\u9192|\u6CE8\u610F|\u26A0\uFE0F?|(?:warning|alert)(?=$|[\s:\uFF1A!\uFF01\-\]\u3011]))/i

// Matches standalone "nothing to report" responses (EN / ZH / ZH-Hant) that carry no news for the owner.
const QUIET_NOTHING_TO_REPORT_RE =
  /^(?:nothing to report|\u6CA1\u6709\u9700\u8981\u6C47\u62A5\u7684|\u6682\u65E0\u9700\u8981\u6C47\u62A5\u7684|\u65E0\u9700\u6C47\u62A5|\u6682\u65E0\u9700\u8981\u5904\u7406\u4E8B\u9879|\u6C92\u6709\u9700\u8981\u56DE\u5831\u7684|\u66AB\u7121\u9700\u8981\u56DE\u5831\u7684|\u7121\u9700\u56DE\u5831|\u66AB\u7121\u9700\u8981\u8655\u7406\u4E8B\u9805)[.\u3002!\uFF01\s]*$/i

/** True when a note carries nothing to alert the owner about (stopped, empty, or quiet marker). */
export function isQuietAutomationResultNote(
  note: Pick<AutomationResultNote, 'outcome' | 'result' | 'stopped'>
): boolean {
  if (note.stopped === true) {
    return true
  }
  if (note.outcome === 'couldNotFinish') {
    return false
  }
  const cleaned = quietBotResultText(note.result.trim())
  if (cleaned === '' || isQuietScheduledBriefing(cleaned)) {
    return true
  }
  const lines = cleaned
    .replace(/\r/g, '')
    .split('\n')
    .map(cleanMarkdownLine)
    .filter((line) => line.length > 0)
  return lines.every((line) => QUIET_NOTHING_TO_REPORT_RE.test(line))
}

/** Returns the automation-result note on a journal item only when it should mark unread / alert. */
export function actionableAutomationResultNoteOf(
  body: AgentJournalItemBody
): AutomationResultNote | null {
  if (body.kind !== 'status') {
    return null
  }
  const note = automationResultNoteOf(body)
  return note && !isQuietAutomationResultNote(note) ? note : null
}

/** Converts an actionable automation-result row into a settled latest-request entry. */
export function automationResultRequestFromItem(item: {
  itemId: string
  body: AgentJournalItemBody
}):
  | {
      kind: 'automation-result'
      id: string
      turnState: null
      outcome: 'success' | 'failure'
      settledAt: number
      automationResult: AutomationResultNote
    }
  | undefined {
  const automationResult = actionableAutomationResultNoteOf(item.body)
  if (!automationResult) {
    return undefined
  }
  return {
    kind: 'automation-result',
    id: item.itemId,
    turnState: null,
    outcome: automationResult.outcome === 'finished' ? 'success' : 'failure',
    settledAt: automationResult.at,
    automationResult
  }
}

export function clipNotificationBody(text: string, maxChars = AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxChars) {
    return trimmed
  }
  if (maxChars <= 1) {
    return '\u2026'
  }
  return `${sliceAtCodeUnitLimit(trimmed, maxChars - 1).trimEnd()}\u2026`
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(MD_IMAGE_OR_LINK_RE, '$1')
    .replace(MD_INLINE_CODE_RE, '$1')
    .replace(MD_STRONG_RE, (_m, a: string | undefined, b: string | undefined) => a ?? b ?? '')
    .replace(MD_STRIKE_RE, '$1')
    .replace(MD_EM_STAR_RE, '$1')
    .replace(MD_EM_UNDER_RE, '$1$2')
    .replace(MD_STRAY_TOKENS_RE, '')
}

function cleanMarkdownLine(rawLine: string): string {
  let line = rawLine.trim()
  if (!line || CODE_FENCE_RE.test(line) || HORIZONTAL_RULE_RE.test(line)) {
    return ''
  }
  if (line.includes('-') && TABLE_SEPARATOR_RE.test(line)) {
    return ''
  }
  // Strip repeated leading quote/list/heading prefixes.
  let previous = ''
  while (line !== previous) {
    previous = line
    line = line.replace(MD_LEAD_RE, '').trim()
  }
  if (!line || HORIZONTAL_RULE_RE.test(line)) {
    return ''
  }
  if (line.includes('|')) {
    const cells = line
      .replace(/^\|+|\|+$/g, '')
      .split('|')
      .map((cell) => stripInlineMarkdown(cell).replace(/\s+/g, ' ').trim())
      .filter((cell) => cell.length > 0 && !HORIZONTAL_RULE_RE.test(cell))
    return cells.join(' \u00B7 ')
  }
  return stripInlineMarkdown(line).replace(/\s+/g, ' ').trim()
}

/**
 * Picks the most useful 1-2 lines from a Markdown automation result:
 * strips Markdown syntax and table borders, prioritizes lines starting with
 * 提醒 / 注意 / ⚠ / Warning / Alert, otherwise takes the first non-empty lines, capped at maxChars.
 */
export function selectAutomationResultNotificationBody(
  raw: string,
  maxChars = AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS
): string {
  const cleaned = quietBotResultText(raw.trim())
  if (!cleaned) {
    return ''
  }
  const lines: string[] = []
  for (const rawLine of cleaned.replace(/\r/g, '').split('\n')) {
    const line = cleanMarkdownLine(rawLine)
    if (line) {
      lines.push(line)
    }
  }
  if (lines.length === 0) {
    return ''
  }
  const alertIndices: number[] = []
  for (let i = 0; i < lines.length; i += 1) {
    if (ALERT_LINE_RE.test(lines[i]!)) {
      alertIndices.push(i)
    }
  }
  let chosen: string[]
  if (alertIndices.length > 0) {
    const firstAlert = alertIndices[0]!
    if (alertIndices.length > 1) {
      chosen = [lines[firstAlert]!, lines[alertIndices[1]!]!]
    } else if (firstAlert > 0) {
      chosen = [lines[firstAlert]!, lines[0]!]
    } else if (lines.length > 1) {
      chosen = [lines[0]!, lines[1]!]
    } else {
      chosen = [lines[0]!]
    }
  } else {
    chosen = lines.slice(0, 2)
  }
  return clipNotificationBody(chosen.join('\n'), maxChars)
}

/** Single-line preview used for chat-list and sidebar status summaries when a note is newest. */
export function formatAutomationResultPreviewLine(
  note: AutomationResultNote,
  maxChars = AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS
): string {
  const body = selectAutomationResultNotificationBody(note.result, maxChars)
  if (!body) {
    return clipNotificationBody(automationResultNoteText(note), maxChars)
  }
  return clipNotificationBody(body.replace(/\n+/g, ' \u00B7 '), maxChars)
}

export function automationResultNotificationCooldownKey(
  automationId: string,
  executionHost?: string
): string {
  return JSON.stringify([executionHost ?? 'local', automationId])
}

/** A result stands behind the turn it arrived in, whose row is older: while that turn runs, and when it ended
 *  after the result came, the turn is the news. Otherwise nobody would hear that it ended. */
export function latestBesideResult(
  result: LatestRequest | null,
  request: LatestRequest | null
): LatestRequest | null {
  if (!result || !request) {
    return result ?? request
  }
  const isNewer = request.turnState === 'running' || (request.settledAt ?? 0) >= (result.settledAt ?? 0)
  return isNewer ? request : result
}

/** The preview of a result the owner should hear of; empty for any other row. */
export function automationResultWords(body: AgentJournalItemBody): string {
  const note = actionableAutomationResultNoteOf(body)
  return note ? formatAutomationResultPreviewLine(note) : ''
}
