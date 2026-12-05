import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { structuredAgentSessionOptionStamp } from '../../../../../../src/shared/agent-session/options/reconciliation/structured-agent-session-option-state'
import { mobileStructuredSessionStatusFeed } from '../../agent-session/mobile-structured-session-status-feed'
import { useHostModelCatalogCache } from './mobile-host-model-catalog-query'

const noSubscription = (): (() => void) => () => {}

// Track other devices’ picks only while the host status feed is enabled.
export function useMobileStructuredSessionOptionStamp(args: {
  client: RpcClient | null
  sessionId: string | null
  enabled: boolean
}): string {
  const { client, sessionId, enabled } = args
  const feed = enabled && client && sessionId ? mobileStructuredSessionStatusFeed(client) : null
  const subscribe = useCallback(
    (listener: () => void) => (feed ? feed.subscribe(listener) : noSubscription()),
    [feed]
  )
  const readStamp = (): string => {
    const summary = feed && sessionId ? feed.getSnapshot().get(sessionId) : undefined
    return JSON.stringify([structuredAgentSessionOptionStamp(summary), summary?.hostExecutionPhase])
  }
  return useSyncExternalStore(subscribe, readStamp, readStamp)
}

/** Tracks the session's live active harness from the host status feed across in-chat switches. */
export function useMobileStructuredSessionLiveAgent(args: {
  client: RpcClient | null
  sessionId: string | null
  enabled: boolean
}): string | undefined {
  const { client, sessionId, enabled } = args
  const feed = enabled && client && sessionId ? mobileStructuredSessionStatusFeed(client) : null
  const subscribe = useCallback(
    (listener: () => void) => (feed ? feed.subscribe(listener) : noSubscription()),
    [feed]
  )
  const readAgent = (): string | undefined => {
    const summary = feed && sessionId ? feed.getSnapshot().get(sessionId) : undefined
    return typeof summary?.agent === 'string' && summary.agent.length > 0
      ? summary.agent
      : undefined
  }
  return useSyncExternalStore(subscribe, readAgent, readAgent)
}

/** Combined status-feed subscription returning option stamp, active harness, live args, and model catalog cache. */
export function useMobileStructuredSessionLiveFeed<
  T extends {
    hostId?: string | null
    client: RpcClient | null
    sessionId: string | null
    agent: string | null
    enabled: boolean
    connected: boolean
    hostSupport?: { statusFeed?: boolean } | null
  }
>(args: T) {
  const statusFeedEnabled = args.enabled && args.connected && args.hostSupport?.statusFeed === true
  const feedArgs = { client: args.client, sessionId: args.sessionId, enabled: statusFeedEnabled }
  const optionStamp = useMobileStructuredSessionOptionStamp(feedArgs)
  const activeAgent: string | null =
    useMobileStructuredSessionLiveAgent(feedArgs) ?? args.agent ?? null
  const liveArgs = useMemo(
    () => (activeAgent === args.agent ? args : { ...args, agent: activeAgent }),
    [args, activeAgent]
  )
  const modelCatalogCache = useHostModelCatalogCache({
    hostId: args.hostId ?? undefined,
    client: args.client,
    agent: activeAgent,
    enabled: args.enabled
  })
  return { optionStamp, activeAgent, liveArgs, modelCatalogCache }
}
