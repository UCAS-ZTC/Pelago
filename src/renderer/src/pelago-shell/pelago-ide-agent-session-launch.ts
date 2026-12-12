// Capability-checked structured agent session launch for the Engineering IDE right sidebar without hijacking Bottom Terminal.
import {
  structuredAgentSessionHostSupports,
  supportsStructuredAgentSessionCreateMessage
} from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import { useAppStore } from '@/store/index'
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
import type { IdeAgentMode } from './PelagoIdeAgentComposer'
import { setPelagoIdeAgentSession } from './pelago-ide-agent-session-registry'

export async function launchPelagoIdeAgentSession({
  target,
  hostId,
  worktreeId,
  agent,
  agentMode,
  activeRelativePath,
  prompt,
  isCurrent
}: {
  target: RuntimeClientTarget
  hostId: ExecutionHostId
  worktreeId: string
  agent: TuiAgent
  agentMode: IdeAgentMode
  activeRelativePath: string | null
  prompt: string
  isCurrent: () => boolean
}): Promise<{ ok: true } | { ok: false; message: string } | { ok: 'stale' }> {
  const modePrefix =
    agentMode === 'ask' ? '[Ask mode — answer concisely without modifying files]\n' : ''
  const fileContext = activeRelativePath ? `[Active file: ${activeRelativePath}]\n` : ''
  const fullText = `${modePrefix}${fileContext}${prompt}`
  const sessionId = createBrowserUuid()
  const tabId = createBrowserUuid()
  const priorTerminalTabId =
    useAppStore
      .getState()
      .unifiedTabsByWorktree[worktreeId]?.find((tab) => tab.contentType === 'terminal')?.id ?? null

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
  const params = structuredAgentSessionCreateParams({
    sessionId,
    worktree: toRuntimeWorktreeSelector(worktreeId),
    agent,
    ...(supportsTabId ? { tabId } : {}),
    ...(agentMode !== 'agent' ? { options: { interactionMode: 'plan' } } : {}),
    ...(supportsCreateMessage
      ? { firstMessage: { clientMessageId: createBrowserUuid(), body: messageBody } }
      : {}),
    randomUuid: createBrowserUuid
  })
  const result = await callStructuredAgentSession<
    AgentSessionMutationResult<AgentSessionAttachResult>
  >(target, 'agentSession.create', params)
  if (!isCurrent()) {
    if (result.ok) {
      void closeStructuredAgentSession(target, sessionId).catch(() => undefined)
    }
    return { ok: 'stale' }
  }
  if (!result.ok) {
    return { ok: false, message: result.refusal.message }
  }
  if (!supportsCreateMessage) {
    const sendResult = await callStructuredAgentSession<AgentSessionMutationResult<unknown>>(
      target,
      'agentSession.send',
      structuredAgentSessionMessageSendMutation({
        sessionId,
        clientOperationId: createBrowserUuid(),
        expectedRuntimeFence: result.fence,
        body: messageBody
      })
    )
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
  setPelagoIdeAgentSession({
    sessionId,
    tabId,
    agent,
    title: prompt.slice(0, 28),
    hostId,
    worktreeId
  })
  // Keep Bottom Terminal locked on its terminal tab instead of letting create hijack the dock.
  if (priorTerminalTabId) {
    window.queueMicrotask(() => {
      useAppStore.getState().activateTab?.(priorTerminalTabId, { recordFocus: false })
    })
  }
  return { ok: true }
}
