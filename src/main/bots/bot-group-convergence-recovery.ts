// Failure, pause, and startup recovery for War Room fan-in convergence barriers.
import {
  botGroupCompletedReply,
  botGroupTurnItems,
  botTurnFailureText,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import { requireStructuredHost } from './bot-chat-session'
import type { BotGroupRuntime } from './bot-group-runtime'

const STARTUP_FANOUT_MAX_AGE_MS = 24 * 60 * 60 * 1_000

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

function isGroupBotsEnabled(groups: BotGroupRuntime): boolean {
  const bots = groups.runtime.bots as { enabled?: () => boolean }
  return typeof bots.enabled === 'function' ? bots.enabled() : true
}

function isUnsettledTurn(turn: BotGroupTurn): boolean {
  return turn.reply === undefined && turn.error === undefined && turn.handedOff === undefined && !turn.revoked
}

function isTurnIdleForReconcile(groups: BotGroupRuntime, operationId: string): boolean {
  return !groups.deliveries.has(operationId) && groups.store.pendingContext(operationId) === null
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
    if (!matchedMessage.fanoutParentOpId) {
      return null
    }
    return tryConverge(groups, {
      groupId: matchedMessage.groupId,
      threadId: matchedMessage.threadId,
      rootRequestId: matchedMessage.rootRequestId ?? matchedMessage.id,
      rootSequence: matchedMessage.rootSequence ?? matchedMessage.sequence,
      fanoutParentOpId: matchedMessage.fanoutParentOpId,
      triggerBotId: matchedTurn.botId,
      triggerBotName: matchedTurn.botName
    })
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
          const synthesis = await tryConverge(groups, {
            groupId: msg.groupId,
            threadId: msg.threadId,
            rootRequestId: msg.rootRequestId ?? msg.id,
            rootSequence: msg.rootSequence ?? msg.sequence,
            fanoutParentOpId: msg.fanoutParentOpId,
            triggerBotId: pausedTurn.botId,
            triggerBotName: pausedTurn.botName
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

async function patchUnsettledTurnLocked(
  groups: BotGroupRuntime,
  msg: BotGroupMessage,
  operationId: string,
  patch: Partial<BotGroupTurn>,
  notifyChanged: boolean
): Promise<BotGroupMessage | null> {
  return runKeyedSerializedOperation(groups.queues, msg.groupId, async () => {
    if (!isTurnIdleForReconcile(groups, operationId)) {
      return null
    }
    const latest = groups.store.message(msg.id)
    const liveTurn = latest?.turns.find((c) => c.operationId === operationId)
    if (!latest || !liveTurn || !isUnsettledTurn(liveTurn)) {
      return null
    }
    const next: BotGroupMessage = {
      ...latest,
      turns: latest.turns.map((candidate) =>
        candidate.operationId === operationId ? { ...candidate, ...patch } : candidate
      )
    }
    groups.store.update(next)
    if (notifyChanged) {
      groups.changed(msg.groupId)
    }
    return next
  })
}

/** Bounded startup reconciliation for recent (<24h) War Room fan-outs interrupted by a host restart. */
export async function reconcileStartupFanoutConvergenceWith(
  groups: BotGroupRuntime,
  isCurrent: () => boolean,
  callbacks: {
    handOff: (
      message: BotGroupMessage,
      turn: BotGroupTurn,
      reply: { full: string; saved: string }
    ) => Promise<void>
    deliver: (message: BotGroupMessage, turn: BotGroupTurn) => Promise<unknown>
    reserveAfterSettlement: (
      groups: BotGroupRuntime,
      messageId: string,
      operationId: string
    ) => Promise<BotGroupMessage | null>
  }
): Promise<void> {
  if (!isGroupBotsEnabled(groups)) {
    return
  }
  const cutoffMs = Date.now() - STARTUP_FANOUT_MAX_AGE_MS
  let host: Awaited<ReturnType<typeof requireStructuredHost>> | null = null
  try {
    host = await requireStructuredHost(groups.runtime)
  } catch {
    return
  }
  for (const group of groups.store.list()) {
    if (!isCurrent() || isHostShuttingDown()) {
      return
    }
    const threadIds: (string | undefined)[] = [undefined, ...(group.threads ?? []).map((t) => t.id)]
    for (const threadId of threadIds) {
      if (!isCurrent() || isHostShuttingDown()) {
        return
      }
      const checkedFanouts = new Map<string, { messageId: string; operationId: string }>()
      for (const msg of groups.store.roomMessages(group.id, threadId, 40)) {
        if (
          !msg.fanoutParentOpId ||
          msg.createdAt < cutoffMs ||
          groups.store.message(`synthesis:${msg.fanoutParentOpId}`) ||
          groups.store.message(`clarification:${msg.fanoutParentOpId}`)
        ) {
          continue
        }
        for (const turn of msg.turns) {
          checkedFanouts.set(msg.fanoutParentOpId, { messageId: msg.id, operationId: turn.operationId })
          if (
            turn.reply !== undefined &&
            turn.reply !== null &&
            turn.handedOff === undefined &&
            turn.error === undefined &&
            !turn.revoked
          ) {
            await callbacks.handOff(msg, turn, { full: turn.reply, saved: turn.reply }).catch(() => undefined)
            continue
          }
          if (!isUnsettledTurn(turn) || !isTurnIdleForReconcile(groups, turn.operationId)) {
            continue
          }
          try {
            const { snapshot } = await (
              await host.journalReads(turn.sessionId)
            ).operationWindow({ operationIds: [turn.operationId], withoutToolOutput: true })
            const items = botGroupTurnItems(snapshot, turn.operationId, turn.workerDispatchIds)
            const turnItem = items.find((item) => item.body.kind === 'turn')
            const hasEndedTurn = turnItem?.body.kind === 'turn' && turnItem.body.state !== 'running'
            const hasLiveSubmission = snapshot.submissions.some(
              (sub) =>
                (sub.clientMessageId === turn.operationId ||
                  sub.queuedMessageId === turn.operationId) &&
                ((sub.dispatchState === 'pending' && !sub.recovered) ||
                  (sub.dispatchState === 'accepted' && !hasEndedTurn))
            )
            if (hasLiveSubmission) {
              continue
            }
            const finished = botGroupCompletedReply(items)
            if (finished) {
              const updated = await patchUnsettledTurnLocked(
                groups,
                msg,
                turn.operationId,
                { reply: finished.text },
                false
              )
              if (updated) {
                await callbacks.handOff(updated, turn, {
                  full: finished.full,
                  saved: finished.text
                })
              }
              continue
            }
            if (turnItem?.body.kind === 'turn' && turnItem.body.state === 'running') {
              continue
            }
            const failureText =
              botTurnFailureText(items) ?? 'Interrupted before completion (host restart).'
            await patchUnsettledTurnLocked(
              groups,
              msg,
              turn.operationId,
              { error: failureText },
              true
            )
          } catch {
            // Best-effort recovery; never crash startup.
          }
        }
      }
      // Crash window #2: all siblings settled before synthesis/clarification wake was appended.
      for (const [fanoutOpId, ref] of checkedFanouts) {
        if (
          groups.store.message(`synthesis:${fanoutOpId}`) ||
          groups.store.message(`clarification:${fanoutOpId}`)
        ) {
          continue
        }
        const nextMsg = await callbacks
          .reserveAfterSettlement(groups, ref.messageId, ref.operationId)
          .catch(() => null)
        if (nextMsg) {
          for (const nextTurn of nextMsg.turns) {
            void callbacks.deliver(nextMsg, nextTurn)
          }
        }
      }
    }
  }
}
