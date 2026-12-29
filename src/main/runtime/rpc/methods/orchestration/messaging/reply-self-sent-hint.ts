// Actionable refusal hints when a caller mistakenly tries to reply to a message they sent themselves.
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { MessageRow } from '../../../../orchestration/db/orchestration-records'
import { MESSAGE_COLUMN_LIST } from '../../../../orchestration/db/row-column-lists'
import { exposeMessageListTimestamps } from '../../../../orchestration/db/utc-timestamp'

function quoteCliTarget(target: string): string {
  return /^[\w.:@/-]+$/.test(target) ? target : `"${target.replace(/["\\$`]/g, '\\$&')}"`
}

/** Finds the newest reply addressed to the caller from the other party in the same message/thread. */
export function findLatestColleagueReplyId(
  db: OrchestrationDb,
  original: MessageRow,
  predicates: {
    isAddressedToCaller: (toHandle: string) => boolean
    isSentByCaller: (fromHandle: string) => boolean
  }
): string | null {
  const threadKey = original.thread_id ?? original.id
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: MESSAGE_COLUMN_LIST matches MessageRow.
  const rows = exposeMessageListTimestamps(
    db.db
      .prepare(
        `SELECT ${MESSAGE_COLUMN_LIST} FROM messages
         WHERE (reply_to = ? OR thread_id = ?)
           AND id != ?
         ORDER BY sequence DESC
         LIMIT 30`
      )
      .all(original.id, threadKey, original.id) as MessageRow[]
  )
  const incoming = rows.filter(
    (row) =>
      predicates.isAddressedToCaller(row.to_handle) && !predicates.isSentByCaller(row.from_handle)
  )
  const directReply = incoming.find((row) => row.reply_to === original.id)
  return (directReply ?? incoming[0])?.id ?? null
}

/** Refusal wording for Pelago Direct's native `teammate_reply` when replying to one's own sent message. */
export function formatTeammateSelfReplyRefusal(
  messageId: string,
  replyId: string | null
): string {
  if (replyId) {
    return `Message "${messageId}" was sent by you, so you cannot reply to your own message. To reply to their answer, use teammate_reply with their reply message ID "${replyId}" (teammate_reply({ message_id: "${replyId}", body: "..." })), or send a new message with teammate_send.`
  }
  return `Message "${messageId}" was sent by you, so you cannot reply to your own message. Wait for their reply and reply to that reply message ID, or send a follow-up with teammate_send.`
}

/** Refusal wording for CLI `orchestration reply` when replying to one's own sent message. */
export function formatCliSelfReplyRefusal(
  messageId: string,
  replyId: string | null,
  sendTarget: string | null
): string {
  const sendCmd = sendTarget
    ? `pelago orchestration send --to ${quoteCliTarget(sendTarget)} --type question --subject "..." --body "..."`
    : 'pelago orchestration send'
  if (replyId) {
    return `Message "${messageId}" was sent by you, so a reply to it was refused and nothing was sent. To reply to their answer, reply to their message ID "${replyId}" (pelago orchestration reply --id ${replyId} --body "..."), or start a new message with ${sendCmd}.`
  }
  return `Message "${messageId}" was sent by you, so a reply to it was refused and nothing was sent. Wait for their reply and reply to its message ID, or send a follow-up with ${sendCmd}.`
}
