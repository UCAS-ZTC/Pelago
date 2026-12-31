// Reactive local-day FinOps loader for the Home Spend & Anomalies card with graceful fallback on older hosts.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchPelagoModelFinopsDaily,
  fetchPelagoModelFinopsSummary
} from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  buildTwoWeekLocalDayRanges,
  resolveBrowserTimeZone
} from '../../../../shared/ztc-bots/pelago-briefing-dates'
import type {
  PelagoModelFinopsDailySummary,
  PelagoModelFinopsSummary
} from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

function isUnsupportedMethodError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase()
  return (
    msg.includes('method_not_found') ||
    msg.includes('unknown method') ||
    msg.includes('not found') ||
    msg.includes('not supported')
  )
}

export type UsePelagoBriefingSpendResult = {
  dailyData: PelagoModelFinopsDailySummary | null
  fallbackSummary: PelagoModelFinopsSummary | null
  todayWeekdayIndex: number
  loading: boolean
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
  const [dailyData, setDailyData] = useState<PelagoModelFinopsDailySummary | null>(null)
  const [fallbackSummary, setFallbackSummary] = useState<PelagoModelFinopsSummary | null>(null)
  const [todayWeekdayIndex, setTodayWeekdayIndex] = useState(
    () => buildTwoWeekLocalDayRanges(Date.now(), timeZone).todayIndex
  )
  const [loading, setLoading] = useState(() => enabled && !offline)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    if (!enabled || offline) {
      setLoading(false)
      return
    }
    const seq = ++seqRef.current
    const range = buildTwoWeekLocalDayRanges(Date.now(), timeZone)
    setLoading(true)
    setError(null)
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
        } catch (err) {
          if (!mountedRef.current || seqRef.current !== seq) {
            return
          }
          if (isUnsupportedMethodError(err)) {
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
              return
            } catch (legacyErr) {
              if (!mountedRef.current || seqRef.current !== seq) {
                return
              }
              setDailyData(null)
              setFallbackSummary(null)
              setError(
                legacyErr instanceof Error
                  ? legacyErr.message
                  : t('pelago.briefing.spend.loadFailed', 'Could not load spend and anomalies')
              )
              return
            }
          }
          setDailyData(null)
          setFallbackSummary(null)
          setError(
            err instanceof Error
              ? err.message
              : t('pelago.briefing.spend.loadFailed', 'Could not load spend and anomalies')
          )
        }
      },
      () => {
        if (mountedRef.current && seqRef.current === seq) {
          setLoading(false)
        }
      }
    )
  }, [enabled, offline, t, target, timeZone])

  useEffect(() => {
    void refresh()
  }, [hostId, refresh, refreshSeq])

  useEffect(() => {
    if (!enabled || offline) {
      return
    }
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['finops', 'settings'] })
  }, [enabled, hostId, offline, refresh])

  return {
    dailyData,
    fallbackSummary,
    todayWeekdayIndex,
    loading,
    error,
    refresh
  }
}
