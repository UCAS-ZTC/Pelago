// Whether a turn was opened by a message Pelago sent about work, which nobody watches the way the owner watches
// their own chat.
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import { DUTY_CALL_SOURCE, readDutyNotice } from '../../../shared/ztc-events/pelago-duty-message'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-chat-session'
import { isRootTurnRecord, turnMessages } from '../bot-turn-messages'
import { saidByPerson } from '../pelago-org/pelago-owner-words-of-turn'
import { scheduledTaskOfChat } from '../pelago-org/pelago-unattended-work'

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

/** What an employee was called to put right in the turn a chat is in now, in one line. Null once a person spoke in it,
 *  and when the call holds words from outside: then the owner is the one to ask. */
export function dutyOfTurn(snapshot: Pick<AgentJournalSnapshot, 'items' | 'submissions'>): string | null {
  const newest = snapshot.items.findLast(isRootTurnRecord)
  const [messages = []] = newest ? turnMessages(snapshot.items, snapshot.submissions, [newest]) : []
  const bodies = messages.flatMap(({ body }) => (body.kind === 'message' ? [body] : []))
  const [call] = bodies
  if (call?.memorySource !== DUTY_CALL_SOURCE || bodies.some(saidByPerson)) {
    return null
  }
  const text = call.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
  const matter = readDutyNotice(text)?.text.split('\n').find((line) => line.startsWith('- '))
  return matter?.slice(2).trim() || null
}

/** What a chat does now that nobody sits beside: a scheduled task of its own, or something its employee was called to
 *  put right. Their manager answers what it asks, as with a task. Unreadable records leave it with the owner. */
export async function unattendedWorkOfChat(
  runtime: OrcaRuntimeService,
  sessionId: string,
  botId: string
): Promise<string | null> {
  try {
    const scheduled = scheduledTaskOfChat(runtime, sessionId, botId)
    if (scheduled) {
      return scheduled
    }
    const reads = await (await requireStructuredHost(runtime)).journalReads(sessionId)
    const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
    return dutyOfTurn(snapshot)
  } catch {
    return null
  }
}
