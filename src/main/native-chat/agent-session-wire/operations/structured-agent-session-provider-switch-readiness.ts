// Host capability and active-work readiness predicates for in-chat harness switches.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  AgentSessionPendingProviderSwitch,
  AgentSessionSwitchProviderResult
} from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { adapterSupportsCreateIfDeclared } from '../providers/structured-agent-session-provider-support'
import { readHostStructuredAgentSessionWork } from '../observations/structured-agent-session-read-work'
import { clearSessionExecutedModel } from '../journal-ingress/pelago-turn-routing-cache'
import { structuredAgentSessionChildOwesWork } from '../recovery/structured-agent-session-outgrown-child'
import type { StructuredAgentSessionMutationContext } from './structured-agent-session-mutation-context'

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
  forceRestart = false
): Promise<AgentSessionSwitchProviderResult> {
  const hadPending = Boolean(record.pendingProviderSwitch)
  const nextOpts = cleanOptions ?? {}
  if (
    replaceOptions &&
    (forceRestart || JSON.stringify(record.options ?? {}) !== JSON.stringify(nextOpts))
  ) {
    if (await sessionOwesWorkForProviderSwitch(context, sessionId, session)) {
      const pending: AgentSessionPendingProviderSwitch = {
        provider: record.provider,
        accountHome: record.accountHome,
        ...(cleanOptions ? { options: cleanOptions } : {}),
        replaceOptions: true,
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
      return { agent: record.provider, applied: 'pending', options: nextOpts }
    }
    if (session.child) {
      await context.stopAgent(sessionId, { cause: 'evict', resting: true })
    }
    const latest = context.deps.store.getRecord(sessionId) ?? record
    const cleared = latest.pendingProviderSwitch
      ? await context.deps.store.updateRecord(sessionId, {
          kind: 'clear-pending-provider-switch',
          now
        })
      : latest
    const replaced = await context.deps.store.updateRecord(sessionId, {
      kind: 'options',
      args: { sessionId, fence: cleared.lease.runtimeFence, options: nextOpts, now }
    })
    clearSessionExecutedModel(sessionId)
    context.publishWorkChanged(sessionId)
    context.publishStatus?.(sessionId)
    return { agent: replaced.provider, applied: 'immediate', options: replaced.options ?? {} }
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
