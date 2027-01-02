// The company's side of a fresh start on Codex or Antigravity: whether anything is open that hangs on this very chat.
// Whatever cannot be read counts as open.
import { backgroundCommandsOf } from '../../pelago-tools/background/background-commands'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { hasActiveAsyncSubrunsForSession } from './pelago-model-subrun-registry'
import { hasSubrunCaller } from './pelago-model-subrun-slots'

type OrgReads = Pick<OrcaRuntimeService['pelagoOrg'], 'listDelegations' | 'listProposals' | 'store'>

export async function hasOpenWorkInChat(
  runtime: { pelagoOrg: OrgReads },
  botId: string,
  sessionId: string
): Promise<boolean> {
  if (hasSubrunCaller(sessionId) || hasActiveAsyncSubrunsForSession(sessionId) || backgroundCommandsOf(sessionId).length > 0) {
    return true
  }
  const org = runtime.pelagoOrg
  const [tasks, proposals, hasQuestion] = await Promise.all([
    org.listDelegations({ botId, activeOnly: true, limit: 200 }),
    org.listProposals('pending', 200),
    org.store().hasOpenQuestionForSession(sessionId)
  ])
  return (
    hasQuestion ||
    proposals.some(({ actorBotId }) => actorBotId === botId) ||
    tasks.some(({ issuerSessionId, assigneeSessionId }) => issuerSessionId === sessionId || assigneeSessionId === sessionId)
  )
}
