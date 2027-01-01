// Pages of runs from several computers, merged into one list without dropping or repeating a run.
import type { BotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  compareUnifiedRunsDesc,
  emptyUnifiedRunTodaySummary,
  type UnifiedRunItem,
  type UnifiedRunTodaySummary,
  type UnifiedRunsPageResponse
} from '../../../../../shared/automations/unified-run-history'
import type { UnifiedRunsFilterState, UnifiedRunsHostError } from './use-unified-runs-dashboard'

export const UNIFIED_RUNS_PAGE_SIZE = 50

export type HostStreamState = {
  host: BotHost
  hostLabel: string | undefined
  buffer: UnifiedRunItem[]
  nextCursor: string | null
  exhausted: boolean
  /** The computer did not answer. */
  isUnread?: true
  todaySummary: UnifiedRunTodaySummary
  sourceErrors: UnifiedRunsHostError[]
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

export async function fetchHostPage(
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
    stream.isUnread = true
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
export function popMergedItems(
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

export const openHostStreams = (
  hosts: readonly BotHost[],
  labels: ReadonlyMap<string, string> | undefined,
  isMultiHost: boolean
): HostStreamState[] =>
  hosts.map((host) => ({
    host,
    hostLabel: isMultiHost ? labels?.get(host.hostId) ?? host.hostId : undefined,
    buffer: [],
    nextCursor: null,
    exhausted: false,
    todaySummary: emptyUnifiedRunTodaySummary(),
    sourceErrors: []
  }))

export const canRefill = (stream: HostStreamState): boolean =>
  stream.buffer.length === 0 && !stream.exhausted && stream.nextCursor !== null

/** The newest `count` runs of all of them, as many pages as that takes. */
export async function readNewestRuns(
  streams: HostStreamState[],
  seenKeys: Set<string>,
  filters: UnifiedRunsFilterState,
  count: number
): Promise<UnifiedRunItem[]> {
  await Promise.all(streams.map((stream) => fetchHostPage(stream, filters, undefined)))
  const items = popMergedItems(streams, seenKeys, UNIFIED_RUNS_PAGE_SIZE)
  while (items.length < count && streams.some((stream) => stream.buffer.length > 0 || canRefill(stream))) {
    await Promise.all(
      streams.filter(canRefill).map((stream) => fetchHostPage(stream, filters, stream.nextCursor ?? undefined))
    )
    items.push(...popMergedItems(streams, seenKeys, UNIFIED_RUNS_PAGE_SIZE))
  }
  return items.toSorted(compareUnifiedRunsDesc)
}
