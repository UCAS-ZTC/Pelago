import { computeAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import type { AgentSessionMutationEnvelope } from '../../../../../../shared/agent-session/agent-session-wire'
import type {
  StructuredAgentSessionResumeSource,
  StructuredAgentSessionFirstMessage
} from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { agentSessionRefusalError } from '../../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import { isManagedModelFabricAgent } from '../../../../../../shared/model-fabric/model-fabric-harness-capabilities'
import type { ModelFabricSelectionRef } from '../../../../../../shared/model-fabric/model-fabric-identifiers'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode-option-id'
import { seededPermissionMode } from '../../../../../../shared/native-chat/input/session-options/native-chat-session-option-defaults'

export function assertValidStructuredCreateIntentArgs(args: {
  agent: string
  forkFrom?: unknown
  resumeFrom?: unknown
  options?: unknown
  optionsMode?: unknown
  modelFabric?: ModelFabricSelectionRef | null
  personaBotId?: string
  atRest?: boolean
}): void {
  if (
    (args.forkFrom &&
      (args.resumeFrom ||
        args.options ||
        args.optionsMode ||
        args.modelFabric !== undefined ||
        args.personaBotId !== undefined ||
        args.atRest !== true)) ||
    (args.modelFabric && !isManagedModelFabricAgent(args.agent))
  ) {
    throw agentSessionRefusalError('agent_session_operation_invalid', {
      reason: 'requestMalformed'
    })
  }
}

export function resolveCreatePickedOptions(args: {
  atRest: boolean
  options?: Readonly<Record<string, string>>
  optionsMode?: 'replace-model-selection'
  modelFabric?: ModelFabricSelectionRef | null
  resolvedOptions?: Readonly<Record<string, string>>
}): Readonly<Record<string, string>> | undefined {
  const overlays = args.atRest
    ? args.optionsMode !== 'replace-model-selection'
    : Object.keys(args.options ?? {}).every((id) => id === AGENT_CHAT_PERMISSION_MODE_OPTION_ID)
  const raw = args.options
    ? overlays
      ? { ...args.resolvedOptions, ...args.options }
      : { ...seededPermissionMode(args.resolvedOptions), ...args.options }
    : args.resolvedOptions
  if (!args.modelFabric || !raw || !('model' in raw)) {
    return raw
  }
  const { model: _dropModel, ...rest } = raw
  return Object.keys(rest).length > 0 ? rest : undefined
}

/** New creates keep the immutable client intent in the ledger; legacy creates keep attach identity. */
export function structuredAgentSessionCreateIntentFingerprint(params: {
  envelope: AgentSessionMutationEnvelope
  worktree: string
  agent: string
  forkFrom?: { sessionId: string; throughItemId: string }
  resumeFrom?: StructuredAgentSessionResumeSource
  tabId?: string
  firstMessage?: StructuredAgentSessionFirstMessage
  optionsMode?: 'replace-model-selection'
  options?: Readonly<Record<string, string>>
  modelFabric?: ModelFabricSelectionRef | null
  personaBotId?: string
  userConversationName?: string
}): string {
  return computeAgentSessionPayloadFingerprint({
    method: 'agentSession.create',
    sessionId: params.envelope.sessionId,
    fields: {
      worktree: params.worktree,
      agent: params.agent,
      resumeFrom: params.resumeFrom,
      forkFrom: params.forkFrom,
      tabId: params.tabId,
      firstMessage: params.firstMessage,
      optionsMode: params.optionsMode,
      options: params.options,
      ...(params.modelFabric !== undefined ? { modelFabric: params.modelFabric } : {}),
      ...(params.personaBotId !== undefined ? { personaBotId: params.personaBotId } : {}),
      userConversationName: params.userConversationName
    }
  })
}
