// Failure, pause, and startup recovery for War Room fan-in convergence barriers.
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import {
  canConvergeFanoutWithoutPendingRelays,
  dropPendingMentionRelaysForTargetLocked
} from './bot-group-mention-relay-queue'
import type { BotGroupRuntime } from './bot-group-runtime'

export { reconcileStartupFanoutConvergenceWith } from './bot-group-startup-reconcile'

type TryConvergeFn = (
  groups: BotGroupRuntime,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    rootSequence: number
    fanoutParentOpId: string
    triggerBotId: string
    triggerBotName: string
  }
) => Promise<BotGroupMessage | null>

function isUnsettledTurn(turn: BotGroupTurn): boolean {
  return turn.reply === undefined && turn.error === undefined && turn.handedOff === undefined && !turn.revoked
}

/** Handles provider/runtime `requestFailed` / `refused-send` for a War Room member session. */
export async function settleFailedGroupSessionTurnWith(
  groups: BotGroupRuntime,
  sessionId: string,
  errorMessage: string,
  tryConverge: TryConvergeFn
): Promise<BotGroupMessage | null> {
  const owner = groups.store.memberOf(sessionId)
  if (!owner) {
    return null
  }
  const { group, threadId } = owner
  return runKeyedSerializedOperation(groups.queues, group.id, async () => {
    const recent = groups.store.roomMessages(group.id, threadId, 40)
    let matchedMessage: BotGroupMessage | null = null
    let matchedTurn: BotGroupTurn | null = null
    for (let i = recent.length - 1; i >= 0; i -= 1) {
      const candidate = recent[i]!
      const turn = candidate.turns.find((t) => t.sessionId === sessionId && isUnsettledTurn(t))
      if (turn) {
        matchedMessage = candidate
        matchedTurn = turn
        break
      }
    }
    if (!matchedMessage || !matchedTurn) {
      return null
    }
    const trimmedError = errorMessage.trim().slice(0, 500) || 'Turn failed before completion.'
    groups.store.update({
      ...matchedMessage,
      turns: matchedMessage.turns.map((item) =>
        item.operationId === matchedTurn.operationId ? { ...item, error: trimmedError } : item
      )
    })
    groups.changed(group.id)
    const rootRequestId = matchedMessage.rootRequestId ?? matchedMessage.id
    const rootSequence = matchedMessage.rootSequence ?? matchedMessage.sequence
    const droppedFanouts = dropPendingMentionRelaysForTargetLocked(groups, {
      groupId: matchedMessage.groupId,
      threadId: matchedMessage.threadId,
      rootRequestId,
      targetBotId: matchedTurn.botId
    })
    const fanoutOpIds = [
      ...new Set([
        ...(matchedMessage.fanoutParentOpId ? [matchedMessage.fanoutParentOpId] : []),
        ...droppedFanouts.map((ref) => ref.fanoutParentOpId)
      ])
    ]
    for (const fanoutParentOpId of fanoutOpIds) {
      const target = {
        groupId: matchedMessage.groupId,
        threadId: matchedMessage.threadId,
        rootRequestId,
        rootSequence,
        fanoutParentOpId
      }
      if (!canConvergeFanoutWithoutPendingRelays(groups, target)) {
        continue
      }
      const synthesis = await tryConverge(groups, {
        ...target,
        triggerBotId: matchedTurn.botId,
        triggerBotName: matchedTurn.botName
      })
      if (synthesis) {
        return synthesis
      }
    }
    return null
  })
}

/** Acquires the room lock, drops any deferred relays for a failed/empty turn, and converges unblocked fan-outs. */
export async function reserveConvergenceAfterTurnFailureWith(
  groups: BotGroupRuntime,
  messageId: string,
  operationId: string,
  tryConverge: TryConvergeFn
): Promise<BotGroupMessage | null> {
  const initial = groups.store.message(messageId)
  if (!initial) {
    return null
  }
  const { groupId, threadId } = initial
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const current = groups.store.message(messageId)
    if (!current) {
      return null
    }
    const turn = current.turns.find((candidate) => candidate.operationId === operationId)
    const triggerBotId = turn?.botId ?? (current.author.kind === 'bot' ? current.author.id : '')
    const triggerBotName =
      turn?.botName ?? (current.author.kind === 'bot' ? current.author.name : '')
    if (!triggerBotId || !triggerBotName) {
      return null
    }
    const rootRequestId = current.rootRequestId ?? current.id
    const rootSequence = current.rootSequence ?? current.sequence
    const droppedFanouts = dropPendingMentionRelaysForTargetLocked(groups, {
      groupId,
      threadId,
      rootRequestId,
      targetBotId: triggerBotId
    })
    const fanoutOpIds = [
      ...new Set([
        ...(current.fanoutParentOpId ? [current.fanoutParentOpId] : []),
        ...droppedFanouts.map((ref) => ref.fanoutParentOpId)
      ])
    ]
    for (const fanoutParentOpId of fanoutOpIds) {
      const target = { groupId, threadId, rootRequestId, rootSequence, fanoutParentOpId }
      if (!canConvergeFanoutWithoutPendingRelays(groups, target)) {
        continue
      }
      const synthesis = await tryConverge(groups, { ...target, triggerBotId, triggerBotName })
      if (synthesis) {
        return synthesis
      }
    }
    return null
  })
}

/** Reserves convergence for any recent unsettled fan-outs blocked on a bot that was just paused. */
export async function reserveConvergenceForPausedBotWith(
  groups: BotGroupRuntime,
  botId: string,
  tryConverge: TryConvergeFn
): Promise<BotGroupMessage[]> {
  const syntheses: BotGroupMessage[] = []
  for (const group of groups.store.list()) {
    const threadIds: (string | undefined)[] = [undefined, ...(group.threads ?? []).map((t) => t.id)]
    const hasBot =
      group.members.some((m) => m.botId === botId) ||
      (group.threads ?? []).some((thread) => thread.members.some((m) => m.botId === botId))
    if (!hasBot) {
      continue
    }
    const groupSyntheses = await runKeyedSerializedOperation(groups.queues, group.id, async () => {
      const created: BotGroupMessage[] = []
      const seenFanouts = new Set<string>()
      for (const threadId of threadIds) {
        for (const msg of groups.store.roomMessages(group.id, threadId, 40).toReversed()) {
          if (!msg.fanoutParentOpId || seenFanouts.has(msg.fanoutParentOpId)) {
            continue
          }
          const pausedTurn = msg.turns.find((t) => t.botId === botId && isUnsettledTurn(t))
          if (!pausedTurn) {
            continue
          }
          seenFanouts.add(msg.fanoutParentOpId)
          const target = {
            groupId: msg.groupId,
            threadId: msg.threadId,
            rootRequestId: msg.rootRequestId ?? msg.id,
            rootSequence: msg.rootSequence ?? msg.sequence,
            fanoutParentOpId: msg.fanoutParentOpId
          }
          if (!canConvergeFanoutWithoutPendingRelays(groups, target)) {
            continue
          }
          const synthesis = await tryConverge(groups, {
            ...target,
            triggerBotId: pausedTurn.botId,
            triggerBotName: pausedTurn.botName
          }).catch(() => null)
          if (synthesis) {
            created.push(synthesis)
          }
        }
        const dropped = dropPendingMentionRelaysForTargetLocked(groups, {
          groupId: group.id,
          threadId,
          targetBotId: botId
        })
        const pausedBotName = groups.runtime.bots.list().find((b) => b.id === botId)?.name ?? botId
        for (const ref of dropped) {
          if (seenFanouts.has(ref.fanoutParentOpId)) {
            continue
          }
          seenFanouts.add(ref.fanoutParentOpId)
          if (!canConvergeFanoutWithoutPendingRelays(groups, ref)) {
            continue
          }
          const synthesis = await tryConverge(groups, {
            ...ref,
            triggerBotId: botId,
            triggerBotName: pausedBotName
          }).catch(() => null)
          if (synthesis) {
            created.push(synthesis)
          }
        }
      }
      return created
    })
    syntheses.push(...groupSyntheses)
  }
  return syntheses
}
