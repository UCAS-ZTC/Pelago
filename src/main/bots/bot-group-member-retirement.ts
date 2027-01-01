// Member retirement for bot groups: freezes leaving sessions, cleans deferred relays, and converges fan-outs.
import {
  botGroupRoomMembers,
  type BotGroup,
  type BotGroupMember,
  type BotGroupMessage
} from '../../shared/bots/bot-group'
import { requireStructuredHost } from './bot-chat-session'
import { tryConvergeFanoutLocked } from './bot-group-convergence'
import { indexFrozenBotGroupJournal } from './bot-group-frozen-turn-items'
import {
  canConvergeFanoutWithoutPendingRelays,
  dropPendingMentionRelaysForTargetLocked
} from './bot-group-mention-relay-queue'
import { publishMembershipRevocation } from './bot-group-membership-revocation'
import type { BotGroupRuntime } from './bot-group-runtime'

/** Each room remembers the sessions that left it, so its Session History rows still open it. */
function withFormerSessions(previous: BotGroup, next: BotGroup): BotGroup {
  type Room = Pick<BotGroup, 'members' | 'formerSessionIds'>
  const remember = <T extends Room>(room: T, before: Room | undefined): T => {
    const left = (before?.members ?? [])
      .map((member) => member.sessionId)
      .filter((sessionId) => !room.members.some((member) => member.sessionId === sessionId))
    return left.length === 0
      ? room
      : { ...room, formerSessionIds: [...(room.formerSessionIds ?? []), ...left] }
  }
  return {
    ...remember(next, previous),
    ...(next.threads && {
      threads: next.threads.map((thread) =>
        remember(
          thread,
          previous.threads?.find((entry) => entry.id === thread.id)
        )
      )
    })
  }
}

/** Saves `next` as the following revision; members it dropped keep their turns frozen as
 *  they stood, and their sessions close. A default that left falls back to mentions only. */
export async function retireMembers(
  groups: BotGroupRuntime,
  next: BotGroup,
  closeSessions: (groups: BotGroupRuntime, sessions: readonly BotGroupMember[]) => Promise<void>
): Promise<{ group: BotGroup; syntheses: BotGroupMessage[] }> {
  const previous = groups.store.get(next.id)
  const { replyMode } = next
  const group: BotGroup = {
    ...withFormerSessions(previous, next),
    revision: previous.revision + 1,
    replyMode:
      replyMode.kind === 'bot' && !next.members.some((member) => member.botId === replyMode.botId)
        ? { kind: 'mentions' }
        : replyMode
  }
  const kept = new Set(
    botGroupRoomMembers(group)
      .flat()
      .map((member) => member.sessionId)
  )
  const leaving = botGroupRoomMembers(previous)
    .flat()
    .filter((old) => !kept.has(old.sessionId))
  if (leaving.length === 0) {
    groups.store.put(group)
    groups.changed()
    return { group, syntheses: [] }
  }
  const host = await requireStructuredHost(groups.runtime)
  const frozen = new Map<string, ReturnType<typeof indexFrozenBotGroupJournal>>()
  const messages = groups.store.messages(group.id, Number.MAX_SAFE_INTEGER)
  // Track the latest rootRequestId per room/thread so retiring a member never wakes Lead for days-old abandoned fan-outs.
  const latestRootByThread = new Map<string, string>()
  for (const message of messages) {
    const threadKey = message.threadId ?? ''
    if (message.author.kind === 'owner' || message.fromItems || message.fromReports) {
      latestRootByThread.set(threadKey, message.rootRequestId ?? message.id)
    }
  }
  for (const { sessionId } of leaving) {
    // Only the turns the member ran in this room, and the rows that place them.
    const operationIds = messages.flatMap((message) =>
      message.turns.flatMap((turn) => (turn.sessionId === sessionId ? [turn.operationId] : []))
    )
    const { snapshot } = await (
      await host.journalReads(sessionId)
    ).operationWindow({ operationIds })
    frozen.set(sessionId, indexFrozenBotGroupJournal(snapshot))
  }
  const retiredFanouts: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    rootSequence: number
    fanoutParentOpId: string
    triggerBotId: string
    triggerBotName: string
  }[] = []
  groups.store.transaction(() => {
    groups.store.put(group)
    for (const message of groups.store.messages(group.id, Number.MAX_SAFE_INTEGER)) {
      const retired = message.turns.filter((turn) => frozen.has(turn.sessionId))
      if (retired.length === 0) {
        continue
      }
      const rootId = message.rootRequestId ?? message.id
      const unsettledRetired = retired.find(
        (turn) =>
          turn.handedOff === undefined &&
          turn.error === undefined &&
          turn.reply === undefined &&
          !turn.revoked
      )
      if (
        message.fanoutParentOpId &&
        unsettledRetired &&
        latestRootByThread.get(message.threadId ?? '') === rootId
      ) {
        retiredFanouts.push({
          groupId: message.groupId,
          threadId: message.threadId,
          rootRequestId: rootId,
          rootSequence: message.rootSequence ?? message.sequence,
          fanoutParentOpId: message.fanoutParentOpId,
          triggerBotId: unsettledRetired.botId,
          triggerBotName: unsettledRetired.botName
        })
      }
      // A retired turn is owed nothing more, so its pending send goes with it.
      groups.store.delivered(retired.map((turn) => turn.operationId))
      groups.store.update({
        ...message,
        turns: message.turns.map((turn) => {
          const read = frozen.get(turn.sessionId)
          return read
            ? {
                ...turn,
                revoked: true,
                frozenItems: read(turn.operationId, turn.workerDispatchIds)
              }
            : turn
        })
      })
    }
  })
  const bots = groups.runtime.bots.list()
  const leavingBotIds = new Set(leaving.map((member) => member.botId))
  for (const leavingBotId of leavingBotIds) {
    const dropped = dropPendingMentionRelaysForTargetLocked(groups, {
      groupId: group.id,
      allThreads: true,
      targetBotId: leavingBotId
    })
    const botName = bots.find((bot) => bot.id === leavingBotId)?.name ?? leavingBotId
    for (const ref of dropped) {
      if (latestRootByThread.get(ref.threadId ?? '') === ref.rootRequestId) {
        retiredFanouts.push({
          groupId: ref.groupId,
          threadId: ref.threadId,
          rootRequestId: ref.rootRequestId,
          rootSequence: ref.rootSequence,
          fanoutParentOpId: ref.fanoutParentOpId,
          triggerBotId: leavingBotId,
          triggerBotName: botName
        })
      }
    }
  }
  publishMembershipRevocation(leaving)
  await closeSessions(groups, leaving)
  const syntheses: BotGroupMessage[] = []
  const seenFanouts = new Set<string>()
  for (const fanout of retiredFanouts) {
    if (seenFanouts.has(fanout.fanoutParentOpId)) {
      continue
    }
    seenFanouts.add(fanout.fanoutParentOpId)
    if (!canConvergeFanoutWithoutPendingRelays(groups, fanout)) {
      continue
    }
    const synthesis = await tryConvergeFanoutLocked(groups, fanout).catch(() => null)
    if (synthesis) {
      syntheses.push(synthesis)
    }
  }
  groups.changed()
  return { group, syntheses }
}
