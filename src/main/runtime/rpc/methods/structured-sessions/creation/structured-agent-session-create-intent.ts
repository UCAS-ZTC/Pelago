import { join } from 'node:path'
import { computeAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { agentSessionAccountHome } from '../../../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { PELAGO_DIRECT_AGENT } from '../../../../../pelago-direct/pelago-direct-agent-definition'
import { getRepoExecutionHostId, isNativeLocalLocation, LOCAL_EXECUTION_HOST_ID, parseExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentId } from '../../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { ORCA_LAYOUT_OWNER_IS_MAIN } from '../../../../../../shared/workspace-layout/layout-owner-switch'
import { structuredAgentSessionClosedBeforeCreate } from './structured-agent-session-close-before-create'
import type { StructuredSessionSurface } from '../../../../agent-session/lifecycle/structured-agent-session-close'
import type { ChatTabPlacement } from '../../../../session-tabs/chat/agent-session-tab-layout'
import { structuredAgentSessionTabId } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import type {
  AgentSessionAttachResult,
  AgentSessionMutationEnvelope,
  AgentSessionMutationResult
} from '../../../../../../shared/agent-session/agent-session-wire'
import { resolveEnvironment } from '../../../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { getProfileUserDataPath } from '../../../../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { AgentSessionAttachParams } from '../../../../../native-chat/agent-session-wire/acquisition/structured-agent-session-attach'
import {
  AgentSessionRefusalError,
  agentSessionRefusalError,
  refuse
} from '../../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { AgentSessionWorkspaceTarget } from '../../../../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  StructuredAgentSessionResumeSource,
  StructuredAgentSessionFirstMessage
} from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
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
export async function resolveWorkspaceTargetCreateIntent(args: {
  runtime: OrcaRuntimeService
  envelope: AgentSessionMutationEnvelope
  worktree: string
  workspaceTarget: AgentSessionWorkspaceTarget
}): Promise<AgentSessionAttachParams & { hostLaunchDirectory?: string }> {
  const wt = args.workspaceTarget
  const matchesSelector = args.worktree === wt.workspaceId || args.worktree === `id:${wt.workspaceId}`
  if (!matchesSelector || !wt.remoteRootPath || /[\0\r\n]/.test(wt.remoteRootPath)) {
    throw new AgentSessionRefusalError(
      refuse('agent_session_operation_invalid', { reason: 'requestMalformed' }, 'Invalid workspace target.')
    )
  }
  const parsedHost = parseExecutionHostId(wt.executionHostId)
  if (!parsedHost) {
    throw new AgentSessionRefusalError(
      refuse('agent_session_operation_invalid', { reason: 'requestMalformed' }, 'Invalid workspace execution host.')
    )
  }
  const store = args.runtime.requireStore()
  if (parsedHost.kind === 'ssh') {
    const sshId = wt.sshTargetId ?? parsedHost.targetId
    const hasTarget = store.getSshTargets?.().some((t) => t.id === sshId)
    const hasRepo = store.getRepos().some((r) => getRepoExecutionHostId(r) === wt.executionHostId)
    if (!hasTarget && !hasRepo) {
      throw new AgentSessionRefusalError(
        refuse('agent_session_operation_invalid', { reason: 'requestMalformed' }, `Unknown SSH workspace target: ${sshId}.`)
      )
    }
  } else if (parsedHost.kind === 'runtime') {
    const envId = wt.runtimeEnvironmentId ?? parsedHost.environmentId
    const env = await resolveEnvironment(getProfileUserDataPath(), envId).catch(() => null)
    const hasRepo = store.getRepos().some((r) => getRepoExecutionHostId(r) === wt.executionHostId)
    if (!env && !hasRepo) {
      throw new AgentSessionRefusalError(
        refuse('agent_session_operation_invalid', { reason: 'requestMalformed' }, `Unknown runtime workspace environment: ${envId}.`)
      )
    }
  }
  const options = args.runtime.structuredAgentSessionLaunchSeedOptions('pelago-direct')
  return {
    envelope: { sessionId: args.envelope.sessionId, clientOperationId: args.envelope.clientOperationId, expectedRuntimeFence: null, payloadFingerprint: '' },
    location: {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      wslDistro: null,
      workspaceId: wt.workspaceId,
      workspaceKind: wt.workspaceId.startsWith('folder:') ? 'folder' : 'git-worktree'
    },
    provider: 'pelago-direct',
    agent: 'pelago-direct',
    accountHome: agentSessionAccountHome(PELAGO_DIRECT_AGENT, join(getProfileUserDataPath(), 'pelago-direct')),
    ...(options ? { options } : {}),
    workspaceTarget: wt,
    hostLaunchDirectory: wt.remoteRootPath,
    runtimeKind: 'native'
  }
}

export function validatePersonaBotCreateBinding(args: {
  runtime: OrcaRuntimeService
  host: StructuredAgentSessionHost
  agent: StructuredAgentId
  personaBotId: string
  location: AgentSessionAttachParams['location']
  workspaceTarget?: AgentSessionWorkspaceTarget
  priorOperation: { outcome: { status: string }; fingerprint: string } | null
  hostFingerprint: string
}): void {
  const fail = (message: string): never => {
    throw new AgentSessionRefusalError(refuse('agent_session_operation_invalid', { reason: 'requestMalformed' }, message))
  }
  const allowPersona =
    isNativeLocalLocation(args.location) ||
    (args.agent === 'pelago-direct' && Boolean(args.workspaceTarget))
  if (!allowPersona) {
    fail('Company employee persona binding is only supported on native local workspaces.')
  }
  if (args.host.deps.isBotHome?.(args.location.workspaceId)) {
    fail('Cannot bind a separate employee persona onto a bot home workspace.')
  }
  const isExactReplay =
    args.priorOperation?.outcome.status === 'succeeded' &&
    args.priorOperation.fingerprint === args.hostFingerprint
  if (isExactReplay) {
    return
  }
  const targetBot = args.runtime.bots?.list?.().find((b) => b.id === args.personaBotId)
  if (!targetBot) {
    fail(`Company employee not found: ${args.personaBotId}.`)
  }
  if (targetBot!.paused) {
    fail(`Company employee "${targetBot!.name}" is paused.`)
  }
}

export function buildAtRestPublishTab(args: {
  runtime: OrcaRuntimeService
  tab: { workspaceId: string; agent: StructuredAgentId }
  sessionId: string
  surfaceTabId?: string
  activate: boolean
  tabPlace: {
    capture?: (surface: StructuredSessionSurface) => void
    placedByWindow?: boolean
    placement?: ChatTabPlacement
  }
  capture?: (surface: StructuredSessionSurface) => void
}): () => Promise<void> {
  return () => {
    const tableId = args.surfaceTabId ?? structuredAgentSessionTabId(args.sessionId)
    args.capture?.({ tableId, presentation: { raw: null, saved: [] } })
    if (ORCA_LAYOUT_OWNER_IS_MAIN && structuredAgentSessionClosedBeforeCreate(args.sessionId)) {
      return Promise.resolve()
    }
    return args.runtime.publishStructuredAgentSessionTab({
      workspaceId: args.tab.workspaceId,
      sessionId: args.sessionId,
      agent: args.tab.agent,
      activate: args.activate,
      ...args.tabPlace,
      ...(args.surfaceTabId ? { tabId: args.surfaceTabId } : {})
    })
  }
}

export async function publishCreatedAgentSessionTab(args: {
  runtime: OrcaRuntimeService
  host: StructuredAgentSessionHost
  tab: { workspaceId: string; agent: StructuredAgentId }
  activate: boolean
  tabPlace: {
    capture?: (surface: StructuredSessionSurface) => void
    placedByWindow?: boolean
    placement?: ChatTabPlacement
  }
  capture?: (surface: StructuredSessionSurface) => void
  attachedSurfaceTabId?: string
  result: AgentSessionMutationResult<AgentSessionAttachResult> & { ok: true }
}): Promise<AgentSessionMutationResult<AgentSessionAttachResult>> {
  const surfaceTabId =
    args.result.value.tabId ??
    args.attachedSurfaceTabId ??
    structuredAgentSessionTabId(args.result.value.sessionId)
  args.capture?.({ tableId: surfaceTabId, presentation: { raw: null, saved: [] } })
  if (
    ORCA_LAYOUT_OWNER_IS_MAIN &&
    structuredAgentSessionClosedBeforeCreate(args.result.value.sessionId)
  ) {
    return args.result
  }
  try {
    await args.runtime.publishStructuredAgentSessionTab({
      workspaceId: args.tab.workspaceId,
      sessionId: args.result.value.sessionId,
      agent: args.tab.agent,
      activate: args.activate,
      ...args.tabPlace,
      ...(surfaceTabId ? { tabId: surfaceTabId } : {})
    })
  } catch (error) {
    args.host.deps.logger.warn('publishing the tab of a created chat failed', {
      scope: 'create-tab-publication',
      sessionId: args.result.value.sessionId,
      error
    })
    return {
      ok: false,
      refusal: refuse(
        'agent_session_operation_unknown',
        { reason: 'tabUnconfirmed' },
        'The chat may have been created, but its tab could not be confirmed.'
      )
    }
  }
  const tabId = args.host.getSessionTabId?.(args.result.value.sessionId)
  return tabId ? { ...args.result, value: { ...args.result.value, tabId } } : args.result
}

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
  workspaceTarget?: AgentSessionWorkspaceTarget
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
      ...(params.workspaceTarget !== undefined ? { workspaceTarget: params.workspaceTarget } : {}),
      userConversationName: params.userConversationName
    }
  })
}
