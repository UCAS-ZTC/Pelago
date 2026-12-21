// Capability-checked structured agent session launch for the Engineering IDE right sidebar without hijacking Bottom Terminal.
import {
  structuredAgentSessionHostSupports,
  supportsStructuredAgentSessionCreateMessage
} from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type {
  AgentSessionAttachResult,
  AgentSessionMutationResult
} from '../../../shared/agent-session/agent-session-wire'
import { AGENT_SESSION_CREATE_TAB_ID_RUNTIME_CAPABILITY } from '../../../shared/agent-session/lifecycle/operations/agent-session-create-capabilities'
import { structuredAgentSessionCreateParams } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { structuredAgentSessionMessageSendMutation } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../shared/identifiers/non-secure-context-uuid'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ModelFabricSelectionRef } from '../../../shared/model-fabric/model-fabric-identifiers'
import { normalizePelagoDefaultModelFabric } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { IDE_ASK_MODE_PROMPT_PREFIX } from '@/components/native-chat/session/options/structured/native-chat-ide-mode-context'
import type { IdeAgentMode } from './PelagoIdeAgentComposer'
import {
  claimPelagoIdeAgentSession,
  releasePelagoIdeAgentSessionClaim,
  sanitizePelagoIdeSessionTitle,
  setPelagoIdeAgentSession
} from './pelago-ide-agent-session-registry'

export async function launchPelagoIdeAgentSession({
  target,
  hostId,
  worktreeId,
  agent,
  agentMode,
  defaultModelFabric,
  personaBotId,
  personaBotName,
  activeRelativePath,
  prompt,
  isCurrent
}: {
  target: RuntimeClientTarget
  hostId: ExecutionHostId
  worktreeId: string
  agent: TuiAgent
  agentMode: IdeAgentMode
  defaultModelFabric?: ModelFabricSelectionRef | null
  personaBotId?: string | null
  personaBotName?: string | null
  activeRelativePath: string | null
  prompt: string
  isCurrent: () => boolean
}): Promise<{ ok: true } | { ok: false; message: string } | { ok: 'stale' }> {
  const modePrefix = agentMode === 'ask' ? IDE_ASK_MODE_PROMPT_PREFIX : ''
  const fileContext = activeRelativePath ? `[Active file: ${activeRelativePath}]\n` : ''
  const fullText = `${modePrefix}${fileContext}${prompt}`
  const sessionId = createBrowserUuid()
  const tabId = createBrowserUuid()

  const [supportsCreateMessage, supportsTabId] = await Promise.all([
    supportsStructuredAgentSessionCreateMessage(target).catch(() => false),
    structuredAgentSessionHostSupports(
      target,
      AGENT_SESSION_CREATE_TAB_ID_RUNTIME_CAPABILITY
    ).catch(() => false)
  ])
  if (!isCurrent()) {
    return { ok: 'stale' }
  }
  const messageBody = {
    kind: 'message' as const,
    role: 'user' as const,
    blocks: [{ type: 'text' as const, text: fullText }]
  }
  const launchOptions: Record<string, string> = {}
  if (agentMode !== 'agent') {
    launchOptions.interactionMode = 'plan'
  }
  const effectivePersonaBotId =
    target.kind === 'local' && personaBotId?.trim() ? personaBotId.trim() : undefined
  const normalizedDefault =
    target.kind === 'local' && agent === 'pelago-direct' && !effectivePersonaBotId
      ? normalizePelagoDefaultModelFabric(defaultModelFabric)
      : null
  if (normalizedDefault) {
    launchOptions.model = `${normalizedDefault.providerId}/${normalizedDefault.modelId}`
  }
  const params = structuredAgentSessionCreateParams({
    sessionId,
    worktree: toRuntimeWorktreeSelector(worktreeId),
    agent,
    ...(supportsTabId ? { tabId } : {}),
    ...(Object.keys(launchOptions).length > 0 ? { options: launchOptions } : {}),
    ...(effectivePersonaBotId ? { personaBotId: effectivePersonaBotId } : {}),
    ...(supportsCreateMessage
      ? { firstMessage: { clientMessageId: createBrowserUuid(), body: messageBody } }
      : {}),
    randomUuid: createBrowserUuid
  })
  // Claim scoped ownership before `agentSession.create` so immediate host snapshots cannot leak into Bottom Terminal.
  claimPelagoIdeAgentSession(hostId, worktreeId, sessionId)
  let result: AgentSessionMutationResult<AgentSessionAttachResult>
  try {
    result = await callStructuredAgentSession<AgentSessionMutationResult<AgentSessionAttachResult>>(
      target,
      'agentSession.create',
      params
    )
  } catch (error) {
    releasePelagoIdeAgentSessionClaim(hostId, worktreeId, sessionId)
    throw error
  }
  if (!isCurrent()) {
    if (result.ok) {
      void closeStructuredAgentSession(target, sessionId).catch(() => undefined)
    } else {
      releasePelagoIdeAgentSessionClaim(hostId, worktreeId, sessionId)
    }
    return { ok: 'stale' }
  }
  if (!result.ok) {
    releasePelagoIdeAgentSessionClaim(hostId, worktreeId, sessionId)
    return { ok: false, message: result.refusal.message }
  }
  if (!supportsCreateMessage) {
    let sendResult: AgentSessionMutationResult<unknown>
    try {
      sendResult = await callStructuredAgentSession<AgentSessionMutationResult<unknown>>(
        target,
        'agentSession.send',
        structuredAgentSessionMessageSendMutation({
          sessionId,
          clientOperationId: createBrowserUuid(),
          expectedRuntimeFence: result.fence,
          body: messageBody
        })
      )
    } catch (error) {
      void closeStructuredAgentSession(target, sessionId).catch(() => undefined)
      throw error
    }
    if (!isCurrent()) {
      void closeStructuredAgentSession(target, sessionId).catch(() => undefined)
      return { ok: 'stale' }
    }
    if (!sendResult.ok) {
      void closeStructuredAgentSession(target, sessionId).catch(() => undefined)
      return { ok: false, message: sendResult.refusal.message }
    }
  }
  if (!isCurrent()) {
    void closeStructuredAgentSession(target, sessionId).catch(() => undefined)
    return { ok: 'stale' }
  }
  const cleanTitle = (sanitizePelagoIdeSessionTitle(prompt) || prompt.trim()).slice(0, 28)
  setPelagoIdeAgentSession({
    sessionId,
    tabId,
    agent,
    title: cleanTitle,
    hostId,
    worktreeId,
    ...(effectivePersonaBotId ? { personaBotId: effectivePersonaBotId } : {}),
    ...(effectivePersonaBotId && personaBotName?.trim()
      ? { personaBotName: personaBotName.trim() }
      : {})
  })
  return { ok: true }
}
