// Links human owner replies in a War Room back to an active unresolved clarification checkpoint.
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import { parseBotGroupSendMentions } from '../../shared/bots/bot-group-mentions'
import { resolveFanoutParent } from './bot-group-convergence'
import {
  buildCheckpointFromWake,
  hasSynthesisForOp,
  isBotActiveMember,
  resolveTipClarificationWake,
  type ActiveClarificationCheckpoint
} from './bot-group-owner-clarification-checkpoints'
import type { BotGroupStore } from './bot-group-store'
import { isUntrustedRootPost } from './bot-group-turn-body'

export type OwnerClarificationResolution =
  | {
      kind: 'specialist_answer'
      audience: string[]
      messageFields: Pick<
        BotGroupMessage,
        'rootRequestId' | 'rootSequence' | 'fanoutParentOpId' | 'clarificationRound'
      >
    }
  | {
      kind: 'lead_answer'
      audience: string[]
      messageFields: Pick<
        BotGroupMessage,
        | 'rootRequestId'
        | 'rootSequence'
        | 'clarificationWake'
        | 'clarificationRound'
        | 'clarificationSourceOpId'
        | 'clarificationPendingBotIds'
        | 'clarificationPendingNames'
        | 'convergedFrom'
      >
    }

function buildCheckpointFromFanoutOp(
  store: BotGroupStore,
  group: Pick<BotGroup, 'id' | 'members'>,
  threadId: string | undefined,
  bots: readonly Bot[],
  fanoutOpId: string
): ActiveClarificationCheckpoint | null {
  const existingWake = store.message(`clarification:${fanoutOpId}`)
  if (existingWake) {
    return buildCheckpointFromWake(
      store,
      group,
      threadId,
      bots,
      resolveTipClarificationWake(store, existingWake)
    )
  }
  if (hasSynthesisForOp(store, fanoutOpId)) {
    return null
  }
  const parent = resolveFanoutParent(store, fanoutOpId)
  if (!parent || parent.parentMessage.groupId !== group.id || parent.parentMessage.threadId !== threadId) {
    return null
  }
  const rootRequestId = parent.parentMessage.rootRequestId ?? parent.parentMessage.id
  const root = store.message(rootRequestId)
  if (!root) {
    return null
  }
  const rootSequence = parent.parentMessage.rootSequence ?? root.sequence
  if (!isBotActiveMember(group, bots, parent.parentTurn.botId, rootSequence)) {
    return null
  }
  const related = store.rootMessages(group.id, threadId, rootRequestId)
  if (related.some((entry) => entry.synthesis === true && entry.sequence >= parent.parentMessage.sequence)) {
    return null
  }
  const latestByBot = new Map<string, BotGroupMessage['turns'][number]>()
  for (const entry of related) {
    if (entry.fanoutParentOpId === fanoutOpId) {
      for (const turn of entry.turns) {
        latestByBot.set(turn.botId, turn)
      }
    }
  }
  const pendingBotIds: string[] = []
  const pendingNames: string[] = []
  for (const turn of latestByBot.values()) {
    if (turn.clarificationNeeded && !turn.revoked && isBotActiveMember(group, bots, turn.botId, rootSequence)) {
      pendingBotIds.push(turn.botId)
      pendingNames.push(turn.botName)
    }
  }
  if (pendingBotIds.length === 0) {
    return null
  }
  return {
    rootRequestId,
    rootSequence,
    sourceFanoutOpId: fanoutOpId,
    wakeMessage: null,
    leadBotId: parent.parentTurn.botId,
    pendingBotIds,
    pendingNames,
    clarificationRound: parent.parentMessage.clarificationRound ?? 1,
    leadSettledWithoutDispatch: false
  }
}

function findActiveClarificationCheckpoint(
  store: BotGroupStore,
  group: Pick<BotGroup, 'id' | 'members'>,
  threadId: string | undefined,
  bots: readonly Bot[],
  explicitSourceOpId?: string
): { checkpoint: ActiveClarificationCheckpoint; fromExplicit: boolean } | null {
  if (explicitSourceOpId) {
    const directWake = store.operationMessage(explicitSourceOpId)
    if (directWake?.clarificationWake && directWake.groupId === group.id && directWake.threadId === threadId) {
      const tipWake = resolveTipClarificationWake(store, directWake)
      const fromWake = buildCheckpointFromWake(store, group, threadId, bots, tipWake)
      if (fromWake) {
        return { checkpoint: fromWake, fromExplicit: true }
      }
    }
    const fromOp = buildCheckpointFromFanoutOp(store, group, threadId, bots, explicitSourceOpId)
    if (fromOp) {
      return { checkpoint: fromOp, fromExplicit: true }
    }
  }
  // Auto-detect only from trusted owner roots; never jump across an untrusted active checkpoint.
  const recent = store.roomMessages(group.id, threadId, 25)
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const entry = recent[i]!
    if (entry.synthesis || (entry.author.kind === 'owner' && !entry.fanoutParentOpId && !entry.clarificationWake)) {
      return null
    }
    if (entry.clarificationWake) {
      const root = entry.rootRequestId ? store.message(entry.rootRequestId) : null
      if (!root || isUntrustedRootPost(root)) {
        return null
      }
      const found = buildCheckpointFromWake(
        store,
        group,
        threadId,
        bots,
        resolveTipClarificationWake(store, entry)
      )
      if (found) {
        return { checkpoint: found, fromExplicit: false }
      }
    }
    if (entry.fanoutParentOpId && entry.turns.some((turn) => turn.clarificationNeeded)) {
      const root = entry.rootRequestId ? store.message(entry.rootRequestId) : null
      if (!root || isUntrustedRootPost(root)) {
        return null
      }
      const found = buildCheckpointFromFanoutOp(store, group, threadId, bots, entry.fanoutParentOpId)
      if (found) {
        return { checkpoint: found, fromExplicit: false }
      }
    }
  }
  return null
}

/**
 * Resolves whether an incoming human owner post is answering an active War Room clarification
 * checkpoint (either directly to a pending specialist via `@Name` / "Reply to clarify", or back to
 * Lead after Lead escalated the specialist's question to the owner).
 */
export function resolveOwnerClarificationContinuation(input: {
  store: BotGroupStore
  group: BotGroup
  threadId: string | undefined
  bots: readonly Bot[]
  text: string
  explicitSourceOpId?: string
}): OwnerClarificationResolution | null {
  const { store, group, threadId, bots, text, explicitSourceOpId } = input
  const found = findActiveClarificationCheckpoint(store, group, threadId, bots, explicitSourceOpId)
  if (!found) {
    return null
  }
  const { checkpoint, fromExplicit } = found

  // Send-time validation must reject trailing unknown leading @mentions rather than using draft heuristics.
  const parsedAudience = parseBotGroupSendMentions(text, group, bots)
  const explicitMentions = parsedAudience.addressed ? parsedAudience.ids : []
  const pendingSet = new Set(checkpoint.pendingBotIds)

  // Case A: Owner directly addresses one or more pending specialist(s) (e.g. "Reply to clarify" or @Specialist).
  if (explicitMentions.length > 0) {
    const matchedPending = explicitMentions.filter((id) => pendingSet.has(id))
    if (matchedPending.length > 0 && matchedPending.length === explicitMentions.length) {
      const targetParentOpId =
        checkpoint.wakeMessage?.turns[0]?.operationId ?? checkpoint.sourceFanoutOpId
      return {
        kind: 'specialist_answer',
        audience: matchedPending,
        messageFields: {
          rootRequestId: checkpoint.rootRequestId,
          rootSequence: checkpoint.rootSequence,
          fanoutParentOpId: targetParentOpId,
          ...(checkpoint.wakeMessage?.clarificationRound
            ? { clarificationRound: checkpoint.wakeMessage.clarificationRound }
            : {})
        }
      }
    }
    if (
      explicitMentions.length === 1 &&
      explicitMentions[0] === checkpoint.leadBotId &&
      checkpoint.wakeMessage &&
      checkpoint.leadSettledWithoutDispatch
    ) {
      return buildLeadAnswerResolution(checkpoint)
    }
    return null
  }

  // Case B: Never let a stale explicitSourceOpId bypass the recent owner-post barrier for unmentioned text.
  if (fromExplicit) {
    const autoFound = findActiveClarificationCheckpoint(store, group, threadId, bots, undefined)
    if (!autoFound || autoFound.checkpoint.wakeMessage?.id !== checkpoint.wakeMessage?.id) {
      return null
    }
  }
  if (checkpoint.wakeMessage && checkpoint.leadSettledWithoutDispatch) {
    return buildLeadAnswerResolution(checkpoint)
  }
  return null
}

function buildLeadAnswerResolution(
  checkpoint: ActiveClarificationCheckpoint
): OwnerClarificationResolution {
  const wake = checkpoint.wakeMessage!
  return {
    kind: 'lead_answer',
    audience: [checkpoint.leadBotId],
    messageFields: {
      rootRequestId: checkpoint.rootRequestId,
      rootSequence: checkpoint.rootSequence,
      clarificationWake: true,
      clarificationRound: checkpoint.clarificationRound,
      clarificationSourceOpId: checkpoint.sourceFanoutOpId,
      clarificationPendingBotIds: checkpoint.pendingBotIds,
      clarificationPendingNames: checkpoint.pendingNames,
      ...(wake.convergedFrom ? { convergedFrom: wake.convergedFrom } : {})
    }
  }
}
