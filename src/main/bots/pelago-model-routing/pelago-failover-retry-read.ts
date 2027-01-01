// What may be sent again after a turn ran out of quota, read from the whole turn.
//
// The record a failed request carries holds only the turn and its error line: neither the owner's message nor what the
// turn had already done. Judged by that, no message could ever be sent again, and the owner was asked to repeat it.
import { journalTurnAnsweredMessages } from '../../../shared/agent-session/journal/journal-turn-answered-messages'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { readJournalTurnOpenerRows } from '../../native-chat/agent-session-journal/journal-turn-opener-rows'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { extractSafeFailoverRetryContext, type FailoverAutoRetryContext } from './pelago-failover-retry-context'

/** Null when it is not the newest turn any more, when it had done something already, or when it cannot be read. */
export async function safeRetryOfTurn(
  host: Pick<StructuredAgentSessionHost, 'journalReads'> | null,
  sessionId: string,
  turnItemId: string
): Promise<FailoverAutoRetryContext | null> {
  try {
    const reads = await host?.journalReads(sessionId)
    if (!reads) {
      return null
    }
    const { snapshot } = await reads.operationWindow({ latestTurns: 1, withoutToolOutput: true })
    const turn = snapshot.items.find((item) => item.itemId === turnItemId)
    if (!turn) {
      return null
    }
    const named = readAgentJournalTurn(turn.body)?.userItemId
    const { openerIds } = await readJournalTurnOpenerRows(reads, [turn])
    const openerId = named ? (openerIds.get(named) ?? named) : null
    const opener = snapshot.items.find((item) => item.itemId === openerId)
    return extractSafeFailoverRetryContext({
      turnItemId,
      turnItems: snapshot.items.filter(
        ({ turnScope }) => turnScope?.kind === 'turn' && turnScope.turnItemId === turnItemId
      ),
      openerMessages: journalTurnAnsweredMessages(snapshot, opener, turnItemId),
      submissions: snapshot.submissions,
      allItems: snapshot.items
    })
  } catch (error) {
    console.warn('[pelago-failover] could not read what to send again', error)
    return null
  }
}
