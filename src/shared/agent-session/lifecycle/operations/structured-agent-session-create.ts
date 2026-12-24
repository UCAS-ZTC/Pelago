import type { StructuredAgentId } from '../provider-handles/agent-session-provider-handle'
import type { AgentSessionWorkspaceTarget } from '../agent-session-record'
import type { ModelFabricSelectionRef } from '../../../model-fabric/model-fabric-identifiers'

const isBoundedTargetStr = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max

export function isAgentSessionWorkspaceTarget(value: unknown): value is AgentSessionWorkspaceTarget {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) { return false }
  const target = value as Partial<AgentSessionWorkspaceTarget>
  return (
    isBoundedTargetStr(target.executionHostId, 512) &&
    isBoundedTargetStr(target.workspaceId, 512) &&
    isBoundedTargetStr(target.remoteRootPath, 4096) &&
    (target.sshTargetId === undefined || isBoundedTargetStr(target.sshTargetId, 512)) &&
    (target.runtimeEnvironmentId === undefined || isBoundedTargetStr(target.runtimeEnvironmentId, 512)) &&
    (target.wslDistro === undefined || isBoundedTargetStr(target.wslDistro, 512))
  )
}
import type { AgentJournalMessageItem } from '../../journal/agent-session-journal-types'
import type { AgentSessionMutationEnvelope } from '../../agent-session-wire'
import type { z } from 'zod'
import type { SendBody } from '../../../rpc-contract/structured-agent-session/structured-agent-session-message-params'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionCreateFingerprint
} from './structured-agent-session-mutation'

/** Send conversation identity only; the executing host derives transcript/account paths so paired clients cannot choose files or credentials. */
export type StructuredAgentSessionResumeSource = {
  /** claude: the session id. codex: the thread id. */
  providerSessionId: string
  /** Host-owned pane evidence; send only with the CLI-source create capability. */
  cliSource?: { workspaceId: string; paneKey: string }
}

/** The source chat and the response whose turn the fork copies through. */
export type StructuredAgentSessionForkSource = { sessionId: string; throughItemId: string }

export type StructuredAgentSessionCreateParams = {
  envelope: AgentSessionMutationEnvelope
  worktree: string
  agent: StructuredAgentId
  forkFrom?: StructuredAgentSessionForkSource
  resumeFrom?: StructuredAgentSessionResumeSource
  /** Sent only to a host advertising `AGENT_SESSION_CREATE_TAB_ID_RUNTIME_CAPABILITY`. */
  tabId?: string
  /** Sent only to a host advertising `AGENT_SESSION_CREATE_MESSAGE_RUNTIME_CAPABILITY`. */
  firstMessage?: StructuredAgentSessionFirstMessage
  optionsMode?: 'replace-model-selection'
  options?: Readonly<Record<string, string>>
  /** Sent only to a host advertising `AGENT_SESSION_MODEL_FABRIC_CAPABILITY`. */
  modelFabric?: ModelFabricSelectionRef
  /** Optional company employee bot ID bound as persona/ledger owner for code workspaces. */
  personaBotId?: string
  /** Optional remote/WSL workspace target when a local session bridges across hosts. */
  workspaceTarget?: AgentSessionWorkspaceTarget
  /** Sent only to a host advertising `AGENT_SESSION_CREATE_TAB_PLACEMENT_RUNTIME_CAPABILITY`. */
  tabPlacement?: { groupId?: string; afterTabId?: string }
}

export type StructuredAgentSessionFirstMessage = {
  clientMessageId: string
  /** A run's fields only from the host: a client's body is parsed as `SendBody`. */
  body: z.infer<typeof SendBody> &
    Pick<AgentJournalMessageItem, 'memorySource' | 'triggeredBy' | 'origin' | 'automationRun'>
  selection?: Readonly<Record<string, string>>
}

/** Share create fingerprints across clients and host recomputation; ambiguous transport failures replay this durable envelope. */
export function structuredAgentSessionCreateParams(args: {
  sessionId: string
  worktree: string
  agent: StructuredAgentId
  forkFrom?: StructuredAgentSessionForkSource
  resumeFrom?: StructuredAgentSessionResumeSource
  tabId?: string
  firstMessage?: StructuredAgentSessionFirstMessage
  optionsMode?: 'replace-model-selection'
  options?: Readonly<Record<string, string>>
  modelFabric?: ModelFabricSelectionRef
  personaBotId?: string
  workspaceTarget?: AgentSessionWorkspaceTarget
  /** A display hint, outside the fingerprint: a retry may name a place that moved. */
  tabPlacement?: StructuredAgentSessionCreateParams['tabPlacement']
  randomUuid: () => string
  now?: number
}): StructuredAgentSessionCreateParams {
  if (
    args.forkFrom &&
    (args.resumeFrom || args.options || args.optionsMode || args.modelFabric || args.personaBotId)
  ) {
    throw new Error('A fork inherits its source options and cannot also resume a conversation.')
  }
  const fields = {
    worktree: args.worktree,
    agent: args.agent,
    ...(args.resumeFrom ? { resumeFrom: args.resumeFrom } : {}),
    ...(args.forkFrom ? { forkFrom: args.forkFrom } : {}),
    ...(args.tabId ? { tabId: args.tabId } : {}),
    ...(args.firstMessage ? { firstMessage: args.firstMessage } : {}),
    ...(args.optionsMode ? { optionsMode: args.optionsMode } : {}),
    ...(args.options ? { options: args.options } : {}),
    ...(args.modelFabric ? { modelFabric: args.modelFabric } : {}),
    ...(args.personaBotId ? { personaBotId: args.personaBotId } : {}),
    ...(args.workspaceTarget ? { workspaceTarget: args.workspaceTarget } : {})
  }
  return {
    envelope: {
      sessionId: args.sessionId,
      clientOperationId: createStructuredAgentSessionOperationId(args.randomUuid, args.now),
      expectedRuntimeFence: null,
      payloadFingerprint: structuredAgentSessionCreateFingerprint({
        sessionId: args.sessionId,
        ...fields
      })
    },
    ...fields,
    ...(args.tabPlacement ? { tabPlacement: args.tabPlacement } : {})
  }
}
