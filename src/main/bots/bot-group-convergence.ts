// War Room fan-in convergence barrier, clarification wakes, dispatcher detection, startup/failure recovery, and notices.
import type { Bot } from '../../shared/bot-types'
import {
  botGroupTurnReplyText,
  type BotGroup,
  type BotGroupHandoffNotice,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { resolveDirectContextProfile } from '../pelago-direct/pelago-direct-context-usage'
import { isModelToolsKnownUnsupported } from '../pelago-direct/pelago-direct-error-recovery'
import {
  MAX_CLARIFICATION_ROUNDS,
  collectAncestorFanoutChain,
  resolveClarificationRound
} from './bot-group-clarification'
import { completedGroupReplies } from './bot-group-completed-replies'
import {
  MAX_CONVERGENCE_FILES,
  buildPinnedConvergenceContext,
  computePerSiblingSynthesisBudget,
  type SiblingTurnStatus,
  type SpillFilePointer
} from './bot-group-convergence-digest'
import {
  reconcileStartupFanoutConvergenceWith,
  reserveConvergenceForPausedBotWith,
  settleFailedGroupSessionTurnWith
} from './bot-group-convergence-recovery'
import { listBotGroupSharedFilesForGroup } from './bot-group-files'
import { collectRootRequestMessages } from './bot-group-mention-handoff-guard'
import type { BotGroupRuntime } from './bot-group-runtime'
import type { BotGroupStore } from './bot-group-store'
import {
  TRANSCRIPT_SPILL_SUBDIR,
  readSpillBodyText,
  resolveExistingSpillFullPath,
  spillBotGroupReplyTranscript
} from './bot-group-transcript-spill'
import { isUntrustedRootPost } from './bot-group-turn-body'
import { reserveGroupTurns } from './bot-group-turn-reservation'

function isGroupBotsEnabled(groups: BotGroupRuntime): boolean {
  const bots = groups.runtime.bots as { enabled?: () => boolean }
  return typeof bots.enabled === 'function' ? bots.enabled() : true
}

function isMemberActiveForRoot(
  room: Pick<BotGroup, 'members'>,
  bots: readonly Pick<Bot, 'id' | 'paused'>[],
  botId: string,
  rootSequence: number,
  sessionId?: string
): boolean {
  const member = room.members.find(
    (entry) =>
      entry.botId === botId &&
      (sessionId === undefined || entry.sessionId === sessionId) &&
      (entry.stoppedThroughSequence ?? 0) < rootSequence
  )
  if (!member) {
    return false
  }
  return bots.some((bot) => bot.id === botId && !bot.paused)
}

/**
 * Determines whether `speakerBotId` acts as a dispatcher/lead in `room` whose outward `@mention`
 * fan-out should automatically converge back once all fanned-out branches settle.
 * Ordinary peer-to-peer rooms (`replyMode: 'mentions'` with regular members) return `false`.
 */
export async function isWarRoomDispatcher(
  groups: BotGroupRuntime,
  room: Pick<BotGroup, 'id' | 'replyMode'>,
  bots: readonly Bot[],
  speakerBotId: string
): Promise<boolean> {
  if (room.replyMode.kind === 'bot' && room.replyMode.botId === speakerBotId) {
    return true
  }
  const speaker = bots.find((bot) => bot.id === speakerBotId)
  if (speaker) {
    const role = normalizeBotOrg(speaker).role
    if (role === 'chief' || role === 'lead') {
      return true
    }
  }
  const pelagoOrg = (
    groups.runtime as {
      pelagoOrg?: {
        getGroupMeta?: (groupId: string) => Promise<{ leaderBotId?: string | null } | null>
        listDepartments?: () => Promise<
          readonly { linkedGroupId?: string | null; headBotId?: string | null }[]
        >
      }
    }
  ).pelagoOrg
  if (!pelagoOrg) {
    return false
  }
  const groupMeta = await pelagoOrg.getGroupMeta?.(room.id).catch(() => null)
  if (groupMeta?.leaderBotId === speakerBotId) {
    return true
  }
  const departments = (await pelagoOrg.listDepartments?.().catch(() => [])) ?? []
  const linkedDept = departments.find((dept) => dept.linkedGroupId === room.id)
  return linkedDept?.headBotId === speakerBotId
}

/** Resolves the dispatcher message and turn behind a fan-out batch. */
export function resolveFanoutParent(
  store: BotGroupStore,
  fanoutParentOpId: string | undefined
): { parentMessage: BotGroupMessage; parentTurn: BotGroupTurn } | null {
  if (!fanoutParentOpId) {
    return null
  }
  const parentMessage = store.operationMessage(fanoutParentOpId)
  const parentTurn = parentMessage?.turns.find((turn) => turn.operationId === fanoutParentOpId)
  if (!parentMessage || !parentTurn) {
    return null
  }
  return { parentMessage, parentTurn }
}

/**
 * Appends a lightweight, idempotent system notice (`turns: []`) explaining why an automated
 * mention hand-off was not dispatched. Must run inside `groups.queues` for `groupId`.
 */
export function appendHandoffNoticeLocked(
  groups: BotGroupRuntime,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    rootSequence: number
    operationId: string
    notice: BotGroupHandoffNotice
  }
): BotGroupMessage | null {
  const uniqueTargets = [
    ...new Set(input.notice.targetNames.map((name) => name.trim()).filter(Boolean))
  ].slice(0, 32)
  if (uniqueTargets.length === 0) {
    return null
  }
  const id = `notice:${input.operationId}:${input.notice.reason}`
  if (groups.store.message(id)) {
    return null
  }
  const notice: BotGroupHandoffNotice = {
    ...input.notice,
    targetNames: uniqueTargets
  }
  const summaryText =
    notice.reason === 'hop_limit'
      ? `Handoff limit reached (${notice.maxHops ?? 3} hops): ${notice.speakerName} mentioned ${uniqueTargets.join(', ')}.`
      : notice.reason === 'synthesis_locked'
        ? `Synthesis turn locked: ${notice.speakerName} mentioned ${uniqueTargets.join(', ')} without starting another relay.`
        : notice.reason === 'member_paused'
          ? `Paused member(s) skipped: ${notice.speakerName} mentioned ${uniqueTargets.join(', ')}.`
          : notice.reason === 'clarification_limit'
            ? `Clarification round limit reached (${notice.maxRounds ?? MAX_CLARIFICATION_ROUNDS} rounds): ${notice.speakerName} proceeded to final synthesis for ${uniqueTargets.join(', ')}.`
            : notice.reason === 'clarification_scope'
              ? `Clarification checkpoint scope: ${notice.speakerName} mentioned non-pending member(s) ${uniqueTargets.join(', ')}, not woken automatically.`
              : `Loop guard skipped already-visited member(s): ${notice.speakerName} mentioned ${uniqueTargets.join(', ')}.`
  return groups.store.append({
    id,
    groupId: input.groupId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    rootRequestId: input.rootRequestId,
    rootSequence: input.rootSequence,
    author: { kind: 'bot', id: notice.speakerBotId, name: notice.speakerName },
    text: summaryText,
    createdAt: Date.now(),
    handoffNotice: notice,
    turns: []
  })
}

/**
 * Classifies whether a sibling turn in a fan-out batch has settled.
 * Priority: explicit error -> handed-off (needs_clarification / completed / empty) -> revoked -> stopped/paused -> empty.
 */
export function classifySettledSiblingTurn(
  turn: BotGroupTurn,
  room: Pick<BotGroup, 'members'>,
  bots: readonly Pick<Bot, 'id' | 'paused'>[],
  rootSequence: number
): SiblingTurnStatus | null {
  if (turn.error !== undefined) {
    return {
      operationId: turn.operationId,
      botId: turn.botId,
      botName: turn.botName,
      outcome: 'error',
      detail: turn.error.slice(0, 240)
    }
  }
  if (turn.handedOff !== undefined) {
    if (turn.clarificationNeeded) {
      return {
        operationId: turn.operationId,
        botId: turn.botId,
        botName: turn.botName,
        outcome: 'needs_clarification',
        detail: turn.clarificationQuestion,
        ...(turn.fullReplyPath ? { fullReplyPath: turn.fullReplyPath } : {})
      }
    }
    return {
      operationId: turn.operationId,
      botId: turn.botId,
      botName: turn.botName,
      outcome: turn.reply === null ? 'empty' : 'completed',
      ...(turn.fullReplyPath ? { fullReplyPath: turn.fullReplyPath } : {})
    }
  }
  if (turn.revoked) {
    return {
      operationId: turn.operationId,
      botId: turn.botId,
      botName: turn.botName,
      outcome: 'revoked'
    }
  }
  if (!isMemberActiveForRoot(room, bots, turn.botId, rootSequence, turn.sessionId)) {
    return {
      operationId: turn.operationId,
      botId: turn.botId,
      botName: turn.botName,
      outcome: 'stopped_or_paused'
    }
  }
  if (turn.reply === null) {
    return {
      operationId: turn.operationId,
      botId: turn.botId,
      botName: turn.botName,
      outcome: 'empty'
    }
  }
  return null
}

/**
 * Checks whether every sibling branch of `fanoutParentOpId` has settled; if so, reserves either:
 * - a non-terminal Lead `clarificationWake` when >=1 sibling asked for clarification and rounds remain, or
 * - a single terminal `synthesis: true` turn back to the dispatcher (with lossless spill pointers and
 *   cross-zone channel + department deliverables).
 * MUST be invoked inside `runKeyedSerializedOperation(groups.queues, groupId, ...)`.
 */
export async function tryConvergeFanoutLocked(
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
): Promise<BotGroupMessage | null> {
  const {
    groupId,
    threadId,
    rootRequestId,
    rootSequence,
    fanoutParentOpId,
    triggerBotId,
    triggerBotName
  } = input
  const synthesisId = `synthesis:${fanoutParentOpId}`
  const clarificationId = `clarification:${fanoutParentOpId}`
  if (groups.store.message(synthesisId) || groups.store.message(clarificationId)) {
    return null
  }
  const root = groups.store.message(rootRequestId)
  if (!root || !startsBotGroupRequest(root)) {
    return null
  }
  const parent = resolveFanoutParent(groups.store, fanoutParentOpId)
  if (
    !parent ||
    parent.parentMessage.synthesis ||
    parent.parentMessage.groupId !== groupId ||
    parent.parentMessage.threadId !== threadId
  ) {
    return null
  }
  if (!isGroupBotsEnabled(groups)) {
    return null
  }
  const room = groups.store.room(groupId, threadId)
  const bots = groups.runtime.bots.list()
  const { parentMessage, parentTurn } = parent
  if (!isMemberActiveForRoot(room, bots, parentTurn.botId, rootSequence, parentTurn.sessionId)) {
    return null
  }
  // If an Owner Case A reply settled while Lead's clarificationWake turn is still running, wait for Lead to settle.
  if (
    parentMessage.clarificationWake &&
    parentTurn.handedOff === undefined &&
    parentTurn.error === undefined &&
    !parentTurn.revoked
  ) {
    return null
  }

  const related = collectRootRequestMessages(
    groups.store,
    groupId,
    threadId,
    rootRequestId,
    rootSequence,
    root
  )
  const siblings = related
    .filter((entry) => entry.fanoutParentOpId === fanoutParentOpId && entry.turns.length > 0)
    .toSorted((left, right) => left.sequence - right.sequence)
  if (siblings.length === 0) {
    return null
  }

  const latestByBotId = new Map<string, { status: SiblingTurnStatus; turn: BotGroupTurn }>()
  let maxSiblingHop = 1
  for (const sibling of siblings) {
    if ((sibling.handoffs ?? 1) > maxSiblingHop) {
      maxSiblingHop = sibling.handoffs ?? 1
    }
    for (const siblingTurn of sibling.turns) {
      const classified = classifySettledSiblingTurn(siblingTurn, room, bots, rootSequence)
      if (!classified) {
        return null
      }
      latestByBotId.set(siblingTurn.botId, { status: classified, turn: siblingTurn })
    }
  }
  const currentStatuses: SiblingTurnStatus[] = []
  const currentSiblingBotIds = new Set<string>()
  const activeClarificationBotIds = new Set<string>()
  for (const [botId, entry] of latestByBotId) {
    currentStatuses.push(entry.status)
    currentSiblingBotIds.add(botId)
    if (
      entry.status.outcome === 'needs_clarification' &&
      !entry.turn.revoked &&
      isMemberActiveForRoot(room, bots, botId, rootSequence, entry.turn.sessionId)
    ) {
      activeClarificationBotIds.add(botId)
    }
  }

  const { earliestFanoutCreatedAt, priorSiblings } = collectAncestorFanoutChain(
    groups.store,
    parentMessage,
    related,
    currentSiblingBotIds
  )
  const priorStatuses: SiblingTurnStatus[] = []
  for (const { turn } of priorSiblings) {
    const classified = classifySettledSiblingTurn(turn, room, bots, rootSequence)
    if (!classified) {
      continue
    }
    priorStatuses.push(classified)
    if (
      classified.outcome === 'needs_clarification' &&
      !turn.revoked &&
      isMemberActiveForRoot(room, bots, turn.botId, rootSequence, turn.sessionId)
    ) {
      activeClarificationBotIds.add(turn.botId)
    }
  }
  const combinedStatuses: SiblingTurnStatus[] = [...priorStatuses, ...currentStatuses]
  const clarificationNeededStatuses = combinedStatuses.filter(
    (entry) => entry.outcome === 'needs_clarification' && activeClarificationBotIds.has(entry.botId)
  )
  const priorClarificationRounds = resolveClarificationRound(parentMessage, related)
  const shouldClarifyWake =
    clarificationNeededStatuses.length > 0 && priorClarificationRounds < MAX_CLARIFICATION_ROUNDS
  const clarificationLimitReached =
    clarificationNeededStatuses.length > 0 && priorClarificationRounds >= MAX_CLARIFICATION_ROUNDS
  const nextClarificationRound = priorClarificationRounds + 1
  const allSiblingMessages: BotGroupMessage[] = [
    ...priorSiblings.map(({ message }) => message),
    ...siblings
  ]
  const messageIdByOpId = new Map<string, string>()
  for (const sibling of allSiblingMessages) {
    for (const siblingTurn of sibling.turns) {
      messageIdByOpId.set(siblingTurn.operationId, sibling.id)
    }
  }

  const { turns, contexts } = await reserveGroupTurns(groups, room, threadId, bots, [
    parentTurn.botId
  ])
  const dispatcherTurn = turns[0]
  if (!dispatcherTurn) {
    return null
  }

  // Resolve all sibling replies directly (across current + ancestor rounds so nothing is dropped).
  const resolvedReplies = await completedGroupReplies(groups, allSiblingMessages).catch(
    () => new Map<string, string>()
  )
  for (const sibling of allSiblingMessages) {
    for (const siblingTurn of sibling.turns) {
      if (!resolvedReplies.has(siblingTurn.operationId)) {
        const direct = botGroupTurnReplyText(siblingTurn.reply, siblingTurn.answer)
        if (direct) {
          resolvedReplies.set(siblingTurn.operationId, direct)
        }
      }
    }
  }

  const trustedOwnerRoot = !isUntrustedRootPost(root)
  const parentBot = bots.find((b) => b.id === parentTurn.botId)
  const parentContextProfile =
    parentBot?.modelFabric?.providerId && parentBot?.modelFabric?.modelId
      ? await resolveDirectContextProfile(
          parentBot.modelFabric.providerId,
          parentBot.modelFabric.modelId,
          getHostModelFabricProviderStore()
        ).catch(() => null)
      : null
  const parentContextMaxChars =
    parentContextProfile && parentContextProfile.contextWindowTokens <= 16_384
      ? Math.max(5_000, Math.floor(parentContextProfile.contextWindowTokens * 1.1))
      : parentContextProfile && parentContextProfile.contextWindowTokens <= 32_768
        ? 16_000
        : undefined
  const spillPointers = new Map<string, SpillFilePointer>()
  const newlySpilledTurnPaths = new Map<string, string>()
  if (trustedOwnerRoot) {
    const withText = combinedStatuses.filter((s) => Boolean(resolvedReplies.get(s.operationId)?.trim()))
    const perSiblingBudget = computePerSiblingSynthesisBudget(withText.length, parentContextMaxChars)
    for (const status of withText) {
      if (status.fullReplyPath) {
        const absPath = await resolveExistingSpillFullPath(
          groups,
          room,
          root,
          status.fullReplyPath
        ).catch(() => null)
        if (absPath) {
          spillPointers.set(status.operationId, {
            relativePath: status.fullReplyPath,
            fullPath: absPath
          })
          // Prefer the lossless on-disk transcript so >16k replies retain both opening summary and closing conclusion.
          const losslessText = await readSpillBodyText(absPath).catch(() => null)
          if (losslessText && losslessText.length > (resolvedReplies.get(status.operationId)?.length ?? 0)) {
            resolvedReplies.set(status.operationId, losslessText)
          }
        }
      } else {
        const fullText = resolvedReplies.get(status.operationId) ?? ''
        if (fullText.length > perSiblingBudget) {
          const spilled = await spillBotGroupReplyTranscript(
            groups,
            room,
            root,
            {
              botId: status.botId,
              botName: status.botName,
              operationId: status.operationId
            },
            fullText
          ).catch(() => null)
          if (spilled) {
            spillPointers.set(status.operationId, spilled)
            newlySpilledTurnPaths.set(status.operationId, spilled.relativePath)
          }
        }
      }
    }
  }

  const sharedFilesResult = await listBotGroupSharedFilesForGroup(groups.runtime, room, {
    limit: MAX_CONVERGENCE_FILES,
    sinceMs: earliestFanoutCreatedAt,
    includeFullPath: trustedOwnerRoot,
    includeDepartmentDeliverables: trustedOwnerRoot,
    authorizedForBotId: parentTurn.botId,
    excludeSubdirs: [TRANSCRIPT_SPILL_SUBDIR]
  }).catch(() => ({ files: [], truncated: false, folderExists: false }))

  const existingContext = contexts.get(dispatcherTurn.operationId) ?? '[]'
  contexts.set(
    dispatcherTurn.operationId,
    buildPinnedConvergenceContext({
      mode: shouldClarifyWake ? 'clarification' : 'synthesis',
      existingContextJson: existingContext,
      statuses: combinedStatuses,
      siblingReplies: resolvedReplies,
      spillPointers,
      recentFiles: sharedFilesResult.files,
      includeLocalPaths: trustedOwnerRoot,
      clarificationRound: shouldClarifyWake ? nextClarificationRound : undefined,
      clarificationLimitReached,
      ...(parentContextProfile
        ? {
            targetContextWindowTokens: parentContextProfile.contextWindowTokens,
            targetSupportsTools:
              parentContextProfile.supportsTools === 'unknown'
                ? parentBot?.modelFabric
                  ? !isModelToolsKnownUnsupported(
                      parentBot.modelFabric.providerId,
                      parentBot.modelFabric.modelId
                    )
                  : undefined
                : parentContextProfile.supportsTools
          }
        : {})
    })
  )

  const specialistNames = [
    ...new Set(combinedStatuses.map((entry) => entry.botName.trim()).filter(Boolean))
  ].slice(0, 32)
  const pendingBotIds = [
    ...new Set(clarificationNeededStatuses.map((entry) => entry.botId))
  ].slice(0, 32)
  const pendingNames = [
    ...new Set(clarificationNeededStatuses.map((entry) => entry.botName.trim()).filter(Boolean))
  ].slice(0, 32)
  const targetMessageId = shouldClarifyWake ? clarificationId : synthesisId

  let created: BotGroupMessage | null = null
  groups.store.transaction(() => {
    if (groups.store.message(synthesisId) || groups.store.message(clarificationId)) {
      return
    }
    const latestRoom = groups.store.room(groupId, threadId)
    const latestBots = groups.runtime.bots.list()
    if (
      !isGroupBotsEnabled(groups) ||
      !isMemberActiveForRoot(
        latestRoom,
        latestBots,
        parentTurn.botId,
        rootSequence,
        parentTurn.sessionId
      )
    ) {
      return
    }
    if (clarificationLimitReached) {
      appendHandoffNoticeLocked(groups, {
        groupId,
        threadId,
        rootRequestId,
        rootSequence,
        operationId: fanoutParentOpId,
        notice: {
          reason: 'clarification_limit',
          speakerBotId: parentTurn.botId,
          speakerName: parentTurn.botName,
          targetNames: pendingNames,
          maxRounds: MAX_CLARIFICATION_ROUNDS
        }
      })
    }
    for (const [opId, relPath] of newlySpilledTurnPaths) {
      const msgId = messageIdByOpId.get(opId)
      const existingMsg = msgId ? groups.store.message(msgId) : null
      if (existingMsg) {
        groups.store.update({
          ...existingMsg,
          turns: existingMsg.turns.map((candidate) =>
            candidate.operationId === opId && !candidate.fullReplyPath
              ? { ...candidate, fullReplyPath: relPath }
              : candidate
          )
        })
      }
    }
    created = groups.store.append(
      shouldClarifyWake
        ? {
            id: targetMessageId,
            groupId,
            ...(threadId ? { threadId } : {}),
            rootRequestId,
            rootSequence,
            author: { kind: 'bot', id: triggerBotId, name: triggerBotName },
            text: `${pendingNames.join(', ')} asked ${parentTurn.botName} for clarification (round ${nextClarificationRound})`,
            createdAt: Date.now(),
            requester: { id: triggerBotId, name: triggerBotName },
            mentioned: true,
            clarificationWake: true,
            clarificationRound: nextClarificationRound,
            clarificationSourceOpId: fanoutParentOpId,
            clarificationPendingBotIds: pendingBotIds,
            clarificationPendingNames: pendingNames,
            convergedFrom: specialistNames,
            handoffs: maxSiblingHop,
            turns: [dispatcherTurn]
          }
        : {
            id: targetMessageId,
            groupId,
            ...(threadId ? { threadId } : {}),
            rootRequestId,
            rootSequence,
            author: { kind: 'bot', id: triggerBotId, name: triggerBotName },
            text: `${parentTurn.botName} synthesized replies from ${specialistNames.join(', ')}`,
            createdAt: Date.now(),
            requester: { id: triggerBotId, name: triggerBotName },
            mentioned: true,
            synthesis: true,
            convergedFrom: specialistNames,
            handoffs: maxSiblingHop,
            turns: [dispatcherTurn]
          },
      contexts
    )
  })
  if (created) {
    groups.changed(groupId)
  }
  return created
}

/**
 * Acquires the room lock and reserves convergence if a non-reply turn settlement
 * (error, empty finish, or member retirement) completed the final sibling branch of a fan-out.
 * Caller delivers the returned message via `deliverTurn` outside the room lock.
 */
export async function reserveFanoutConvergenceAfterSettlement(
  groups: BotGroupRuntime,
  messageId: string,
  operationId: string
): Promise<BotGroupMessage | null> {
  const initial = groups.store.message(messageId)
  if (!initial?.fanoutParentOpId) {
    return null
  }
  const { groupId, threadId } = initial
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const current = groups.store.message(messageId)
    if (!current?.fanoutParentOpId) {
      return null
    }
    const turn = current.turns.find((candidate) => candidate.operationId === operationId)
    const triggerBotId = turn?.botId ?? (current.author.kind === 'bot' ? current.author.id : '')
    const triggerBotName =
      turn?.botName ?? (current.author.kind === 'bot' ? current.author.name : '')
    if (!triggerBotId || !triggerBotName) {
      return null
    }
    return tryConvergeFanoutLocked(groups, {
      groupId,
      threadId,
      rootRequestId: current.rootRequestId ?? current.id,
      rootSequence: current.rootSequence ?? current.sequence,
      fanoutParentOpId: current.fanoutParentOpId,
      triggerBotId,
      triggerBotName
    })
  })
}

export function settleFailedGroupSessionTurn(
  groups: BotGroupRuntime,
  sessionId: string,
  errorMessage: string
): Promise<BotGroupMessage | null> {
  return settleFailedGroupSessionTurnWith(groups, sessionId, errorMessage, tryConvergeFanoutLocked)
}

export function reserveConvergenceForPausedBot(
  groups: BotGroupRuntime,
  botId: string
): Promise<BotGroupMessage[]> {
  return reserveConvergenceForPausedBotWith(groups, botId, tryConvergeFanoutLocked)
}

export function reconcileStartupFanoutConvergence(
  groups: BotGroupRuntime,
  isCurrent: () => boolean,
  callbacks: {
    handOff: (
      message: BotGroupMessage,
      turn: BotGroupTurn,
      reply: { full: string; saved: string }
    ) => Promise<void>
    deliver: (message: BotGroupMessage, turn: BotGroupTurn) => Promise<unknown>
  }
): Promise<void> {
  return reconcileStartupFanoutConvergenceWith(groups, isCurrent, {
    ...callbacks,
    reserveAfterSettlement: reserveFanoutConvergenceAfterSettlement
  })
}
