// Whom a starting turn acts for can only be read once the chat holds that turn.
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { holdsOutsideWords } from '../../shared/ztc-bots/pelago-outside-words'
import type { JournalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import { markTurnReadExternalContent } from '../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { requireStructuredHost } from './bot-chat-session'
import { botTurnFor } from './bot-turn-for'
import { isRootTurnRecord } from './bot-turn-messages'

const RECORD_TIMEOUT_MS = 5_000
const RECORD_POLL_MS = 15

type TurnReads = Pick<JournalSqlReads, 'operationWindow'>

/** The message that opened the chat's newest turn, once that turn is this one and the message is there too. */
async function openerOfNewestTurn(
  reads: TurnReads,
  turnId: string
): Promise<AgentJournalRenderItem['body'] | null> {
  const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
  const row = snapshot.items.findLast(isRootTurnRecord)
  const turn = row ? readAgentJournalTurn(row.body) : null
  return turn?.turnId === turnId && turn.userItemId !== undefined
    ? (snapshot.items.find((item) => item.itemId === turn.userItemId)?.body ?? null)
    : null
}

/** A starting turn's row is saved in the background. Until it lands, the newest turn is the one
 *  before it, whose sender may be someone else. False when it did not land in time. */
export async function waitForTurnRecord(
  reads: TurnReads,
  turnId: string,
  timeoutMs = RECORD_TIMEOUT_MS
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!(await openerOfNewestTurn(reads, turnId))) {
    if (Date.now() >= deadline) {
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, RECORD_POLL_MS))
  }
  return true
}

/** Whether the chat holds this turn, so that a read of whom it acts for reads this one. */
export async function isTurnRecorded(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string
): Promise<boolean> {
  try {
    const host = await requireStructuredHost(runtime)
    if (await waitForTurnRecord(await host.journalReads(sessionId), turnId)) {
      return true
    }
    console.warn(`[bots] turn ${turnId} was not saved in time; it does not act for the owner`)
  } catch (error) {
    console.warn('[bots] could not read whether a turn was saved', error)
  }
  return false
}

/** Whether this very turn acts for the owner; never the answer of the turn before it. */
export async function ownerActsInTurn(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string
): Promise<boolean> {
  if (!(await isTurnRecorded(runtime, sessionId, turnId))) {
    return false
  }
  if ((await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })) !== 'owner') {
    return false
  }
  return noteOutsideWords(runtime, sessionId, turnId)
}

/** A turn whose message may hold a stranger's words keeps to the limits of one that read a web page. False when the
 *  message cannot be read: then nobody knows whose words they are. */
async function noteOutsideWords(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string
): Promise<boolean> {
  try {
    const host = await requireStructuredHost(runtime)
    const opener = await openerOfNewestTurn(await host.journalReads(sessionId), turnId)
    if (opener?.kind === 'message' && holdsOutsideWords(opener.memorySource)) {
      markTurnReadExternalContent(sessionId, turnId)
    }
    return true
  } catch (error) {
    console.warn('[bots] could not read where the words of a turn came from', error)
    return false
  }
}
