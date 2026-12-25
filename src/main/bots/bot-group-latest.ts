// A room's newest post, for its sidebar row, when a member finishes a reply; the owner's send stamps its own.
import {
  botGroupCompletedReply,
  botGroupTurnItems,
  botGroupTurnOperation,
  botTurnFailureText,
  isBotGroupMemberSession
} from '../../shared/bots/bot-group'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { BotGroupReplyIntent } from '../runtime/orchestration/db/bot-groups/bot-group-reply-intents-db'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import { requireStructuredHost } from './bot-chat-session'
import { runtimeBotGroups, type BotGroupRuntime } from './bot-group-runtime'
import { tryConvergeFanoutLocked } from './bot-group-convergence'
import { reserveConvergenceAfterTurnFailureWith } from './bot-group-convergence-recovery'
import { hasPendingMentionRelaysForTarget } from './bot-group-mention-relay-queue'
import { deliverTurn } from './bot-group-delivery'
import { handOffGroupMentions } from './bot-group-mention-handoffs'

/** A member's turn `turnId` ended: if it finished with a reply, that reply is the room's newest
 *  post, unless a post saved after the turn ended is newer. */
export async function noteBotGroupMemberReply(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string
): Promise<void> {
  const groups = isBotGroupMemberSession(sessionId) ? runtimeBotGroups(runtime) : null
  const owner = groups?.store.memberOf(sessionId)
  if (!groups || !owner) {
    return
  }
  // Taken before the await: the reply follows every post already stored and precedes any later one,
  // and follows any reply whose turn ended earlier.
  await settleReply(
    groups,
    {
      sessionId,
      turnId,
      groupId: owner.group.id,
      threadId: owner.threadId,
      after: groups.store.messages(owner.group.id, 1)[0]?.sequence ?? 0,
      reply: groups.store.reserveReplyOrder(),
      endedAt: Date.now()
    },
    false
  )
}

export async function resumeBotGroupReplies(
  groups: BotGroupRuntime,
  isCurrent: () => boolean
): Promise<void> {
  let afterOrder = 0
  while (isCurrent() && !isHostShuttingDown()) {
    const intents = groups.store.pendingReplyIntents(afterOrder)
    if (intents.length === 0) {
      return
    }
    for (const intent of intents) {
      if (!isCurrent() || isHostShuttingDown()) {
        return
      }
      try {
        await settleReply(groups, intent, true)
        groups.store.deleteReplyIntent(intent.reply)
      } catch (error) {
        console.warn('[bot-groups] could not recover a reply', error)
      }
      afterOrder = intent.reply
    }
  }
}

async function settleReply(
  groups: BotGroupRuntime,
  { sessionId, turnId, groupId, threadId, after, reply, endedAt }: BotGroupReplyIntent,
  restoring: boolean
): Promise<void> {
  // The turn this end names, and the rows that place it: a later turn may have ended since.
  const read = async () =>
    (await (await requireStructuredHost(groups.runtime)).journalReads(sessionId)).operationWindow({
      turnIds: [turnId],
      withoutToolOutput: true
    })
  const { snapshot } = await read().catch((error: unknown) => {
    if (!restoring || isHostShuttingDown()) {
      throw error
    }
    return read()
  })
  const row = snapshot.items.find(
    (item) => item.body.kind === 'turn' && item.body.turnId === turnId
  )
  const ended =
    row?.body.kind === 'turn' && row.body.state !== 'running'
      ? { itemId: row.itemId, completed: row.body.state === 'completed' }
      : null
  const operationId = ended ? botGroupTurnOperation(snapshot, ended.itemId) : null
  // Found by its operation, however far back in the room its post is.
  const message = operationId ? groups.store.operationMessage(operationId) : null
  const turn = message?.turns.find(
    (candidate) => candidate.operationId === operationId && candidate.sessionId === sessionId
  )
  if (
    !operationId ||
    !message ||
    !turn ||
    message.groupId !== groupId ||
    message.threadId !== threadId ||
    (restoring && !message.mailFollowUp)
  ) {
    return
  }
  const turnItems = botGroupTurnItems(snapshot, operationId, turn.workerDispatchIds)
  const finished = ended?.completed ? botGroupCompletedReply(turnItems) : null
  const room = groups.store.room(groupId, threadId)
  const rootSequence = message.rootSequence ?? message.sequence
  const memberStopped = !room.members.some(
    (member) =>
      member.sessionId === turn.sessionId && (member.stoppedThroughSequence ?? 0) < rootSequence
  )
  const failureError =
    !finished && !ended?.completed && !memberStopped ? botTurnFailureText(turnItems) : null
  // Saved now, while the chat is open, so later posts never reopen it to quote this reply.
  groups.store.update({
    ...message,
    turns: message.turns.map((candidate) =>
      candidate === turn
        ? {
            ...candidate,
            reply: finished?.text ?? null,
            ...(failureError && candidate.error === undefined ? { error: failureError } : {})
          }
        : candidate
    )
  })
  if (!finished) {
    groups.changed(groupId)
    const rootRequestId = message.rootRequestId ?? message.id
    if (
      message.fanoutParentOpId ||
      hasPendingMentionRelaysForTarget(groups, groupId, message.threadId, rootRequestId, turn.botId)
    ) {
      const synthesis = await reserveConvergenceAfterTurnFailureWith(
        groups,
        message.id,
        turn.operationId,
        tryConvergeFanoutLocked
      )
      if (synthesis) {
        for (const synthesisTurn of synthesis.turns) {
          void deliverTurn(groups, synthesis, synthesisTurn)
        }
      }
    }
    return
  }
  groups.store.setLatest(
    groupId,
    { authorName: turn.botName, text: finished.text, at: finished.completedAt ?? endedAt },
    { after, reply }
  )
  // Always notify the room so transcript and live shared workspace files refresh immediately.
  groups.changed(groupId)
  await handOffGroupMentions(groups, message, turn, { full: finished.full, saved: finished.text })
}
