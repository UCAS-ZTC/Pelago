// Whether a turn was opened by a message Pelago sent about work, which nobody watches the way the owner watches
// their own chat.
import type {
  AgentJournalMessageItem,
  AgentJournalSnapshot
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { actsForOwner } from '../../../shared/bots/bot-acts-for'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import { DUTY_CALL_SOURCE, readDutyNotice } from '../../../shared/ztc-events/pelago-duty-message'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botRequestRecord } from '../../runtime/rpc/methods/orchestration/messaging/bot-request-record'
import { requireStructuredHost } from '../bot-chat-session'
import { botRequestIdsOf } from '../bot-request-asker'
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

type TurnSnapshot = Pick<AgentJournalSnapshot, 'items' | 'submissions'>

/** What opened the turn a chat is in now. Null once a person spoke in it: then they are the one to ask. */
function openerWithoutPerson(snapshot: TurnSnapshot): AgentJournalMessageItem | null {
  const newest = snapshot.items.findLast(isRootTurnRecord)
  const [messages = []] = newest ? turnMessages(snapshot.items, snapshot.submissions, [newest]) : []
  const bodies = messages.flatMap(({ body }) => (body.kind === 'message' ? [body] : []))
  return bodies.some(saidByPerson) ? null : (bodies[0] ?? null)
}

/** What an employee was called to put right in the turn a chat is in now, in one line. Null as well when the call holds
 *  words from outside: then the owner is the one to ask. */
export function dutyOfTurn(snapshot: TurnSnapshot): string | null {
  const call = openerWithoutPerson(snapshot)
  if (call?.memorySource !== DUTY_CALL_SOURCE) {
    return null
  }
  const text = call.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
  const matter = readDutyNotice(text)?.text.split('\n').find((line) => line.startsWith('- '))
  return matter?.slice(2).trim() || null
}

/** What a colleague asked for in the turn a chat is in now: who, and the subject of their message. Null when a request in
 *  it began outside the company, or came from another computer. */
export function colleagueRequestOfTurn(
  runtime: Pick<OrcaRuntimeService, 'bots' | 'getOrchestrationDb'>,
  snapshot: TurnSnapshot
): string | null {
  const mail = openerWithoutPerson(snapshot)
  if (!mail?.from) {
    return null
  }
  const db = runtime.getOrchestrationDb()
  const ids = botRequestIdsOf(mail, (id) => db.getBotRequest(id) !== undefined)
  const names = ids.map((id) => {
    const record = botRequestRecord(db, id)
    const isOurs =
      record !== null && !record.origin && Array.isArray(record.askers) && actsForOwner(record.askers)
    return isOurs ? runtime.bots.list().find(({ id: botId }) => botId === record.fromBotId)?.name : undefined
  })
  const [name] = names
  return name && names.every(Boolean) ? `${name}: ${db.getMessageById(ids[0]!)?.subject ?? ''}`.trim() : null
}

/** What a chat does now that nobody sits beside: a scheduled task of its own, something its employee was called to put
 *  right, or what a colleague asked them for. Their manager answers what it asks, as with a task. Unreadable records
 *  leave it with the owner. */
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
    return dutyOfTurn(snapshot) ?? colleagueRequestOfTurn(runtime, snapshot)
  } catch {
    return null
  }
}
