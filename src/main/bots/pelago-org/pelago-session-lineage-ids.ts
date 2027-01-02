// A chat under its own id and, after a /clear, under the id of the conversation it goes on from.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'

export function expandSessionLineageIds(sessionId: string): string[] {
  if (!sessionId.trim()) {
    return []
  }
  const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  return canonical !== sessionId ? [sessionId, canonical] : [sessionId]
}
