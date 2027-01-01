// Reactive local-day FinOps loader for Home Spend & Anomalies with coalesced visibility refresh, midnight rollover, and stale-while-revalidate.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  fetchPelagoModelFinopsDaily,
  fetchPelagoModelFinopsSummary
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import type { BotChangeKind } from '../../../../shared/bots/bot-change-scope'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  buildTwoWeekLocalDayRanges,
  formatBriefingLocalDayKey,
  resolveBrowserTimeZone
} from '../../../../shared/ztc-bots/pelago-briefing-dates'
import type {
  PelagoModelFinopsDailySummary,
  PelagoModelFinopsSummary
} from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { isUnsupportedBriefingRpcMethodError } from './pelago-briefing-rpc-errors'
import { useBriefingCoalescedRefresh } from './use-briefing-coalesced-refresh'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const SPEND_CHANGE_KINDS: readonly BotChangeKind[] = ['finops', 'settings']

export type UsePelagoBriefingSpendResult = {
  dailyData: PelagoModelFinopsDailySummary | null
  fallbackSummary: PelagoModelFinopsSummary | null
  todayWeekdayIndex: number
  /** True only during initial load when no cached data has arrived yet. */
  loading: boolean
  /** True while any fetch (initial or background revalidation) is in flight. */
  refreshing: boolean
  /** True once at least one load has succeeded for the active host. */
  hasLoaded: boolean
  /** True once the initial load attempt for the active host has finished (success or error). */
  settled: boolean
  error: string | null
  refresh: () => Promise<void>
}

export function usePelagoBriefingSpend({
  hostId,
  target,
  offline,
  refreshSeq,
  enabled = true
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  refreshSeq: number
  enabled?: boolean
}): UsePelagoBriefingSpendResult {
  const t = useTranslate()
  const timeZone = resolveBrowserTimeZone()
  const localDayKey = useNowSnapshot(
    60_000,
    useCallback((now: number) => formatBriefingLocalDayKey(now, timeZone), [timeZone]),
    enabled && !offline
  )

  const [dailyData, setDailyData] = useState<PelagoModelFinopsDailySummary | null>(null)
  const [fallbackSummary, setFallbackSummary] = useState<PelagoModelFinopsSummary | null>(null)
  const [todayWeekdayIndex, setTodayWeekdayIndex] = useState(
    () => buildTwoWeekLocalDayRanges(Date.now(), timeZone).todayIndex
  )
  const [fetching, setFetching] = useState(() => enabled && !offline)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [settled, setSettled] = useState(() => !enabled || offline)
  const [error, setError] = useState<string | null>(null)
  const [prevHostId, setPrevHostId] = useState(hostId)

  if (prevHostId !== hostId) {
    setPrevHostId(hostId)
    setDailyData(null)
    setFallbackSummary(null)
    setHasLoaded(false)
    setSettled(!enabled || offline)
    setFetching(enabled && !offline)
    setError(null)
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
    const range = buildTwoWeekLocalDayRanges(Date.now(), timeZone)
    setFetching(true)
    setTodayWeekdayIndex(range.todayIndex)

    await runWithFinally(
      async () => {
        try {
          const res = await fetchPelagoModelFinopsDaily(
            {
              scope: 'company',
              dayRanges: range.days.map((d) => ({
                dayKey: d.dayKey,
                startMs: d.startMs,
                endMs: d.endMs
              }))
            },
            target
          )
          if (!mountedRef.current || seqRef.current !== seq) {
            return
          }
          setDailyData(res)
          setFallbackSummary(null)
          setHasLoaded(true)
          setError(null)
        } catch (err) {
          if (!mountedRef.current || seqRef.current !== seq) {
            return
          }
          if (isUnsupportedBriefingRpcMethodError(err)) {
            try {
              const legacy = await fetchPelagoModelFinopsSummary(
                { windowDays: 7, scope: 'company' },
                target
              )
              if (!mountedRef.current || seqRef.current !== seq) {
                return
              }
              setDailyData(null)
              setFallbackSummary(legacy)
              setHasLoaded(true)
              setError(null)
              return
            } catch (legacyErr) {
              if (!mountedRef.current || seqRef.current !== seq) {
                return
              }
              if (!hasLoadedRef.current) {
                setDailyData(null)
                setFallbackSummary(null)
              }
              setError(
                legacyErr instanceof Error
                  ? legacyErr.message
                  : t('pelago.briefing.spend.loadFailed', 'Could not load spend and anomalies')
              )
              return
            }
          }
          if (!hasLoadedRef.current) {
            setDailyData(null)
            setFallbackSummary(null)
          }
          setError(
            err instanceof Error
              ? err.message
              : t('pelago.briefing.spend.loadFailed', 'Could not load spend and anomalies')
          )
        }
      },
      () => {
        if (mountedRef.current && seqRef.current === seq) {
          setFetching(false)
          setSettled(true)
        }
      }
    )
  }, [enabled, offline, t, target, timeZone])

  const { scheduleImmediate } = useBriefingCoalescedRefresh({
    hostId,
    enabled: enabled && !offline,
    kinds: SPEND_CHANGE_KINDS,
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

  return {
    dailyData,
    fallbackSummary,
    todayWeekdayIndex,
    loading: fetching && !hasLoaded,
    refreshing: fetching,
    hasLoaded,
    settled,
    error,
    refresh
  }
}
