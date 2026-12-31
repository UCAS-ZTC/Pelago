// Host lifecycle hooks that drive staged provider-switch commit and provider handoff clearing.
import type { ProviderSwitchHostContext } from './structured-agent-session-provider-switch-readiness'
import { commitPendingStructuredAgentSessionProviderSwitch } from './structured-agent-session-provider-switch-commit'

export function createHostProviderSwitchHooks(
  input: Pick<
    ProviderSwitchHostContext,
    'deps' | 'sessions' | 'serialize' | 'stopAgent' | 'startFlights' | 'reconcileLeases'
  > & {
    openConversation: ProviderSwitchHostContext['openConversation']
    clientDelivery: {
      subscribers: { publish: ProviderSwitchHostContext['publish'] }
      publishGenerationEnded: ProviderSwitchHostContext['publishWorkChanged']
      publishStatus?: (sessionId: string) => void
      readChildWork: ProviderSwitchHostContext['readChildWork']
      childWorkOpen: ProviderSwitchHostContext['childWorkOpen']
      readStopping: ProviderSwitchHostContext['readStopping']
    }
  }
) {
  const getContext = (): ProviderSwitchHostContext => ({
    deps: input.deps,
    sessions: input.sessions,
    serialize: input.serialize,
    openConversation: input.openConversation,
    publish: (id, journal) => input.clientDelivery.subscribers.publish(id, journal),
    publishWorkChanged: (id) => input.clientDelivery.publishGenerationEnded(id),
    publishStatus: (id) => input.clientDelivery.publishStatus?.(id),
    readChildWork: input.clientDelivery.readChildWork,
    childWorkOpen: input.clientDelivery.childWorkOpen,
    readStopping: input.clientDelivery.readStopping,
    stopAgent: input.stopAgent,
    ...(input.startFlights ? { startFlights: input.startFlights } : {}),
    ...(input.reconcileLeases ? { reconcileLeases: input.reconcileLeases } : {}),
    now: () => input.deps.now?.() ?? Date.now()
  })
  return {
    commitPendingProviderSwitch: (sessionId: string, options?: { reconcile?: boolean }) => {
      const record = input.deps.store.getRecord(sessionId)
      return record?.pendingProviderSwitch || record?.providerHandoff?.dividerItemId
        ? commitPendingStructuredAgentSessionProviderSwitch(getContext(), sessionId, options)
        : Promise.resolve(false)
    },
    clearProviderHandoff: async (sessionId: string): Promise<void> => {
      const ctx = getContext()
      if (!ctx.deps.store.getRecord(sessionId)?.providerHandoff) {
        return
      }
      await ctx.deps.store.updateRecord(sessionId, {
        kind: 'clear-provider-handoff',
        now: ctx.now()
      })
    }
  }
}
