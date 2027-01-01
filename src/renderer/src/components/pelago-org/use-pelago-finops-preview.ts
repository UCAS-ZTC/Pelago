// The costs of this week for the small views (team page, employee profile, overview), and how they are written.
import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchPelagoModelFinopsSummary } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export const FINOPS_TIER_FILL: Record<PelagoRoutableTier, string> = {
  economy: 'var(--status-success)',
  balanced: 'var(--ztc-chart-1)',
  frontier: 'var(--status-warning-text)'
}

export type FinopsPreviewError = 'upgrade' | 'error' | null

function nonNegativeFinite(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function formatFinopsUsd(value: number): string {
  if (!Number.isFinite(value) || value === 0) {
    return '$0.00'
  }
  const sign = value < 0 ? '-' : ''
  const abs = Math.abs(value)
  return abs < 0.01 ? `${sign}$${abs.toFixed(4)}` : `${sign}$${abs.toFixed(2)}`
}

export type FinopsTierShare = {
  tier: PelagoRoutableTier
  calls: number
  pct: number
  label: string
}

/** Largest-remainder rounding with negative/NaN clamping so non-zero tier percentages sum cleanly to 100%. */
export function computeFinopsTierShares(summary: PelagoModelFinopsSummary): FinopsTierShare[] {
  const ordered: readonly PelagoRoutableTier[] = ['economy', 'balanced', 'frontier']
  const byTier = new Map<PelagoRoutableTier, number>()
  for (const bucket of summary.byTier) {
    byTier.set(bucket.tier, (byTier.get(bucket.tier) ?? 0) + nonNegativeFinite(bucket.calls))
  }
  const counts = ordered.map((tier) => ({ tier, calls: byTier.get(tier) ?? 0 }))
  const total = counts.reduce((sum, item) => sum + item.calls, 0)
  if (total <= 0) {
    return counts.map(({ tier, calls }) => ({ tier, calls, pct: 0, label: '0%' }))
  }
  const exact = counts.map(({ tier, calls }) => {
    const raw = (calls / total) * 100
    const floor = Math.floor(raw)
    return { tier, calls, floor, frac: raw - floor }
  })
  let remainder = 100 - exact.reduce((sum, item) => sum + item.floor, 0)
  const rounded = new Map<PelagoRoutableTier, number>(exact.map((e) => [e.tier, e.floor]))
  for (const item of [...exact].toSorted((a, b) => b.frac - a.frac)) {
    if (remainder <= 0 || item.calls === 0) {
      break
    }
    rounded.set(item.tier, (rounded.get(item.tier) ?? 0) + 1)
    remainder -= 1
  }
  return counts.map(({ tier, calls }) => {
    const pct = rounded.get(tier) ?? 0
    return { tier, calls, pct, label: calls > 0 && pct === 0 ? '<1%' : `${pct}%` }
  })
}

/** Normalize clamped minimum-width slices so total width always equals exactly 100%. */
export function computeNormalizedBarWidths(
  shares: readonly FinopsTierShare[],
  minPercent = 4
): { share: FinopsTierShare; widthPct: number }[] {
  const active = shares.filter((s) => s.calls > 0)
  const total = active.reduce((sum, s) => sum + s.calls, 0)
  if (active.length === 0 || total <= 0) {
    return []
  }
  const raw = active.map((s) => Math.max(minPercent, (s.calls / total) * 100))
  const sum = raw.reduce((acc, w) => acc + w, 0)
  const scale = sum > 0 ? 100 / sum : 1
  return active.map((share, idx) => ({ share, widthPct: raw[idx]! * scale }))
}

export function usePelagoFinopsPreview({
  hostId,
  target,
  offline,
  botId,
  // The company's costs, as on Home; an employee's own are theirs wherever they arose.
  scope = botId ? undefined : 'company',
  refreshSeq = 0,
  pollIntervalMs
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  offline: boolean
  botId?: string
  scope?: 'all' | 'company' | 'engineering'
  refreshSeq?: number
  pollIntervalMs?: number
}): { data: PelagoModelFinopsSummary | null; loading: boolean; error: FinopsPreviewError } {
  const targetEnvId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<PelagoOrgRpcTarget>(
    () => (targetEnvId ? { kind: 'environment', environmentId: targetEnvId } : { kind: 'local' }),
    [targetEnvId]
  )
  const [pollTick, setPollTick] = useState(0)
  useEffect(() => {
    if (offline || !pollIntervalMs || pollIntervalMs <= 0) {
      return
    }
    const tickIfVisible = (): void => {
      if (document.visibilityState === 'visible') {
        setPollTick((n) => n + 1)
      }
    }
    const timer = window.setInterval(tickIfVisible, pollIntervalMs)
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        setPollTick((n) => n + 1)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [offline, pollIntervalMs])

  const requestKey = `${hostId}:${targetEnvId ?? 'local'}:${botId ?? '*'}:${scope ?? 'all'}:${refreshSeq}:${pollTick}`
  const [state, setState] = useState<{
    scopeKey: string
    settledKey: string | null
    data: PelagoModelFinopsSummary | null
    error: FinopsPreviewError
  }>({ scopeKey: `${hostId}:${botId ?? '*'}:${scope ?? 'all'}`, settledKey: null, data: null, error: null })
  const seqRef = useRef(0)
  const scopeKey = `${hostId}:${botId ?? '*'}:${scope ?? 'all'}`

  useEffect(() => {
    if (offline) {
      return
    }
    const seq = ++seqRef.current
    let canceled = false
    void fetchPelagoModelFinopsSummary(
      { period: 'week', ...(botId ? { botId } : {}), ...(scope ? { scope } : {}) },
      stableTarget
    )
      .then((res) => {
        if (!canceled && seqRef.current === seq) {
          setState({ scopeKey, settledKey: requestKey, data: res, error: null })
        }
      })
      .catch((err: unknown) => {
        if (!canceled && seqRef.current === seq) {
          const msg = err instanceof Error ? err.message : String(err)
          const kind: FinopsPreviewError = /method_not_found|unknown method/i.test(msg)
            ? 'upgrade'
            : 'error'
          setState((prev) => ({
            scopeKey,
            settledKey: requestKey,
            data: prev.scopeKey === scopeKey ? prev.data : null,
            error: kind
          }))
        }
      })
    return () => {
      canceled = true
    }
  }, [botId, offline, requestKey, scope, scopeKey, stableTarget])

  if (offline) {
    return { data: null, loading: false, error: null }
  }
  const sameScope = state.scopeKey === scopeKey
  const data = sameScope ? state.data : null
  return {
    data,
    loading: data === null && state.settledKey !== requestKey,
    error: sameScope ? state.error : null
  }
}
