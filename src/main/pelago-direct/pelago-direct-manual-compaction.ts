// Manual one-click `/compact` execution for Pelago Direct structured sessions with durable checkpoint persistence.
import { AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION } from '../../shared/agent-session/conversation-context/agent-session-compaction'
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { formatContextTokenCount } from '../../shared/native-chat/native-chat-context-usage-summary'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import type {
  AgentSessionCommandAdmission,
  StructuredAgentSessionCommandRun
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { saveSessionCompactionCheckpoint } from './pelago-direct-compaction-checkpoint-store'
import {
  compactDirectContextThreeTier,
  estimateIrMessageBytes,
  scrubReplayedIrMessages
} from './pelago-direct-context-compaction'
import {
  computeDirectContextBudget,
  estimateIrMessageTokens
} from './pelago-direct-context-budget'
import {
  buildDirectContextUsage,
  getSessionCalibrationState,
  markCompactionExecuted,
  resolveDirectContextProfile,
  setSessionCalibrationState
} from './pelago-direct-context-usage'
import { replayJournalToIrMessagesWithMeta } from './pelago-direct-journal-replay'
import {
  collectActiveModelFabricVaultSecrets,
  resolvePelagoDirectSelection
} from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import type { PelagoDirectSession } from './pelago-direct-session-state'
import { rejectDirectDispatch } from './pelago-direct-session-turn'
import { saveSessionToolClearingWatermark } from './pelago-direct-tool-clearing-store'
import type { EconomyCompactionRunner } from './pelago-direct-anchored-compaction'

export type PelagoDirectManualCompactionOptions = {
  storageRoot?: string
  economyRunner?: EconomyCompactionRunner | null
}

/** Runs explicit manual compaction for a live Pelago Direct session, persists its checkpoint, and settles cleanly. */
export async function runPelagoDirectManualCompaction(
  session: PelagoDirectSession,
  command: StructuredAgentSessionCommandRun,
  options: PelagoDirectManualCompactionOptions = {}
): Promise<AgentSessionCommandAdmission> {
  if (session.closed) {
    return rejectDirectDispatch('providerExited')
  }
  if (session.holdsDispatch) {
    return rejectDirectDispatch('queueFull')
  }
  const { sink, sessionId } = session.deps
  const turnScope = { kind: 'turn' as const, turnItemId: agentJournalItemKey(command.identity) }
  const startedAt = command.running.startedAt ?? Date.now()

  const record = session.deps.readRecord()
  const bot = session.deps.readBot()
  const resolved = await resolvePelagoDirectSelection({
    explicitUserModelOption: session.selected.get('model'),
    recordModelFabric: record?.modelFabric,
    botModelFabric: bot?.modelFabric,
    savedModelOption: session.selected.get('model'),
    globalDefaultModelFabric: session.deps.readGlobalDefaultModelFabric?.() ?? null
  }).catch(() => null)

  const modelId = resolved?.selection.modelId ?? session.selected.get('model') ?? 'pelago-direct'
  const providerId = resolved?.selection.providerId ?? ''
  let modelFabricService: ReturnType<typeof getHostModelFabricService> | null = null
  try {
    modelFabricService = getHostModelFabricService()
  } catch {
    modelFabricService = null
  }
  const profile = await resolveDirectContextProfile(
    providerId,
    modelId,
    modelFabricService?.store
  ).catch(() => ({
    contextWindowTokens: 128_000,
    source: 'family-default' as const,
    isLocalProvider: false,
    isOllamaEndpoint: false,
    supportsTools: 'unknown' as const,
    compactToolsMode: false
  }))

  const budget = computeDirectContextBudget({
    contextWindowTokens: profile.contextWindowTokens,
    systemPrompts: session.deps.standingInstructions ? [session.deps.standingInstructions] : [],
    tools: []
  })
  const replayed = await replayJournalToIrMessagesWithMeta(session.deps.reads(), {
    sessionId,
    compactionStorageRoot: options.storageRoot,
    maxTokens: budget.liveTurnTokenBudget,
    maxBytes: budget.liveTurnMaxBytes,
    perMessageMaxBytes: budget.perMessageReplayBytes,
    perToolMaxBytes: budget.perToolReplayBytes,
    digestMaxBytes: budget.digestMaxBytes,
    foldEarlier: profile.supportsTools !== false
  })
  const baseSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const vaultSecrets = withDirectBotTokenSecret(baseSecrets, session.deps.botToolsToken)

  const beforeHistoryTokens = replayed.messages.reduce(
    (sum, m) => sum + estimateIrMessageTokens(m),
    0
  )
  const beforeTotalTokens = budget.overheadTokens + beforeHistoryTokens
  const currentBytes = replayed.messages.reduce((sum, m) => sum + estimateIrMessageBytes(m), 0)
  // Manual compaction explicitly shrinks active history even when below the automatic 80% window cap.
  const targetMaxTokens = Math.min(
    Math.max(512, Math.floor(budget.replayTokenBudget * 0.5)),
    Math.max(256, Math.floor(beforeHistoryTokens * 0.45))
  )
  const targetMaxBytes = Math.min(
    Math.max(2048, Math.floor(budget.replayMaxBytes * 0.5)),
    Math.max(1024, Math.floor(currentBytes * 0.45))
  )

  const allowedTiers =
    bot && session.deps.resolveBotAllowedTiers
      ? await session.deps
          .resolveBotAllowedTiers(bot, session.deps.readActsForOwner?.() ?? true)
          .catch(() => ['economy'] as const)
      : undefined

  const compacted =
    replayed.messages.length > 2
      ? await compactDirectContextThreeTier(replayed.messages, {
          sessionId,
          modelId,
          ...(bot?.id ? { botId: bot.id } : {}),
          allowedTiers,
          contextWindowTokens: profile.contextWindowTokens,
          overheadTokens: budget.overheadTokens,
          thresholdPercent: 5,
          maxTokens: targetMaxTokens,
          maxBytes: targetMaxBytes,
          digestMaxBytes: budget.digestMaxBytes,
          vaultSecrets,
          calibrationState: null,
          storageRoot: options.storageRoot,
          // Never mutate disk L1 watermark before the compacted checkpoint itself is durably persisted.
          persistWatermark: false,
          economyRunner:
            options.economyRunner !== undefined
              ? options.economyRunner
              : typeof modelFabricService?.completeIrText === 'function'
                ? undefined
                : null
        })
      : null

  const compactedCount = compacted ? compacted.compactedMessages : 0
  const trimmedCount = compacted ? compacted.trimmedToolResults : 0
  const totalCompacted = replayed.compactedMessages + compactedCount
  const hasEffectiveCompaction =
    compacted !== null &&
    compacted.messages.length > 0 &&
    (compactedCount > 0 || trimmedCount > 0 || compacted.checkpointText !== null) &&
    (replayed.maxSequence ?? 0) > 0

  let summaryText = 'Nothing to compact yet — conversation history is already concise.'
  let outcome: 'success' | 'failure' = 'success'
  let effectiveSucceeded = false
  let afterTotalTokens = beforeTotalTokens

  if (hasEffectiveCompaction && compacted) {
    const scrubbedMessages = scrubReplayedIrMessages(compacted.messages, vaultSecrets)
    const scrubbedCheckpoint = compacted.checkpointText
      ? scrubDirectToolText(compacted.checkpointText, vaultSecrets)
      : null
    const afterHistoryTokens = scrubbedMessages.reduce(
      (sum, m) => sum + estimateIrMessageTokens(m),
      0
    )
    afterTotalTokens = budget.overheadTokens + afterHistoryTokens
    const savedTokens = Math.max(0, beforeHistoryTokens - afterHistoryTokens)
    const savedPercent =
      beforeHistoryTokens > 0 ? Math.round((savedTokens / beforeHistoryTokens) * 100) : 0
    const beforeFmt = formatContextTokenCount(beforeHistoryTokens)
    const afterFmt = formatContextTokenCount(afterHistoryTokens)
    try {
      await saveSessionCompactionCheckpoint(
        {
          version: 1,
          sessionId,
          floorKey: replayed.floorKey ?? '0',
          epoch: replayed.epoch ?? null,
          throughSequence: replayed.maxSequence!,
          messages: scrubbedMessages,
          checkpointText: scrubbedCheckpoint,
          compactedMessages: totalCompacted,
          trimmedToolResults: trimmedCount,
          updatedAt: Date.now()
        },
        options.storageRoot
      )
      if (compacted.watermark) {
        await saveSessionToolClearingWatermark(compacted.watermark, options.storageRoot, {
          reset: compacted.tierUsed === 'L2_anchored'
        }).catch(() => undefined)
      }
      const calState = getSessionCalibrationState(sessionId)
      setSessionCalibrationState(
        sessionId,
        markCompactionExecuted(calState, scrubbedMessages.length)
      )
      effectiveSucceeded = true
      const metricsClause = `(${beforeFmt} -> ${afterFmt} tokens, -${savedPercent}%)`
      summaryText =
        compactedCount > 0
          ? `Compacted ${totalCompacted} earlier message(s) ${metricsClause}.`
          : trimmedCount > 0
            ? `Cleared ${trimmedCount} earlier tool output(s) ${metricsClause}.`
            : totalCompacted > 0
              ? `Compacted ${totalCompacted} earlier message(s) ${metricsClause}.`
              : `Compacted conversation context ${metricsClause}.`
    } catch {
      outcome = 'failure'
      summaryText = 'Manual compaction could not be persisted; keeping existing conversation context.'
    }
  }

  const completedAt = Date.now()
  const refreshedContextUsage: AgentSessionContextUsage | undefined =
    effectiveSucceeded && profile.contextWindowTokens > 0
      ? buildDirectContextUsage(
          {
            inputTokens: Math.max(1, afterTotalTokens),
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheCreationTokens: 0
          },
          profile.contextWindowTokens,
          completedAt
        )
      : undefined
  const statusBody = effectiveSucceeded
    ? {
        kind: 'status' as const,
        text: summaryText,
        tone: 'neutral' as const,
        presentation: 'compaction' as const
      }
    : outcome === 'failure'
      ? {
          kind: 'status' as const,
          text: summaryText,
          tone: 'error' as const
        }
      : {
          kind: 'status' as const,
          text: summaryText,
          tone: 'warning' as const,
          presentation: AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION
        }
  sink.appendItem(command.resultIdentity, statusBody, { turnScope })
  sink.appendItem(
    command.identity,
    {
      ...command.running,
      state: 'completed',
      outcome,
      completedAt,
      durationMs: Math.max(0, completedAt - startedAt),
      ...(refreshedContextUsage ? { contextUsage: refreshedContextUsage } : {})
    },
    { turnScope }
  )
  if (refreshedContextUsage) {
    sink.setContextUsage?.(refreshedContextUsage)
  }
  sink.publish()

  return { state: 'accepted', providerIdentity: null }
}
