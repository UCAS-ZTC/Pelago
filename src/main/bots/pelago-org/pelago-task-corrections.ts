// What an employee can learn from the work they handed in: where it was sent back, and why.
//
// Before, every accepted task went into the nightly tidy-up as words of the owner, those this employee had given to
// others too. That filled memories with delivery notes, and nobody works better for knowing what was delivered.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'

const MAX_LINES = 6

/** What was wrong with a piece of work, each time it came back; empty when it was right at once. */
export const whySentBack = ({ revisionHistory }: Pick<PelagoDelegationRecord, 'revisionHistory'>): string =>
  (revisionHistory ?? [])
    .map(({ feedback }) => feedback?.trim())
    .filter(Boolean)
    .join(' | ')

export function taskCorrections(
  tasks: readonly Pick<PelagoDelegationRecord, 'assigneeBotId' | 'issuerBotId' | 'title' | 'revisionHistory'>[],
  botId: string,
  since: number
): { by: 'owner' | 'manager'; text: string }[] {
  return tasks
    .filter(({ assigneeBotId }) => assigneeBotId === botId)
    .flatMap(({ issuerBotId, title, revisionHistory }) =>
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
    )
    .toSorted((a, b) => b.at - a.at)
    .slice(0, MAX_LINES)
    .map(({ by, text }) => ({ by, text }))
}
