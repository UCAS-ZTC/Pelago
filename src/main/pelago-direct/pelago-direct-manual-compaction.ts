// Manual one-click `/compact` execution for Pelago Direct structured sessions.
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import type {
  AgentSessionCommandAdmission,
  StructuredAgentSessionCommandRun
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { compactDirectContextThreeTier } from './pelago-direct-context-compaction'
import { computeDirectContextBudget } from './pelago-direct-context-budget'
import {
  getSessionCalibrationState,
  markCompactionExecuted,
  resolveDirectContextProfile,
  setSessionCalibrationState
} from './pelago-direct-context-usage'
import { replayJournalToIrMessagesWithMeta } from './pelago-direct-journal-replay'
import { collectActiveModelFabricVaultSecrets, resolvePelagoDirectSelection } from './pelago-direct-model-catalog'
import { withDirectBotTokenSecret } from './pelago-direct-bot-token'
import type { PelagoDirectSession } from './pelago-direct-session-state'
import { rejectDirectDispatch } from './pelago-direct-session-turn'

/** Runs explicit manual compaction for a live Pelago Direct session and settles its command turn cleanly. */
export async function runPelagoDirectManualCompaction(
  session: PelagoDirectSession,
  command: StructuredAgentSessionCommandRun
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
  const modelFabricService = getHostModelFabricService()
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
    maxTokens: budget.liveTurnTokenBudget,
    maxBytes: budget.liveTurnMaxBytes,
    perMessageMaxBytes: budget.perMessageReplayBytes,
    perToolMaxBytes: budget.perToolReplayBytes,
    digestMaxBytes: budget.digestMaxBytes
  })
  const baseSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const vaultSecrets = withDirectBotTokenSecret(baseSecrets, session.deps.botToolsToken)
  const compacted = await compactDirectContextThreeTier(replayed.messages, {
    sessionId,
    modelId,
    ...(bot?.id ? { botId: bot.id } : {}),
    contextWindowTokens: profile.contextWindowTokens,
    overheadTokens: budget.overheadTokens,
    // Force compaction pass even when below the 80% automatic trigger threshold.
    thresholdPercent: 5,
    maxTokens: Math.max(512, Math.floor(budget.replayTokenBudget * 0.5)),
    maxBytes: Math.max(2048, Math.floor(budget.replayMaxBytes * 0.5)),
    digestMaxBytes: budget.digestMaxBytes,
    vaultSecrets,
    calibrationState: null,
    economyRunner:
      typeof modelFabricService?.completeIrText === 'function' ? undefined : null
  })

  const calState = getSessionCalibrationState(sessionId)
  setSessionCalibrationState(
    sessionId,
    markCompactionExecuted(calState, compacted.messages.length)
  )

  const totalCompacted = replayed.compactedMessages + compacted.compactedMessages
  const summaryText =
    totalCompacted > 0
      ? `Compacted ${totalCompacted} earlier message(s) to free context window.`
      : compacted.trimmedToolResults > 0
        ? `Cleared ${compacted.trimmedToolResults} earlier tool output(s) to free context window.`
        : 'Conversation context compacted.'

  const completedAt = Date.now()
  sink.appendItem(
    command.resultIdentity,
    {
      kind: 'status',
      text: summaryText,
      tone: 'neutral',
      presentation: 'compaction'
    },
    { turnScope }
  )
  sink.appendItem(
    command.identity,
    {
      ...command.running,
      state: 'completed',
      outcome: 'success',
      completedAt,
      durationMs: Math.max(0, completedAt - startedAt)
    },
    { turnScope }
  )
  sink.publish()

  return { state: 'accepted', providerIdentity: null }
}
