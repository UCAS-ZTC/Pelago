import {
  QUEUED_MESSAGE_PAUSED_SEND_FAILED,
  type AgentSessionQueuedMessage,
  type AgentSessionQueuedMessagePausedReason
} from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'

/** Waiting and returned rows only. `paused` is a per-card hold (a failed conversion); a person's
 *  Stop pauses the queue, published once beside it. While the turn takes no input, what is meant
 *  for it is shown as waiting, never as on its way. */
export function computePublishedQueuedMessages(
  rows: readonly QueuedMessageRow[],
  holdsInput: boolean
): AgentSessionQueuedMessage[] {
  const published: AgentSessionQueuedMessage[] = []
  for (const row of rows) {
    if (row.state !== 'waiting' && row.state !== 'returned') {
      continue
    }
    const held = row.state === 'waiting' && row.holdReason !== null
    const steers =
      row.state === 'waiting' &&
      !held &&
      !holdsInput &&
      row.deliveryMode === 'steer' &&
      row.unattended === false &&
      row.body.command === undefined
    let body = row.body
    let itemOwner = row.body.itemOwner
    if (itemOwner !== undefined) {
      const { itemOwner: extracted, ...wireBody } = row.body
      itemOwner = extracted
      body = wireBody
    }
    published.push({
      messageId: row.messageId,
      position: row.position,
      body,
      state: row.state,
      ...(itemOwner ? { itemOwner } : {}),
      ...(held ? { paused: true as const } : {}),
      // Unknown stored reasons remain plain holds.
      ...(held && isPublishedPausedReason(row.holdReason) ? { pausedReason: row.holdReason } : {}),
      ...(row.state === 'returned' ? { returnedReason: row.returnedReason } : {}),
      ...(row.state === 'returned' && row.returnedRejection
        ? { returnedRejection: row.returnedRejection }
        : {}),
      ...(steers ? { steers: true as const } : {})
    })
  }
  return published
}

function isPublishedPausedReason(
  reason: string | null
): reason is AgentSessionQueuedMessagePausedReason {
  return reason === QUEUED_MESSAGE_PAUSED_SEND_FAILED
}
