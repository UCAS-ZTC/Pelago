// Priority-ordered draining of durable deferred @mention relays for a settled group member.
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import type { collectRootRequestHandoffState } from './bot-group-mention-handoff-guard'
import {
  deletePendingMentionRelaysLocked,
  dispatchDeferredMentionRelayLocked
} from './bot-group-mention-relay'
import type { PendingMentionRelayWithFanout } from './bot-group-mention-relay-queue'
import type { BotGroupRuntime } from './bot-group-runtime'

/** Dispatches every eligible colleague @mention relay targeting a just-settled member in priority order. */
export async function drainDeferredMentionRelaysLocked(
  groups: BotGroupRuntime,
  input: {
    groupId: string
    threadId: string | undefined
    rootRequestId: string
    room: BotGroup
    bots: readonly Bot[]
    pendingRelaysForSelf: readonly PendingMentionRelayWithFanout[]
    handoffState: ReturnType<typeof collectRootRequestHandoffState>
    active: (botId: string) => boolean
    excludedFromBotIds?: ReadonlySet<string>
  }
): Promise<BotGroupMessage[]> {
  const { pendingRelaysForSelf, excludedFromBotIds } = input
  if (pendingRelaysForSelf.length === 0) {
    return []
  }
  const excluded =
    excludedFromBotIds && excludedFromBotIds.size > 0
      ? pendingRelaysForSelf.filter((r) => excludedFromBotIds.has(r.fromBotId))
      : []
  if (excluded.length > 0) {
    deletePendingMentionRelaysLocked(groups, {
      groupId: input.groupId,
      threadId: input.threadId,
      rootRequestId: input.rootRequestId,
      relays: excluded
    })
  }
  const eligible =
    excludedFromBotIds && excludedFromBotIds.size > 0
      ? pendingRelaysForSelf.filter((r) => !excludedFromBotIds.has(r.fromBotId))
      : pendingRelaysForSelf
  const scoreOf = (r: PendingMentionRelayWithFanout) =>
    (r.fanoutParentOpId ? 2 : 0) + (r.fromDispatcher === true ? 1 : 0)
  // Dispatch every eligible colleague handoff in priority order (never silently drop sibling @mentions).
  const ordered = [...eligible].toSorted(
    (a, b) => scoreOf(b) - scoreOf(a) || a.completedAt - b.completedAt
  )
  const dispatched: BotGroupMessage[] = []
  const claimedFanouts = new Set<string>()
  for (const relay of ordered) {
    const omitFanoutParent = Boolean(
      relay.fanoutParentOpId && claimedFanouts.has(relay.fanoutParentOpId)
    )
    const nextMsg = await dispatchDeferredMentionRelayLocked(groups, {
      room: input.room,
      bots: input.bots,
      threadId: input.threadId,
      relay,
      handoffState: input.handoffState,
      active: input.active,
      dispatchedCount: dispatched.length,
      omitFanoutParent
    })
    if (!nextMsg) {
      continue
    }
    input.handoffState.directedEdges.add(`${relay.fromBotId}->${relay.targetBotId}`)
    if (relay.fanoutParentOpId && !omitFanoutParent) {
      claimedFanouts.add(relay.fanoutParentOpId)
    }
    dispatched.push(nextMsg)
  }
  if (dispatched.length > 0) {
    groups.changed(input.groupId)
  }
  return dispatched
}
