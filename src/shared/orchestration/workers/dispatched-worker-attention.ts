import type { AgentSessionAttentionEdge } from '../../agent-session/view/agent-session-attention'
import { detectAgentStatusFromTitle } from '../../agent-status/title/agent-title-status'
import type {
  AgentStatusOrchestrationContext,
  AgentStatusState
} from '../../agent-status/contracts/agent-status-types'

/** How a delegation header names the person; a bot's label always ends in its title or role. */
export const PELAGO_OWNER_ORIGIN_LABEL = 'Your Human Owner'

type ReadOrchestration = () => AgentStatusOrchestrationContext | undefined

/** A context with no parent (a coordinator's self-dispatch) is the person's own agent. */
export function reportsToCoordinator(
  orchestration: AgentStatusOrchestrationContext | undefined
): boolean {
  return Boolean(orchestration?.parentPaneKey || orchestration?.parentTerminalHandle)
}

/** A dispatched worker's finished turn is news for the agent it reports to; only a stop that needs the person (a prompt) reaches them. */
export function isCoordinatorOnlyNews(
  agentState: AgentStatusState | undefined,
  readOrchestration: ReadOrchestration
): boolean {
  return agentState === 'done' && reportsToCoordinator(readOrchestration())
}

/** The header Pelago opens a delegation turn or a request to a manager with; a shown prompt is cut short, so
 *  its end may be missing. */
const DELEGATION_HEADER_RE =
  /^\[Pelago (?:Directive|Rework Request|auto-escalation|Approval Request)\b([^\]]*)/i
const DELEGATION_ORIGIN_RE = /\bFrom:\s*(\S[^\]]*)$/i

/**
 * True when a chat prompt is a delegation turn a superior bot sent, or an employee's request to its manager,
 * so its end is that bot's news.
 * Work the person asked for is not, and neither is a header that names no sender.
 */
export function isSuperiorDelegationPrompt(prompt: string | null | undefined): boolean {
  const header = DELEGATION_HEADER_RE.exec(prompt?.trimStart() ?? '')?.[1]
  const origin = header ? DELEGATION_ORIGIN_RE.exec(header)?.[1]?.trim() : undefined
  return origin !== undefined && origin !== PELAGO_OWNER_ORIGIN_LABEL
}

/** The same rule for a chat edge: a failed turn that leaves a prompt waiting still needs the person. */
export function isCoordinatorOnlyChatNews(
  edge: AgentSessionAttentionEdge,
  agentState: AgentStatusState,
  readOrchestration: ReadOrchestration,
  prompt?: string | null
): boolean {
  const leavesPrompt = edge.type === 'completion' && edge.completion.awaitingUser === true
  if (leavesPrompt) {
    return false
  }
  if (agentState === 'done' && isSuperiorDelegationPrompt(prompt)) {
    return true
  }
  return isCoordinatorOnlyNews(agentState, readOrchestration)
}

/** A title waiting for approval outranks the hook row's state, whatever the hooks last said. */
export function withApprovalTitle<State extends AgentStatusState | undefined>(
  agentState: State,
  title: string | null | undefined
): State | 'blocked' {
  return title && detectAgentStatusFromTitle(title) === 'permission' ? 'blocked' : agentState
}
