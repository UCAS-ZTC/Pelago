// Whether a turn was opened by a message Pelago sent about work, which nobody watches the way the owner watches
// their own chat.
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-chat-session'
import { isRootTurnRecord } from '../bot-turn-messages'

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

/** Whether what a chat is at now was asked for by an event or a colleague's report. Unknown counts as the owner's,
 *  who would otherwise wait for a file they asked for. */
export async function newestTurnIsWork(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<boolean> {
  try {
    const reads = await (await requireStructuredHost(runtime)).journalReads(sessionId)
    const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
    const row = snapshot.items.findLast(isRootTurnRecord)
    const turnId = row ? readAgentJournalTurn(row.body)?.turnId : undefined
    return turnId !== undefined && workTurnFacts(snapshot, turnId).workTurn === true
  } catch (error) {
    console.warn('[pelago-duty] could not read who asked for a turn', error)
    return false
  }
}
