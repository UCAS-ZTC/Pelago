// Capability-checked structured agent session launch for the Engineering IDE right sidebar without hijacking Bottom Terminal.
import {
  structuredAgentSessionHostSupports,
  supportsStructuredAgentSessionCreateMessage
} from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { closeStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-close'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { AgentSessionWorkspaceTarget } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  AgentSessionAttachResult,
  AgentSessionMutationResult
} from '../../../shared/agent-session/agent-session-wire'
import { AGENT_SESSION_CREATE_TAB_ID_RUNTIME_CAPABILITY } from '../../../shared/agent-session/lifecycle/operations/agent-session-create-capabilities'
import { structuredAgentSessionCreateParams } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { structuredAgentSessionMessageSendMutation } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { parseExecutionHostId, type ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../shared/identifiers/non-secure-context-uuid'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ModelFabricSelectionRef } from '../../../shared/model-fabric/model-fabric-identifiers'
import { normalizePelagoDefaultModelFabric } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { IDE_ASK_MODE_PROMPT_PREFIX } from '@/components/native-chat/session/options/structured/native-chat-ide-mode-context'
import type { IdeAgentMode } from './PelagoIdeAgentModeSelector'
import {
  claimPelagoIdeAgentSession,
  releasePelagoIdeAgentSessionClaim,
  sanitizePelagoIdeSessionTitle,
  setPelagoIdeAgentSession,
  type PelagoIdeExecutionTarget
} from './pelago-ide-agent-session-registry'
import type { PelagoIdeModelSelectionRef } from './pelago-ide-agent-session-storage'

function buildAiWorktreeSlug(prompt: string): string {
  const ascii = prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20)
  const suffix = Math.random().toString(36).slice(2, 6)
  return ascii ? `ai-${ascii}-${suffix}` : `ai-task-${suffix}`
}

export async function provisionThreadWorktree(args: {
  worktreeId: string
  hostId: ExecutionHostId
  prompt: string
}): Promise<{ ok: true; worktreeId: string; branch: string; path: string } | { ok: false; message: string }> {
  try {
    const state = useAppStore.getState()
    const known = state.getKnownWorktreeById?.(args.worktreeId, args.hostId)
    const repoId = known?.repoId ?? args.worktreeId.split('::')[0]
    if (!repoId) {
      return { ok: false, message: translate('pelago.ide.review.missingWorktreeRepo', 'Cannot resolve repository for isolated worktree.') }
    }
    const repo = state.repos.find((r) => r.id === repoId)
    const rawBranch = known?.branch?.replace(/^refs\/heads\//, '').trim() || repo?.worktreeBaseRef?.replace(/^refs\/heads\//, '').trim() || 'main'
    const slug = buildAiWorktreeSlug(args.prompt)
    const res = await state.createWorktree(
      repoId, slug, rawBranch, 'inherit',
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { executionHostId: args.hostId, branchIntent: 'create-new' }
    )
    const createdBranch = res.worktree.branch?.replace(/^refs\/heads\//, '').trim() || res.worktree.displayName || slug
    return { ok: true, worktreeId: res.worktree.id, branch: createdBranch, path: res.worktree.path }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export async function executeStartSessionAttempt(
  args: Parameters<typeof launchPelagoIdeAgentSession>[0],
  callbacks: { onSuccess: () => void; onError: (message: string) => void; onDone: () => void }
): Promise<void> {
  try {
    const outcome = await launchPelagoIdeAgentSession(args)
    if (outcome.ok === 'stale') { return }
    if (!outcome.ok) { callbacks.onError(outcome.message); return }
    callbacks.onSuccess()
  } catch (error) {
    if (args.isCurrent()) { callbacks.onError(error instanceof Error ? error.message : String(error)) }
  } finally {
    if (args.isCurrent()) { callbacks.onDone() }
  }
}

export function buildPelagoIdeWorkspaceTarget(args: {
  worktreeId: string | null
  effectiveHostId: ExecutionHostId
  remoteRootPath: string | null
  wslDistro: string | null
}): AgentSessionWorkspaceTarget | undefined {
  if (!args.worktreeId || !args.remoteRootPath) {
    return undefined
  }
  const parsedHost = parseExecutionHostId(args.effectiveHostId)
  if (!parsedHost || (parsedHost.kind === 'local' && !args.wslDistro)) {
    return undefined
  }
  return {
    executionHostId: args.effectiveHostId,
    workspaceId: args.worktreeId,
    remoteRootPath: args.remoteRootPath,
    ...(parsedHost.kind === 'ssh' ? { sshTargetId: parsedHost.targetId } : {}),
    ...(parsedHost.kind === 'runtime' ? { runtimeEnvironmentId: parsedHost.environmentId } : {}),
    ...(args.wslDistro ? { wslDistro: args.wslDistro } : {})
  }
}

export async function launchPelagoIdeAgentSession({
  target,
  hostId,
  worktreeId,
  sessionWorktreeId,
  executionTarget = 'local',
  targetBranch,
  threadId,
  agent,
  agentMode,
  defaultModelFabric,
  modelSelection,
  personaBotId,
  personaBotName,
  workspaceTarget,
  activeRelativePath,
  contextBlocks,
  prompt,
  isCurrent
}: {
  target: RuntimeClientTarget
  hostId: ExecutionHostId
  worktreeId: string
  sessionWorktreeId?: string
  executionTarget?: PelagoIdeExecutionTarget
  targetBranch?: string
  threadId?: string
  agent: TuiAgent
  agentMode: IdeAgentMode
  defaultModelFabric?: ModelFabricSelectionRef | null
  modelSelection?: PelagoIdeModelSelectionRef | null
  personaBotId?: string | null
  personaBotName?: string | null
  workspaceTarget?: AgentSessionWorkspaceTarget
  activeRelativePath: string | null
  contextBlocks?: string
  prompt: string
  isCurrent: () => boolean
}): Promise<{ ok: true } | { ok: false; message: string } | { ok: 'stale' }> {
  const effectiveSessionWorktreeId = sessionWorktreeId ?? worktreeId
  const nativeAskSupported = agent === 'pelago-direct'
  const modePrefix = agentMode === 'ask' && !nativeAskSupported ? IDE_ASK_MODE_PROMPT_PREFIX : ''
  const trimmedContext = contextBlocks?.trim()
  const fileContext = trimmedContext
    ? `${trimmedContext}\n`
    : activeRelativePath
      ? `${translate('pelago.ide.context.activeFileLine', 'Current file: `{{path}}`', { path: activeRelativePath })}\n\n`
      : ''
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
  if (agentMode === 'ask') {
    launchOptions.interactionMode = nativeAskSupported ? 'ask' : 'plan'
  } else if (agentMode === 'plan') {
    launchOptions.interactionMode = 'plan'
  }
  const effectivePersonaBotId =
    target.kind === 'local' && personaBotId?.trim() ? personaBotId.trim() : undefined
  const normalizedDefault =
    target.kind === 'local' && agent === 'pelago-direct' && !effectivePersonaBotId
      ? normalizePelagoDefaultModelFabric(defaultModelFabric)
      : null
  if (modelSelection && target.kind === 'local' && agent === 'pelago-direct') {
    launchOptions.model = `${modelSelection.providerId}/${modelSelection.modelId}`
  } else if (normalizedDefault) {
    launchOptions.model = `${normalizedDefault.providerId}/${normalizedDefault.modelId}`
  }
  const params = structuredAgentSessionCreateParams({
    sessionId,
    worktree: toRuntimeWorktreeSelector(effectiveSessionWorktreeId),
    agent,
    ...(supportsTabId ? { tabId } : {}),
    ...(Object.keys(launchOptions).length > 0 ? { options: launchOptions } : {}),
    ...(effectivePersonaBotId ? { personaBotId: effectivePersonaBotId } : {}),
    ...(workspaceTarget ? { workspaceTarget } : {}),
    ...(supportsCreateMessage
      ? { firstMessage: { clientMessageId: createBrowserUuid(), body: messageBody } }
      : {}),
    randomUuid: createBrowserUuid
  })
  // Claim scoped ownership before `agentSession.create` so immediate host snapshots cannot leak into Bottom Terminal.
  claimPelagoIdeAgentSession(hostId, worktreeId, sessionId, effectiveSessionWorktreeId)
  let result: AgentSessionMutationResult<AgentSessionAttachResult>
  try {
    result = await callStructuredAgentSession<AgentSessionMutationResult<AgentSessionAttachResult>>(
      target,
      'agentSession.create',
      params
    )
  } catch (error) {
    releasePelagoIdeAgentSessionClaim(hostId, worktreeId, sessionId, effectiveSessionWorktreeId)
    throw error
  }
  if (!isCurrent()) {
    if (result.ok) {
      void closeStructuredAgentSession(target, sessionId).catch(() => undefined)
    } else {
      releasePelagoIdeAgentSessionClaim(hostId, worktreeId, sessionId, effectiveSessionWorktreeId)
    }
    return { ok: 'stale' }
  }
  if (!result.ok) {
    releasePelagoIdeAgentSessionClaim(hostId, worktreeId, sessionId, effectiveSessionWorktreeId)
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
    ...(threadId ? { threadId } : {}),
    sessionId,
    tabId,
    agent,
    agentMode,
    executionTarget,
    ...(executionTarget === 'worktree' && effectiveSessionWorktreeId !== worktreeId
      ? { targetWorktreeId: effectiveSessionWorktreeId }
      : {}),
    ...(targetBranch ? { targetBranch } : {}),
    ...(modelSelection !== undefined ? { modelSelection } : {}),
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
