// A chat that waits for a person's yes or answer takes up nothing else until it comes, which can be hours. Work a
// colleague sends in the meantime would lie there with it, and nobody would know.
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { chatLive } from './bot-chat-tree-rows'

type OpenApproval = { action: string; payloadJson: string }

/** Only the approval of a step holds its turn; a change that waits for approval lets the chat go on. */
function holdsTurnOf({ action, payloadJson }: OpenApproval, sessionId: string): boolean {
  if (!action.startsWith('exec.')) {
    return false
  }
  try {
    const payload: unknown = JSON.parse(payloadJson)
    return typeof payload === 'object' && payload !== null && 'sessionId' in payload && payload.sessionId === sessionId
  } catch {
    return false
  }
}

/** False also when it cannot be told: the mail then goes to the chat as ever. */
export async function chatWaitsForPerson(
  runtime: Pick<OrcaRuntimeService, 'getAgentStatusSnapshotFn' | 'pelagoOrg'>,
  sessionId: string | null | undefined
): Promise<boolean> {
  if (!sessionId || !isOrcaSessionId(sessionId)) {
    return false
  }
  const paneKey = chatPaneKey(sessionId)
  const live = chatLive(runtime.getAgentStatusSnapshotFn?.().find((row) => row.paneKey === paneKey))
  if (live !== 'replying') {
    return live === 'needs-you'
  }
  try {
    const open = await runtime.pelagoOrg.listProposals('pending', 200)
    return open.some((proposal) => holdsTurnOf(proposal, sessionId))
  } catch (error) {
    console.warn('[bots] could not read which approvals a chat waits for', error)
    return false
  }
}
