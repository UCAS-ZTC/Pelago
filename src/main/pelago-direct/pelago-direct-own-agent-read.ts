// Allows read-only `pelago agent list|show|read` without approval when host records prove the target
// is this employee's own session or a sub-agent they spawned in the same matter.
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { botOfSession } from '../bots/bot-session-tabs'
import {
  hasSubrunCaller,
  mainSessionOf
} from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { canonicalOrcaSessionId } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import {
  readAgentSessionRecordStore,
  resolveLineageRunningSession,
  type AgentSessionRecordReader
} from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { isOwnAgentListCommand, parseOwnAgentReadTarget } from './pelago-direct-own-agent-command'

export { parseOwnAgentReadTarget }

const WORKER_CHAIN_MAX_DEPTH = 8

/** True when `raw` is a standalone read-only `pelago agent list|show|read` scoped by host records. */
export function isOwnAgentRead(
  raw: string,
  scope: {
    actsForOwner?: boolean
    readOnlyMode?: ReadOnlySessionMode | null
    canReadOwnAgentSession?: (targetSessionId: string) => boolean
  }
): boolean {
  if (
    scope.actsForOwner !== true ||
    scope.readOnlyMode === 'look-around' ||
    scope.readOnlyMode === 'reply-only' ||
    !scope.canReadOwnAgentSession
  ) {
    return false
  }
  if (isOwnAgentListCommand(raw)) {
    return true
  }
  const target = parseOwnAgentReadTarget(raw)
  return target !== null && scope.canReadOwnAgentSession(target)
}

function collectLineageIds(store: AgentSessionRecordReader | null, seedIds: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const id of seedIds) {
    if (!id) {
      continue
    }
    out.add(id)
    if (store) {
      if (isOrcaSessionId(id)) {
        const canon = canonicalOrcaSessionId(id, store)
        if (canon) {
          out.add(canon)
        }
      }
      const running = resolveLineageRunningSession(store, id)
      for (const member of running.lineage) {
        out.add(member)
      }
    }
  }
  return out
}

function isDispatchedWorkerOf(
  runtime: Pick<OrcaRuntimeService, 'getExistingOrchestrationDb'>,
  callerLineage: ReadonlySet<string>,
  targetIds: ReadonlySet<string>
): boolean {
  const db = runtime.getExistingOrchestrationDb?.()
  if (!db || callerLineage.size === 0 || targetIds.size === 0) {
    return false
  }
  const visited = new Set<string>(callerLineage)
  let frontier = [...callerLineage]
  for (let depth = 0; depth < WORKER_CHAIN_MAX_DEPTH && frontier.length > 0; depth += 1) {
    const next: string[] = []
    for (const link of db.listDispatchLinksCreatedByAny({ orcaSessionIds: frontier, paneKeys: [] })) {
      const assignee = link.assigneeOrcaSessionId
      if (!assignee) {
        continue
      }
      if (targetIds.has(assignee)) {
        return true
      }
      if (!visited.has(assignee)) {
        visited.add(assignee)
        next.push(assignee)
      }
    }
    frontier = next
  }
  return false
}

/** Verifies solely against host records whether `targetSessionId` is the employee's own session or a sub-agent
 *  spawned by this employee in the same matter. Fails closed on unknown, remote, or other employees' sessions. */
export function canEmployeeReadAgentSession(
  runtime: Pick<OrcaRuntimeService, 'bots' | 'getExistingOrchestrationDb'>,
  input: {
    callerSessionId: string
    callerBotId?: string
    targetSessionId: string
    sessionStore?: AgentSessionRecordReader | null
  }
): boolean {
  const callerSessionId = input.callerSessionId.trim()
  const targetSessionId = input.targetSessionId.trim()
  if (!callerSessionId || !targetSessionId || !runtime.bots.enabled()) {
    return false
  }
  const bots = runtime.bots.list()
  const callerBot =
    (input.callerBotId ? bots.find((entry) => entry.id === input.callerBotId) : null) ??
    botOfSession(runtime.bots, callerSessionId)
  if (!callerBot || callerBot.paused) {
    return false
  }
  const store = input.sessionStore !== undefined ? input.sessionStore : readAgentSessionRecordStore()
  const hasStoredTarget = Boolean(store?.getRecord(targetSessionId))
  const targetRunning = hasStoredTarget ? resolveLineageRunningSession(store, targetSessionId) : null
  if (targetRunning && targetRunning.kind !== 'here') {
    return false
  }
  const targetBot =
    targetRunning && targetRunning.kind === 'here'
      ? botOfHomeWorkspace(bots, targetRunning.record.location.workspaceId)
      : null
  // Hard fence: never auto-allow reading another employee's conversation.
  if (targetBot && targetBot.id !== callerBot.id) {
    return false
  }

  const callerMain = mainSessionOf(callerSessionId)
  const callerLineage = collectLineageIds(store, [callerSessionId, callerMain])
  const targetIds = collectLineageIds(store, [
    targetSessionId,
    ...(targetRunning && targetRunning.kind === 'here' ? [targetRunning.sessionId] : [])
  ])
  for (const id of targetIds) {
    if (callerLineage.has(id)) {
      return true
    }
  }

  // If the target is a tracked model subrun, allow only when it belongs to this same matter's main session.
  const trackedSubrunId = hasSubrunCaller(targetSessionId)
    ? targetSessionId
    : targetRunning && targetRunning.kind === 'here' && hasSubrunCaller(targetRunning.sessionId)
      ? targetRunning.sessionId
      : null
  if (trackedSubrunId !== null) {
    const targetMain = mainSessionOf(trackedSubrunId)
    const targetMainIds = collectLineageIds(store, [targetMain])
    for (const id of targetMainIds) {
      if (callerLineage.has(id)) {
        return true
      }
    }
    return false
  }

  // Otherwise, allow this employee's own chat sessions (e.g. own chats or subruns surviving a restart).
  if (targetBot && targetBot.id === callerBot.id) {
    return true
  }

  // Allow coding/worker sub-agents dispatched by this session's matter in host orchestration records.
  return isDispatchedWorkerOf(runtime, callerLineage, targetIds)
}
