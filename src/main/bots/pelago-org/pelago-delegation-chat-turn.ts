// What the chat record says about the turn that hands in: when it began, what it was told, and whether the work goes on.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { unsettledQueuedMessages } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-queued-stop'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isRestartContinuationMessageText } from '../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { isRootTurnRecord, turnMessages } from '../bot-turn-messages'
import { typedInOrcaByPerson } from '../bot-typed-in-orca'

export type ChatTurnState = {
  turnId: string | null
  startedAt: number | null
  /** The messages of this turn: the one that opened it and those that came in while it ran. */
  told: readonly string[]
  /** Those of them that nothing marks as Pelago's or a program's: a person wrote them in the chat or in the page of the
   *  task. Good enough to look once more, no proof of who it was. */
  added: readonly { id: string; text: string }[]
  /** A turn runs, a message is being handed to the employee, or one waits to open the next turn. */
  isBusy: boolean
}

const textOf = ({ body }: AgentJournalRenderItem): string =>
  body.kind === 'message' ? body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n') : ''

/** The turn `turnId`, else the newest one. Null when the chat is not open or cannot be read. */
export async function readChatTurn(
  sessionId: string,
  turnId?: string
): Promise<ChatTurnState | null> {
  const host = getStructuredAgentSessionHost()
  if (!host?.hasSession(sessionId)) {
    return null
  }
  try {
    const { journal } = await host.conversation(sessionId)
    const { snapshot } = await journal.reads.operationWindow({
      ...(turnId ? { turnIds: [turnId] } : { latestTurns: 1 }),
      turnShape: true
    })
    const row = snapshot.items.findLast(
      (item) => isRootTurnRecord(item) && (!turnId || readAgentJournalTurn(item.body)?.turnId === turnId)
    )
    const turn = row ? readAgentJournalTurn(row.body) : null
    // The rows reach beyond the turn: what opened another one, or was not taken by the employee yet, is none of its messages.
    const notItsOwn = new Set<string>([
      ...snapshot.items.flatMap((item) => {
        const other = item !== row && isRootTurnRecord(item) ? readAgentJournalTurn(item.body) : null
        return other?.userItemId ? [other.userItemId] : []
      }),
      ...snapshot.submissions
        .filter(
          ({ dispatchState, resolvedAt }) =>
            dispatchState !== 'accepted' || (turn?.completedAt != null && resolvedAt !== null && resolvedAt > turn.completedAt)
        )
        .map(({ clientMessageId }) => agentJournalSubmissionKey(clientMessageId))
    ])
    const own = snapshot.items.filter(
      ({ itemId, body }) => body.kind === 'message' && body.role === 'user' && !notItsOwn.has(itemId)
    )
    const waiting = (await unsettledQueuedMessages(journal)).some(
      ({ state, holdReason }) => state === 'waiting' && holdReason === null
    )
    return {
      turnId: turn?.turnId ?? null,
      startedAt: turn?.startedAt ?? null,
      told: own.map(textOf),
      added: (row ? (turnMessages(snapshot.items, snapshot.submissions, [row])[0] ?? []) : [])
        .filter((item) => typedInOrcaByPerson(item, () => true))
        .map((item) => ({ id: item.itemId, text: textOf(item) }))
        .filter(({ text }) => text.trim() !== '' && !text.startsWith('[Pelago') && !isRestartContinuationMessageText(text)),
      isBusy:
        (await host.currentWork(sessionId)).working() ||
        // After a Stop the messages wait for the owner, not for the employee.
        (waiting && (await Promise.resolve(journal.queuedMessages.userStopInForce())) === null)
    }
  } catch (error) {
    console.warn('[pelago-org] the chat record of a task could not be read', error)
    return null
  }
}

type ReadChatTurn = { readChatTurn?: typeof readChatTurn }

/**
 * False for a turn that began before the task was sent back and has not received the message about it: what it hands in
 * answers the round before. Without a readable record it gets the benefit of the doubt.
 */
export async function knowsOfSendBack(
  deps: ReadChatTurn,
  record: PelagoDelegationRecord,
  sessionId: string | null | undefined,
  turnId?: string
): Promise<boolean> {
  const sentBackAt = record.revisionCount > 0 ? record.revisionStartedAt : null
  if (!sentBackAt || !sessionId) {
    return true
  }
  const turn = (await deps.readChatTurn?.(sessionId, turnId)) ?? null
  return (
    turn === null ||
    turn.startedAt === null ||
    turn.startedAt >= sentBackAt ||
    turn.told.some(
      (text) =>
        text.includes(`[Pelago Rework Request (${record.revisionCount}/`) && text.includes(record.delegationId)
    )
  )
}

/** After the end of `turnId`: another turn has begun already, or a message is on its way that will begin one. */
export async function chatGoesOn(
  deps: ReadChatTurn,
  sessionId: string,
  turnId: string | undefined
): Promise<boolean> {
  const newest = (await deps.readChatTurn?.(sessionId)) ?? null
  return (
    newest !== null &&
    (newest.isBusy || (turnId !== undefined && newest.turnId !== null && newest.turnId !== turnId))
  )
}
