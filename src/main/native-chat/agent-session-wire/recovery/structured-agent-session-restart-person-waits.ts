// Which chats stand still until a person has their cut work resumed: still offered, or resumed without the agent going on.
import type { AgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import type { StructuredAgentSessionRestartCandidateReader } from './structured-agent-session-restart-candidates'
import type { StructuredAgentSessionRestartFailureLedger } from './structured-agent-session-restart-failure-ledger'
import type { StructuredAgentSessionRestartResume } from './structured-agent-session-restart-resume-contract'

export function createRestartPersonWaits(deps: {
  readMarkers: () => Promise<AgentSessionResumeMarker[]>
  derive: StructuredAgentSessionRestartCandidateReader
  listFailures: StructuredAgentSessionRestartFailureLedger['list']
}): StructuredAgentSessionRestartResume['waitingForPerson'] {
  return async (sessionIds) => {
    const asked = new Set(sessionIds)
    if (asked.size === 0) {
      return new Map()
    }
    // Only the chats asked about are looked into; a display reads this often.
    const markers = (await deps.readMarkers()).filter(({ sessionId }) => asked.has(sessionId))
    const { candidates } = await deps.derive(markers, 'may-be-held')
    const failed = await deps.listFailures(asked)
    return new Map([...failed, ...candidates].map(({ sessionId, recordedAt }) => [sessionId, recordedAt]))
  }
}
