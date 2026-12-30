// Stops what an employee does in a chat on the host's own account: a limit was reached, or everything is to stop.
import { mintAgentSessionOperationId } from '../../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { structuredAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { StructuredAgentSessionHost } from './structured-agent-session-host'

/** False, and said in the log, when the chat did not take the stop: a refused stop must never pass for a done one. */
export async function stopStructuredSessionAsHost(
  host: Pick<StructuredAgentSessionHost, 'cancel' | 'deps'>,
  sessionId: string,
  callerKey: string
): Promise<boolean> {
  const record = host.deps.store.getRecord(sessionId)
  if (!record) {
    return false
  }
  try {
    const result = await host.cancel(
      { callerKey },
      {
        envelope: {
          sessionId,
          clientOperationId: mintAgentSessionOperationId(Date.now()),
          expectedRuntimeFence: record.lease.runtimeFence,
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.cancel',
            sessionId,
            fields: {}
          })
        }
      }
    )
    if (!result.ok) {
      console.warn(`[agent-session] ${callerKey} could not stop chat ${sessionId}:`, result.refusal.code)
    }
    return result.ok
  } catch (error) {
    console.warn(`[agent-session] ${callerKey} could not stop chat ${sessionId}:`, error)
    return false
  }
}
