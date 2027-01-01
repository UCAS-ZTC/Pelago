// An employee asked, went on with what it assumed and hands in. When the answer came meanwhile it stands in the queue of
// the chat until the turn is over: the result would say one thing and the answer another. So the answer is given to the
// employee here, once, before the result counts.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { markDelegationReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { buildDelegationAnswerPrompt } from './pelago-delegation-question-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

/** What was given here already; the message itself still comes with the next turn. */
const given = new BoundedMap<string, true>({ maxEntries: 500 })

/** The answers the running turn has not seen, as the employee reads them; null when there is none. */
export async function answersNotRead(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  sessionId: string | undefined
): Promise<string | null> {
  const turn = sessionId ? ((await deps.readChatTurn?.(sessionId)) ?? null) : null
  if (!sessionId || !turn || turn.startedAt === null) {
    return null
  }
  const since = turn.startedAt
  const asked = await deps.store().listDelegationQuestions({
    delegationId: record.delegationId, askerSessionId: sessionId, direction: 'upward', status: 'answered'
  })
  const news = asked.filter(
    ({ questionId, answerText, answeredAt }) =>
      answerText !== null &&
      (answeredAt ?? 0) >= since &&
      !given.has(questionId) &&
      !turn.told.some((text) => text.includes(questionId))
  )
  if (news.length === 0) {
    return null
  }
  news.forEach(({ questionId }) => given.set(questionId, true))
  const isTainted = (question: (typeof news)[number]): boolean => question.readExternalContent || question.answerReadExternalContent
  if (news.some(isTainted)) {
    markDelegationReadExternalContent(record.delegationId)
  }
  return [
    'Not handed in yet: your question was answered while you worked. Change the result where the answer asks for it, then hand in again.',
    ...news.map((question) =>
      buildDelegationAnswerPrompt({
        question, answererLabel: 'your owner or manager', answerText: question.answerText!, tainted: isTainted(question)
      })
    )
  ].join('\n\n')
}
