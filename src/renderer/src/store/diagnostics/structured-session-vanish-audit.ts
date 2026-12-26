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

function toVanishEntry(item: AgentJournalRenderItem): JournalVanishEntry {
  return {
    id: item.itemId,
    persisted: true,
    sequence: item.sequence,
    item
  }
}

function transitionContextForAction(
  prevState: StructuredAgentSessionState,
  nextState: StructuredAgentSessionState,
  action: StructuredAgentSessionAction,
  sessionId: string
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
  if (action.type === 'event' && action.event.type === 'batch') {
    return {
      sessionId,
      reason: 'batch',
      tombstonedIds: new Set(action.event.batch.removedItemIds),
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  if (action.type === 'event' && action.event.type === 'snapshot') {
    return {
      sessionId,
      reason: 'snapshot',
      tombstonedIds: new Set(action.event.page.removedItemIds),
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  if (action.type === 'history-page') {
    return {
      sessionId,
      reason: 'history-page',
      tombstonedIds: new Set(action.page.removedItemIds),
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  if (action.type === 'older-page') {
    return {
      sessionId,
      reason: 'older-page',
      tombstonedIds: new Set(action.page.removedItemIds),
      hasOlderAfterTransition: nextState.hasOlder
    }
  }
  return { sessionId, reason: 'batch', hasOlderAfterTransition: nextState.hasOlder }
}

/** Audits one structured-session reducer transition, self-healing vanished non-tombstoned items without identity churn. */
export function auditStructuredSessionTransition(
  prevState: StructuredAgentSessionState,
  nextState: StructuredAgentSessionState,
  action: StructuredAgentSessionAction,
  sessionId: string,
  guard: VanishGuard = desktopVanishGuard
): StructuredAgentSessionState {
  if (nextState === prevState || nextState.items === prevState.items) {
    return nextState
  }
  const ctx = transitionContextForAction(prevState, nextState, action, sessionId)
  const result = guard.observeTransition(
    prevState.items.map(toVanishEntry),
    nextState.items.map(toVanishEntry),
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
