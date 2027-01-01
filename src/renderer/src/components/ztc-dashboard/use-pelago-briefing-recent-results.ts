// Reactive hook for the Home "Yesterday to Today" card with coalesced visibility refresh, midnight rollover, and stale-while-revalidate.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import type {
  BriefingRecentStandaloneArtifact,
  UnifiedRunFailingSchedule,
  UnifiedRunItem,
  UnifiedRunRangeSummary
} from '../../../../shared/automations/unified-run-history'
import type { BotChangeKind } from '../../../../shared/bots/bot-change-scope'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  formatBriefingLocalDayKey,
  getLocalDayStartMs,
  resolveBrowserTimeZone
} from '../../../../shared/ztc-bots/pelago-briefing-dates'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import { fetchBriefingRecentResultsData } from './pelago-briefing-recent-results-fetch'
import {
  buildBriefingRecentResults,
  type BriefingRecentResultRow
} from './pelago-briefing-recent-results-model'
import { useBriefingCoalescedRefresh } from './use-briefing-coalesced-refresh'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const RECENT_RESULTS_CHANGE_KINDS: readonly BotChangeKind[] = [
  'automations',
  'org',
  'artifacts',
  'cards'
]

export type UsePelagoBriefingRecentResultsOutput = {
  rows: BriefingRecentResultRow[]
  doneCount: number
  failedCount: number
  countsExact: boolean
  failingSchedules: UnifiedRunFailingSchedule[]
  /** True only during initial load when no cached data has arrived yet. */
  loading: boolean
  /** True while any fetch (initial or background revalidation) is in flight. */
  refreshing: boolean
  /** True once at least one load has succeeded for the active host. */
  hasLoaded: boolean
  /** True once the initial load attempt for the active host has finished (success or error). */
  settled: boolean
  error: string | null
  partialError: string | null
  refresh: () => Promise<void>
}

export function usePelagoBriefingRecentResults({
  hostId,
  target,
  offline,
  cards,
  delegations,
  botNameById,
  chiefName,
  refreshSeq,
  enabled = true
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  cards: readonly ZtcCardRecord[]
  delegations: readonly PelagoDelegationRecord[]
  botNameById: ReadonlyMap<string, string>
  chiefName?: string | null
  refreshSeq: number
  enabled?: boolean
}): UsePelagoBriefingRecentResultsOutput {
  const t = useTranslate()
  const timeZone = resolveBrowserTimeZone()
  const localDayKey = useNowSnapshot(
    60_000,
    useCallback((now: number) => formatBriefingLocalDayKey(now, timeZone), [timeZone]),
    enabled && !offline
  )

  const [runs, setRuns] = useState<UnifiedRunItem[]>([])
  const [standaloneArtifacts, setStandaloneArtifacts] = useState<
    BriefingRecentStandaloneArtifact[] | null
  >(null)
  const [serverCounts, setServerCounts] = useState<{
    doneCount: number
    failedCount: number
    countsExact: boolean
  } | null>(null)
  const [rangeSummary, setRangeSummary] = useState<UnifiedRunRangeSummary | null>(null)
  const [failingSchedules, setFailingSchedules] = useState<UnifiedRunFailingSchedule[]>([])
  const [artifacts, setArtifacts] = useState<PelagoVerifiedArtifactSummary[]>([])
  const [artifactsHitLimit, setArtifactsHitLimit] = useState(false)
  const [runsUnsupported, setRunsUnsupported] = useState(false)
  const [windowBounds, setWindowBounds] = useState(() => {
    const nowMs = Date.now()
    return {
      yesterdayStartMs: getLocalDayStartMs(nowMs, -1, timeZone),
      todayStartMs: getLocalDayStartMs(nowMs, 0, timeZone),
      nowMs
    }
  })
  const [fetching, setFetching] = useState(() => enabled && !offline)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [settled, setSettled] = useState(() => !enabled || offline)
  const [error, setError] = useState<string | null>(null)
  const [partialError, setPartialError] = useState<string | null>(null)
  const [prevHostId, setPrevHostId] = useState(hostId)

  if (prevHostId !== hostId) {
    setPrevHostId(hostId)
    setRuns([])
    setStandaloneArtifacts(null)
    setServerCounts(null)
    setRangeSummary(null)
    setFailingSchedules([])
    setArtifacts([])
    setArtifactsHitLimit(false)
    setRunsUnsupported(false)
    setHasLoaded(false)
    setSettled(!enabled || offline)
    setFetching(enabled && !offline)
    setError(null)
    setPartialError(null)
  }

  const seqRef = useRef(0)
  const mountedRef = useRef(true)
  const hasLoadedRef = useRef(hasLoaded)
  useLayoutEffect(() => {
    hasLoadedRef.current = hasLoaded
  }, [hasLoaded])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const executeFetch = useCallback(async () => {
    if (!enabled || offline) {
      setFetching(false)
      return
    }
    const seq = ++seqRef.current
    const nowMs = Date.now()
    const yesterdayStartMs = getLocalDayStartMs(nowMs, -1, timeZone)
    const todayStartMs = getLocalDayStartMs(nowMs, 0, timeZone)
    setFetching(true)

    await runWithFinally(
      async () => {
        const outcome = await fetchBriefingRecentResultsData({
          hostId,
          target,
          yesterdayStartMs,
          nowMs,
          t
        })
        if (!mountedRef.current || seqRef.current !== seq) {
          return
        }
        setWindowBounds({ yesterdayStartMs, todayStartMs, nowMs })
        if (outcome.kind === 'failed') {
          if (hasLoadedRef.current) {
            setPartialError(outcome.partialError)
          } else {
            setError(outcome.error)
            setPartialError(null)
          }
          return
        }
        setRuns(outcome.runs)
        setStandaloneArtifacts(outcome.standaloneArtifacts)
        setServerCounts(outcome.serverCounts)
        setRangeSummary(outcome.rangeSummary)
        setArtifacts(outcome.artifacts)
        setArtifactsHitLimit(outcome.artifactsHitLimit)
        setFailingSchedules(outcome.failingSchedules)
        setRunsUnsupported(outcome.runsUnsupported)
        setHasLoaded(true)
        setError(outcome.error)
        setPartialError(outcome.partialError)
      },
      () => {
        if (mountedRef.current && seqRef.current === seq) {
          setFetching(false)
          setSettled(true)
        }
      }
    )
  }, [enabled, hostId, offline, t, target, timeZone])

  const { scheduleImmediate } = useBriefingCoalescedRefresh({
    hostId,
    enabled: enabled && !offline,
    kinds: RECENT_RESULTS_CHANGE_KINDS,
    refresh: executeFetch
  })

  useEffect(() => {
    if (!enabled || offline) {
      setFetching(false)
      return
    }
    scheduleImmediate()
  }, [enabled, hostId, localDayKey, offline, refreshSeq, scheduleImmediate])

  const refresh = useCallback(async () => {
    await executeFetch()
  }, [executeFetch])

  const merged = useMemo(
    () =>
      buildBriefingRecentResults({
        unifiedRuns: runs,
        standaloneArtifacts,
        serverCounts,
        artifacts,
        cards,
        delegations,
        useDelegationFallback: runsUnsupported,
        rangeSummary,
        hasSourceError: Boolean(error || partialError),
        artifactsHitLimit,
        yesterdayStartMs: windowBounds.yesterdayStartMs,
        todayStartMs: windowBounds.todayStartMs,
        nowMs: windowBounds.nowMs,
        botNameById,
        chiefName,
        timeZone,
        t
      }),
    [
      artifacts,
      artifactsHitLimit,
      botNameById,
      cards,
      chiefName,
      delegations,
      error,
      partialError,
      rangeSummary,
      runs,
      runsUnsupported,
      serverCounts,
      standaloneArtifacts,
      t,
      timeZone,
      windowBounds
    ]
  )

  return {
    rows: merged.rows,
    doneCount: merged.doneCount,
    failedCount: merged.failedCount,
    countsExact: merged.countsExact,
    failingSchedules,
    loading: fetching && !hasLoaded,
    refreshing: fetching,
    hasLoaded,
    settled,
    error,
    partialError,
    refresh
  }
}
