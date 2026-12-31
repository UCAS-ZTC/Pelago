// Per-turn group delivery, serialized error recording, and startup crash-recovery replay.
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { rememberColdSendTurnRouting } from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { sendAgentTurn } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import { requireStructuredHost } from './bot-chat-session'
import { tryConvergeFanoutLocked } from './bot-group-convergence'
import { reserveConvergenceAfterTurnFailureWith } from './bot-group-convergence-recovery'
import { resolveBotGroupFolderPath } from './bot-group-files'
import { hasPendingMentionRelaysForTarget } from './bot-group-mention-relay-queue'
import type { BotGroupRuntime } from './bot-group-runtime'
import { botGroupTurnBody, isUntrustedRootPost } from './bot-group-turn-body'
import { assertBotRunWanted, botRunAdmission, type BotRunFields } from './bot-run-message-body'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from './pelago-model-routing/pelago-auto-routing'

export function assertTurnActive(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  run?: BotRunFields
): void {
  assertBotRunWanted(run)
  const group = groups.store.room(message.groupId, message.threadId)
  if (
    !group.members.some(
      (member) =>
        member.sessionId === turn.sessionId &&
        (member.stoppedThroughSequence ?? 0) < (message.rootSequence ?? message.sequence)
    )
  ) {
    throw new BotFailureError('groupTurnInactive')
  }
  const bot = groups.runtime.bots.list().find((bot) => bot.id === turn.botId)
  if (!bot || bot.paused || !groups.runtime.bots.enabled()) {
    throw new BotFailureError('groupBotUnavailable')
  }
}

/** Atomically records a single turn's error inside a SQLite SAVEPOINT without overwriting sibling turns. */
export function recordTurnError(
  groups: BotGroupRuntime,
  messageId: string,
  operationId: string,
  error: unknown
): void {
  const errText = error instanceof Error ? error.message : String(error)
  groups.store.patchTurn(messageId, operationId, (item) => ({
    ...item,
    error: errText,
    ...(error instanceof BotFailureError ? { failure: error.data.botFailure } : {})
  }))
}

/** Records a turn error inside the per-room serialized queue so it never races with mention handoffs. */
export function recordTurnErrorQueued(
  groups: BotGroupRuntime,
  groupId: string,
  messageId: string,
  operationId: string,
  error: unknown
): Promise<void> {
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    recordTurnError(groups, messageId, operationId, error)
  })
}

/** Resolves to the sent body's fingerprint once the member's session took the turn. */
export async function deliverTurn(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  run?: BotRunFields
): Promise<string | undefined> {
  const context = groups.store.pendingContext(turn.operationId)
  if (context === null || groups.deliveries.has(turn.operationId)) {
    return undefined
  }
  groups.deliveries.add(turn.operationId)
  try {
    const host = await requireStructuredHost(groups.runtime)
    if (await (await host.journalReads(turn.sessionId)).operationSent(turn.operationId)) {
      return undefined
    }
    const beforeRun = () => assertTurnActive(groups, message, turn, run)
    beforeRun()
    let original: BotGroupMessage = message
    if (
      (message.mentioned ||
        message.synthesis ||
        message.clarificationWake ||
        Boolean(message.fanoutParentOpId)) &&
      message.rootRequestId
    ) {
      const resolvedRoot = groups.store.message(message.rootRequestId)
      if (!resolvedRoot) {
        throw new BotFailureError('groupRequestUnverifiable')
      }
      original = resolvedRoot
    }
    const groupRecord = groups.store.get(message.groupId)
    const liveRoom = groups.store.room(message.groupId, message.threadId)
    const botById = new Map(groups.runtime.bots.list().map((b) => [b.id, b]))
    const roomMembers = liveRoom.members.flatMap((member) => {
      const b = botById.get(member.botId)
      if (!b) {
        return []
      }
      return [
        {
          name: b.name,
          title: b.org?.title ?? null,
          role: b.org?.role ?? null,
          paused: b.paused,
          isSelf: b.id === turn.botId
        }
      ]
    })
    const sharedWorkspacePath = await resolveBotGroupFolderPath(groups.runtime, groupRecord).catch(
      () => null
    )
    const body = botGroupTurnBody({
      message,
      original,
      botName: turn.botName,
      roomName: groupRecord.name,
      context,
      roomMembers,
      sharedWorkspacePath,
      botAgent: turn.agent,
      run
    })
    const writableRec = host.deps.store.requireWritableRecord(turn.sessionId)
    const runtimeFence = writableRec.lease.runtimeFence
    const turnBot = botById.get(turn.botId)
    // Provenance follows the root request so handoffs, clarifications, and syntheses inherit owner vs external trust.
    const actsForOwner =
      original.author.kind === 'owner' &&
      !isUntrustedRootPost(original) &&
      !run?.memorySource &&
      !run?.triggeredBy
    const isGroupTriageTurn =
      actsForOwner &&
      !message.mentioned &&
      !message.synthesis &&
      !message.clarificationWake &&
      !message.fanoutParentOpId &&
      liveRoom.members.length > 1 &&
      message.turns.length === 1
    let triageModelOpt: Record<string, string> | undefined
    if (turnBot) {
      let routed: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
      try {
        routed = await resolveTaskRouteForBot(groups.runtime, turnBot, {
          role: 'main',
          taskKind: isGroupTriageTurn ? 'group_triage' : 'direct_chat',
          actsForOwner,
          allowSlashTier: actsForOwner && isGroupTriageTurn,
          requiresTools: true,
          activeAgent: writableRec.provider as typeof turnBot.agent,
          activeProviderId:
            writableRec.modelFabric === null
              ? null
              : (writableRec.modelFabric?.providerId ?? turnBot.modelFabric?.providerId ?? null),
          ...(actsForOwner && isGroupTriageTurn
            ? { textHint: message.text, hasImages: (message.images?.length ?? 0) > 0 }
            : {})
        })
      } catch (err) {
        if (err instanceof PelagoPolicyRouteBlockedError) {
          throw err
        }
        routed = null
      }
      if (routed?.applied) {
        if (!host.agentRunning(turn.sessionId)) {
          rememberColdSendTurnRouting(
            turn.sessionId,
            writableRec.provider,
            routed.routingHint,
            runtimeFence
          )
        }
        if (routed.turnModelId) {
          triageModelOpt = { model: routed.turnModelId }
        }
      }
    }
    const outcome = await sendAgentTurn({
      kind: 'structured-session',
      host,
      sessionId: turn.sessionId,
      callerKey: `bot-group:${message.threadId ?? message.groupId}:${turn.botId}`,
      turn: {
        body,
        operationId: turn.operationId,
        expectedRuntimeFence: runtimeFence,
        delivery: 'queue',
        personsMessage: true,
        ...(triageModelOpt ? { executionOptions: triageModelOpt } : {}),
        beforeRun,
        ...botRunAdmission(run, beforeRun, turn.sessionId, turn.operationId, body)
      }
    })
    if (outcome.kind === 'refused') {
      throw new Error(outcome.refusal.message)
    }
    return agentSessionSendBodyFingerprint(turn.sessionId, body)
  } catch (error) {
    await recordTurnErrorQueued(groups, message.groupId, message.id, turn.operationId, error)
    const rootRequestId = message.rootRequestId ?? message.id
    if (
      message.fanoutParentOpId ||
      hasPendingMentionRelaysForTarget(groups, message.groupId, message.threadId, rootRequestId, turn.botId)
    ) {
      void reserveConvergenceAfterTurnFailureWith(
        groups,
        message.id,
        turn.operationId,
        tryConvergeFanoutLocked
      )
        .then((synthesis) => {
          if (synthesis) {
            for (const synthesisTurn of synthesis.turns) {
              void deliverTurn(groups, synthesis, synthesisTurn)
            }
          }
        })
        .catch(() => undefined)
    }
    return undefined
  } finally {
    groups.store.delivered([turn.operationId])
    groups.deliveries.delete(turn.operationId)
    groups.changed(message.groupId)
  }
}

/** At startup: a crash between reservation and native admission replays the same operation. */
export async function resumePendingGroupDeliveries(groups: BotGroupRuntime): Promise<void> {
  if (!groups.runtime.bots.enabled()) {
    return
  }
  await Promise.allSettled(
    groups.store.pending().map(({ message, turn }) => deliverTurn(groups, message, turn))
  )
}
