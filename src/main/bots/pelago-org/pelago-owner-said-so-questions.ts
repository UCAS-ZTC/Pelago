// Verified owner answers to employee question cards and delegation questions, plus strict
// question-paired relative-delete matching (e.g. "keep A.docx, delete the other three").
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import type {
  AgentJournalPromptOption,
  AgentJournalQuestionItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { legacyAgentSessionQuestionAnswers } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { hasNegationOrHoldOrQuestion, textMentionsToken } from './pelago-owner-said-so-clauses'
import type {
  OwnerSaidSoActionRequest,
  OwnerSaidSoDestinationTarget,
  OwnerVerifiedMessage
} from './pelago-owner-said-so-rules'

export type OwnerDelegationQuestionRecord = {
  questionId: string
  questionText: string
  options?: readonly string[]
  status: string
  answerText?: string | null
  answeredByBotId?: string | null
  answeredAt?: number | null
  answerReadExternalContent?: boolean
}

const QUESTION_CANDIDATE_FILE_RE =
  /(?:[A-Za-z0-9_\u4e00-\u9fff.-]+[\\/])*[A-Za-z0-9_\u4e00-\u9fff-]+\.[A-Za-z0-9]{2,8}/g

const KEEP_CLAUSE_RE =
  /(?:\u4fdd\u7559|\u7559\u4e0b|\u7559\u7740|\u7559\u8457|\u53ea\u7559|\b(?:keep|preserve|retain)\b)/i

const DELETE_OTHER_REST_RE = new RegExp(
  [
    '(?:\\u628a|\\u5c06|\\u5c07)?\\s*(?:\\u53e6\\u5916|\\u5176\\u4f59|\\u5176\\u9918|\\u5269\\u4e0b|\\u5269\\u4f59|\\u5269\\u9918|\\u5176\\u4ed6|\\u5176\\u5b83)\\s*(?:\\u7684\\s*)?(?:(\\d+|[\\u4e00\\u4e8c\\u4e24\\u5169\\u4e09\\u56db\\u4e94\\u516d\\u4e03\\u516b\\u4e5d\\u5341])\\s*(?:\\u4e2a|\\u500b|\\u4efd|\\u6761|\\u689d)?)?\\s*(?:\\u90fd|\\u5168\\u90e8|\\u5168)?\\s*(?:\\u5220\\u6389|\\u522a\\u6389|\\u5220\\u9664|\\u522a\\u9664|\\u5220\\u4e86|\\u522a\\u4e86|\\u6e05\\u6389|\\u6e05\\u9664)',
    '(?:\\u5220\\u6389|\\u522a\\u6389|\\u5220\\u9664|\\u522a\\u9664|\\u6e05\\u9664)\\s*(?:\\u53e6\\u5916|\\u5176\\u4f59|\\u5176\\u9918|\\u5269\\u4e0b|\\u5269\\u4f59|\\u5269\\u9918|\\u5176\\u4ed6|\\u5176\\u5b83)\\s*(?:\\u7684\\s*)?(?:(\\d+|[\\u4e00\\u4e8c\\u4e24\\u5169\\u4e09\\u56db\\u4e94\\u516d\\u4e03\\u516b\\u4e5d\\u5341])\\s*(?:\\u4e2a|\\u500b|\\u4efd|\\u6761|\\u689d)?)?',
    '\\b(?:delete|remove|rm)\\s+(?:the\\s+)?(?:other|remaining|rest(?:\\s+of\\s+the)?)\\s*(?:(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\b)?'
  ].join('|'),
  'i'
)

const CLAUSE_BREAK_RE = /[\u3002\uff01\uff1f\uff1b!?;,\uff0c\n]+/

const WORD_COUNT_MAP: Readonly<Record<string, number>> = {
  '\u4e00': 1, '\u4e8c': 2, '\u4e24': 2, '\u5169': 2, '\u4e09': 3, '\u56db': 4,
  '\u4e94': 5, '\u516d': 6, '\u4e03': 7, '\u516b': 8, '\u4e5d': 9, '\u5341': 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10
}

function parseStatedCount(raw: string | undefined): number | null {
  if (!raw) {
    return null
  }
  const low = raw.trim().toLowerCase()
  if (/^\d+$/.test(low)) {
    const n = Number(low)
    return Number.isSafeInteger(n) && n > 0 ? n : null
  }
  return WORD_COUNT_MAP[low] ?? null
}

function optionLabelMap(body: AgentJournalQuestionItem): Map<string, string> {
  const map = new Map<string, string>()
  const add = (opts: readonly AgentJournalPromptOption[] | undefined): void => {
    for (const opt of opts ?? []) {
      if (opt.id && opt.label.trim()) {
        map.set(opt.id, opt.label.trim())
      }
    }
  }
  add(body.options)
  for (const q of body.questions ?? []) {
    add(q.options)
  }
  return map
}

function extractQuestionCardContext(body: AgentJournalQuestionItem): string {
  const parts: string[] = []
  if (body.question.trim()) {
    parts.push(body.question.trim())
  }
  for (const opt of body.options ?? []) {
    if (opt.label.trim()) {
      parts.push(opt.label.trim())
    }
  }
  for (const q of body.questions ?? []) {
    if (q.question.trim()) {
      parts.push(q.question.trim())
    }
    for (const opt of q.options ?? []) {
      if (opt.label.trim()) {
        parts.push(opt.label.trim())
      }
    }
  }
  return parts.join('\n')
}

function extractQuestionCardAnswerText(body: AgentJournalQuestionItem): string {
  const labels = optionLabelMap(body)
  const parts: string[] = []
  const answers =
    Array.isArray(body.resolution.answers) && body.resolution.answers.length > 0
      ? body.resolution.answers
      : body.resolution.selectedOptionId
        ? legacyAgentSessionQuestionAnswers(body, body.resolution.selectedOptionId)
        : null
  if (answers && answers.length > 0) {
    for (const ans of answers) {
      for (const optId of ans.optionIds) {
        const label = labels.get(optId)
        if (label) {
          parts.push(label)
        }
      }
      if (typeof ans.other === 'string' && ans.other.trim()) {
        parts.push(ans.other.trim())
      }
    }
  } else if (body.resolution.selectedOptionId) {
    const label = labels.get(body.resolution.selectedOptionId)
    if (label) {
      parts.push(label)
    }
  }
  return parts.join('\n').trim()
}

/** Extracts verified host-desktop owner answers from resolved in-chat question cards. */
export function extractVerifiedQuestionAnswersFromJournal(
  items: readonly AgentJournalRenderItem[],
  sessionId: string,
  beforeOrAtMs?: number
): OwnerVerifiedMessage[] {
  const out: OwnerVerifiedMessage[] = []
  for (const item of items) {
    if (item.body.kind !== 'question') {
      continue
    }
    const { resolution } = item.body
    if (
      resolution.state !== 'resolved' ||
      !resolution.resolvedBy ||
      !resolution.resolvedBy.trim() ||
      resolution.resolvedByDevice?.kind === 'named'
    ) {
      continue
    }
    const observedAt = resolution.resolvedAt ?? item.observedAt
    if (beforeOrAtMs !== undefined && observedAt > beforeOrAtMs) {
      continue
    }
    const text = extractQuestionCardAnswerText(item.body)
    if (!text) {
      continue
    }
    const questionContext = extractQuestionCardContext(item.body)
    out.push({
      messageId: item.itemId,
      sessionId,
      text,
      observedAt,
      ...(questionContext ? { questionContext } : {})
    })
  }
  return out
}

/** Extracts verified owner-answered delegation questions (never bot-answered or external-tainted). */
export function extractVerifiedDelegationQuestionAnswers(
  records: readonly OwnerDelegationQuestionRecord[],
  sessionId: string
): OwnerVerifiedMessage[] {
  const out: OwnerVerifiedMessage[] = []
  for (const rec of records) {
    if (
      rec.status !== 'answered' ||
      rec.answeredByBotId !== null ||
      rec.answerReadExternalContent === true ||
      !rec.answerText?.trim()
    ) {
      continue
    }
    const questionContext = [rec.questionText.trim(), ...(rec.options ?? []).map((o) => o.trim())]
      .filter(Boolean)
      .join('\n')
    out.push({
      messageId: rec.questionId,
      sessionId,
      text: rec.answerText.trim(),
      observedAt: rec.answeredAt ?? 0,
      ...(questionContext ? { questionContext } : {})
    })
  }
  return out
}

function normalizeCandidateKey(raw: string): string {
  return raw.trim().replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()
}

function extractQuestionCandidateFiles(questionContext: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of questionContext.matchAll(QUESTION_CANDIDATE_FILE_RE)) {
    const raw = match[0]!.trim()
    const key = normalizeCandidateKey(raw)
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push(raw)
  }
  return out
}

function candidateMatchesTarget(candidate: string, target: OwnerSaidSoDestinationTarget): boolean {
  const candNorm = normalizeCandidateKey(candidate)
  const targetNorm = normalizeCandidateKey(target.primary)
  if (candNorm === targetNorm || targetNorm.endsWith(`/${candNorm}`)) {
    return true
  }
  if (!candNorm.includes('/') && target.fileName) {
    return candNorm === target.fileName.trim().toLowerCase()
  }
  return false
}

/**
 * Strictly resolves an owner's relative delete answer paired with the employee's question
 * (e.g. question lists 4 files, owner answers "keep A.docx, delete the other three").
 */
export function matchQuestionPairedRelativeDelete(
  answerText: string,
  questionContext: string,
  request: OwnerSaidSoActionRequest
): boolean {
  if (
    request.isLastingDelete !== true ||
    !request.requiredDestinations ||
    request.requiredDestinations.length === 0
  ) {
    return false
  }
  if (hasNegationOrHoldOrQuestion(answerText, 'lasting_delete')) {
    return false
  }
  const delMatch = DELETE_OTHER_REST_RE.exec(answerText)
  if (!delMatch) {
    return false
  }
  const candidates = extractQuestionCandidateFiles(questionContext)
  if (candidates.length < 2) {
    return false
  }
  const clauses = answerText
    .split(CLAUSE_BREAK_RE)
    .map((c) => c.trim())
    .filter(Boolean)
  const keepClauses = clauses.filter((c) => KEEP_CLAUSE_RE.test(c))
  if (keepClauses.length === 0) {
    return false
  }
  const keptSet = new Set<string>()
  for (const cand of candidates) {
    const base = cand.replaceAll('\\', '/').split('/').at(-1) ?? cand
    if (
      keepClauses.some(
        (clause) => textMentionsToken(clause, cand) || (base !== cand && textMentionsToken(clause, base))
      )
    ) {
      keptSet.add(cand)
    }
  }
  if (keptSet.size === 0) {
    return false
  }
  const remaining = candidates.filter((c) => !keptSet.has(c))
  if (remaining.length === 0) {
    return false
  }
  const statedCount = parseStatedCount(delMatch[1] ?? delMatch[2] ?? delMatch[3])
  if (statedCount !== null && remaining.length !== statedCount) {
    return false
  }
  // Reject if ANY requested target matches a kept file or fails to match a remaining candidate.
  for (const target of request.requiredDestinations) {
    const matchesKept = [...keptSet].some((k) => candidateMatchesTarget(k, target))
    if (matchesKept) {
      return false
    }
    const matchesRem = remaining.some((r) => candidateMatchesTarget(r, target))
    if (!matchesRem) {
      return false
    }
  }
  return request.requiredDestinations.length <= remaining.length
}
