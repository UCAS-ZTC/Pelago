// Host capability and active-work readiness predicates for in-chat harness switches.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  AgentSessionPendingProviderSwitch,
  AgentSessionSwitchProviderResult
} from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  modelFabricSelectionsEqual,
  type ModelFabricSelectionRef
} from '../../../../shared/model-fabric/model-fabric-identifiers'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { adapterSupportsCreateIfDeclared } from '../providers/structured-agent-session-provider-support'
import { readHostStructuredAgentSessionWork } from '../observations/structured-agent-session-read-work'
import { clearSessionExecutedModel } from '../journal-ingress/pelago-turn-routing-cache'
import { structuredAgentSessionChildOwesWork } from '../recovery/structured-agent-session-outgrown-child'
import { StructuredAgentSessionEvictionError } from '../termination/structured-agent-session-eviction'
import { revokeHostModelFabricSessionFence } from '../../../model-fabric/model-fabric-runtime-service'
import {
  buildSameProviderFabricHandoff,
  isRecordModelFabricActive,
  isTargetModelFabricActive,
  syncSessionParamsFence
} from './structured-agent-session-model-fabric-switch'
import type { StructuredAgentSessionMutationContext } from './structured-agent-session-mutation-context'

function isReplayedSwitchResult(value: unknown): value is AgentSessionSwitchProviderResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'agent' in value &&
    typeof value.agent === 'string' &&
    'applied' in value &&
    (value.applied === 'immediate' ||
      value.applied === 'pending' ||
      value.applied === 'unchanged') &&
    'options' in value &&
    typeof value.options === 'object' &&
    value.options !== null
  )
}

export function readReplayedSwitchResult(
  value: unknown,
  fallbackAgent: StructuredAgentId
): AgentSessionSwitchProviderResult {
  return isReplayedSwitchResult(value)
    ? value
    : { agent: fallbackAgent, applied: 'unchanged', options: {} }
}

export async function tryEvictSessionChild(
  context: ProviderSwitchHostContext,
  sessionId: string
): Promise<boolean> {
  try {
    await context.stopAgent(sessionId, { cause: 'evict', resting: true })
    return true
  } catch (error) {
    if (error instanceof StructuredAgentSessionEvictionError) {
      return false
    }
    throw error
  }
}

export type ProviderSwitchHostContext = Pick<
  StructuredAgentSessionMutationContext,
  | 'deps'
  | 'sessions'
  | 'serialize'
  | 'openConversation'
  | 'publish'
  | 'publishWorkChanged'
  | 'readChildWork'
  | 'childWorkOpen'
  | 'readStopping'
  | 'stopAgent'
  | 'now'
> & {
  publishStatus?: (sessionId: string) => void
  startFlights?: StructuredAgentSessionMutationContext['startFlights']
  reconcileLeases?: (sessionId?: string) => Promise<unknown>
}

export function hostSupportsTargetAgent(
  deps: Pick<StructuredAgentSessionHostDeps, 'agents' | 'adapter'>,
  record: AgentSessionRecord,
  agent: StructuredAgentId
): boolean {
  return (
    deps.agents.definition(agent) !== null &&
    adapterSupportsCreateIfDeclared(deps.adapter, record.location, agent)
  )
}

export async function sessionOwesWorkForProviderSwitch(
  context: ProviderSwitchHostContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession
): Promise<boolean> {
  if (
    context.startFlights?.get(sessionId) ||
    (await context.readStopping(sessionId)) ||
    session.child?.phase === 'starting' ||
    session.child?.close
  ) {
    return true
  }
  const workHost = { store: context.deps.store, sessions: context.sessions }
  const { state } = await readHostStructuredAgentSessionWork(workHost, sessionId, { kind: 'state' })
  if (
    state.activeTurn !== null ||
    state.owedEnteredSubmissions.length > 0 ||
    state.commandAdmission.promptPending
  ) {
    return true
  }
  return structuredAgentSessionChildOwesWork({
    currentWork: () =>
      readHostStructuredAgentSessionWork(workHost, sessionId, { kind: 'child-work' }),
    childWork: () => context.readChildWork(sessionId),
    childWorkOpen: () => context.childWorkOpen(sessionId),
    hasOpenDispatch: () => {
      const record = context.deps.store.getConversation(sessionId)
      return record !== null && context.deps.hasOpenDispatch?.(record) === true
    },
    providerHoldsDispatch: () =>
      context.deps.adapter.holdsDispatch?.(sessionId) === true ||
      (session.child?.heldSends?.()?.size ?? 0) > 0
  })
}

/** Handles `switchProvider` when target matches current provider (full replace or incremental pick). */
export async function applySameProviderSwitchOptions(
  context: ProviderSwitchHostContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  record: AgentSessionRecord,
  cleanOptions: Record<string, string> | undefined,
  replaceOptions: boolean,
  now: number,
  forceRestart = false,
  modelFabric?: ModelFabricSelectionRef | null,
  outgoingModelFabricActive = false
): Promise<AgentSessionSwitchProviderResult> {
  const hadPending = Boolean(record.pendingProviderSwitch)
  const nextOpts = cleanOptions ?? {}
  const nextModelFabric =
    modelFabric !== undefined ? modelFabric : replaceOptions ? undefined : record.modelFabric
  const modelFabricChanged = !modelFabricSelectionsEqual(record.modelFabric, nextModelFabric)
  const optionsChanged =
    replaceOptions && JSON.stringify(record.options ?? {}) !== JSON.stringify(nextOpts)
  if ((replaceOptions && (forceRestart || optionsChanged)) || modelFabricChanged) {
    const stageSameProvider = async () => {
      const outgoingFabric =
        outgoingModelFabricActive || isRecordModelFabricActive(context.deps, sessionId, record)
      const pending: AgentSessionPendingProviderSwitch = {
        provider: record.provider,
        accountHome: record.accountHome,
        ...(cleanOptions ? { options: cleanOptions } : {}),
        ...(modelFabric !== undefined ? { modelFabric } : {}),
        ...(replaceOptions ? { replaceOptions: true } : {}),
        ...(forceRestart ? { forceRestart: true } : {}),
        ...(outgoingFabric ? { outgoingModelFabricActive: true } : {}),
        fromProvider: record.provider,
        requestedAt: now
      }
      await context.deps.store.updateRecord(sessionId, {
        kind: 'stage-provider-switch',
        pending,
        now
      })
      context.publishWorkChanged(sessionId)
      context.publishStatus?.(sessionId)
      return { agent: record.provider, applied: 'pending' as const, options: nextOpts }
    }
    if (await sessionOwesWorkForProviderSwitch(context, sessionId, session)) {
      return stageSameProvider()
    }
    const wasFabric =
      (outgoingModelFabricActive && record.modelFabric !== null) ||
      isRecordModelFabricActive(context.deps, sessionId, record)
    if (session.child && !(await tryEvictSessionChild(context, sessionId))) {
      return stageSameProvider()
    }
    const latest = context.deps.store.getRecord(sessionId) ?? record
    if (
      session.child !== null ||
      latest.lease.ownerProcess !== null ||
      latest.lease.claimStatus !== 'released'
    ) {
      return stageSameProvider()
    }
    const prevFence = latest.lease.runtimeFence
    const nextFabricActive = isTargetModelFabricActive(
      context.deps,
      latest,
      latest.provider,
      cleanOptions,
      nextModelFabric
    )
    const forceIsolateHandle = Boolean(forceRestart && (wasFabric || nextFabricActive))
    const fabricHandoff =
      modelFabricChanged || forceIsolateHandle
        ? await buildSameProviderFabricHandoff(session, latest, now)
        : {}
    const updated = await context.deps.store.updateRecord(sessionId, {
      kind: 'commit-same-provider-switch',
      commit: {
        options: cleanOptions,
        replaceOptions,
        modelFabric: nextModelFabric,
        updateModelFabric: modelFabric !== undefined || replaceOptions,
        ...(forceIsolateHandle ? { forceIsolateHandle: true } : {}),
        ...fabricHandoff,
        now
      }
    })
    if (modelFabricChanged || forceRestart) {
      revokeHostModelFabricSessionFence(sessionId, prevFence)
    }
    if (updated.lease.runtimeFence !== prevFence) {
      syncSessionParamsFence(context.deps.store, session, sessionId, updated.lease.runtimeFence)
    }
    clearSessionExecutedModel(sessionId)
    context.publishWorkChanged(sessionId)
    context.publishStatus?.(sessionId)
    return { agent: updated.provider, applied: 'immediate', options: updated.options ?? {} }
  }
  let current = hadPending
    ? await context.deps.store.updateRecord(sessionId, {
        kind: 'clear-pending-provider-switch',
        now
      })
    : record
  const cleanEntries = Object.entries(cleanOptions ?? {})
  for (const [key, value] of cleanEntries) {
    current = await context.deps.store.updateRecord(sessionId, {
      kind: 'pick-option',
      args: { sessionId, fence: current.lease.runtimeFence, key, value, models: undefined, now }
    })
  }
  if (cleanEntries.length > 0) {
    clearSessionExecutedModel(sessionId)
  }
  if (hadPending || cleanOptions) {
    context.publishWorkChanged(sessionId)
    context.publishStatus?.(sessionId)
  }
  return {
    agent: current.provider,
    applied: hadPending ? 'immediate' : 'unchanged',
    options: current.options ?? {}
  }
}

/** Applies a staged same-provider switch (options replace and/or session `modelFabric` change). */
export async function commitPendingSameProviderSwitch(
  context: ProviderSwitchHostContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  latest: AgentSessionRecord,
  pending: AgentSessionPendingProviderSwitch,
  preEvictFabric = false
): Promise<void> {
  const now = context.now()
  const prevFence = latest.lease.runtimeFence
  const updateModelFabric = pending.modelFabric !== undefined || Boolean(pending.replaceOptions)
  const nextFabric = pending.modelFabric !== undefined ? pending.modelFabric : undefined
  const nextFabricActive = isTargetModelFabricActive(
    context.deps,
    latest,
    latest.provider,
    pending.options,
    nextFabric
  )
  const wasFabric = Boolean(preEvictFabric || pending.outgoingModelFabricActive)
  const forceIsolateHandle = Boolean(
    (pending.replaceOptions || pending.forceRestart) && (wasFabric || nextFabricActive)
  )
  const willIsolate =
    forceIsolateHandle ||
    (updateModelFabric && !modelFabricSelectionsEqual(latest.modelFabric, nextFabric))
  const fabricHandoff = willIsolate
    ? await buildSameProviderFabricHandoff(session, latest, now)
    : {}
  const updated = await context.deps.store.updateRecord(sessionId, {
    kind: 'commit-same-provider-switch',
    commit: {
      options: pending.options,
      replaceOptions: Boolean(pending.replaceOptions),
      modelFabric: nextFabric,
      updateModelFabric,
      ...(forceIsolateHandle ? { forceIsolateHandle: true } : {}),
      ...fabricHandoff,
      now
    }
  })
  revokeHostModelFabricSessionFence(sessionId, prevFence)
  if (updated.lease.runtimeFence !== prevFence) {
    syncSessionParamsFence(context.deps.store, session, sessionId, updated.lease.runtimeFence)
  }
  clearSessionExecutedModel(sessionId)
  context.publishWorkChanged(sessionId)
  context.publishStatus?.(sessionId)
}
