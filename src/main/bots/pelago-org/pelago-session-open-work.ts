// What a chat itself still waits for outside its own turn: an approval, a sub-agent, a tool's answer, a worker, a colleague.
// Both throw when it can't be read; each caller decides what that means for it.
import { ORCA_SESSION_ADDRESS_PREFIX } from '../../../shared/agent-session/identity/orca-session-address-prefix'
import { heldByCommands } from '../../pelago-tools/background/background-commands'
import { BACKGROUND_COMMAND } from '../../pelago-tools/background/background-command-words'
import { toolEntrance } from '../../pelago-tools/entrance/tool-entrance-runtime'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isWaitingForToolStart } from '../pelago-company-tools/pelago-tool-start-waiting'
import { hasActiveAsyncSubrunsForSession } from '../pelago-model-routing/pelago-model-subrun-registry'
import { expandSessionLineageIds } from './pelago-session-lineage-ids'
import {
  hasPendingExecutionApprovalForDelegation,
  hasPendingExecutionApprovalForSession
} from './pelago-exec-approval-registry'

export type SessionOpenWorkSources = Pick<OrcaRuntimeService, 'getExistingOrchestrationDb'> & {
  pelagoPipelines: Pick<OrcaRuntimeService['pelagoPipelines'], 'hasActivePipelinesForSession'>
}

/** A colleague who has not answered after this long no longer keeps a hand-over open; it then counts as stuck. */
const COLLEAGUE_ANSWER_HOURS = 12

export { expandSessionLineageIds }

export const sessionAddresses = (sessionIds: readonly string[]): string[] =>
  sessionIds.map((id) => `${ORCA_SESSION_ADDRESS_PREFIX}${id}`)

/** `commandsCount: false`: a command it left in the background does not keep the employee itself busy. */
export function sessionWaitsForOwnWork(
  runtime: SessionOpenWorkSources,
  sessionId: string,
  { commandsCount = true }: { commandsCount?: boolean } = {}
): boolean {
  const sessionIds = expandSessionLineageIds(sessionId)
  return (
    (commandsCount && heldByCommands(sessionId).length > 0) ||
    hasPendingExecutionApprovalForSession(sessionIds.length > 0 ? sessionIds : sessionId) ||
    hasPendingExecutionApprovalForDelegation(sessionId) ||
    runtime.pelagoPipelines.hasActivePipelinesForSession(sessionId) ||
    hasActiveAsyncSubrunsForSession(sessionId) ||
    toolEntrance()?.tickets.openOf(sessionId).some((row) => commandsCount || row.tool !== BACKGROUND_COMMAND) === true ||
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
