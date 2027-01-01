// What a chat itself still waits for outside its own turn: an approval, a sub-agent, a tool's answer, a worker, a colleague.
// Both throw when it can't be read; each caller decides what that means for it.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { ORCA_SESSION_ADDRESS_PREFIX } from '../../../shared/agent-session/identity/orca-session-address-prefix'
import { toolEntrance } from '../../pelago-tools/entrance/tool-entrance-runtime'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isWaitingForToolStart } from '../pelago-company-tools/pelago-tool-start-waiting'
import { hasActiveAsyncSubrunsForSession } from '../pelago-model-routing/pelago-model-subrun-registry'
import {
  hasPendingExecutionApprovalForDelegation,
  hasPendingExecutionApprovalForSession
} from './pelago-exec-approval-registry'

export type SessionOpenWorkSources = Pick<OrcaRuntimeService, 'getExistingOrchestrationDb'> & {
  pelagoPipelines: Pick<OrcaRuntimeService['pelagoPipelines'], 'hasActivePipelinesForSession'>
}

/** A colleague who has not answered after this long no longer keeps a hand-over open; it then counts as stuck. */
const COLLEAGUE_ANSWER_HOURS = 12

export function expandSessionLineageIds(sessionId: string): string[] {
  if (!sessionId.trim()) {
    return []
  }
  const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  return canonical !== sessionId ? [sessionId, canonical] : [sessionId]
}

export const sessionAddresses = (sessionIds: readonly string[]): string[] =>
  sessionIds.map((id) => `${ORCA_SESSION_ADDRESS_PREFIX}${id}`)

export function sessionWaitsForOwnWork(
  runtime: SessionOpenWorkSources,
  sessionId: string
): boolean {
  const sessionIds = expandSessionLineageIds(sessionId)
  return (
    hasPendingExecutionApprovalForSession(sessionIds.length > 0 ? sessionIds : sessionId) ||
    hasPendingExecutionApprovalForDelegation(sessionId) ||
    runtime.pelagoPipelines.hasActivePipelinesForSession(sessionId) ||
    hasActiveAsyncSubrunsForSession(sessionId) ||
    toolEntrance()?.tickets.hasOpen(sessionId) === true ||
    sessionIds.some(isWaitingForToolStart) ||
    (sessionIds.length > 0 &&
      (runtime
        .getExistingOrchestrationDb?.()
        ?.listDispatchesCreatedByAny({ orcaSessionIds: sessionIds, paneKeys: [] }, 0).length ??
        0) > 0)
  )
}

export function sessionWaitsForColleague(
  runtime: Pick<SessionOpenWorkSources, 'getExistingOrchestrationDb'>,
  sessionId: string
): boolean {
  const sessionIds = expandSessionLineageIds(sessionId)
  return (
    sessionIds.length > 0 &&
    runtime
      .getExistingOrchestrationDb?.()
      ?.hasOpenBotRequestFrom(sessionAddresses(sessionIds), COLLEAGUE_ANSWER_HOURS) === true
  )
}
