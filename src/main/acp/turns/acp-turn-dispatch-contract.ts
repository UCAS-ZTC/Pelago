import type { SubmissionRejectionFact } from '../../../shared/agent-session/failures/agent-session-failure'
import type { AgentJournalDispatchRejection } from '../../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalItemIdentity } from '../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type { AcpAgentError } from '../transport/acp-errors'
import type { AcpStructuredConnection } from '../process/acp-structured-connection'
import type { AcpStructuredLane } from '../journal/acp-structured-lane'
import type { AgentJournalAnsweredTurnIdentity } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { ContentBlock } from '../generated/acp-protocol.generated'
import type { AcpInputHold } from './acp-input-hold'
import type { AcpRefusalContinuationController } from './acp-refusal-continuation'
import type { AcpEmptyAnswerController } from './acp-empty-answer-continuation'

export type AcpDispatchSettlement = { clientMessageId: string } & (
  | {
      providerIdentity: AgentJournalItemIdentity
      answeredInTurn?: AgentJournalAnsweredTurnIdentity
    }
  /** `unrun`: it never ran, so a message from the queue goes back there and is sent again. */
  | ({ state: 'rejected'; unrun?: true } & AgentJournalDispatchRejection)
  | { state: 'unknown'; reason: string }
)

// `adopted`: an earlier app's prompt, whose acceptance no replay settles.
export type AcpTurnSend = {
  clientMessageId: string
  prompt: ContentBlock[]
  requestedAt: number
  adopted?: true
}
export type AcpSteerMode = 'mail' | 'steer' | 'cancel'

export type AcpStructuredTurnsDeps = {
  connection: Pick<AcpStructuredConnection, 'prompt' | 'cancel' | 'requestExtension' | 'retireSharedServer'>
  steeringSessionId?: string
  withdrawRequests: () => void
  lane: AcpStructuredLane
  agentName: string
  dialect?: AcpDialect
  compactCommand?: string
  now: () => number
  settle: (settlement: AcpDispatchSettlement) => void
  /** Replace the child so the next send reopens the session. */
  sessionLost: (error: Error) => void
  keepSessionAfterLoss?: (error: Error) => boolean
  cancelGraceMs?: number
  onCancelTimeout?: (reason: string) => void
  /** The agent had no model for the prompt, which it may word like a sign-in failure. */
  modelRefusal?: (error: AcpAgentError) => SubmissionRejectionFact | undefined
  /** Continues a turn in place when the dialect ends silently after a permission refusal. */
  refusalContinuation?: AcpRefusalContinuationController
  /** Detects empty normal completions, nudges once when enabled, and otherwise fails visibly. */
  emptyAnswer?: AcpEmptyAnswerController
  /** Present for an agent that refuses another prompt while one of its requests is open. */
  inputHold?: AcpInputHold
  onInputFree?: () => void
  keepUnread?: (unread: { clientMessageIds: string[]; refused: string | null }) => Promise<void>
  onKeepUnreadFailed?: (error: unknown) => void
  /** True while interactive prompts or host reviews are open on this session. */
  hasPendingPrompts?: () => boolean
}
