// Multi-host keyset-paginated data hook for the Unified Run History page (drop-free merge across own + remote hosts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  useUnifiedRunsHosts,
  type UnifiedRunsHostOption
} from './use-unified-runs-hosts'
import {
  compareUnifiedRunsDesc,
  emptyUnifiedRunTodaySummary,
  mergeUnifiedTodaySummaries,
  type UnifiedRunItem,
  type UnifiedRunKind,
  type UnifiedRunOutcome,
  type UnifiedRunSourceError,
  type UnifiedRunTimeRange,
  type UnifiedRunTodaySummary,
  type UnifiedRunsPageResponse
} from '../../../../../shared/automations/unified-run-history'

const UNIFIED_RUNS_PAGE_SIZE = 50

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

type HostStreamState = {
  host: BotHost
  hostLabel: string | undefined
  buffer: UnifiedRunItem[]
  nextCursor: string | null
  exhausted: boolean
  todaySummary: UnifiedRunTodaySummary
  sourceErrors: UnifiedRunsHostError[]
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

function buildRpcParams(
  filters: UnifiedRunsFilterState,
  cursor: string | undefined
): Record<string, unknown> {
  return {
    limit: UNIFIED_RUNS_PAGE_SIZE,
    ...(cursor ? { cursor } : {}),
    ...(filters.kind !== 'all' ? { kinds: [filters.kind] } : {}),
    ...(filters.botId !== 'all' ? { botId: filters.botId } : {}),
    ...(filters.outcome !== 'all' ? { outcomes: [filters.outcome] } : {}),
    ...(filters.timeRange !== 'all' ? { timeRange: filters.timeRange } : {}),
    ...(filters.query.trim() ? { query: filters.query.trim() } : {})
  }
}

async function fetchHostPage(
  stream: HostStreamState,
  filters: UnifiedRunsFilterState,
  cursor: string | undefined
): Promise<void> {
  try {
    const page = await callRuntimeRpc<UnifiedRunsPageResponse>(
      stream.host.target,
      'automation.unifiedRuns.list',
      buildRpcParams(filters, cursor)
    )
    const tagged = page.items.map((item) => ({
      ...item,
      hostId: stream.host.hostId,
      ...(stream.hostLabel ? { hostLabel: stream.hostLabel } : {})
    }))
    stream.buffer.push(...tagged)
    stream.nextCursor = page.nextCursor
    stream.exhausted = page.nextCursor === null
    if (!cursor) {
      stream.todaySummary = page.todaySummary
      stream.sourceErrors = page.sourceErrors.map((err) => ({
        ...err,
        hostId: stream.host.hostId,
        ...(stream.hostLabel ? { hostLabel: stream.hostLabel } : {})
      }))
    }
  } catch (error) {
    stream.exhausted = true
    stream.nextCursor = null
    const message = error instanceof Error ? error.message : String(error)
    stream.sourceErrors = [
      ...stream.sourceErrors,
      {
        source: 'scheduled',
        message,
        hostId: stream.host.hostId,
        ...(stream.hostLabel ? { hostLabel: stream.hostLabel } : {})
      }
    ]
  }
}

/** Pops up to `count` globally newest items across per-host sorted buffers with zero drops or duplicates. */
function popMergedItems(
  streams: HostStreamState[],
  seenKeys: Set<string>,
  count: number
): UnifiedRunItem[] {
  const taken: UnifiedRunItem[] = []
  while (taken.length < count) {
    let bestStream: HostStreamState | null = null
    let bestItem: UnifiedRunItem | null = null
    for (const stream of streams) {
      while (stream.buffer.length > 0) {
        const head = stream.buffer[0]
        const key = `${stream.host.hostId}:${head.id}`
        if (seenKeys.has(key)) {
          stream.buffer.shift()
          continue
        }
        if (!bestItem || compareUnifiedRunsDesc(head, bestItem) < 0) {
          bestItem = head
          bestStream = stream
        }
        break
      }
    }
    if (!bestStream || !bestItem) {
      break
    }
    bestStream.buffer.shift()
    seenKeys.add(`${bestStream.host.hostId}:${bestItem.id}`)
    taken.push(bestItem)
  }
  return taken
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
  const filtersRef = useRef(filters)
  const hostsRef = useRef(hosts)
  const allHostsCountRef = useRef(allHosts.length)
  // Before the effect that reads them.
  useEffect(() => {
    hostLabelRef.current = hostLabelById
    filtersRef.current = filters
    hostsRef.current = hosts
    allHostsCountRef.current = allHosts.length
  }, [allHosts.length, filters, hostLabelById, hosts])

  const filterKey = `${filters.kind}|${filters.botId}|${filters.outcome}|${filters.timeRange}|${selectedHostId}|${filters.query.trim()}`

  useEffect(() => {
    if (!enabled) {
      return
    }
    const gen = ++genRef.current
    const currentFilters = filtersRef.current
    const labelMap = hostLabelRef.current
    const multiHost = allHostsCountRef.current > 1
    const streams: HostStreamState[] = hostsRef.current.map((host) => ({
      host,
      hostLabel: multiHost ? labelMap?.get(host.hostId) ?? host.hostId : undefined,
      buffer: [],
      nextCursor: null,
      exhausted: false,
      todaySummary: emptyUnifiedRunTodaySummary(),
      sourceErrors: []
    }))
    streamsRef.current = streams
    seenKeysRef.current = new Set()
    setLoading(true)
    setLoadingMore(false)

    void Promise.all(streams.map((stream) => fetchHostPage(stream, currentFilters, undefined)))
      .then(() => {
        if (genRef.current !== gen) {
          return
        }
        const firstPage = popMergedItems(streams, seenKeysRef.current, UNIFIED_RUNS_PAGE_SIZE)
        const more = streams.some((s) => s.buffer.length > 0 || !s.exhausted)
        setItems(firstPage)
        setTodaySummary(mergeUnifiedTodaySummaries(streams.map((s) => s.todaySummary)))
        setSourceErrors(streams.flatMap((s) => s.sourceErrors))
        setHasMore(more)
      })
      .finally(() => {
        if (genRef.current === gen) {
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
    const needRefill = streams.filter((s) => s.buffer.length === 0 && !s.exhausted && s.nextCursor)
    const anyLeft = needRefill.length > 0 || streams.some((s) => s.buffer.length > 0)
    if (!anyLeft) {
      setHasMore(false)
      return
    }
    setLoadingMore(true)
    void Promise.all(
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
          setLoadingMore(false)
        }
      })
  }, [enabled, loading, loadingMore])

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
