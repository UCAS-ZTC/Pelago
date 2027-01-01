// Verified owner answers to employee question cards and delegation questions, plus strict
// question-paired relative-delete matching (e.g. "keep A.docx, delete the other three").
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import type {
  AgentJournalPromptOption,
  AgentJournalQuestionItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import { legacyAgentSessionQuestionAnswers } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { filesLetGoBy } from './pelago-owner-said-so-choice'
import { confirmsDelete } from './pelago-owner-said-so-confirm'
import { hasNegationOrHoldOrQuestion } from './pelago-owner-said-so-clauses'
import {
  candidateMatchesTarget,
  extractQuestionCandidateFiles,
  filesOfOptions,
  optionsLetGo
} from './pelago-owner-said-so-options'
import type {
  OwnerSaidSoActionRequest,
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

/** Who the host notes for an answer given in Pelago's own window. A command line, which an employee has too, is noted
 *  as `trusted-local:...`, a phone by its own name. */
const ANSWERED_IN_THE_WINDOW = 'desktop-renderer'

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
  // The remark under a choice is read too: it may say what becomes of the file.
  return options.map((option) => [option.label.trim(), option.description?.trim()].filter(Boolean).join(' \u2014 '))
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

/** The cards of one turn. They are neither messages nor in the window that shows who opened a turn. */
export async function questionCardsOf(
  turn: AgentJournalRenderItem,
  reads: Pick<JournalSqlReads, 'operationWindow'>
): Promise<AgentJournalRenderItem[]> {
  const read = await reads
    .operationWindow({ itemIds: [turn.itemId], withoutToolOutput: true })
    .catch(() => null)
  return (read?.snapshot.items ?? []).filter(
    (item) =>
      item.body.kind === 'question' &&
      isRootAgentJournalItem(item) &&
      item.turnScope?.kind === 'turn' &&
      item.turnScope.turnItemId === turn.itemId
  )
}

/** The words of a choice are the employee's, so a tick says which files, and is no order for anything else. */
function hasTicks({ resolution }: AgentJournalQuestionItem): boolean {
  return resolution.answers?.length
    ? resolution.answers.some(({ optionIds }) => optionIds.length > 0)
    : true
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
      resolution.resolvedBy !== ANSWERED_IN_THE_WINDOW ||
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
      ...(questionOptions.length > 0 ? { questionOptions } : {}),
      ...(hasTicks(item.body) ? { isTicked: true } : {})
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
  // The choices are not what was asked: one of them may say to keep everything.
  const asked = questionContext
    .split('\n')
    .filter((line) => !options.some((option) => option.startsWith(line.trim()) && line.trim() !== ''))
    .join('\n')
  const proposed = extractQuestionCandidateFiles(asked)
  const gone =
    filesLetGoBy(answerText, files, questionContext) ?? (confirmsDelete(answerText, proposed, asked) ? proposed : [])
  return targets.every((target) => gone.filter((file) => candidateMatchesTarget(file, target)).length === 1)
}

/** Whether the question was about one of the files of this delete. */
export function questionLists(questionContext: string, request: OwnerSaidSoActionRequest): boolean {
  const files = extractQuestionCandidateFiles(questionContext)
  return (request.requiredDestinations ?? []).some((target) =>
    files.some((file) => candidateMatchesTarget(file, target))
  )
}
