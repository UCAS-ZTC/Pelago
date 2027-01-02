// A question upward, by tool or by command, goes out after a look into what the company has written down on it. What a
// manager asks somebody below about a task is no such question, and neither is one the caller may not ask at all.
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { askDelegationQuestion, type AskDelegationQuestionResult } from './pelago-delegation-questions'

type AskInput = Parameters<typeof askDelegationQuestion>[2]

/** The whole question when it goes upward; null for every other. */
async function questionUpward(deps: PelagoSupervisorDeps, input: AskInput): Promise<string | null> {
  const { callerBot, questionId, delegationId, question } = input
  if (!callerBot) {
    return null
  }
  if (questionId) {
    const open = await deps.store().getDelegationQuestion(questionId)
    return open?.status === 'open' && open.currentTargetBotId === callerBot.id
      ? `${open.questionText}\n${question}`
      : null
  }
  if (delegationId) {
    const task = await deps.store().getDelegation(delegationId)
    return task?.assigneeBotId === callerBot.id ? question : null
  }
  return question
}

export async function askDelegationQuestionNotesFirst(
  deps: PelagoSupervisorDeps,
  now: number,
  input: AskInput
): Promise<AskDelegationQuestionResult> {
  const { callerBot, callerSessionId } = input
  if (callerBot && callerSessionId && deps.notesInsteadOfAsking) {
    const question = await questionUpward(deps, input)
    const notes =
      question &&
      (await deps
        .notesInsteadOfAsking({ bot: callerBot, sessionId: callerSessionId, question })
        .catch(() => null))
    if (notes) {
      return { ok: false, message: notes }
    }
  }
  return askDelegationQuestion(deps, now, input)
}
