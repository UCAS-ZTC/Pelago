// Checkpoint inspection helpers for War Room owner clarification continuations.
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import { MAX_CLARIFICATION_ROUNDS } from './bot-group-clarification'
import type { BotGroupStore } from './bot-group-store'

export type ActiveClarificationCheckpoint = {
  rootRequestId: string
  rootSequence: number
  sourceFanoutOpId: string
  wakeMessage: BotGroupMessage | null
  leadBotId: string
  pendingBotIds: string[]
  pendingNames: string[]
  clarificationRound: number
  leadSettledWithoutDispatch: boolean
}

export function isBotActiveMember(
  group: Pick<BotGroup, 'members'>,
  bots: readonly Bot[],
  botId: string,
  rootSequence: number
): boolean {
  const member = group.members.find(
    (entry) => entry.botId === botId && (entry.stoppedThroughSequence ?? 0) < rootSequence
  )
  return Boolean(member && bots.some((bot) => bot.id === botId && !bot.paused))
}

export function isOpClosed(store: BotGroupStore, opId: string | undefined): boolean {
  return Boolean(opId && (store.message(`synthesis:${opId}`) || store.message(`clarification:${opId}`)))
}

export function hasSynthesisForOp(store: BotGroupStore, opId: string | undefined): boolean {
  return Boolean(opId && store.message(`synthesis:${opId}`))
}

/** Walks forward along superseded `clarification:<leadOpId>` wakes to the active tip wake (cycle-guarded). */
export function resolveTipClarificationWake(
  store: BotGroupStore,
  initialWake: BotGroupMessage
): BotGroupMessage {
  let current = initialWake
  const visited = new Set<string>([current.id])
  for (let steps = 0; steps < MAX_CLARIFICATION_ROUNDS + 2; steps += 1) {
    const leadOpId = current.turns[0]?.operationId
    if (!leadOpId) {
      break
    }
    const nextWake = store.message(`clarification:${leadOpId}`)
    if (!nextWake || !nextWake.clarificationWake || visited.has(nextWake.id)) {
      break
    }
    visited.add(nextWake.id)
    current = nextWake
  }
  return current
}

function hasFollowupSynthesisForRoot(
  store: BotGroupStore,
  groupId: string,
  threadId: string | undefined,
  rootRequestId: string,
  afterSequence: number
): boolean {
  return store
    .rootMessages(groupId, threadId, rootRequestId)
    .some((entry) => entry.synthesis === true && entry.sequence >= afterSequence)
}

export function buildCheckpointFromWake(
  store: BotGroupStore,
  group: Pick<BotGroup, 'id' | 'members'>,
  threadId: string | undefined,
  bots: readonly Bot[],
  wake: BotGroupMessage
): ActiveClarificationCheckpoint | null {
  const leadTurn = wake.turns[0]
  if (!wake.clarificationWake || !wake.clarificationSourceOpId || !wake.rootRequestId || !leadTurn) {
    return null
  }
  const root = store.message(wake.rootRequestId)
  if (!root) {
    return null
  }
  const rootSequence = wake.rootSequence ?? root.sequence
  if (
    !isBotActiveMember(group, bots, leadTurn.botId, rootSequence) ||
    hasSynthesisForOp(store, wake.clarificationSourceOpId) ||
    isOpClosed(store, leadTurn.operationId) ||
    hasFollowupSynthesisForRoot(store, group.id, threadId, wake.rootRequestId, wake.sequence)
  ) {
    return null
  }
  const pendingBotIds = (wake.clarificationPendingBotIds ?? []).filter((id) =>
    isBotActiveMember(group, bots, id, rootSequence)
  )
  const dispatched = new Set(leadTurn.handedOff ?? [])
  const remainingPending = pendingBotIds.filter((id) => !dispatched.has(id))
  if (remainingPending.length === 0) {
    return null
  }
  const botById = new Map(bots.map((bot) => [bot.id, bot]))
  return {
    rootRequestId: wake.rootRequestId,
    rootSequence,
    sourceFanoutOpId: wake.clarificationSourceOpId,
    wakeMessage: wake,
    leadBotId: leadTurn.botId,
    pendingBotIds: remainingPending,
    pendingNames: remainingPending.map((id) => botById.get(id)?.name ?? id),
    clarificationRound: wake.clarificationRound ?? 1,
    leadSettledWithoutDispatch:
      leadTurn.handedOff !== undefined && leadTurn.handedOff.length === 0 && leadTurn.error === undefined
  }
}
