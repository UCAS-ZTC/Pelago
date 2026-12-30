// Per-session ephemeral grant map, constant-time token lookup & revocation epoch tracker.
import { randomUUID, timingSafeEqual } from 'node:crypto'
import {
  isRouteGroupSelection,
  type ModelFabricSelection
} from '../../shared/model-fabric/model-fabric-schemas'
import type {
  ModelFabricSessionGrantInput,
  ModelFabricUsageRecord
} from './model-fabric-gateway-http'
import type { ProxyUsageReport } from './model-fabric-gateway-proxy-handler'
import { hasAnyIrUsage } from './model-fabric-ir-types'

export type ActiveSessionGrant = {
  token: string
  providerId: string
  modelId: string
  memberProviderIds?: ReadonlySet<string>
  botId?: string
  explicit?: true
  spawnToken?: string
  fence?: number
}

export class SessionGrantRegistry {
  private readonly grants = new Map<string, ActiveSessionGrant>()
  private readonly epochs = new Map<string, number>()

  has(sessionId: string): boolean {
    return this.grants.has(sessionId)
  }

  /** The model each running program was started with. */
  selections(): { sessionId: string; providerId: string; modelId: string }[] {
    return [...this.grants].map(([sessionId, { providerId, modelId }]) => ({ sessionId, providerId, modelId }))
  }

  set(sessionId: string, entry: ActiveSessionGrant): void {
    this.grants.set(sessionId, entry)
  }

  bumpEpoch(key: string): void {
    this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1)
  }

  snapshotEpochs(): Map<string, number> {
    return new Map(this.epochs)
  }

  assertEpochsFresh(keys: readonly string[], snapshot: ReadonlyMap<string, number>): void {
    if (keys.some((k) => (this.epochs.get(k) ?? 0) !== (snapshot.get(k) ?? 0))) {
      throw new Error('Model Routing Center session launch was invalidated by a concurrent update.')
    }
  }

  deleteWhere(sessionId: string, predicate: (cur: ActiveSessionGrant) => boolean): string | null {
    const cur = this.grants.get(sessionId)
    if (!cur || !predicate(cur)) {
      return null
    }
    this.grants.delete(sessionId)
    return cur.token
  }

  bumpAndCollect(key: string, predicate: (entry: ActiveSessionGrant) => boolean): string[] {
    this.bumpEpoch(key)
    const revokedTokens: string[] = []
    for (const [sessionId, entry] of this.grants) {
      if (predicate(entry)) {
        this.grants.delete(sessionId)
        revokedTokens.push(entry.token)
      }
    }
    return revokedTokens
  }

  clear(): void {
    this.grants.clear()
    this.epochs.clear()
  }
}

export function matchStoredGrantToken<T extends { tokenBuf: Buffer }>(
  grants: ReadonlyMap<string, T>,
  token: string | null
): { token: string; grant: T } | null {
  if (!token) {
    return null
  }
  const candidateBuf = Buffer.from(token, 'utf8')
  let matched: { token: string; grant: T } | null = null
  for (const [key, grant] of grants) {
    if (
      candidateBuf.length === grant.tokenBuf.length &&
      timingSafeEqual(candidateBuf, grant.tokenBuf)
    ) {
      matched = { token: key, grant }
    }
  }
  return matched
}

export function countGrantsByProvider(grants: ReadonlyMap<string, { providerId: string }>): {
  activeGrants: number
  byProvider: Record<string, number>
} {
  const counts = new Map<string, number>()
  for (const grant of grants.values()) {
    counts.set(grant.providerId, (counts.get(grant.providerId) ?? 0) + 1)
  }
  return { activeGrants: grants.size, byProvider: Object.fromEntries(counts) }
}

export function buildLaunchEpochKeys(params: {
  sessionId: string
  botId?: string
  selection: ModelFabricSelection
}): string[] {
  return [
    `s:${params.sessionId}`,
    ...(params.botId ? [`b:${params.botId}`] : []),
    isRouteGroupSelection(params.selection)
      ? `g:${params.selection.modelId}`
      : `p:${params.selection.providerId}`
  ]
}

export function buildGatewayUsageRecord(
  grant: ModelFabricSessionGrantInput,
  report: ProxyUsageReport
): ModelFabricUsageRecord | null {
  if (!report.usage || !hasAnyIrUsage(report.usage)) {
    return null
  }
  return {
    requestId: `fabric:${randomUUID()}`,
    sessionId: grant.sessionId,
    botId: grant.botId,
    agent: grant.agent,
    providerId: report.providerId,
    modelId: report.modelId,
    protocol: report.protocol,
    tier: grant.tier,
    routingSource: grant.routingSource ?? 'model-fabric',
    ...(grant.taskKind ? { taskKind: grant.taskKind } : {}),
    ...(grant.routingReason ? { routingReason: grant.routingReason } : {}),
    ...(grant.escalatedFromTier ? { escalatedFromTier: grant.escalatedFromTier } : {}),
    usage: report.usage,
    ...(report.cacheSignal ? { cacheSignal: report.cacheSignal } : {}),
    ...(report.tokensEstimated ? { tokensEstimated: true } : {}),
    ...(report.tokenSource ? { tokenSource: report.tokenSource } : {})
  }
}
