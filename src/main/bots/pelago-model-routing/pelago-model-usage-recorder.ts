// Best-effort persistent usage event recorder for bot turns and parallel model subruns.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type {
  PelagoBillingKind,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { computeUsageEventCost } from './pelago-model-budget'
import { getHostModelLedgerStore } from './pelago-model-ledger-store'
import { readModelCatalogOverrides } from './pelago-model-registry-store'
import { resolveDepartmentIdForHeadBot } from './pelago-org-departments-readonly'

const MAX_TRACKED_SUBRUNS = 1024
const MAX_TRACKED_MEASURED_SESSIONS = 2048
const trackedSubrunSessions = new Set<string>()
const pendingFabricUsage = new Map<string, Set<Promise<unknown>>>()
const measuredFabricSessions = new BoundedMap<string, number>({
  maxEntries: MAX_TRACKED_MEASURED_SESSIONS
})

/** Tracks an in-flight measured Model Fabric usage write so turn/subrun settlement awaits it. */
export function trackPendingModelFabricUsage(
  sessionId: string,
  work: Promise<boolean>
): Promise<boolean> {
  let bucket = pendingFabricUsage.get(sessionId)
  if (!bucket) {
    bucket = new Set()
    pendingFabricUsage.set(sessionId, bucket)
  }
  bucket.add(work)
  return work.then(
    (recorded) => {
      if (recorded) {
        measuredFabricSessions.set(sessionId, (measuredFabricSessions.get(sessionId) ?? 0) + 1)
      }
      bucket.delete(work)
      if (bucket.size === 0) {
        pendingFabricUsage.delete(sessionId)
      }
      return recorded
    },
    () => {
      bucket.delete(work)
      if (bucket.size === 0) {
        pendingFabricUsage.delete(sessionId)
      }
      return false
    }
  )
}

/** Awaits pending measured Model Fabric writes for `sessionId` and consumes the recorded flag. */
export async function consumePendingModelFabricUsage(sessionId: string): Promise<boolean> {
  while (true) {
    const bucket = pendingFabricUsage.get(sessionId)
    if (!bucket || bucket.size === 0) {
      break
    }
    await Promise.allSettled(bucket)
  }
  const count = measuredFabricSessions.get(sessionId) ?? 0
  if (count > 0) {
    measuredFabricSessions.delete(sessionId)
    return true
  }
  return false
}

export function clearTrackedModelFabricUsage(): void {
  pendingFabricUsage.clear()
  measuredFabricSessions.clear()
}

/** Marks a child model subrun session so `botTurnEnded` does not double-count its usage row. */
export function markTrackedModelSubrunSession(sessionId: string): void {
  if (trackedSubrunSessions.size >= MAX_TRACKED_SUBRUNS) {
    const oldest = trackedSubrunSessions.values().next().value
    if (oldest !== undefined) {
      trackedSubrunSessions.delete(oldest)
    }
  }
  trackedSubrunSessions.add(sessionId)
}

export function isTrackedModelSubrunSession(sessionId: string): boolean {
  return trackedSubrunSessions.has(sessionId)
}

/** Rough fallback token estimator (~4 chars/token) strictly labeled `costBasis: 'estimated'`. */
export function estimateTokensFromChars(chars: number): number {
  return chars > 0 ? Math.max(1, Math.ceil(chars / 4)) : 0
}

export async function recordSubrunModelUsageSafe(input: {
  bot: Bot
  sessionId: string
  agent: BotAgent
  providerId?: string
  model?: string
  tier: PelagoRoutableTier
  billingKindOverride?: PelagoBillingKind
  reportedCostUsd?: number
  inputChars: number
  outputChars: number
  isOwner?: boolean
  routingSource?: string
}): Promise<void> {
  if (await consumePendingModelFabricUsage(input.sessionId)) {
    return
  }
  await recordBotModelUsageSafe({
    id: `subrun:${input.sessionId}`,
    bot: input.bot,
    sessionId: input.sessionId,
    agent: input.agent,
    providerId: input.providerId,
    model: input.model,
    tier: input.tier,
    billingKindOverride: input.billingKindOverride,
    reportedCostUsd: input.reportedCostUsd,
    inputTokens: estimateTokensFromChars(input.inputChars),
    outputTokens: estimateTokensFromChars(input.outputChars),
    tokensEstimated: true,
    routingSource: input.routingSource ?? (input.isOwner ? 'user' : 'bot-self')
  })
}

/** Records a completed bot turn, subrun, or standalone Model Fabric call into `pelago-model-ledger.sqlite` (idempotent by `id`). */
export async function recordBotModelUsageSafe(input: {
  id: string
  bot: Bot | null
  fallbackBotId?: string
  deptId?: string | null
  sessionId: string
  agent: BotAgent
  providerId?: string
  model?: string
  overrideLookupModel?: string
  tier?: PelagoRoutableTier
  billingKindOverride?: PelagoBillingKind
  isModelFabric?: boolean
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
  cacheCreationMultiplier?: number
  reportedCostUsd?: number
  tokensEstimated?: boolean
  routingSource: string
}): Promise<boolean> {
  try {
    const overrides = await readModelCatalogOverrides().catch(() => [])
    const computed = computeUsageEventCost({
      agent: input.agent,
      providerId: input.providerId,
      model: input.model,
      overrideLookupModel: input.overrideLookupModel,
      tierOverride: input.tier,
      billingKindOverride: input.billingKindOverride,
      isModelFabric: input.isModelFabric,
      overrides,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cacheReadTokens: input.cacheReadTokens,
      cacheCreationTokens: input.cacheCreationTokens,
      cacheCreationMultiplier: input.cacheCreationMultiplier,
      reportedCostUsd: input.reportedCostUsd,
      tokensEstimated: input.tokensEstimated
    })
    const deptId =
      input.deptId !== undefined
        ? input.deptId
        : input.bot
          ? (normalizeBotOrg(input.bot).departmentId ?? resolveDepartmentIdForHeadBot(input.bot.id))
          : null
    const ledger = getHostModelLedgerStore()
    if (input.id.startsWith('turn:') && ledger.hasUsageEvent(`subrun:${input.sessionId}`)) {
      return false
    }
    return ledger.recordUsageEvent({
      id: input.id,
      botId: input.bot?.id ?? input.fallbackBotId ?? '__direct__',
      deptId,
      sessionId: input.sessionId,
      agent: input.agent,
      model: input.model ?? null,
      tier: computed.tier,
      billingKind: computed.billingKind,
      quotaWeight: computed.quotaWeight,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cacheReadTokens: input.cacheReadTokens ?? 0,
      cacheCreationTokens: input.cacheCreationTokens ?? 0,
      costUsd: computed.costUsd,
      costBasis: computed.costBasis,
      routingSource: input.routingSource
    })
  } catch {
    // Non-fatal FinOps telemetry error must never disrupt bot execution.
    return false
  }
}
