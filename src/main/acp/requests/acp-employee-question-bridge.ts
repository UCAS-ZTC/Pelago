// Bridges Antigravity/ACP built-in question prompts (`elicitation/create` forms and legacy `interaction_*`
// permission prompts) into Pelago's delegation question system and maps plain answers back into ACP replies.
import type {
  AgentJournalQuestion,
  AgentJournalQuestionItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  agentSessionPromptQuestions,
  type AgentSessionPromptResponse,
  type AgentSessionQuestionAnswer
} from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { AcpRequestPresentation } from '../acp-dialects/acp-dialect'
import type { AcpEmployeeActions } from './acp-employee-actions'

const AFFIRMATIVE_RE = /^(?:yes|y|ok|okay|sure|confirm|approve|true|1|\u662f|\u597d|\u597d\u7684|\u540c\u610f|\u786e\u8ba4|\u78ba\u8a8d|\u53ef\u4ee5|\u884c|\u51c6\u8bb8|\u6279\u51c6)$/i
const NEGATIVE_RE = /^(?:no|n|cancel|deny|reject|decline|false|0|\u5426|\u4e0d|\u4e0d\u8981|\u4e0d\u884c|\u62d2\u7edd|\u62d2\u7d55|\u53d6\u6d88|\u4e0d\u540c\u610f)$/i

export type ExtractedAcpQuestion = {
  questionText: string
  options: string[]
}

/** Extracts plain-text question and offered option labels from a translated ACP question presentation body. */
export function extractAcpQuestionPrompt(
  body: AgentJournalQuestionItem
): ExtractedAcpQuestion | null {
  const questions = agentSessionPromptQuestions(body)
  if (questions.length === 0) {
    return null
  }
  const lines = questions
    .map((q) => {
      const header = q.header?.trim() ?? ''
      const text = q.question.trim()
      return header && text && !text.startsWith(header) ? `${header}: ${text}` : text || header
    })
    .filter(Boolean)
  if (lines.length === 0) {
    return null
  }
  const options =
    questions.length === 1
      ? questions[0]!.options.map((opt) => opt.label.trim()).filter(Boolean)
      : []
  return { questionText: lines.join('\n'), options }
}

function stripRecommendedSuffix(label: string): string {
  return label.replace(/\s*\(Recommended\)\s*$/i, '').trim()
}

function matchOptionId(
  question: AgentJournalQuestion,
  rawAnswer: string
): string | null {
  const trimmed = rawAnswer.trim()
  if (!trimmed || question.options.length === 0) {
    return null
  }
  const lower = trimmed.toLowerCase()

  // 1. Exact ID or exact label (with or without "(Recommended)").
  for (const opt of question.options) {
    const label = stripRecommendedSuffix(opt.label).toLowerCase()
    if (opt.id.toLowerCase() === lower || opt.label.trim().toLowerCase() === lower || label === lower) {
      return opt.id
    }
  }
  // 2. Boolean / Yes-No match for two-choice prompts.
  if (AFFIRMATIVE_RE.test(trimmed)) {
    const yesOpt = question.options.find((opt) => AFFIRMATIVE_RE.test(stripRecommendedSuffix(opt.label)))
    if (yesOpt) {
      return yesOpt.id
    }
  }
  if (NEGATIVE_RE.test(trimmed)) {
    const noOpt = question.options.find((opt) => NEGATIVE_RE.test(stripRecommendedSuffix(opt.label)))
    if (noOpt) {
      return noOpt.id
    }
  }
  // 3. Unique substring match (either answer contains option label or option label contains answer).
  const matches = question.options.filter((opt) => {
    const label = stripRecommendedSuffix(opt.label).toLowerCase()
    return label.length >= 2 && (lower.includes(label) || (lower.length >= 2 && label.includes(lower)))
  })
  return matches.length === 1 ? matches[0]!.id : null
}

/**
 * Converts a plain delegator/owner text answer into an `AgentSessionPromptResponse` acceptable
 * by `presentation.reply(...)`. Returns `null` when a choice-only prompt cannot match any option.
 */
export function buildAcpPromptResponseFromText(
  body: AgentJournalQuestionItem,
  answerText: string
): AgentSessionPromptResponse | null {
  const trimmed = answerText.trim()
  if (!trimmed) {
    return null
  }
  const questions = agentSessionPromptQuestions(body)
  if (questions.length === 0) {
    return null
  }

  // Legacy single-choice `interaction_*` permission items without grouped `questions` accept `{ kind: 'option', optionId }`.
  if (!body.questions && body.options.length > 0 && !body.freeTextQuestionId) {
    const matched = matchOptionId(questions[0]!, trimmed)
    return matched ? { kind: 'option', optionId: matched } : null
  }

  const answers: AgentSessionQuestionAnswer[] = []
  let anyAnswered = false
  for (const question of questions) {
    const matchedOption = matchOptionId(question, trimmed)
    if (matchedOption) {
      answers.push({ questionId: question.id, optionIds: [matchedOption] })
      anyAnswered = true
      continue
    }
    if (question.freeTextQuestionId) {
      answers.push({ questionId: question.id, optionIds: [], other: trimmed })
      anyAnswered = true
      continue
    }
    if (question.skippable) {
      answers.push({ questionId: question.id, optionIds: [] })
      continue
    }
    return null
  }
  return anyAnswered ? { kind: 'answers', answers } : null
}

/**
 * Intercepts a translated ACP question prompt via `employeeActions.askDelegator` inside `underReview`.
 * Returns `{ handled: true, reply }` when answered/refused/cancelled, or `{ handled: false }` when
 * the prompt belongs to the employee's own owner chat and should open an in-chat card as usual.
 */
export async function tryRouteAcpEmployeeQuestion(input: {
  presentation: AcpRequestPresentation
  employeeActions: AcpEmployeeActions
  signal: AbortSignal
  underReview: <T>(
    agentSignal: AbortSignal,
    decide: (signal: AbortSignal) => Promise<T>
  ) => Promise<{ decided: T } | null>
}): Promise<{ handled: true; reply: unknown } | { handled: false }> {
  if (input.presentation.body.kind !== 'question' || !input.employeeActions.canAskDelegator) {
    return { handled: false }
  }
  const questionBody = input.presentation.body
  const extracted = extractAcpQuestionPrompt(questionBody)
  if (!extracted) {
    return { handled: false }
  }
  const review = await input.underReview(input.signal, (signal) =>
    input.employeeActions
      .askDelegator(extracted.questionText, extracted.options, signal)
      .catch((error: unknown) => {
        console.warn('[employee-actions] ACP delegation question failed; falling back to chat', error)
        return { handled: false as const }
      })
  )
  if (review === null || input.signal.aborted) {
    return { handled: true, reply: input.presentation.reply(null) }
  }
  if (!review.decided.handled) {
    return { handled: false }
  }
  const text =
    review.decided.kind === 'answered'
      ? review.decided.answerText
      : review.decided.kind === 'refused'
        ? review.decided.message
        : null
  const response = text ? buildAcpPromptResponseFromText(questionBody, text) : null
  return { handled: true, reply: input.presentation.reply(response) }
}
