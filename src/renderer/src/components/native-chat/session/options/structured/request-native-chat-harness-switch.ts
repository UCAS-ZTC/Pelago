// RPC helper dispatching `agentSession.switchProvider` with durable fingerprint and Model Fabric gate.
import { toast } from 'sonner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { botLaunchFromChoices } from '../../../../../../../shared/bots/bot-launch'
import { structuredAgentSessionPayloadFingerprint } from '../../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type {
  AgentSessionMutationResult,
  AgentSessionSwitchProviderResult
} from '../../../../../../../shared/agent-session/agent-session-wire'
import type { ModelFabricSelectionRef } from '../../../../../../../shared/model-fabric/model-fabric-identifiers'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { structuredSessionOperationId } from '../../structured/writes/structured-agent-session-operation-id'

export async function requestHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  fence: number | null
  agent: string
  options?: Readonly<Record<string, string>>
  permissionMode?: string
  modelFabric?: ModelFabricSelectionRef | null
  replaceOptions?: boolean
  supportsV2: boolean
  supportsModelFabric: boolean
  fallbackError: string
}): Promise<boolean> {
  try {
    const cleanOptions =
      args.options && Object.keys(args.options).length > 0 ? args.options : undefined
    const v2Fields = args.supportsV2
      ? {
          resumePooledHandle: true as const,
          routingSource: 'user' as const,
          ...(args.replaceOptions !== false ? { replaceOptions: true as const } : {})
        }
      : {}
    const fabricField =
      args.supportsModelFabric && args.modelFabric !== undefined
        ? { modelFabric: args.modelFabric }
        : {}
    const fields: Record<string, unknown> = {
      agent: args.agent,
      ...(cleanOptions ? { options: cleanOptions } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...v2Fields,
      ...fabricField
    }
    const payloadFingerprint = structuredAgentSessionPayloadFingerprint({
      method: 'agentSession.switchProvider',
      sessionId: args.sessionId,
      fields
    })
    const result = await callRuntimeRpc<
      AgentSessionMutationResult<AgentSessionSwitchProviderResult>
    >(args.target, 'agentSession.switchProvider', {
      envelope: {
        sessionId: args.sessionId,
        clientOperationId: structuredSessionOperationId(),
        expectedRuntimeFence: args.fence,
        payloadFingerprint
      },
      agent: args.agent,
      ...(cleanOptions ? { options: cleanOptions } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...v2Fields,
      ...fabricField
    })
    if (!result.ok) {
      toast.error(result.refusal.message || args.fallbackError)
      return false
    }
    return true
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : args.fallbackError)
    return false
  }
}

export function buildBotLaunchFromOptions(options?: Readonly<Record<string, string>>) {
  if (!options || Object.keys(options).length === 0) {
    return undefined
  }
  const { model, ...rest } = options
  return botLaunchFromChoices({
    ...(model ? { model } : {}),
    ...(Object.keys(rest).length > 0 ? { options: rest } : {})
  })
}
