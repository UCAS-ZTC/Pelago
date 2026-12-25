// Candidate key ordering and bounded response sniffing helpers for upstream key failover.
import type {
  ModelFabricKeyStrategy,
  ModelFabricProvider
} from '../../shared/model-fabric/model-fabric-schemas'
import type { KeyCooldownTracker } from './model-fabric-key-cooldown'
import type { KeyHealthTracker } from './model-fabric-key-health'
import type { ActiveKeySecret } from './model-fabric-provider-store'

export async function readBoundedResponseText(
  response: Response,
  limitBytes: number
): Promise<string> {
  if (!response.body) {
    return ''
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < limitBytes) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      if (value && value.byteLength > 0) {
        const slice =
          total + value.byteLength > limitBytes ? value.subarray(0, limitBytes - total) : value
        chunks.push(slice)
        total += slice.byteLength
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')
}

export function bufferedResponse(base: Response, bodyText: string): Response {
  const headers = new Headers(base.headers)
  headers.delete('content-encoding')
  headers.set('content-length', String(Buffer.byteLength(bodyText, 'utf8')))
  return new Response(bodyText, { status: base.status, statusText: base.statusText, headers })
}

function pinPreferredKey(
  candidates: ActiveKeySecret[],
  preferredKeyId: string | null | undefined,
  limit: number
): ActiveKeySecret[] {
  const idx = preferredKeyId ? candidates.findIndex((k) => k.keyId === preferredKeyId) : -1
  if (idx <= 0) {
    return candidates.slice(0, limit)
  }
  const copy = [...candidates]
  const [picked] = copy.splice(idx, 1)
  copy.unshift(picked!)
  return copy.slice(0, limit)
}

export function selectDispatchKeyCandidates(params: {
  provider: ModelFabricProvider
  keys: readonly ActiveKeySecret[]
  cooldowns: KeyCooldownTracker
  health?: KeyHealthTracker
  stickyKeyId?: string | null
  preferredKeyId?: string | null
  strategyOverride?: ModelFabricKeyStrategy
  approxInputTokens?: number
}): { candidates: (ActiveKeySecret | null)[]; paceWaitMs: number } {
  const { provider, keys, cooldowns, health, stickyKeyId, preferredKeyId, approxInputTokens } =
    params
  const strategy = params.strategyOverride ?? provider.keyStrategy ?? 'order'
  const now = Date.now()
  if (provider.authHeaderMode === 'none') {
    if (health && strategy === 'pace') {
      const ordered = health.orderCandidates({
        scopeId: provider.id,
        strategy: 'pace',
        items: [null],
        idOf: () => ({ providerId: provider.id, keyId: '__keyless__' }),
        stickyIndex: -1,
        approxInputTokens,
        now
      })
      return { candidates: ordered.ordered, paceWaitMs: ordered.paceWaitMs }
    }
    return { candidates: [null], paceWaitMs: 0 }
  }
  const ready: ActiveKeySecret[] = []
  const cooled: { entry: ActiveKeySecret; remaining: number }[] = []
  for (const entry of keys) {
    const remaining = cooldowns.cooldownRemainingMs(provider.id, entry.keyId, now)
    if (remaining === 0) {
      ready.push(entry)
    } else {
      cooled.push({ entry, remaining })
    }
  }
  const cooledEntries = cooled
    .toSorted((a, b) => a.remaining - b.remaining)
    .map((item) => item.entry)
  const safeMax = Number.isFinite(provider.failover.maxAttempts)
    ? Math.floor(provider.failover.maxAttempts)
    : 1
  const limit = Math.max(1, Math.min(safeMax, keys.length))
  if (ready.length === 0) {
    return { candidates: cooledEntries.slice(0, 1), paceWaitMs: 0 }
  }
  const stickyIndex = stickyKeyId ? ready.findIndex((k) => k.keyId === stickyKeyId) : -1
  if (!health) {
    const primary = pinPreferredKey(ready, preferredKeyId ?? stickyKeyId, ready.length)
    return { candidates: [...primary, ...cooledEntries].slice(0, limit), paceWaitMs: 0 }
  }
  const ordered = health.orderCandidates({
    scopeId: provider.id,
    strategy,
    items: ready,
    idOf: (k) => ({ providerId: provider.id, keyId: k.keyId }),
    stickyIndex,
    approxInputTokens,
    now
  })
  const primary = pinPreferredKey(ordered.ordered, preferredKeyId, ordered.ordered.length)
  return {
    candidates: [...primary, ...cooledEntries].slice(0, limit),
    paceWaitMs: ordered.paceWaitMs
  }
}
