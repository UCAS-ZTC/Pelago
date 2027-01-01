// Multi-host keyset-paginated data hook for the Unified Run History page (drop-free merge across own + remote hosts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNow } from '@/lib/window-activity/use-now'
import {
  canRefill,
  fetchHostPage,
  openHostStreams,
  popMergedItems,
  readNewestRuns,
  UNIFIED_RUNS_PAGE_SIZE,
  type HostStreamState
} from './unified-runs-host-streams'
import { useRunsChanged } from './use-runs-changed'
import {
  useUnifiedRunsHosts,
  type UnifiedRunsHostOption
} from './use-unified-runs-hosts'
import {
  emptyUnifiedRunTodaySummary,
  mergeUnifiedTodaySummaries,
  type UnifiedRunItem,
  type UnifiedRunKind,
  type UnifiedRunOutcome,
  type UnifiedRunSourceError,
  type UnifiedRunTimeRange,
  type UnifiedRunTodaySummary
} from '../../../../../shared/automations/unified-run-history'

const TIMES_ARE_OLD_MS = 30_000

export type UnifiedRunsFilterState = {
  kind: UnifiedRunKind | 'all'
  botId: string | 'all'
  outcome: UnifiedRunOutcome | 'all'
  timeRange: UnifiedRunTimeRange
  hostId?: string | 'all'
  query: string
}

export type UnifiedRunsHostError = UnifiedRunSourceError & {
  hostId?: string
  hostLabel?: string
}

export type UseUnifiedRunsDashboardResult = {
  items: UnifiedRunItem[]
  hostOptions: UnifiedRunsHostOption[]
  todaySummary: UnifiedRunTodaySummary
  sourceErrors: UnifiedRunsHostError[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  loadMore: () => void
  refresh: () => void
}

export function useUnifiedRunsDashboard({
  enabled,
  filters,
  hostLabelById,
  reloadToken
}: {
  enabled: boolean
  filters: UnifiedRunsFilterState
  hostLabelById?: ReadonlyMap<string, string>
  reloadToken: number
}): UseUnifiedRunsDashboardResult {
  const { hosts: allHosts, hostOptions } = useUnifiedRunsHosts(hostLabelById)
  const selectedHostId = filters.hostId ?? 'all'
  const hosts = useMemo(
    () =>
      selectedHostId !== 'all'
        ? allHosts.filter((host) => host.hostId === selectedHostId)
        : allHosts,
    [allHosts, selectedHostId]
  )
  const hostsKey = useMemo(() => hosts.map((h) => h.hostId).join('|'), [hosts])
  const hostLabelRef = useRef(hostLabelById)

  const [items, setItems] = useState<UnifiedRunItem[]>([])
  const [todaySummary, setTodaySummary] = useState<UnifiedRunTodaySummary>(
    emptyUnifiedRunTodaySummary
  )
  const [sourceErrors, setSourceErrors] = useState<UnifiedRunsHostError[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [localRefreshSeq, setLocalRefreshSeq] = useState(0)

  const streamsRef = useRef<HostStreamState[]>([])
  const seenKeysRef = useRef<Set<string>>(new Set())
  const genRef = useRef(0)
  /** What the owner asked for and is still being read: a page, or another filter. */
  const readingRef = useRef<Promise<unknown> | null>(null)
  const shownCountRef = useRef(0)
  const readAtRef = useRef(0)
  const filtersRef = useRef(filters)
  const hostsRef = useRef(hosts)
  const allHostsCountRef = useRef(allHosts.length)
  // Before the effect that reads them.
  useEffect(() => {
    hostLabelRef.current = hostLabelById
    filtersRef.current = filters
    hostsRef.current = hosts
    allHostsCountRef.current = allHosts.length
    shownCountRef.current = items.length
  }, [allHosts.length, filters, hostLabelById, hosts, items.length])

  const filterKey = `${filters.kind}|${filters.botId}|${filters.outcome}|${filters.timeRange}|${selectedHostId}|${filters.query.trim()}`

  useEffect(() => {
    if (!enabled) {
      return
    }
    const gen = ++genRef.current
    const currentFilters = filtersRef.current
    const streams = openHostStreams(hostsRef.current, hostLabelRef.current, allHostsCountRef.current > 1)
    streamsRef.current = streams
    seenKeysRef.current = new Set()
    setLoading(true)
    setLoadingMore(false)

    readingRef.current = Promise.all(streams.map((stream) => fetchHostPage(stream, currentFilters, undefined)))
      .then(() => {
        if (genRef.current !== gen) {
          return
        }
        const firstPage = popMergedItems(streams, seenKeysRef.current, UNIFIED_RUNS_PAGE_SIZE)
        const more = streams.some((s) => s.buffer.length > 0 || !s.exhausted)
        readAtRef.current = Date.now()
        setItems(firstPage)
        setTodaySummary(mergeUnifiedTodaySummaries(streams.map((s) => s.todaySummary)))
        setSourceErrors(streams.flatMap((s) => s.sourceErrors))
        setHasMore(more)
      })
      .finally(() => {
        if (genRef.current === gen) {
          readingRef.current = null
          setLoading(false)
        }
      })
  }, [enabled, filterKey, hostsKey, reloadToken, localRefreshSeq])

  const loadMore = useCallback(() => {
    if (!enabled || loading || loadingMore) {
      return
    }
    const gen = genRef.current
    const streams = streamsRef.current
    const currentFilters = filtersRef.current
    const needRefill = streams.filter(canRefill)
    const anyLeft = needRefill.length > 0 || streams.some((s) => s.buffer.length > 0)
    if (!anyLeft) {
      setHasMore(false)
      return
    }
    setLoadingMore(true)
    readingRef.current = Promise.all(
      needRefill.map((stream) => fetchHostPage(stream, currentFilters, stream.nextCursor ?? undefined))
    )
      .then(() => {
        if (genRef.current !== gen) {
          return
        }
        const nextBatch = popMergedItems(streams, seenKeysRef.current, UNIFIED_RUNS_PAGE_SIZE)
        const more = streams.some((s) => s.buffer.length > 0 || !s.exhausted)
        if (nextBatch.length > 0) {
          setItems((prev) => [...prev, ...nextBatch])
        }
        setSourceErrors(streams.flatMap((s) => s.sourceErrors))
        setHasMore(more)
      })
      .finally(() => {
        if (genRef.current === gen) {
          readingRef.current = null
          setLoadingMore(false)
        }
      })
  }, [enabled, loading, loadingMore])

  /** A run began or ended: the same stretch of the list is read again behind what is shown, so nothing flickers or jumps. */
  const reread = useCallback(async (): Promise<void> => {
    for (;;) {
      await readingRef.current
      const gen = genRef.current
      const streams = openHostStreams(hostsRef.current, hostLabelRef.current, allHostsCountRef.current > 1)
      const seenKeys = new Set<string>()
      const count = Math.max(UNIFIED_RUNS_PAGE_SIZE, shownCountRef.current)
      const newest = await readNewestRuns(streams, seenKeys, filtersRef.current, count)
      if (genRef.current !== gen) {
        return
      }
      if (readingRef.current === null) {
        readAtRef.current = Date.now()
        setSourceErrors(streams.flatMap((s) => s.sourceErrors))
        // What a computer told before it went silent is better than nothing.
        if (!streams.some((s) => s.isUnread)) {
          streamsRef.current = streams
          seenKeysRef.current = seenKeys
          setItems(newest)
          setTodaySummary(mergeUnifiedTodaySummaries(streams.map((s) => s.todaySummary)))
          setHasMore(streams.some((s) => s.buffer.length > 0 || !s.exhausted))
        }
        return
      }
    }
  }, [])
  const hostIds = useMemo(() => hosts.map((host) => host.hostId), [hosts])
  useRunsChanged({ enabled, hostIds, reread })

  // The time a run has taken so far goes on although nothing is written.
  const isRunning = enabled && items.some((item) => item.outcome === 'running')
  const minute = useNow(60_000, isRunning)
  useEffect(() => {
    if (isRunning && minute - readAtRef.current > TIMES_ARE_OLD_MS) {
      void reread()
    }
  }, [isRunning, minute, reread])

  const refresh = useCallback(() => {
    setLocalRefreshSeq((seq) => seq + 1)
  }, [])

  return {
    items,
    hostOptions,
    todaySummary,
    sourceErrors,
    loading,
    loadingMore,
    hasMore,
    loadMore,
    refresh
  }
}
