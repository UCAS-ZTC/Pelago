// Best-effort persistent usage event recorder for bot turns and parallel model subruns.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { computeUsageEventCost } from './pelago-model-budget'
import { getHostModelLedgerStore } from './pelago-model-ledger-store'
import { readModelCatalogOverrides } from './pelago-model-registry-store'

const MAX_TRACKED_SUBRUNS = 1024
const trackedSubrunSessions = new Set<string>()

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

export function recordSubrunModelUsageSafe(input: {
  bot: Bot
  sessionId: string
  agent: BotAgent
  model?: string
  tier: PelagoRoutableTier
  inputChars: number
  outputChars: number
  isOwner?: boolean
  routingSource?: string
}): Promise<void> {
  return recordBotModelUsageSafe({
    id: `subrun:${input.sessionId}`,
    bot: input.bot,
    sessionId: input.sessionId,
    agent: input.agent,
    model: input.model,
    tier: input.tier,
    inputTokens: estimateTokensFromChars(input.inputChars),
    outputTokens: estimateTokensFromChars(input.outputChars),
    tokensEstimated: true,
    routingSource: input.routingSource ?? (input.isOwner ? 'user' : 'bot-self')
  })
}

/** Records a completed bot turn or subrun into `pelago-model-ledger.sqlite` (idempotent by `id`). */
export async function recordBotModelUsageSafe(input: {
  id: string
  bot: Bot
  sessionId: string
  agent: BotAgent
  model?: string
  tier?: PelagoRoutableTier
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  reportedCostUsd?: number
  tokensEstimated?: boolean
  routingSource: string
}): Promise<void> {
  try {
    const overrides = await readModelCatalogOverrides().catch(() => [])
    const computed = computeUsageEventCost({
      agent: input.agent,
      model: input.model,
      tierOverride: input.tier,
      overrides,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      cacheReadTokens: input.cacheReadTokens,
      reportedCostUsd: input.reportedCostUsd,
      tokensEstimated: input.tokensEstimated
    })
    const deptId = normalizeBotOrg(input.bot).departmentId ?? null
    const ledger = getHostModelLedgerStore()
    if (input.id.startsWith('turn:') && ledger.hasUsageEvent(`subrun:${input.sessionId}`)) {
      return
    }
    ledger.recordUsageEvent({
      id: input.id,
      botId: input.bot.id,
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
      costUsd: computed.costUsd,
      costBasis: computed.costBasis,
      routingSource: input.routingSource
    })
  } catch {
    // Non-fatal FinOps telemetry error must never disrupt bot execution.
  }
}
