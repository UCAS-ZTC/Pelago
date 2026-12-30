// Best-effort persistent usage event recorder for bot turns and parallel model subruns.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type {
  PelagoBillingKind,
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoTokenSource,
  PelagoUsageScope
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { computeUsageEventCost } from './pelago-model-budget'
import { notifyImmediateModelUsage } from './pelago-model-usage-hooks'
import { getHostModelLedgerStore, resolveModelLedgerRemote } from './pelago-model-ledger-store'
import { readModelCatalogOverrides } from './pelago-model-registry-store'
import { resolveDepartmentIdForHeadBot } from './pelago-org-departments-readonly'

const MAX_TRACKED_SUBRUNS = 1024
const MAX_TRACKED_MEASURED_SESSIONS = 2048
const DEFAULT_USAGE_NOTIFY_DEBOUNCE_MS = 1_000
const trackedSubrunSessions = new Set<string>()
const pendingFabricUsage = new Map<string, Set<Promise<unknown>>>()
const measuredFabricSessions = new BoundedMap<string, number>({
  maxEntries: MAX_TRACKED_MEASURED_SESSIONS
})
let usageRecordedListener: ((botIds?: readonly string[]) => void) | null = null
let usageNotifyDebounceMs = DEFAULT_USAGE_NOTIFY_DEBOUNCE_MS
let usageNotifyTimer: ReturnType<typeof setTimeout> | null = null
let usageNotifyAllBots = false
const pendingUsageBotIds = new Set<string>()

/** Registers a trailing-debounced callback fired after FinOps usage rows are committed. */
export function registerModelUsageRecordedListener(
  listener: ((botIds?: readonly string[]) => void) | null,
  debounceMs = DEFAULT_USAGE_NOTIFY_DEBOUNCE_MS
): void {
  if (usageNotifyTimer !== null) { clearTimeout(usageNotifyTimer); usageNotifyTimer = null }
  usageNotifyAllBots = false
  pendingUsageBotIds.clear()
  usageRecordedListener = listener
  usageNotifyDebounceMs = Math.max(0, Math.floor(debounceMs))
}

function scheduleModelUsageNotification(botId: string | undefined): void {
  if (!usageRecordedListener) { return }
  if (botId) { pendingUsageBotIds.add(botId) } else { usageNotifyAllBots = true }
  if (usageNotifyTimer !== null) { return }
  usageNotifyTimer = setTimeout(() => {
    usageNotifyTimer = null
    const notify = usageRecordedListener
    const scopedIds = usageNotifyAllBots || pendingUsageBotIds.size === 0 ? undefined : [...pendingUsageBotIds]
    usageNotifyAllBots = false
    pendingUsageBotIds.clear()
    notify?.(scopedIds)
  }, usageNotifyDebounceMs)
  usageNotifyTimer.unref?.()
}

/** Tracks an in-flight measured Model Fabric usage write so turn/subrun settlement awaits it. */
export function trackPendingModelFabricUsage(
  sessionId: string,
  work: Promise<boolean>
): Promise<boolean> {
  let bucket = pendingFabricUsage.get(sessionId)
  if (!bucket) { bucket = new Set(); pendingFabricUsage.set(sessionId, bucket) }
  bucket.add(work)
  const cleanup = () => {
    bucket.delete(work)
    if (bucket.size === 0) { pendingFabricUsage.delete(sessionId) }
  }
  return work.then(
    (recorded) => {
      if (recorded) { measuredFabricSessions.set(sessionId, (measuredFabricSessions.get(sessionId) ?? 0) + 1) }
      cleanup()
      return recorded
    },
    () => { cleanup(); return false }
  )
}

const inflightGatewayRequests = new Map<string, Set<Promise<void>>>()

/** How long after a turn's end the gateway may still report its last call. */
export const GATEWAY_USAGE_WAIT_MS = 500

/** Registers an active loopback-gateway HTTP request so `turnEnded` waits briefly for SSE EOF usage before falling back. */
export function trackInflightGatewayRequest(sessionId: string, done: Promise<void>): void {
  if (!sessionId) { return }
  let bucket = inflightGatewayRequests.get(sessionId)
  if (!bucket) { bucket = new Set(); inflightGatewayRequests.set(sessionId, bucket) }
  const tracked = done.catch(() => undefined).finally(() => {
    bucket?.delete(tracked)
    if (bucket && bucket.size === 0) { inflightGatewayRequests.delete(sessionId) }
  })
  bucket.add(tracked)
}

/** Awaits pending measured Model Fabric writes for `sessionId` and consumes the recorded flag. */
export async function consumePendingModelFabricUsage(sessionId: string): Promise<boolean> {
  const inflight = inflightGatewayRequests.get(sessionId)
  if (inflight && inflight.size > 0) {
    await Promise.race([Promise.allSettled(inflight), new Promise<void>((r) => setTimeout(r, GATEWAY_USAGE_WAIT_MS))])
  }
  while (true) {
    const bucket = pendingFabricUsage.get(sessionId)
    if (!bucket || bucket.size === 0) { break }
    await Promise.allSettled(bucket)
  }
  const count = measuredFabricSessions.get(sessionId) ?? 0
  if (count > 0) { measuredFabricSessions.delete(sessionId); return true }
  return false
}

export function clearTrackedModelFabricUsage(): void {
  pendingFabricUsage.clear()
  measuredFabricSessions.clear()
  inflightGatewayRequests.clear()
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
  bot: Bot | null
  fallbackBotId?: string
  sessionId: string
  agent: BotAgent
  providerId?: string
  model?: string
  tier: PelagoRoutableTier
  billingKindOverride?: PelagoBillingKind
  reportedCostUsd?: number
  measuredUsage?: {
    inputTokens: number
    outputTokens: number
    cacheReadTokens?: number
    cacheCreationTokens?: number
  }
  inputChars: number
  outputChars: number
  isOwner?: boolean
  routingSource?: string
  taskKind?: PelagoTaskKind | string
  routingReason?: string
  escalatedFromTier?: PelagoRoutableTier
  nativeUnmetered?: boolean
}): Promise<void> {
  if (await consumePendingModelFabricUsage(input.sessionId)) {
    return
  }
  const hasMeasured = Boolean(
    input.measuredUsage &&
      (input.measuredUsage.inputTokens > 0 ||
        input.measuredUsage.outputTokens > 0 ||
        (input.measuredUsage.cacheReadTokens ?? 0) > 0)
  )
  await recordBotModelUsageSafe({
    id: `subrun:${input.sessionId}`,
    bot: input.bot,
    ...(input.fallbackBotId ? { fallbackBotId: input.fallbackBotId } : {}),
    sessionId: input.sessionId,
    agent: input.agent,
    providerId: input.providerId,
    model: input.model,
    tier: input.tier,
    billingKindOverride: input.billingKindOverride,
    reportedCostUsd: input.reportedCostUsd,
    inputTokens: hasMeasured
      ? input.measuredUsage!.inputTokens
      : estimateTokensFromChars(input.inputChars),
    outputTokens: hasMeasured
      ? input.measuredUsage!.outputTokens
      : estimateTokensFromChars(input.outputChars),
    ...(hasMeasured && input.measuredUsage?.cacheReadTokens
      ? { cacheReadTokens: input.measuredUsage.cacheReadTokens }
      : {}),
    ...(hasMeasured && input.measuredUsage?.cacheCreationTokens
      ? { cacheCreationTokens: input.measuredUsage.cacheCreationTokens }
      : {}),
    tokensEstimated: !hasMeasured,
    nativeUnmetered: input.nativeUnmetered,
    routingSource: input.routingSource ?? (input.isOwner ? 'user' : 'bot-self'),
    taskKind: input.taskKind,
    routingReason: input.routingReason,
    escalatedFromTier: input.escalatedFromTier,
    usageScope: 'company',
    tokenSource: hasMeasured ? 'gateway' : 'char_estimate'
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
  nativeUnmetered?: boolean
  routingSource: string
  taskKind?: PelagoTaskKind | string | null
  routingReason?: string | null
  escalatedFromTier?: PelagoRoutableTier | null
  usageScope?: PelagoUsageScope
  tokenSource?: PelagoTokenSource
  /** When the call ended, for a caller that records it later; now when absent. */
  createdAt?: number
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
      tokensEstimated: input.tokensEstimated,
      nativeUnmetered: input.nativeUnmetered
    })
    const deptId =
      input.deptId !== undefined
        ? input.deptId
        : input.bot
          ? (normalizeBotOrg(input.bot).departmentId ?? resolveDepartmentIdForHeadBot(input.bot.id))
          : null
    const ledger = resolveModelLedgerRemote(() => getHostModelLedgerStore())
    if (input.id.startsWith('turn:') && (await ledger.hasUsageEvent(`subrun:${input.sessionId}`))) {
      return false
    }
    const inferredScope: PelagoUsageScope =
      input.usageScope ??
      (input.routingSource === 'avatar-generation'
        ? 'system'
        : input.bot
          ? 'company'
          : 'engineering')
    const inferredTokenSource: PelagoTokenSource =
      input.tokenSource ??
      (input.isModelFabric ? 'gateway' : input.tokensEstimated ? 'char_estimate' : 'unknown')
    const recorded = await ledger.recordUsageEvent({
      id: input.id,
      botId: input.bot?.id ?? input.fallbackBotId ?? (inferredScope === 'engineering' ? '__engineering__' : '__direct__'),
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
      routingSource: input.routingSource,
      taskKind: input.taskKind ?? null,
      routingReason: input.routingReason ?? null,
      escalatedFromTier: input.escalatedFromTier ?? null,
      usageScope: inferredScope,
      tokenSource: inferredTokenSource,
      ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt })
    })
    if (recorded) {
      scheduleModelUsageNotification(input.bot?.id)
      notifyImmediateModelUsage({
        botId: input.bot?.id ?? input.fallbackBotId ?? '__direct__',
        sessionId: input.sessionId,
        costUsd: computed.costUsd,
        createdAt: input.createdAt ?? Date.now()
      })
    }
    return recorded
  } catch {
    // Non-fatal FinOps telemetry error must never disrupt bot execution.
    return false
  }
}
