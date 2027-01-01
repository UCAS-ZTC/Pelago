// Whether a turn was opened by a message Pelago sent about work, which nobody watches the way the owner watches
// their own chat.
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'

/** A workflow's step and a scheduled run's own follow-up are looked after by the workflow and the schedule. */
const LOOKED_AFTER: ReadonlySet<string> = new Set(['pipeline', 'outcome'])

export type WorkTurnFacts = { workTurn?: true; openedBy?: string }

export function workTurnFacts(
  snapshot: Pick<AgentJournalSnapshot, 'items'>,
  turnId: string
): WorkTurnFacts {
  const turn = snapshot.items.find(({ body }) => body.kind === 'turn' && body.turnId === turnId)?.body
  const openedBy = turn?.kind === 'turn' ? turn.userItemId : undefined
  const opener = openedBy
    ? snapshot.items.find((item) => item.itemId === openedBy)?.body
    : undefined
  const notice = opener?.kind === 'message' ? pelagoWorkNotice(opener) : undefined
  return openedBy && notice && !LOOKED_AFTER.has(notice.mark.origin)
    ? { workTurn: true, openedBy }
    : {}
}
