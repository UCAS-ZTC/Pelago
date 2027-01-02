import type {
  AcpLaunchInvocationDeps,
  AcpStructuredLaunch
} from '../launch/acp-structured-launch-resolution'
import type { StructuredAgentSessionAtRestCommands } from '../../native-chat/agent-session-wire/options/structured-agent-session-at-rest-commands'
import type { StructuredAgentSessionChildWorkProducer } from '../../native-chat/agent-session-wire/observations/structured-agent-session-subagent-rows'
import type { StructuredAgentSessionLifecycleEvent } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { AgentSessionJournalIdentity } from '../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentSessionProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { AcpDispatchSettlement } from '../turns/acp-turn-dispatch-contract'
import type { EmployeeActionDesk } from '../../employee-actions/employee-action'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import type { ConnectAcpAgent } from '../process/acp-structured-connection'
import type { AcpSharedServerPool } from '../shared-server/acp-shared-server-pool'
import type { AgentChildWorkEvidence } from '../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import type { AgentChatPermissionChoice } from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'

// Grace begins at cancellation, before process close.
export const ACP_STOP_GRACE_MS = 4_000
export const ACP_OPTION_WRITE_TIMEOUT_MS = 30_000

export type AcpStructuredSessionAdapterDeps = {
  spec: AcpLaunchSpec
  textTaskLaunch?: AcpLaunchInvocationDeps
  atRestCommands?: StructuredAgentSessionAtRestCommands
  /** Sealed with the reservation's spawn token. */
  resolveLaunch: (input: {
    identity: AgentSessionJournalIdentity
    spawnToken: string
    /** Defaults to ask. */
    permissionMode?: AgentChatPermissionChoice
  }) => Promise<AcpStructuredLaunch>
  /** The same launch for a read that starts no child (a conversation copy): the agent's env, unsealed. */
  readLaunch: (identity: AgentSessionJournalIdentity) => Promise<AcpStructuredLaunch>
  /** Current host arguments before protocol-specific filtering; copies open through the CLI. */
  resolveLaunchArgs?: () => Promise<string[]> | string[]
  /** Protected by this host's instance lock. */
  dataDirectory: string
  connect: ConnectAcpAgent
  /** Optional shared server pool override (tests); production creates one when `spec.sharedServer`. */
  sharedServerPool?: AcpSharedServerPool
  /** The chat's running turn and its latest unanswered send, for a kept agent to carry on, and
   *  when the prompt it owes was sent. */
  keptWork?: (
    sessionId: string
  ) => Promise<{ turnId: string | null; unansweredSendId: string | null; sentAt?: number | null }>
  readProcessStartTime?: (pid: number) => Promise<number | null>
  onEvent?: (event: StructuredAgentSessionLifecycleEvent) => void
  /** `producer` is the reporting child's sink for durable changes. */
  onChildWorkEvidence?: (
    sessionId: string,
    evidence: AgentChildWorkEvidence[],
    producer?: StructuredAgentSessionChildWorkProducer
  ) => void
  onDispatchSettledLate?: (settlement: { sessionId: string } & AcpDispatchSettlement) => void
  /** The agent takes prompts again after one of its requests kept it from that. */
  onInputFree?: (sessionId: string) => void
  /** Messages that reached the agent and were never read, because its run ended first: the host gives them to the
   *  chat's next turn. `refused` is what the no that ended the run was about. Settled once they are saved. */
  onWordsUnread?: (input: {
    sessionId: string
    clientMessageIds: string[]
    refused: string | null
  }) => Promise<void>
  persistResumePoint?: (input: {
    sessionId: string
    fence: number
    handle: AgentSessionProviderHandle
  }) => Promise<void>
  /** Answers what an employee asks before it acts; absent where no employees run. */
  employeeActions?: EmployeeActionDesk
  logger?: StructuredAgentSessionLogger
  now?: () => number
  mintGeneration?: () => string
  mintLinkId?: () => string
  stopGraceMs?: number
  optionWriteTimeoutMs?: number
  isWindowsProcessStartTimeAvailable?: () => boolean
}
