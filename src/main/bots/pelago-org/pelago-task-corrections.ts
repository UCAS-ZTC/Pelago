// What an employee can learn from the work they handed in: where it was sent back or put right by the manager, and why.
//
// Before, every accepted task went into the nightly tidy-up as words of the owner, those this employee had given to
// others too. That filled memories with delivery notes, and nobody works better for knowing what was delivered.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-ledger'

const MAX_LINES = 6

/** What was wrong with a piece of work, each time it came back; empty when it was right at once. */
export const whySentBack = ({ revisionHistory }: Pick<PelagoDelegationRecord, 'revisionHistory'>): string =>
  (revisionHistory ?? [])
    .map(({ feedback }) => feedback?.trim())
    .filter(Boolean)
    .join(' | ')

type Task = Pick<PelagoDelegationRecord, 'assigneeBotId' | 'issuerBotId' | 'title' | 'revisionHistory'> &
  Partial<Pick<PelagoDelegationRecord, 'delegationId' | 'resultJson'>>
type Lesson = { at: number; by: 'owner' | 'manager'; text: string }

/** Trifles a manager put right itself and then accepted. */
const putRightIn = ({ delegationId, title, resultJson }: Task, since: number): Lesson[] =>
  (parseDeliverableChecksLedger(resultJson)?.acceptances ?? []).flatMap(({ delegationId: of, acceptedAt, putRight = [], note }) =>
    // The record of a lead also holds what was accepted below it.
    of === delegationId && putRight.length > 0 && note && acceptedAt >= since
      ? [{ at: acceptedAt, by: 'manager' as const, text: `Put something right in your work on "${title}" before accepting it: ${note.slice(0, 500)}` }]
      : []
  )

const sentBackIn = ({ issuerBotId, title, revisionHistory }: Task, since: number): Lesson[] =>
  (revisionHistory ?? []).flatMap(({ feedback, rejectedAt }) =>
    rejectedAt !== undefined && rejectedAt >= since && feedback?.trim()
      ? [
          {
            at: rejectedAt,
            by: issuerBotId === null ? ('owner' as const) : ('manager' as const),
            text: `Sent your work on "${title}" back: ${feedback.trim().slice(0, 500)}`
          }
        ]
      : []
  )

export function taskCorrections(
  tasks: readonly Task[],
  botId: string,
  since: number
): { by: 'owner' | 'manager'; text: string }[] {
  return tasks
    .filter(({ assigneeBotId }) => assigneeBotId === botId)
    .flatMap((task): Lesson[] => [...putRightIn(task, since), ...sentBackIn(task, since)])
    .toSorted((a, b) => b.at - a.at)
    .slice(0, MAX_LINES)
    .map(({ by, text }) => ({ by, text }))
}
