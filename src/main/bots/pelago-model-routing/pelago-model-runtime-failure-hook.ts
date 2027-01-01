// Request-failure quota failover hook for structured agent sessions (HTTP 429 / usage limits).
import { readAgentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  structuredAgentSessionRefusalLine,
  structuredAgentSessionTurnFailure,
  structuredAgentSessionTurnFailureLine
} from '../../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { isBotAgent } from '../../../shared/bot-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readRememberedTurnRouting } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { resolveBotForZtcEventSession } from '../ztc-events/ztc-event-producers'
import {
  enqueueSessionFailoverHook,
  isBotHardBudgetLocked,
  resolveTurnActsForOwner
} from './pelago-model-runtime-hook-helpers'
import { safeRetryOfTurn } from './pelago-failover-retry-read'
import { isTrackedModelSubrunSession } from './pelago-model-usage-recorder'
import {
  attemptBotQuotaFailover,
  isRateLimitFailureText,
  resolveFailedModelFabricTarget
} from './pelago-quota-failover'
import {
  extractTurnUsageStats,
  isRoutableTier,
  type FailoverAutoRetryContext
} from './pelago-quota-failover-retry'

/** Triggers cross-provider quota failover when a bot request fails with a typed usage limit or HTTP 429 error. */
export function handleBotRequestFailureFailover(
  runtime: OrcaRuntimeService,
  failure: StructuredAgentSessionRequestFailure
): Promise<{ failoverAutoRetried: boolean }> {
  if (!isBotAgent(failure.agent) || isTrackedModelSubrunSession(failure.sessionId)) {
    return Promise.resolve({ failoverAutoRetried: false })
  }
  const bot = resolveBotForZtcEventSession(runtime, failure.sessionId, undefined)
  if (!bot) {
    return Promise.resolve({ failoverAutoRetried: false })
  }
  const failedAgent = failure.agent
  const snapRecord = getStructuredAgentSessionHost()?.deps.store.getRecord(failure.sessionId)
  return enqueueSessionFailoverHook(
    failure.sessionId,
    async () => {
      let isQuota = readAgentSessionFailureFact(failure.death?.failure)?.kind === 'usageLimitReached'
      let requestKey = `${failure.kind}:${failure.id}`
      let turnTier: PelagoRoutableTier | undefined
      let retryContext: FailoverAutoRetryContext | null = null
      const host = await requireStructuredHost(runtime).catch(() => null)
      const snap = await failure.read().catch(() => null)
      if (snap) {
        if (failure.kind === 'turn') {
          const row = snap.items.find((item) => item.itemId === failure.id)
          const turnId = readAgentJournalTurn(row?.body)?.turnId
          if (turnId) {
            requestKey = `turn:${turnId}`
          }
          const typed = structuredAgentSessionTurnFailure(snap.items, failure.id)
          const line = structuredAgentSessionTurnFailureLine(snap.items, failure.id)
          isQuota = isQuota || typed?.kind === 'usageLimitReached' || isRateLimitFailureText(line)
          const scoped = snap.items.filter(
            (item) => item.turnScope?.kind === 'turn' && item.turnScope.turnItemId === failure.id
          )
          turnTier = extractTurnUsageStats(scoped, []).tier
          retryContext = isQuota ? await safeRetryOfTurn(host, failure.sessionId, failure.id) : null
        } else if (failure.kind === 'refused-send') {
          const sub = snap.submissions.find((entry) => entry.clientMessageId === failure.id)
          const fact = readAgentSessionFailureFact(sub?.rejection)
          const line = structuredAgentSessionRefusalLine(sub?.rejection, failedAgent)
          isQuota = isQuota || fact?.kind === 'usageLimitReached' || isRateLimitFailureText(line)
        }
      }
      if (!isQuota || (await isBotHardBudgetLocked(runtime, bot))) {
        return { failoverAutoRetried: false }
      }
      const record = snapRecord ?? host?.deps.store.getRecord(failure.sessionId)
      const fence = record?.lease?.runtimeFence ?? 0
      const failedTarget = resolveFailedModelFabricTarget({
        bot,
        failedAgent,
        record,
        failedModel: record?.options?.model
      })
      const cachedTier = readRememberedTurnRouting(failure.sessionId, fence, failedAgent)?.tier
      const outcome = await attemptBotQuotaFailover(runtime, bot, failure.sessionId, failedAgent, {
        failedModel: failedTarget.bareModel ?? record?.options?.model,
        failedProviderId: failedTarget.providerId,
        ...(record ? { expectedFence: record.lease.runtimeFence } : {}),
        tier: turnTier ?? (isRoutableTier(cachedTier) ? cachedTier : undefined),
        actsForOwner:
          retryContext && !retryContext.memorySource
            ? true
            : await resolveTurnActsForOwner(runtime, failure.sessionId),
        requestKey,
        ...(retryContext ? { retryContext } : {}),
        reason: `Auto-failover from ${failedAgent} after request rate/usage limit`
      })
      return { failoverAutoRetried: Boolean(outcome.switched && outcome.autoRetried) }
    },
    { failoverAutoRetried: false }
  )
}
