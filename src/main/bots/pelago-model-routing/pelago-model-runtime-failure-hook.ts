// Request-failure quota failover hook for structured agent sessions (HTTP 429 / usage limits).
import { readAgentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { isBotAgent } from '../../../shared/bot-types'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { enqueueSessionFailoverHook } from './pelago-model-runtime-hook-helpers'
import { quotaAfterTurnInQueue, type QuotaAfterTurn } from './pelago-quota-after-turn'

/** Triggers cross-provider quota failover when a bot request fails with a typed usage limit or HTTP 429 error. */
export function handleBotRequestFailureFailover(
  runtime: OrcaRuntimeService,
  failure: StructuredAgentSessionRequestFailure
): Promise<QuotaAfterTurn> {
  const nothing: QuotaAfterTurn = { failoverAutoRetried: false }
  if (!isBotAgent(failure.agent)) {
    return Promise.resolve(nothing)
  }
  // Read now: by the time it is this failure's turn in the queue, the chat may run on another program.
  const record = getStructuredAgentSessionHost()?.deps.store.getRecord(failure.sessionId)
  return enqueueSessionFailoverHook(
    failure.sessionId,
    () =>
      quotaAfterTurnInQueue(
        runtime,
        failure.sessionId,
        failure.kind === 'turn' ? { turnItemId: failure.id } : { clientMessageId: failure.id },
        { record, fact: readAgentSessionFailureFact(failure.death?.failure) }
      ),
    nothing
  )
}
