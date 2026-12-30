// Bridges Codex's built-in `item/tool/requestUserInput` prompt into Pelago's delegation question system
// so answers return inside the exact same Codex turn during an active delegation or workflow step.
import type { EmployeeActionDesk } from '../../../employee-actions/employee-action'
import type { CodexAppServerServerRequest } from '../../app-server/codex-app-server-connection-types'
import { readRecord } from '../../app-server/codex-item-field-readers'
import type { CodexSession } from '../session-lifecycle/codex-structured-session-state'

export type ParsedCodexUserInputPrompt = {
  questionIds: string[]
  questionText: string
  options: string[]
}

/** Extracts question IDs, display text, and offered option labels from `item/tool/requestUserInput` params. */
export function extractCodexUserInputQuestion(params: unknown): ParsedCodexUserInputPrompt | null {
  const rawQuestions = readRecord(params).questions
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return null
  }
  const questionIds: string[] = []
  const promptLines: string[] = []
  const options: string[] = []

  for (const entry of rawQuestions) {
    const rec = readRecord(entry)
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : ''
    if (!id) {
      continue
    }
    questionIds.push(id)
    const header = typeof rec.header === 'string' ? rec.header.trim() : ''
    const qText = typeof rec.question === 'string' ? rec.question.trim() : ''
    const combined = header && qText && header !== qText ? `${header}: ${qText}` : qText || header
    if (combined) {
      promptLines.push(combined)
    }
    if (rawQuestions.length === 1 && Array.isArray(rec.options)) {
      for (const opt of rec.options) {
        const label = typeof readRecord(opt).label === 'string' ? String(readRecord(opt).label).trim() : ''
        if (label) {
          options.push(label)
        }
      }
    }
  }
  if (questionIds.length === 0 || promptLines.length === 0) {
    return null
  }
  return {
    questionIds,
    questionText: promptLines.join('\n'),
    options
  }
}

/** Formats a single plain-text answer into Codex's `{ answers: { [id]: { answers: [text] } } }` reply. */
export function formatCodexUserInputReply(
  questionIds: readonly string[],
  answerText: string
): { answers: Record<string, { answers: string[] }> } {
  const answers: Record<string, { answers: string[] }> = {}
  for (const id of questionIds) {
    answers[id] = { answers: [answerText] }
  }
  return { answers }
}

/** Intercepts Codex's `item/tool/requestUserInput` and routes it through `desk.askDelegator` when applicable. */
export function routeCodexEmployeeUserInput(input: {
  sessionId: string
  session: CodexSession
  request: CodexAppServerServerRequest
  askDelegator: NonNullable<EmployeeActionDesk['askDelegator']>
  signal: AbortSignal
  askInChat: () => void
  onDone: () => void
}): boolean {
  const parsed = extractCodexUserInputQuestion(input.request.params)
  if (!parsed) {
    return false
  }
  const isLive = (): boolean => !input.session.ended && !input.session.connection.closed
  void input
    .askDelegator({
      sessionId: input.sessionId,
      question: parsed.questionText,
      ...(parsed.options.length > 0 ? { options: parsed.options } : {}),
      signal: input.signal
    })
    .catch((error: unknown) => {
      console.warn('[employee-actions] delegation question routing failed; falling back to chat', error)
      return { handled: false as const }
    })
    .then((outcome) => {
      if (input.signal.aborted || !isLive()) {
        return
      }
      if (!outcome.handled) {
        input.askInChat()
        return
      }
      if (outcome.kind === 'answered') {
        input.session.connection.respond(
          input.request.id,
          formatCodexUserInputReply(parsed.questionIds, outcome.answerText)
        )
        return
      }
      if (outcome.kind === 'refused') {
        input.session.connection.respond(
          input.request.id,
          formatCodexUserInputReply(parsed.questionIds, outcome.message)
        )
        return
      }
      input.session.connection.respondWithError(
        input.request.id,
        -32001,
        'The delegation question was closed before it was answered.'
      )
    })
    .finally(() => input.onDone())
  return true
}
