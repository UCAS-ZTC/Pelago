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

/** The choices of a card that asks one thing; with several questions a number could mean any of them. */
function questionCardOptions(body: AgentJournalQuestionItem): string[] {
  const questions = body.questions ?? []
  const options = questions.length === 1 ? (questions[0]!.options ?? []) : questions.length === 0 ? (body.options ?? []) : []
  return options.map((option) => option.label.trim())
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
    const questionOptions = questionCardOptions(item.body)
    out.push({
      messageId: item.itemId,
      sessionId,
      text,
      observedAt,
      ...(questionContext ? { questionContext } : {}),
      ...(questionOptions.length > 0 ? { questionOptions } : {})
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
      ...(questionContext ? { questionContext } : {}),
      ...(rec.options?.length ? { questionOptions: rec.options.map((option) => option.trim()) } : {})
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

/** `1`, `1.`, `(1)` in front of a choice. */
const OPTION_NUMBER_RE = /^[(\uff08]?(\d{1,2})(?:[.\u3001:\uff1a)\uff09]|(?=[\s\u3000]))[\s\u3000]*/
/** What stands behind the name: ` - half price on Monday`. */
const OPTION_REMARK_RE = /\s+[-\u2013\u2014|]+\s.*$|\s*\u2014.*$/s

type NamedOptions = { files: string[]; withoutEnding: boolean }

/** One file per choice, in the order shown; null when the choices are about something else or numbered otherwise. */
function filesOfOptions(options: readonly string[]): NamedOptions | 'misnumbered' | null {
  if (options.length < 2) {
    return null
  }
  const numbers = options.map((option) => OPTION_NUMBER_RE.exec(option)?.[1])
  if (numbers.some((number, at) => number !== undefined && Number(number) !== at + 1)) {
    return 'misnumbered'
  }
  const named = options.map((option) => extractQuestionCandidateFiles(option))
  const full = named.every((files) => files.length === 1)
  if (!full && named.some((files) => files.length > 0)) {
    return null
  }
  const files = full
    ? named.map(([file]) => file!)
    : options.map((option) => option.replace(OPTION_NUMBER_RE, '').replace(OPTION_REMARK_RE, '').trim())
  return files.every(Boolean) && new Set(files.map(normalizeCandidateKey)).size === files.length
    ? { files, withoutEnding: !full }
    : null
}

const withoutEnding = (name: string): string => name.replace(/\.[A-Za-z0-9]{1,8}$/, '')

/** The choices that were ticked, by the names of their files; what was typed stays as it is. */
function tickedFiles(answer: string, options: readonly string[], files: readonly string[]): string {
  const places = answer.split('\n').map((line) => options.indexOf(line.trim()))
  return places.includes(-1) ? answer : places.map((place) => files[place]!).join(', ')
}

function optionsLetGo(
  answer: string,
  questionContext: string,
  options: readonly string[],
  named: NamedOptions,
  targets: readonly OwnerSaidSoDestinationTarget[]
): boolean {
  const gone = filesLetGoBy(tickedFiles(answer, options, named.files), named.files, questionContext) ?? []
  const fits = (file: string, target: OwnerSaidSoDestinationTarget): boolean =>
    named.withoutEnding
      ? normalizeCandidateKey(withoutEnding(target.fileName ?? '')) === normalizeCandidateKey(file)
      : candidateMatchesTarget(file, target)
  return (
    targets.every((target) => gone.filter((file) => fits(file, target)).length === 1) &&
    // A choice without its ending is one file, not `plan.txt` and `plan.docx`.
    gone.every((file) => targets.filter((target) => fits(file, target)).length <= 1)
  )
}

/** Whether the answer to the employee's question lets go every file of this delete, and keeps none of them. */
export function matchQuestionPairedRelativeDelete(
  answerText: string,
  questionContext: string,
  request: OwnerSaidSoActionRequest,
  options: readonly string[] = []
): boolean {
  const targets = request.isLastingDelete === true ? (request.requiredDestinations ?? []) : []
  if (targets.length === 0 || hasNegationOrHoldOrQuestion(answerText, 'lasting_delete')) {
    return false
  }
  const named = filesOfOptions(options)
  if (named === 'misnumbered') {
    return false
  }
  if (named) {
    return optionsLetGo(answerText, questionContext, options, named, targets)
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
