// Adapter connecting structured-session reducer transitions to the desktop VanishGuard diagnostic probe.
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  StructuredAgentSessionAction,
  StructuredAgentSessionState
} from '../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import {
  desktopVanishGuard,
  type VanishGuard,
  type VanishGuardMessage,
  type VanishGuardTransitionContext
} from './vanish-guard'

type JournalVanishEntry = VanishGuardMessage & { item: AgentJournalRenderItem }

function isLiveStreamingItem(item: AgentJournalRenderItem): boolean {
  const { body } = item
  if (body.kind === 'message' || body.kind === 'tool-call' || body.kind === 'turn') {
    return body.state === 'running'
  }
  return false
}

function toVanishEntry(
  item: AgentJournalRenderItem,
  cursorSequence?: number
): JournalVanishEntry {
  const uncommitted =
    isLiveStreamingItem(item) ||
    (typeof cursorSequence === 'number' && item.sequence > cursorSequence)
  return {
    id: item.itemId,
    persisted: !uncommitted,
    sequence: item.sequence,
    item
  }
}

function recordExplicitTombstones(
  guard: VanishGuard,
  sessionId: string,
  removedItemIds: readonly string[] | undefined
): ReadonlySet<string> | undefined {
  if (!removedItemIds || removedItemIds.length === 0) {
    return undefined
  }
  const set = new Set<string>()
  for (const id of removedItemIds) {
    guard.markTombstone(sessionId, id)
    set.add(id)
  }
  return set
}

function transitionContextForAction(
  prevState: StructuredAgentSessionState,
  nextState: StructuredAgentSessionState,
  action: StructuredAgentSessionAction,
  sessionId: string,
  guard: VanishGuard
): VanishGuardTransitionContext {
  if (action.type === 'trim-history') {
    return { sessionId, reason: 'history-trim', hasOlderAfterTransition: nextState.hasOlder }
  }
  if (
    (action.type === 'event' && action.event.type === 'reset') ||
    (prevState.epoch !== null && nextState.epoch !== null && prevState.epoch !== nextState.epoch)
  ) {
    return { sessionId, reason: 'reset', hasOlderAfterTransition: nextState.hasOlder }
  }
  const prevCursorSequence = prevState.cursor?.sequence
  if (action.type === 'event' && action.event.type === 'batch') {
    const tombstonedIds = recordExplicitTombstones(
      guard,
      sessionId,
      action.event.batch.removedItemIds
    )
    return {
      sessionId,
      reason: 'batch',
      tombstonedIds,
      prevCursorSequence,
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  if (action.type === 'event' && action.event.type === 'snapshot') {
    const page = action.event.page
    const tombstonedIds = recordExplicitTombstones(guard, sessionId, page.removedItemIds)
    const pageCursor = page.liveCursor ?? page.window.nextCursor
    const sameEpoch = prevState.epoch !== null && prevState.epoch === page.epoch
    return {
      sessionId,
      reason: 'snapshot',
      tombstonedIds,
      prevCursorSequence,
      ...(sameEpoch ? { authoritativeCursorSequence: pageCursor.sequence } : {}),
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  if (action.type === 'history-page') {
    const page = action.page
    const tombstonedIds = recordExplicitTombstones(guard, sessionId, page.removedItemIds)
    const pageCursor = page.liveCursor ?? page.window.nextCursor
    const sameEpoch = prevState.epoch !== null && prevState.epoch === page.epoch
    return {
      sessionId,
      reason: 'history-page',
      tombstonedIds,
      prevCursorSequence,
      ...(sameEpoch ? { authoritativeCursorSequence: pageCursor.sequence } : {}),
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  if (action.type === 'older-page') {
    const tombstonedIds = recordExplicitTombstones(guard, sessionId, action.page.removedItemIds)
    return {
      sessionId,
      reason: 'older-page',
      tombstonedIds,
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  return { sessionId, reason: 'batch', prevCursorSequence, hasOlderAfterTransition: nextState.hasOlder }
}

/** Audits one structured-session reducer transition, self-healing vanished non-tombstoned items without identity churn. */
export function auditStructuredSessionTransition(
  prevState: StructuredAgentSessionState,
  nextState: StructuredAgentSessionState,
  action: StructuredAgentSessionAction,
  sessionId: string,
  guard: VanishGuard = desktopVanishGuard
): StructuredAgentSessionState {
  if (nextState === prevState) {
    return nextState
  }
  const ctx = transitionContextForAction(prevState, nextState, action, sessionId, guard)
  if (nextState.items === prevState.items) {
    return nextState
  }
  const prevCursorSeq = prevState.cursor?.sequence
  const nextCursorSeq = nextState.cursor?.sequence
  const result = guard.observeTransition(
    prevState.items.map((item) => toVanishEntry(item, prevCursorSeq)),
    nextState.items.map((item) => toVanishEntry(item, nextCursorSeq)),
    ctx
  )
  if (result.vanishedIds.length === 0) {
    return nextState
  }
  return {
    ...nextState,
    items: result.healedMessages.map((entry) => entry.item)
  }
}
