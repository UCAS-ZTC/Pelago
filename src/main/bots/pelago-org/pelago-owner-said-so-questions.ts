// Verified owner answers to employee question cards and delegation questions, plus strict
// question-paired relative-delete matching (e.g. "keep A.docx, delete the other three").
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import type {
  AgentJournalPromptOption,
  AgentJournalQuestionItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { legacyAgentSessionQuestionAnswers } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { filesLetGoBy } from './pelago-owner-said-so-choice'
import { hasNegationOrHoldOrQuestion } from './pelago-owner-said-so-clauses'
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

/** The names that stand in one row: a file mentioned in passing is not number one of the list. */
function longestListOf(files: readonly string[], question: string): string[] {
  let row: string[] = []
  let longest: string[] = []
  let end = 0
  for (const file of files) {
    const start = question.indexOf(file, end)
    const between = question.slice(end, start)
    row = row.length > 0 && between.length <= 120 && !/[\u3002?\uff1f\uff1a:]|(?<!\d)\.\s/.test(between) ? [...row, file] : [file]
    end = start + file.length
    longest = row.length > longest.length ? row : longest
  }
  return longest
}

/** Whether the answer to the employee's question lets go every file of this delete, and keeps none of them. */
export function matchQuestionPairedRelativeDelete(
  answerText: string,
  questionContext: string,
  request: OwnerSaidSoActionRequest
): boolean {
  const targets = request.isLastingDelete === true ? (request.requiredDestinations ?? []) : []
  if (targets.length === 0 || hasNegationOrHoldOrQuestion(answerText, 'lasting_delete')) {
    return false
  }
  const files = longestListOf(extractQuestionCandidateFiles(questionContext), questionContext)
  const gone = filesLetGoBy(answerText, files, questionContext) ?? []
  return targets.every((target) => gone.filter((file) => candidateMatchesTarget(file, target)).length === 1)
}

/** Whether the question was about one of the files of this delete. */
export function questionLists(questionContext: string, request: OwnerSaidSoActionRequest): boolean {
  const files = extractQuestionCandidateFiles(questionContext)
  return (request.requiredDestinations ?? []).some((target) =>
    files.some((file) => candidateMatchesTarget(file, target))
  )
}
