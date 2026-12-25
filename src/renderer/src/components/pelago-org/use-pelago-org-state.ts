// Live subscribed Pelago Org state hook with per-host single-flight deduplication and bounded LRU cache.
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  fetchPelagoOrgState,
  type PelagoOrgRpcTarget,
  type PelagoOrgStateSnapshot
} from './pelago-org-client'
import { publishPelagoOrgTerminology } from './pelago-org-display'

const MAX_CACHED_HOSTS = 16
const IDLE_EVICTION_TTL_MS = 5 * 60 * 1_000

type HostOrgView = {
  readonly state: PelagoOrgStateSnapshot | null
  readonly loading: boolean
  readonly error: unknown
}

type HostOrgCoordinator = {
  hostId: ExecutionHostId
  target: PelagoOrgRpcTarget
  subscribers: Set<() => void>
  stopBots: (() => void) | null
  inFlight: Promise<void> | null
  dirtyAfterInFlight: boolean
  abortController: AbortController | null
  evictTimer: ReturnType<typeof setTimeout> | null
  error: unknown
  loading: boolean
  view: HostOrgView
}

const IDLE_EMPTY_VIEW: HostOrgView = { state: null, loading: false, error: null }
const LOADING_EMPTY_VIEW: HostOrgView = { state: null, loading: true, error: null }
const cachedViewBySnapshot = new WeakMap<PelagoOrgStateSnapshot, HostOrgView>()

const orgSnapshotByHost = new BoundedMap<string, PelagoOrgStateSnapshot>({
  maxEntries: MAX_CACHED_HOSTS
})
const coordinatorsByHost = new Map<string, HostOrgCoordinator>()

function getCachedViewForSnapshot(snapshot: PelagoOrgStateSnapshot | null): HostOrgView {
  if (!snapshot) {
    return IDLE_EMPTY_VIEW
  }
  let view = cachedViewBySnapshot.get(snapshot)
  if (!view) {
    view = { state: snapshot, loading: false, error: null }
    cachedViewBySnapshot.set(snapshot, view)
  }
  return view
}

function updateAndNotifyHostView(coord: HostOrgCoordinator): void {
  const state = orgSnapshotByHost.peek(coord.hostId) ?? null
  const prev = coord.view
  if (prev.state === state && prev.loading === coord.loading && prev.error === coord.error) {
    return
  }
  coord.view = { state, loading: coord.loading, error: coord.error }
  for (const listener of coord.subscribers) {
    listener()
  }
}

function clearEvictTimer(coord: HostOrgCoordinator): void {
  if (coord.evictTimer !== null) {
    clearTimeout(coord.evictTimer)
    coord.evictTimer = null
  }
}

function getOrCreateCoordinator(
  hostId: ExecutionHostId,
  target: PelagoOrgRpcTarget
): HostOrgCoordinator {
  let coord = coordinatorsByHost.get(hostId)
  if (!coord) {
    const state = orgSnapshotByHost.peek(hostId) ?? null
    const loading = state === null
    coord = {
      hostId,
      target,
      subscribers: new Set(),
      stopBots: null,
      inFlight: null,
      dirtyAfterInFlight: false,
      abortController: null,
      evictTimer: null,
      error: null,
      loading,
      view: { state, loading, error: null }
    }
    coordinatorsByHost.set(hostId, coord)
  } else {
    coord.target = target
  }
  return coord
}

function startCoalescedRefresh(coord: HostOrgCoordinator, markDirtyIfInFlight = true): Promise<void> {
  if (coord.inFlight) {
    if (markDirtyIfInFlight) {
      coord.dirtyAfterInFlight = true
    }
    return coord.inFlight
  }
  const runOnce = async (): Promise<void> => {
    const controller = new AbortController()
    coord.abortController = controller
    if (!orgSnapshotByHost.has(coord.hostId)) {
      coord.loading = true
      updateAndNotifyHostView(coord)
    }
    try {
      const next = await fetchPelagoOrgState(coord.target)
      if (controller.signal.aborted || coord.subscribers.size === 0) {
        return
      }
      orgSnapshotByHost.set(coord.hostId, next)
      if (next.orgTerminology) {
        publishPelagoOrgTerminology(coord.hostId, next.orgTerminology)
      }
      coord.error = null
    } catch (err) {
      if (controller.signal.aborted || coord.subscribers.size === 0) {
        return
      }
      coord.error = err
    } finally {
      if (coord.abortController === controller) {
        coord.abortController = null
      }
      coord.loading = false
      updateAndNotifyHostView(coord)
    }
  }

  let loop: Promise<void> | null = null
  loop = (async () => {
    try {
      do {
        coord.dirtyAfterInFlight = false
        await runOnce()
      } while (coord.dirtyAfterInFlight && coord.subscribers.size > 0)
    } finally {
      if (coord.inFlight === loop) {
        coord.inFlight = null
      }
    }
  })()
  coord.inFlight = loop
  return loop
}

function subscribeHostCoordinator(
  hostId: ExecutionHostId,
  target: PelagoOrgRpcTarget,
  listener: () => void
): () => void {
  const coord = getOrCreateCoordinator(hostId, target)
  clearEvictTimer(coord)
  const wasEmpty = coord.subscribers.size === 0
  coord.subscribers.add(listener)
  if (wasEmpty) {
    coord.stopBots = onBotsChanged(() => void startCoalescedRefresh(coord, true), hostId, {
      kinds: ['bot', 'org', 'events', 'settings']
    })
    void startCoalescedRefresh(coord, false)
  } else if (!orgSnapshotByHost.has(hostId) && !coord.inFlight) {
    void startCoalescedRefresh(coord, false)
  }
  return () => {
    coord.subscribers.delete(listener)
    if (coord.subscribers.size > 0) {
      return
    }
    coord.stopBots?.()
    coord.stopBots = null
    coord.dirtyAfterInFlight = false
    coord.abortController?.abort()
    coord.abortController = null
    clearEvictTimer(coord)
    coord.evictTimer = setTimeout(() => {
      coord.evictTimer = null
      if (coord.subscribers.size === 0) {
        orgSnapshotByHost.delete(hostId)
        coordinatorsByHost.delete(hostId)
      }
    }, IDLE_EVICTION_TTL_MS)
  }
}

/** Immediately evicts cached org state for a disconnected/removed host. */
export function evictPelagoOrgHostState(hostId: ExecutionHostId): void {
  const coord = coordinatorsByHost.get(hostId)
  orgSnapshotByHost.delete(hostId)
  if (coord) {
    clearEvictTimer(coord)
    coord.abortController?.abort()
    coord.abortController = null
    coord.dirtyAfterInFlight = false
    if (coord.subscribers.size === 0) {
      coord.stopBots?.()
      coord.stopBots = null
      coordinatorsByHost.delete(hostId)
    } else {
      updateAndNotifyHostView(coord)
    }
  }
}

/** Test-only inspector & reset helpers for cache bounding verification. */
export function getPelagoOrgSnapshotCacheSize(): number {
  return orgSnapshotByHost.size
}

export function resetPelagoOrgStateForTests(): void {
  for (const coord of coordinatorsByHost.values()) {
    clearEvictTimer(coord)
    coord.stopBots?.()
    coord.abortController?.abort()
  }
  coordinatorsByHost.clear()
  orgSnapshotByHost.clear()
}

function formatOrgError(err: unknown, t: ReturnType<typeof useTranslate>): string | null {
  if (!err) {
    return null
  }
  const rawMsg = err instanceof Error ? err.message : ''
  return /method_not_found|unknown method/i.test(rawMsg)
    ? t(
        'ztc.org.remoteUnsupported',
        'This remote host runs an older version that does not support Pelago Org & Governance yet. Update the remote host to enable it.'
      )
    : rawMsg || t('ztc.org.loadFailed', 'Failed to load organization state.')
}

export function usePelagoOrgState(options?: {
  hostId?: ExecutionHostId
  target?: PelagoOrgRpcTarget
  enabled?: boolean
}): {
  state: PelagoOrgStateSnapshot | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
} {
  const t = useTranslate()
  const enabled = options?.enabled !== false
  const rawTarget = options?.target ?? ownBotHost().target
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<PelagoOrgRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const hostId = options?.hostId ?? (options?.target ? getRuntimeTargetHostId(target) : ownBotHost().hostId)

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!enabled) {
        return () => {}
      }
      return subscribeHostCoordinator(hostId, target, onStoreChange)
    },
    [enabled, hostId, target]
  )

  const getSnapshot = useCallback((): HostOrgView => {
    if (!enabled) {
      return getCachedViewForSnapshot(orgSnapshotByHost.peek(hostId) ?? null)
    }
    const coord = coordinatorsByHost.get(hostId)
    if (coord) {
      return coord.view
    }
    const cached = orgSnapshotByHost.peek(hostId) ?? null
    return cached ? getCachedViewForSnapshot(cached) : LOADING_EMPTY_VIEW
  }, [enabled, hostId])

  const view = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const refresh = useCallback(async () => {
    if (!enabled) {
      return
    }
    const coord = getOrCreateCoordinator(hostId, target)
    await startCoalescedRefresh(coord, true)
  }, [enabled, hostId, target])

  return {
    state: view.state,
    loading: view.loading,
    error: enabled ? formatOrgError(view.error, t) : null,
    refresh
  }
}
