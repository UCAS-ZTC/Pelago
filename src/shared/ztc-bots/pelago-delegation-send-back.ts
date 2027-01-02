// What an employee answers to work that was sent back. A manager may be wrong about it, and agents that are blamed
// wrongly spoil right work; so the employee can leave the work as it is and say why, and that is no failed revision.
import type { PelagoDelegationRecord } from './pelago-delegation-contract'

/** Where a result keeps the answer; only the host writes it. */
export const SENT_BACK_ANSWER_KEY = 'sentBackAnswer'

export type SentBackAnswer = {
  note: string
  /** The same files with the same content as before it was sent back. */
  leftAsItWas: boolean
}

export function sentBackAnswerOf(resultJson: string | null | undefined): SentBackAnswer | null {
  if (!resultJson?.includes(SENT_BACK_ANSWER_KEY)) {
    return null
  }
  try {
    const result: unknown = JSON.parse(resultJson)
    const answer = typeof result === 'object' && result !== null && SENT_BACK_ANSWER_KEY in result ? result[SENT_BACK_ANSWER_KEY] : null
    return typeof answer === 'object' && answer !== null && 'note' in answer && typeof answer.note === 'string' && answer.note.trim()
      ? { note: answer.note, leftAsItWas: 'leftAsItWas' in answer && answer.leftAsItWas === true }
      : null
  } catch {
    return null
  }
}

/** How many of the revisions count. One that only brought an answer does not; a second answer in a row does, so that two
 *  who do not agree come to somebody who decides. */
export function countedRevisions(
  task: Pick<PelagoDelegationRecord, 'revisionCount' | 'revisionHistory' | 'resultJson'>
): number {
  const sentBack = (task.revisionHistory ?? []).filter(({ rejectedAt, isTooLate }) => rejectedAt !== undefined && isTooLate !== true)
  let free = 0
  let wasFree = false
  for (const { resultJson } of [...sentBack, { resultJson: task.resultJson }]) {
    wasFree = !wasFree && sentBackAnswerOf(resultJson)?.leftAsItWas === true
    free += wasFree ? 1 : 0
  }
  return Math.max(0, task.revisionCount - free)
}
