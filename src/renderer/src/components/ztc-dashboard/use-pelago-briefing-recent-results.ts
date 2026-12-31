// Data loader for the Home "Yesterday to Today" card (bounded unified runs + standalone verified artifacts + daily briefing).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listPelagoVerifiedArtifacts } from '@/components/pelago-evidence/pelago-artifacts-client'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  UnifiedRunFailingSchedule,
  UnifiedRunItem,
  UnifiedRunRangeSummary,
  UnifiedRunsPageResponse
} from '../../../../shared/automations/unified-run-history'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { getLocalDayStartMs, resolveBrowserTimeZone } from '../../../../shared/ztc-bots/pelago-briefing-dates'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import {
  buildBriefingRecentResults,
  type BriefingRecentResultRow
} from './pelago-briefing-recent-results-model'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const RECENT_RUNS_FETCH_LIMIT = 25
const RECENT_ARTIFACTS_FETCH_LIMIT = 20

function isUnsupportedRpcMethodError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase()
  return (
    msg.includes('method_not_found') ||
    msg.includes('unknown method') ||
    msg.includes('not found') ||
    msg.includes('not supported')
  )
}

export type UsePelagoBriefingRecentResultsOutput = {
  rows: BriefingRecentResultRow[]
  doneCount: number
  failedCount: number
  failingSchedules: UnifiedRunFailingSchedule[]
  loading: boolean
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
  const [runs, setRuns] = useState<UnifiedRunItem[]>([])
  const [rangeSummary, setRangeSummary] = useState<UnifiedRunRangeSummary | null>(null)
  const [failingSchedules, setFailingSchedules] = useState<UnifiedRunFailingSchedule[]>([])
  const [artifacts, setArtifacts] = useState<PelagoVerifiedArtifactSummary[]>([])
  const [runsUnsupported, setRunsUnsupported] = useState(false)
  const [windowBounds, setWindowBounds] = useState(() => {
    const nowMs = Date.now()
    return {
      yesterdayStartMs: getLocalDayStartMs(nowMs, -1, timeZone),
      todayStartMs: getLocalDayStartMs(nowMs, 0, timeZone),
      nowMs
    }
  })
  const [loading, setLoading] = useState(() => enabled && !offline)
  const [error, setError] = useState<string | null>(null)
  const [partialError, setPartialError] = useState<string | null>(null)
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
    const nowMs = Date.now()
    const yesterdayStartMs = getLocalDayStartMs(nowMs, -1, timeZone)
    const todayStartMs = getLocalDayStartMs(nowMs, 0, timeZone)
    setLoading(true)
    setError(null)
    setPartialError(null)

    await runWithFinally(
      async () => {
        const [runsRes, artifactsRes] = await Promise.all([
          callRuntimeRpc<UnifiedRunsPageResponse>(target, 'automation.unifiedRuns.list', {
            outcomes: ['done', 'failed'],
            sinceMs: yesterdayStartMs,
            untilMs: nowMs,
            limit: RECENT_RUNS_FETCH_LIMIT
          }).then(
            (page) => ({ ok: true as const, page }),
            (err: unknown) => ({ ok: false as const, error: err })
          ),
          listPelagoVerifiedArtifacts({ limit: RECENT_ARTIFACTS_FETCH_LIMIT }, target).then(
            (res) => ({ ok: true as const, artifacts: res.artifacts ?? [] }),
            (err: unknown) => ({ ok: false as const, error: err })
          )
        ])

        if (!mountedRef.current || seqRef.current !== seq) {
          return
        }

        setWindowBounds({ yesterdayStartMs, todayStartMs, nowMs })

        if (artifactsRes.ok) {
          setArtifacts(artifactsRes.artifacts)
        } else if (isUnsupportedRpcMethodError(artifactsRes.error)) {
          setArtifacts([])
        }

        if (runsRes.ok) {
          const tagged = runsRes.page.items.map((item) => ({ ...item, hostId }))
          setRuns(tagged)
          setRangeSummary(runsRes.page.rangeSummary ?? null)
          setFailingSchedules(runsRes.page.failingSchedules ?? [])
          setRunsUnsupported(false)
          if (runsRes.page.sourceErrors.length > 0) {
            const firstMsg = runsRes.page.sourceErrors[0]!.message
            if (tagged.length === 0 && (!artifactsRes.ok || artifactsRes.artifacts.length === 0)) {
              setError(firstMsg)
            } else {
              setPartialError(firstMsg)
            }
          }
        } else if (isUnsupportedRpcMethodError(runsRes.error)) {
          setRuns([])
          setRangeSummary(null)
          setFailingSchedules([])
          setRunsUnsupported(true)
        } else {
          setRuns([])
          setRangeSummary(null)
          setFailingSchedules([])
          setRunsUnsupported(false)
          setError(
            runsRes.error instanceof Error
              ? runsRes.error.message
              : t('pelago.briefing.results.loadFailed', 'Could not load task results')
          )
        }
      },
      () => {
        if (mountedRef.current && seqRef.current === seq) {
          setLoading(false)
        }
      }
    )
  }, [enabled, hostId, offline, t, target, timeZone])

  useEffect(() => {
    void refresh()
  }, [hostId, refresh, refreshSeq])

  useEffect(() => {
    if (!enabled || offline) {
      return
    }
    return onBotsChanged(() => void refresh(), hostId, {
      kinds: ['automations', 'org', 'artifacts', 'cards']
    })
  }, [enabled, hostId, offline, refresh])

  const merged = useMemo(
    () =>
      buildBriefingRecentResults({
        unifiedRuns: runs,
        artifacts,
        cards,
        delegations,
        useDelegationFallback: runsUnsupported,
        rangeSummary,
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
      botNameById,
      cards,
      chiefName,
      delegations,
      rangeSummary,
      runs,
      runsUnsupported,
      t,
      timeZone,
      windowBounds
    ]
  )

  return {
    rows: merged.rows,
    doneCount: merged.doneCount,
    failedCount: merged.failedCount,
    failingSchedules,
    loading,
    error,
    partialError,
    refresh
  }
}
