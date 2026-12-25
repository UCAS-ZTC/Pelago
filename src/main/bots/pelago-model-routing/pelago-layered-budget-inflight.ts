// In-flight quota and USD reserve tracking so concurrent request bursts cannot overshoot hard budget caps.
export const DEFAULT_INFLIGHT_RESERVE_USD = 0.05

const inFlightQuotaByScope = new Map<string, number>()
const inFlightUsdByScope = new Map<string, number>()

function incScope(map: Map<string, number>, key: string, delta: number): void {
  const next = Math.max(0, (map.get(key) ?? 0) + delta)
  if (next < 1e-9) {
    map.delete(key)
  } else {
    map.set(key, next)
  }
}

/** Tracks an in-flight upstream request (quota + estimated USD reserve) so concurrent bursts cannot overshoot hard caps. */
export function trackInFlightBudgetRequest(
  botId?: string,
  options?: { estimatedUsd?: number; quotaUnits?: number }
): () => void {
  const quotaDelta =
    typeof options?.quotaUnits === 'number' &&
    Number.isFinite(options.quotaUnits) &&
    options.quotaUnits >= 0
      ? options.quotaUnits
      : 1
  const usdDelta =
    typeof options?.estimatedUsd === 'number' &&
    Number.isFinite(options.estimatedUsd) &&
    options.estimatedUsd >= 0
      ? options.estimatedUsd
      : DEFAULT_INFLIGHT_RESERVE_USD
  const keys = botId ? ['company', `bot:${botId}`] : ['company']
  for (const k of keys) {
    incScope(inFlightQuotaByScope, k, quotaDelta)
    incScope(inFlightUsdByScope, k, usdDelta)
  }
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    for (const k of keys) {
      incScope(inFlightQuotaByScope, k, -quotaDelta)
      incScope(inFlightUsdByScope, k, -usdDelta)
    }
  }
}

export function inFlightQuotaFor(key: string): number {
  return inFlightQuotaByScope.get(key) ?? 0
}

export function inFlightUsdFor(key: string): number {
  return inFlightUsdByScope.get(key) ?? 0
}

export function withInFlight(
  totals: { dailyUsd: number; weeklyUsd: number; dailyQuotaUnits: number },
  extraQuota: number,
  extraUsd: number
) {
  if (extraQuota <= 0 && extraUsd <= 0) {
    return totals
  }
  return {
    dailyUsd: Math.round((totals.dailyUsd + extraUsd) * 1_000_000) / 1_000_000,
    weeklyUsd: Math.round((totals.weeklyUsd + extraUsd) * 1_000_000) / 1_000_000,
    dailyQuotaUnits: Math.round((totals.dailyQuotaUnits + extraQuota) * 100) / 100
  }
}
