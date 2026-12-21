import { botGroupRemoteKey, botGroupRoom } from '../../shared/bots/bot-group'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { requireStructuredHost } from './bot-chat-session'
import { tryConvergeFanoutLocked } from './bot-group-convergence'
import { deliverTurn } from './bot-group-delivery'
import type { BotGroupRuntime } from './bot-group-runtime'

/** The cutoff and the cancels are one room operation, so a send at the new revision cannot start
 *  a turn that a late cancel then stops. */
export async function stopBotGroup(
  groups: BotGroupRuntime,
  groupId: string,
  botId?: string,
  threadId?: string
) {
  const { cancelResults, syntheses } = await runKeyedSerializedOperation(
    groups.queues,
    groupId,
    async () => {
      const group = groups.store.get(groupId)
      const previous = botGroupRoom(group, threadId)
      const sequence = groups.store.roomMessages(groupId, threadId, 1)[0]?.sequence ?? 0
      const stopping = (member: { botId: string }) => !botId || member.botId === botId
      const members = previous.members.map((member) =>
        stopping(member) ? { ...member, stoppedThroughSequence: sequence } : member
      )
      // Remote members can't be stopped from here: their unanswered asks only say so.
      for (const message of groups.store.roomMessages(groupId, threadId, 40)) {
        const stops = (ask: NonNullable<typeof message.remoteAsks>[number]) =>
          !ask.reply && !ask.stopped && stopping({ botId: botGroupRemoteKey(ask) })
        if (message.remoteAsks?.some(stops)) {
          groups.store.update({
            ...message,
            remoteAsks: message.remoteAsks.map((ask) =>
              stops(ask) ? { ...ask, stopped: true as const } : ask
            )
          })
        }
      }
      groups.store.put({
        ...group,
        revision: group.revision + 1,
        ...(threadId
          ? {
              threads: group.threads?.map((thread) =>
                thread.id === threadId ? { ...thread, members } : thread
              )
            }
          : { members })
      })
      groups.changed(group.id)
      const host = await requireStructuredHost(groups.runtime)
      const settledCancels = await Promise.allSettled(
        previous.members.filter(stopping).map(async ({ sessionId }) => {
          const expectedRuntimeFence =
            host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence
          return host.cancel(
            { callerKey: `bot-group-stop:${groupId}` },
            {
              envelope: {
                sessionId,
                clientOperationId: mintAgentSessionOperationId(Date.now()),
                expectedRuntimeFence,
                payloadFingerprint: structuredAgentSessionPayloadFingerprint({
                  method: 'agentSession.cancel',
                  sessionId,
                  fields: {}
                })
              }
            }
          )
        })
      )
      const cancelResults = settledCancels.flatMap((entry) =>
        entry.status === 'fulfilled' ? [entry.value] : []
      )
      // When stopping ONLY a single specialist (leaving Lead active), converge any fan-out waiting on it.
      const syntheses: import('../../shared/bots/bot-group').BotGroupMessage[] = []
      if (botId) {
        const seenFanouts = new Set<string>()
        const recent = groups.store.roomMessages(groupId, threadId, 40)
        for (let i = recent.length - 1; i >= 0; i -= 1) {
          const msg = recent[i]!
          if (!msg.fanoutParentOpId || seenFanouts.has(msg.fanoutParentOpId)) {
            continue
          }
          const stoppedTurn = msg.turns.find(
            (t) =>
              t.botId === botId &&
              t.reply === undefined &&
              t.error === undefined &&
              t.handedOff === undefined &&
              !t.revoked
          )
          if (!stoppedTurn) {
            continue
          }
          seenFanouts.add(msg.fanoutParentOpId)
          const synthesis = await tryConvergeFanoutLocked(groups, {
            groupId: msg.groupId,
            threadId: msg.threadId,
            rootRequestId: msg.rootRequestId ?? msg.id,
            rootSequence: msg.rootSequence ?? msg.sequence,
            fanoutParentOpId: msg.fanoutParentOpId,
            triggerBotId: stoppedTurn.botId,
            triggerBotName: stoppedTurn.botName
          }).catch(() => null)
          if (synthesis) {
            syntheses.push(synthesis)
          }
        }
      }
      return { cancelResults, syntheses }
    }
  )
  for (const synthesis of syntheses) {
    for (const synthesisTurn of synthesis.turns) {
      void deliverTurn(groups, synthesis, synthesisTurn)
    }
  }
  return cancelResults
}
