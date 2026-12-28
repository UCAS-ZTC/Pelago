// Whom a starting turn acts for can only be read once the chat holds that turn.
import { readAgentJournalTurn } from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { JournalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { requireStructuredHost } from './bot-chat-session'
import { botTurnFor } from './bot-turn-for'
import { isRootTurnRecord } from './bot-turn-messages'

const RECORD_TIMEOUT_MS = 5_000
const RECORD_POLL_MS = 15

type TurnReads = Pick<JournalSqlReads, 'operationWindow'>

/** The chat's newest turn is this one, and the message that opened it is there too. */
async function newestTurnIs(reads: TurnReads, turnId: string): Promise<boolean> {
  const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
  const row = snapshot.items.findLast(isRootTurnRecord)
  const turn = row ? readAgentJournalTurn(row.body) : null
  return (
    turn?.turnId === turnId &&
    turn.userItemId !== undefined &&
    snapshot.items.some((item) => item.itemId === turn.userItemId)
  )
}

/** A starting turn's row is saved in the background. Until it lands, the newest turn is the one
 *  before it, whose sender may be someone else. False when it did not land in time. */
export async function waitForTurnRecord(
  reads: TurnReads,
  turnId: string,
  timeoutMs = RECORD_TIMEOUT_MS
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!(await newestTurnIs(reads, turnId))) {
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
  return (
    (await isTurnRecorded(runtime, sessionId, turnId)) &&
    (await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })) === 'owner'
  )
}
