import { computeAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import type { AgentSessionWorkspaceTarget } from '../../../../../../shared/agent-session/lifecycle/agent-session-record'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { StructuredSessionSurface } from '../../../../agent-session/lifecycle/structured-agent-session-close'
// Resolve the host launch identity, then commit an at-rest create or the compatible acquired path.

import { assertAgentPromptRequestActive } from '../../../../terminal/input/agent-prompt-signals'
import { AgentSessionRefusalError } from '../../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type {
  AgentSessionAttachResult,
  AgentSessionMutationEnvelope,
  AgentSessionMutationResult
} from '../../../../../../shared/agent-session/agent-session-wire'
import {
  attachFingerprintFields,
  type AgentSessionAttachParams
} from '../../../../../native-chat/agent-session-wire/acquisition/structured-agent-session-attach'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionCaller } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type {
  StructuredAgentSessionResumeSource,
  StructuredAgentSessionFirstMessage
} from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import '../../../../../native-chat/agent-session-wire/options/structured-agent-session-options-read'
import { structuredAgentSessionOptionOverridesRefusal } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-option-intent'
import type { StructuredAgentSessionCreateOptions } from '../../../../../native-chat/agent-session-wire/acquisition/structured-agent-session-create'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import {
  captureStructuredAgentCliSource,
  type StructuredAgentCliSourceEvidence
} from '../../../../../native-chat/conversation-adoption/structured-agent-cli-source'
import type { StructuredAgentId } from '../../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { resolveUncommittedStructuredCreate } from './structured-agent-session-precommit-refusal'
import type { ChatTabPlacement } from '../../../../session-tabs/chat/agent-session-tab-layout'
import type { ModelFabricSelectionRef } from '../../../../../../shared/model-fabric/model-fabric-identifiers'

export type PreparedStructuredAgentSessionCreate = {
  host: StructuredAgentSessionHost
  attachParams: AgentSessionAttachParams
  hostLaunchDirectory?: string
  catalogModels?: StructuredAgentSessionCreateOptions['catalogModels']
  /** Null when the caller supplied its own location; only a resolved worktree publishes a tab. */
  tab: { workspaceId: string; agent: StructuredAgentId } | null
  /** Absent for older clients and provider-dependent in-process callers. */
  atRest?: StructuredAgentSessionCreateOptions
}

export { structuredAgentSessionCreateIntentFingerprint } from './structured-agent-session-create-intent'
import {
  assertValidStructuredCreateIntentArgs,
  buildAtRestPublishTab,
  publishCreatedAgentSessionTab,
  resolveCreatePickedOptions,
  resolveWorkspaceTargetCreateIntent,
  structuredAgentSessionCreateIntentFingerprint,
  validatePersonaBotCreateBinding
} from './structured-agent-session-create-intent'

/** Run throwing pre-commit work inside resolveUncommittedStructuredCreate so clients receive a no-effects refusal. */
export async function prepareStructuredAgentSessionCreateForWorktree(args: {
  runtime: OrcaRuntimeService
  /** Installs the host lazily; called at the same point the RPC handler always installed it. */
  ensureHost: () => Promise<StructuredAgentSessionHost>
  envelope: AgentSessionMutationEnvelope
  worktree: string
  agent: StructuredAgentId
  caller: StructuredAgentSessionCaller
  forkFrom?: { sessionId: string; throughItemId: string }
  resumeFrom?: StructuredAgentSessionResumeSource
  structuredAgentCliSourceEvidence?: StructuredAgentCliSourceEvidence
  /** Explicit picks override seed keys at rest; acquired in-process launches replace the seed. */
  optionsMode?: 'replace-model-selection'
  options?: Readonly<Record<string, string>>
  modelFabric?: ModelFabricSelectionRef | null
  personaBotId?: string
  workspaceTarget?: AgentSessionWorkspaceTarget
  /** Optional host-validated launch directory override (e.g. non-Git folder snapshot sandbox). */
  hostLaunchDirectoryOverride?: string
  /** Use the caller-reserved tab id at publication; absent, derive the legacy id. Keep it outside launch fingerprints. */
  tabId?: string
  firstMessage?: StructuredAgentSessionFirstMessage
  atRest?: boolean
  userConversationName?: string
  beforeFirstMessage?: () => void | Promise<void>
  beforeDelivery?: () => boolean
}): Promise<PreparedStructuredAgentSessionCreate> {
  assertValidStructuredCreateIntentArgs(args)
  const structuredAgentCliSourceEvidence =
    args.structuredAgentCliSourceEvidence ??
    (args.resumeFrom?.cliSource
      ? captureStructuredAgentCliSource(
          () => args.runtime.getAgentProviderSessionRows(),
          args.resumeFrom.cliSource,
          (source) => args.runtime.getStructuredAgentCliSourceRoute(source)
        )
      : undefined)
  // Adoption replay may need the record loaded from disk before source discovery can be skipped.
  let host = args.resumeFrom || args.forkFrom ? await args.ensureHost() : null
  const resolved =
    args.agent === 'pelago-direct' && args.workspaceTarget && !args.resumeFrom && !args.forkFrom
      ? await resolveWorkspaceTargetCreateIntent({
          runtime: args.runtime,
          envelope: args.envelope,
          worktree: args.worktree,
          workspaceTarget: args.workspaceTarget
        })
      : await args.runtime.resolveStructuredAgentSessionCreateIntent({
          envelope: args.envelope,
          worktree: args.worktree,
          agent: args.agent,
          callerKey: args.caller.callerKey,
          structuredAgentCliSourceEvidence,
          ...(args.resumeFrom ? { resumeFrom: args.resumeFrom } : {}),
          ...(args.forkFrom ? { forkFrom: args.forkFrom } : {})
        })
  const attachFingerprint = computeAgentSessionPayloadFingerprint({
    method: 'agentSession.attach',
    sessionId: args.envelope.sessionId,
    fields: attachFingerprintFields({ ...resolved, envelope: args.envelope })
  })
  host ??= await args.ensureHost()
  const priorOperation =
    args.atRest === undefined
      ? null
      : host.deps.store.getOperationRow(args.caller.callerKey, args.envelope.clientOperationId)
  // A capability update cannot change the contract of an already-recorded create.
  const legacyReplay =
    !args.firstMessage &&
    !args.options &&
    args.modelFabric === undefined &&
    args.personaBotId === undefined &&
    priorOperation?.fingerprint === attachFingerprint
  const atRest =
    args.atRest !== undefined &&
    (priorOperation?.fingerprint === args.envelope.payloadFingerprint ||
      (args.atRest && !legacyReplay))
  const hostFingerprint = atRest ? args.envelope.payloadFingerprint : attachFingerprint
  const refusal =
    atRest &&
    args.options &&
    structuredAgentSessionOptionOverridesRefusal(host.deps.agents, args.agent, args.options)
  if (refusal) {
    throw new AgentSessionRefusalError(refusal)
  }
  if (args.personaBotId !== undefined) {
    validatePersonaBotCreateBinding({
      runtime: args.runtime,
      host,
      agent: args.agent,
      personaBotId: args.personaBotId,
      location: resolved.location,
      workspaceTarget: args.workspaceTarget,
      priorOperation,
      hostFingerprint
    })
  }
  const { agent: _agent, provider: _provider, hostLaunchDirectory: resolvedLaunchDir, ...resolvedAttach } = resolved
  const hostLaunchDirectory = args.hostLaunchDirectoryOverride ?? resolvedLaunchDir
  const picked = resolveCreatePickedOptions({
    atRest,
    options: args.options,
    optionsMode: args.optionsMode,
    modelFabric: args.modelFabric,
    resolvedOptions: resolved.options
  })
  const isRemoteOrWslBridgeTarget =
    Boolean(args.workspaceTarget) &&
    (args.workspaceTarget!.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
      Boolean(args.workspaceTarget!.wslDistro))
  return {
    host,
    ...(hostLaunchDirectory ? { hostLaunchDirectory } : {}),
    attachParams: {
      ...resolvedAttach,
      ...(picked ? { options: picked } : {}),
      ...(args.modelFabric !== undefined ? { modelFabric: args.modelFabric } : {}),
      ...(args.personaBotId ? { personaBotId: args.personaBotId } : {}),
      ...(args.workspaceTarget ? { workspaceTarget: args.workspaceTarget } : {}),
      ...(args.tabId ? { surfaceTabId: args.tabId } : {}),
      provider: resolved.provider,
      agent: resolved.agent,
      envelope: { ...args.envelope, payloadFingerprint: hostFingerprint }
    },
    ...(atRest
      ? {
          atRest: {
            firstMessage: args.firstMessage,
            userConversationName: args.userConversationName,
            beforeFirstMessage: args.beforeFirstMessage,
            beforeDelivery: args.beforeDelivery
          }
        }
      : {}),
    tab: isRemoteOrWslBridgeTarget
      ? null
      : { workspaceId: resolved.location.workspaceId, agent: resolved.agent }
  }
}

/** The commit half. Past `attach`, a failure no longer proves the session does not exist. */
export async function commitStructuredAgentSessionCreate(args: {
  runtime: OrcaRuntimeService
  caller: StructuredAgentSessionCaller
  prepared: PreparedStructuredAgentSessionCreate
  activate: boolean
  capture?: (surface: StructuredSessionSurface) => void
  /** This machine's window made the create and opens the chat's tab where it reserved it. */
  placedByWindow?: boolean
  /** Where the creating client opens the chat, in this host's ids. */
  tabPlacement?: ChatTabPlacement
}): Promise<AgentSessionMutationResult<AgentSessionAttachResult>> {
  const { prepared } = args
  const tab = prepared.tab
  const tabPlace = {
    ...(args.capture ? { capture: args.capture } : {}),
    ...(args.placedByWindow ? { placedByWindow: true } : {}),
    ...(args.tabPlacement ? { placement: args.tabPlacement } : {})
  }
  if (prepared.atRest) {
    return prepared.host.create(args.caller, prepared.attachParams, {
      ...prepared.atRest,
      ...(prepared.catalogModels ? { catalogModels: prepared.catalogModels } : {}),
      ...(prepared.hostLaunchDirectory
        ? { hostLaunchDirectory: prepared.hostLaunchDirectory }
        : {}),
      ...(tab
        ? {
            publishTab: buildAtRestPublishTab({
              runtime: args.runtime,
              tab,
              sessionId: prepared.attachParams.envelope.sessionId,
              surfaceTabId: prepared.attachParams.surfaceTabId,
              activate: args.activate,
              tabPlace,
              capture: args.capture
            })
          }
        : {})
    })
  }
  const result = await prepared.host.attach(args.caller, prepared.attachParams, {
    ...(prepared.hostLaunchDirectory ? { hostLaunchDirectory: prepared.hostLaunchDirectory } : {}),
    ...(prepared.catalogModels ? { catalogModels: prepared.catalogModels } : {})
  })
  if (!result.ok || !prepared.tab) {
    return result
  }
  return publishCreatedAgentSessionTab({
    runtime: args.runtime,
    host: prepared.host,
    tab: prepared.tab,
    activate: args.activate,
    tabPlace,
    capture: args.capture,
    attachedSurfaceTabId: prepared.attachParams.surfaceTabId,
    result
  })
}

export async function createStructuredAgentSessionForWorktree(args: {
  runtime: OrcaRuntimeService
  ensureHost: () => Promise<StructuredAgentSessionHost>
  caller: StructuredAgentSessionCaller
  envelope: AgentSessionMutationEnvelope
  worktree: string
  agent: StructuredAgentId
  activate: boolean
  optionsMode?: 'replace-model-selection'
  options?: Readonly<Record<string, string>>
  modelFabric?: ModelFabricSelectionRef | null
  personaBotId?: string
  hostLaunchDirectoryOverride?: string
  tabId?: string
  /** Create without starting the agent; its first message starts it. */
  atRest?: true
  /** False publishes no tab; use `createBackgroundStructuredAgentSession`, which also keeps a restart from restoring one. */
  publishTab?: false
  firstMessage?: StructuredAgentSessionFirstMessage
  signal?: AbortSignal
  userConversationName?: string
  beforeFirstMessage?: () => void | Promise<void>
  beforeDelivery?: () => boolean
}): Promise<AgentSessionMutationResult<AgentSessionAttachResult>> {
  // An at-rest create's ledger row is keyed by its intent, as a client's create is.
  const envelope = args.atRest
    ? {
        ...args.envelope,
        payloadFingerprint: structuredAgentSessionCreateIntentFingerprint(args)
      }
    : args.envelope
  const { signal, beforeDelivery } = args
  // An aborted launch also withdraws the opening message once founding is under way.
  const deliverable = signal
    ? () => !signal.aborted && (beforeDelivery?.() ?? true)
    : beforeDelivery
  const prepared = await resolveUncommittedStructuredCreate(
    () =>
      prepareStructuredAgentSessionCreateForWorktree({
        ...args,
        envelope,
        ...(deliverable ? { beforeDelivery: deliverable } : {})
      }),
    args.agent
  )
  if ('refusal' in prepared) {
    return { ok: false, refusal: prepared.refusal }
  }
  assertAgentPromptRequestActive(args.signal)
  return commitStructuredAgentSessionCreate({
    runtime: args.runtime,
    caller: args.caller,
    prepared: args.publishTab === false ? { ...prepared, tab: null } : prepared,
    activate: args.activate
  })
}
