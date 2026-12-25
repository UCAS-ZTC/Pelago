// Runtime lifecycle wiring for Tier 3 smart checkpoints, live bot turn FinOps usage, and quota failover.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { journalTurnAnsweredMessages } from '../../../shared/agent-session/journal/journal-turn-answered-messages'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  structuredAgentSessionTurnFailure,
  structuredAgentSessionTurnFailureLine
} from '../../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { isBotAgent } from '../../../shared/bot-types'
import { readJournalTurnOpenerRows } from '../../native-chat/agent-session-journal/journal-turn-opener-rows'
import {
  clearSessionTurnRouting,
  readRememberedTurnRouting
} from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { TurnEndedVerdict } from '../../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { requireStructuredHost } from '../bot-structured-host'
import { resolveBotForZtcEventSession } from '../ztc-events/ztc-event-producers'
import { registerDefaultHandoffCheckpointHooks } from './pelago-handoff-checkpoint-runner'
import {
  consumeSessionModelFabricMeasuredUsage,
  isSessionModelFabricManaged,
  resolveEffectiveRecordModelFabric,
  setHostModelFabricBotResolver,
  setHostModelFabricBudgetLockChecker
} from '../../model-fabric/model-fabric-runtime-service'
import { extractTurnContextUsageTokens } from './pelago-turn-usage-stats'
import {
  enqueueSessionFailoverHook,
  isBotHardBudgetLocked,
  resolveTurnActsForOwner
} from './pelago-model-runtime-hook-helpers'
import {
  estimateTokensFromChars,
  isTrackedModelSubrunSession,
  recordBotModelUsageSafe
} from './pelago-model-usage-recorder'
import {
  attemptBotQuotaFailover,
  isRateLimitFailureText,
  resolveFailedModelFabricTarget
} from './pelago-quota-failover'
import {
  extractSafeFailoverRetryContext,
  extractTurnUsageStats,
  isRoutableTier
} from './pelago-quota-failover-retry'

export { handleBotRequestFailureFailover } from './pelago-model-runtime-failure-hook'

const registeredRuntimes = new WeakSet<OrcaRuntimeService>()

/** Registers both the Tier 3 handoff resolver and isolated tool-free CLI checkpoint runner at boot. */
export function ensurePelagoModelRuntimeHooks(runtime: OrcaRuntimeService): void {
  if (registeredRuntimes.has(runtime)) {
    return
  }
  registeredRuntimes.add(runtime)
  setHostModelFabricBotResolver((botId) => runtime.bots.list().find((b) => b.id === botId))
  setHostModelFabricBudgetLockChecker((botId) =>
    isBotHardBudgetLocked(
      runtime,
      botId ? (runtime.bots.list().find((b) => b.id === botId) ?? null) : null
    )
  )
  registerDefaultHandoffCheckpointHooks(runtime)
}

/** Records FinOps usage for settled Company & Engineering Mode turns and triggers bot quota failover on 429. */
export function recordAndHandleBotTurnEnd(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string,
  ended?: TurnEndedVerdict
): Promise<{ failoverAutoRetried: boolean }> {
  // Snapshot provider/model/fence synchronously before any async failover mutates the session record.
  const snapRecord = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
  const directBot = resolveBotForZtcEventSession(runtime, sessionId, undefined)
  const bot =
    directBot ??
    (snapRecord?.personaBotId
      ? (runtime.bots.list().find((entry) => entry.id === snapRecord.personaBotId) ?? null)
      : null)
  if (!bot && !snapRecord) {
    return Promise.resolve({ failoverAutoRetried: false })
  }
  return enqueueSessionFailoverHook(
    sessionId,
    async () => {
      const host = await requireStructuredHost(runtime).catch(() => null)
      if (!host) {
        return { failoverAutoRetried: false }
      }
      const record = snapRecord ?? host.deps.store.getRecord(sessionId)
      const reads = await host.journalReads(sessionId)
      const { snapshot } = await reads.operationWindow({
        turnIds: [turnId],
        withoutTurnAhead: true,
        withoutToolOutput: true
      })
      const turnRow = snapshot.items.find(
        (item) => readAgentJournalTurn(item.body)?.turnId === turnId
      )
      const turnLifecycle = turnRow ? readAgentJournalTurn(turnRow.body) : null
      const turnItems = turnRow
        ? snapshot.items.filter(
            (item) =>
              item.itemId === turnRow.itemId ||
              (item.turnScope?.kind === 'turn' && item.turnScope.turnItemId === turnRow.itemId)
          )
        : []
      let answered: AgentJournalRenderItem[] = []
      if (turnRow) {
        const openerRows = await readJournalTurnOpenerRows(reads, snapshot.items).catch(() => ({
          items: snapshot.items,
          openerIds: new Map<string, string>()
        }))
        const rawUserId = turnLifecycle?.userItemId
        const resolvedUserId = rawUserId ? (openerRows.openerIds.get(rawUserId) ?? rawUserId) : null
        const opener = resolvedUserId
          ? snapshot.items.find((item) => item.itemId === resolvedUserId)
          : null
        answered = journalTurnAnsweredMessages(snapshot, opener, turnRow.itemId)
      }
      const stats = extractTurnUsageStats(turnItems, answered)
      const rawAgent = stats.provider ?? record?.provider ?? bot?.agent
      if (!rawAgent || !isBotAgent(rawAgent)) {
        return { failoverAutoRetried: false }
      }
      const resolvedAgent = rawAgent
      const tokenUsage = extractTurnContextUsageTokens(
        turnLifecycle,
        estimateTokensFromChars(stats.inputChars),
        estimateTokensFromChars(stats.outputChars)
      )
      const resolvedModel = tokenUsage.reportedModel ?? stats.model ?? record?.options?.model
      const fence = record?.lease?.runtimeFence ?? 0
      const remembered = readRememberedTurnRouting(sessionId, fence, resolvedAgent)
      const resolvedTier =
        stats.tier ?? (isRoutableTier(remembered?.tier) ? remembered.tier : undefined)

      const hadMeasuredFabricUsage = await consumeSessionModelFabricMeasuredUsage(sessionId)
      clearSessionTurnRouting(sessionId, fence)
      const effectiveFabric = record ? resolveEffectiveRecordModelFabric(bot, record) : null
      const isFabricManaged =
        isSessionModelFabricManaged(sessionId) ||
        effectiveFabric !== null ||
        resolvedAgent === 'pelago-direct'
      const inferredDirectProviderId =
        !effectiveFabric && resolvedAgent === 'pelago-direct' && resolvedModel?.includes('/')
          ? resolvedModel.slice(0, resolvedModel.indexOf('/'))
          : undefined
      const assistantItems = turnItems.filter(
        (item) => item.body.kind === 'message' && item.body.role === 'assistant'
      )
      const isLocalZeroLlmCommandTurn =
        resolvedAgent === 'pelago-direct' &&
        assistantItems.length > 0 &&
        assistantItems.every(
          (item) => item.itemId.startsWith('pd-help:') || item.itemId.startsWith('pd-pipe:')
        )
      const isPreFlightFailureWithoutOutput =
        ended?.outcome === 'failure' &&
        stats.outputChars === 0 &&
        tokenUsage.outputTokens === 0 &&
        tokenUsage.inputTokens === 0
      if (
        !hadMeasuredFabricUsage &&
        !isLocalZeroLlmCommandTurn &&
        !isTrackedModelSubrunSession(sessionId) &&
        !isPreFlightFailureWithoutOutput &&
        (tokenUsage.inputTokens > 0 || tokenUsage.outputTokens > 0)
      ) {
        await recordBotModelUsageSafe({
          id: `turn:${sessionId}:${turnId}`,
          bot,
          fallbackBotId: bot ? undefined : '__engineering__',
          sessionId,
          agent: resolvedAgent,
          providerId: effectiveFabric?.selection.providerId ?? inferredDirectProviderId,
          model: resolvedModel,
          tier: resolvedTier,
          isModelFabric: isFabricManaged,
          nativeUnmetered: !isFabricManaged,
          inputTokens: tokenUsage.inputTokens,
          outputTokens: tokenUsage.outputTokens,
          cacheReadTokens: tokenUsage.cacheReadTokens,
          cacheCreationTokens: tokenUsage.cacheCreationTokens,
          tokensEstimated: tokenUsage.tokensEstimated,
          routingSource: stats.routingSource ?? remembered?.source ?? 'user',
          taskKind: stats.taskKind ?? remembered?.taskKind ?? null,
          routingReason: stats.routingReason ?? remembered?.reason ?? null,
          escalatedFromTier:
            stats.escalatedFromTier ??
            (isRoutableTier(remembered?.escalatedFromTier) ? remembered.escalatedFromTier : null),
          usageScope: bot ? 'company' : 'engineering',
          tokenSource: tokenUsage.tokenSource
        })
      }

      let failoverAutoRetried = false
      if (
        bot &&
        ended?.outcome === 'failure' &&
        turnRow &&
        !isTrackedModelSubrunSession(sessionId)
      ) {
        const typedFailure = structuredAgentSessionTurnFailure(snapshot.items, turnRow.itemId)
        const failureLine = structuredAgentSessionTurnFailureLine(snapshot.items, turnRow.itemId)
        const isQuota =
          typedFailure?.kind === 'usageLimitReached' || isRateLimitFailureText(failureLine)
        const candidateAgent = stats.provider
          ? isBotAgent(stats.provider)
            ? stats.provider
            : null
          : record && isBotAgent(record.provider)
            ? record.provider
            : null
        if (isQuota && candidateAgent && !(await isBotHardBudgetLocked(runtime, bot))) {
          const failedTarget = resolveFailedModelFabricTarget({
            bot,
            failedAgent: candidateAgent,
            record,
            failedModel: resolvedModel
          })
          const retryContext =
            extractSafeFailoverRetryContext({
              turnItemId: turnRow.itemId,
              turnItems,
              openerMessages: answered,
              submissions: snapshot.submissions,
              allItems: snapshot.items
            }) ?? undefined
          const outcome = await attemptBotQuotaFailover(runtime, bot, sessionId, candidateAgent, {
            failedModel: failedTarget.bareModel ?? resolvedModel,
            failedProviderId: failedTarget.providerId,
            ...(record ? { expectedFence: record.lease.runtimeFence } : {}),
            tier: resolvedTier,
            actsForOwner: retryContext ? true : await resolveTurnActsForOwner(runtime, sessionId),
            requestKey: `turn:${turnId}`,
            retryContext,
            reason: `Auto-failover from ${candidateAgent} after rate/usage limit`
          })
          failoverAutoRetried = Boolean(outcome.switched && outcome.autoRetried)
        }
      }
      return { failoverAutoRetried }
    },
    { failoverAutoRetried: false }
  )
}
