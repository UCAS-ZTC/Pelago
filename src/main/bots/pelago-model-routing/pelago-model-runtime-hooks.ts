// Runtime lifecycle wiring for Tier 3 smart checkpoints, live bot turn FinOps usage, and quota failover.
import { readAgentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { journalTurnAnsweredMessages } from '../../../shared/agent-session/journal/journal-turn-answered-messages'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  structuredAgentSessionRefusalLine,
  structuredAgentSessionTurnFailure,
  structuredAgentSessionTurnFailureLine
} from '../../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { isBotAgent } from '../../../shared/bot-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { readJournalTurnOpenerRows } from '../../native-chat/agent-session-journal/journal-turn-opener-rows'
import {
  clearSessionTurnRouting,
  readRememberedTurnRouting
} from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { TurnEndedVerdict } from '../../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { requireStructuredHost } from '../bot-structured-host'
import { botTurnFor } from '../bot-turn-for'
import { resolveBotForZtcEventSession } from '../ztc-events/ztc-event-producers'
import { registerDefaultHandoffCheckpointHooks } from './pelago-handoff-checkpoint-runner'
import {
  consumeSessionModelFabricMeasuredUsage,
  setHostModelFabricBotResolver,
  setHostModelFabricBudgetLockChecker
} from '../../model-fabric/model-fabric-runtime-service'
import { checkBotLayeredBudgetLockReason } from './pelago-layered-budget'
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

const registeredRuntimes = new WeakSet<OrcaRuntimeService>()
const sessionHookChains = new Map<string, Promise<void>>()

/** Serializes turn-end and request-failure hooks per session so concurrent events never misattribute FinOps or cascade failovers. */
function enqueueSessionFailoverHook(sessionId: string, fn: () => Promise<void>): void {
  const prev = sessionHookChains.get(sessionId) ?? Promise.resolve()
  const next = prev
    .catch(() => undefined)
    .then(fn)
    .catch(() => undefined)
    .finally(() => {
      if (sessionHookChains.get(sessionId) === next) {
        sessionHookChains.delete(sessionId)
      }
    })
  sessionHookChains.set(sessionId, next)
}

async function resolveTurnActsForOwner(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<boolean> {
  try {
    return (await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })) === 'owner'
  } catch {
    return false
  }
}

const isBotHardBudgetLocked = (
  runtime: OrcaRuntimeService,
  bot: Parameters<typeof checkBotLayeredBudgetLockReason>[0]['bot']
) =>
  checkBotLayeredBudgetLockReason({
    bot,
    allBots: runtime.bots.list(),
    listDepartments: () => runtime.pelagoOrg.listDepartments()
  })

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

/** Records estimated FinOps usage for a settled bot turn and triggers cross-provider failover on 429/usage limit. */
export function recordAndHandleBotTurnEnd(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string,
  ended?: TurnEndedVerdict
): void {
  const bot = resolveBotForZtcEventSession(runtime, sessionId, undefined)
  if (!bot) {
    return
  }
  // Snapshot provider/model/fence synchronously before any async failover mutates the session record.
  const snapRecord = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
  enqueueSessionFailoverHook(sessionId, async () => {
    const host = await requireStructuredHost(runtime).catch(() => null)
    if (!host) {
      return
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
      const rawUserId = readAgentJournalTurn(turnRow.body)?.userItemId
      const resolvedUserId = rawUserId ? (openerRows.openerIds.get(rawUserId) ?? rawUserId) : null
      const opener = resolvedUserId
        ? snapshot.items.find((item) => item.itemId === resolvedUserId)
        : null
      answered = journalTurnAnsweredMessages(snapshot, opener, turnRow.itemId)
    }
    const stats = extractTurnUsageStats(turnItems, answered)
    const rawAgent = stats.provider ?? record?.provider ?? bot.agent
    const resolvedAgent = isBotAgent(rawAgent) ? rawAgent : bot.agent
    const resolvedModel = stats.model ?? record?.options?.model
    const fence = record?.lease?.runtimeFence ?? 0
    const cachedTier = readRememberedTurnRouting(sessionId, fence, resolvedAgent)?.tier
    clearSessionTurnRouting(sessionId, fence)
    const resolvedTier = stats.tier ?? (isRoutableTier(cachedTier) ? cachedTier : undefined)

    const hadMeasuredFabricUsage = await consumeSessionModelFabricMeasuredUsage(sessionId)
    const isPreFlightFailureWithoutOutput =
      ended?.outcome === 'failure' && stats.outputChars === 0
    if (
      !hadMeasuredFabricUsage &&
      !isTrackedModelSubrunSession(sessionId) &&
      !isPreFlightFailureWithoutOutput &&
      (stats.inputChars > 0 || stats.outputChars > 0)
    ) {
      await recordBotModelUsageSafe({
        id: `turn:${sessionId}:${turnId}`,
        bot,
        sessionId,
        agent: resolvedAgent,
        model: resolvedModel,
        tier: resolvedTier,
        inputTokens: estimateTokensFromChars(stats.inputChars),
        outputTokens: estimateTokensFromChars(stats.outputChars),
        tokensEstimated: true,
        routingSource: stats.routingSource ?? 'user'
      })
    }

    if (ended?.outcome === 'failure' && turnRow && !isTrackedModelSubrunSession(sessionId)) {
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
        await attemptBotQuotaFailover(runtime, bot, sessionId, candidateAgent, {
          failedModel: failedTarget.bareModel ?? resolvedModel,
          failedProviderId: failedTarget.providerId,
          ...(record ? { expectedFence: record.lease.runtimeFence } : {}),
          tier: resolvedTier,
          actsForOwner: retryContext ? true : await resolveTurnActsForOwner(runtime, sessionId),
          requestKey: `turn:${turnId}`,
          retryContext,
          reason: `Auto-failover from ${candidateAgent} after rate/usage limit`
        })
      }
    }
  })
}

/** Triggers cross-provider quota failover when a bot request fails with a typed usage limit or HTTP 429 error. */
export function handleBotRequestFailureFailover(
  runtime: OrcaRuntimeService,
  failure: StructuredAgentSessionRequestFailure
): void {
  if (!isBotAgent(failure.agent) || isTrackedModelSubrunSession(failure.sessionId)) {
    return
  }
  const bot = resolveBotForZtcEventSession(runtime, failure.sessionId, undefined)
  if (!bot) {
    return
  }
  const failedAgent = failure.agent
  const snapRecord = getStructuredAgentSessionHost()?.deps.store.getRecord(failure.sessionId)
  enqueueSessionFailoverHook(failure.sessionId, async () => {
    let isQuota = readAgentSessionFailureFact(failure.death?.failure)?.kind === 'usageLimitReached'
    let requestKey = `${failure.kind}:${failure.id}`
    let turnTier: PelagoRoutableTier | undefined
    let retryContext: ReturnType<typeof extractSafeFailoverRetryContext> = null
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
        const rawUserId = readAgentJournalTurn(row?.body)?.userItemId
        let resolvedUserId = rawUserId ?? null
        if (rawUserId && host) {
          const reads = await host.journalReads(failure.sessionId).catch(() => null)
          if (reads) {
            const openerRows = await readJournalTurnOpenerRows(reads, snap.items).catch(() => null)
            resolvedUserId = openerRows?.openerIds.get(rawUserId) ?? rawUserId
          }
        }
        const opener = resolvedUserId
          ? (snap.items.find((item) => item.itemId === resolvedUserId) ?? null)
          : null
        const answered = row ? journalTurnAnsweredMessages(snap, opener, row.itemId) : []
        retryContext = extractSafeFailoverRetryContext({
          turnItemId: failure.id,
          turnItems: scoped,
          openerMessages: answered,
          submissions: snap.submissions,
          allItems: snap.items
        })
      } else if (failure.kind === 'refused-send') {
        const sub = snap.submissions.find((entry) => entry.clientMessageId === failure.id)
        const fact = readAgentSessionFailureFact(sub?.rejection)
        const line = structuredAgentSessionRefusalLine(sub?.rejection, failedAgent)
        isQuota = isQuota || fact?.kind === 'usageLimitReached' || isRateLimitFailureText(line)
      }
    }
    if (!isQuota || (await isBotHardBudgetLocked(runtime, bot))) {
      return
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
    await attemptBotQuotaFailover(runtime, bot, failure.sessionId, failedAgent, {
      failedModel: failedTarget.bareModel ?? record?.options?.model,
      failedProviderId: failedTarget.providerId,
      ...(record ? { expectedFence: record.lease.runtimeFence } : {}),
      tier: turnTier ?? (isRoutableTier(cachedTier) ? cachedTier : undefined),
      actsForOwner: retryContext ? true : await resolveTurnActsForOwner(runtime, failure.sessionId),
      requestKey,
      ...(retryContext ? { retryContext } : {}),
      reason: `Auto-failover from ${failedAgent} after request rate/usage limit`
    })
  })
}
