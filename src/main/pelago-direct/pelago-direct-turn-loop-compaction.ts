// Live per-iteration 3-tier context compaction and calibrated TTFT token publishing for Pelago Direct.
import type { ModelFabricIrMessage, ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { saveSessionCompactionCheckpoint } from './pelago-direct-compaction-checkpoint-store'
import {
  computeDirectContextBudget,
  estimateIrMessageTokens,
  type DirectContextBudget
} from './pelago-direct-context-budget'
import {
  compactDirectContextThreeTier,
  DEFAULT_COMPACTION_DIGEST_MAX_BYTES,
  estimateIrMessageBytes,
  scrubReplayedIrMessages
} from './pelago-direct-context-compaction'
import {
  estimateCalibratedContextTokens,
  getSessionCalibrationState,
  markCompactionExecuted,
  setSessionCalibrationState
} from './pelago-direct-context-usage'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { capRecentToolResultImages } from './pelago-direct-turn-images'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'

/** Raw heuristic total input tokens (overhead + messages) used as denominator for `wireRatio` calibration. */
export function computeDirectHeuristicTotalTokens(
  iterBudget: DirectContextBudget,
  messages: readonly ModelFabricIrMessage[]
): number {
  let total = Math.max(0, Math.round(iterBudget.overheadTokens))
  for (const msg of messages) {
    total += estimateIrMessageTokens(msg)
  }
  return total
}

/** Computes and publishes calibrated pre-dispatch context token size so slow local models show accurate TTFT hints. */
export function publishDirectTurnEstimatedContextTokens(
  params: PelagoDirectTurnParams,
  iterBudget: DirectContextBudget,
  messages: readonly ModelFabricIrMessage[],
  activeModelId?: string
): number {
  const modelId = activeModelId ?? params.selection?.modelId
  const estimatedContextTokens =
    params.sessionId && modelId
      ? estimateCalibratedContextTokens(getSessionCalibrationState(params.sessionId), {
          modelId,
          messages,
          overheadTokens: iterBudget.overheadTokens
        }).effectiveTokens
      : computeDirectHeuristicTotalTokens(iterBudget, messages)
  const turnId =
    params.turnId ?? (params.turnScope.kind === 'turn' ? params.turnScope.turnItemId : undefined)
  if (turnId && estimatedContextTokens > 0) {
    params.sink.setActivity?.({ turnId, text: '', estimatedContextTokens })
  }
  return estimatedContextTokens
}

export async function applyDirectIterationCompaction(args: {
  params: PelagoDirectTurnParams
  activeModelId: string
  secrets: readonly string[]
  messages: ModelFabricIrMessage[]
  iteration: number
  activeWindowTokens: number
  iterSystem: readonly string[]
  iterTools: readonly ModelFabricIrTool[]
  pinnedCurrentTurnIndex: number
  emittedLiveCompaction: boolean
}): Promise<{
  iterBudget: DirectContextBudget
  pinnedCurrentTurnIndex: number
  emittedLiveCompaction: boolean
}> {
  if (args.iteration > 1) {
    capRecentToolResultImages(args.messages)
  }
  const iterBudget = computeDirectContextBudget({
    contextWindowTokens: args.activeWindowTokens,
    systemPrompts: args.iterSystem,
    tools: args.iterTools
  })
  const calState = getSessionCalibrationState(args.params.sessionId)
  const rawBytes = args.messages.reduce((sum, m) => sum + estimateIrMessageBytes(m), 0)
  const explicitByteCapExceeded =
    args.params.maxContextBytes !== undefined && rawBytes > args.params.maxContextBytes
  const thresholdPercent = Math.max(
    50,
    Math.min(
      80,
      Math.round(
        ((iterBudget.overheadTokens + iterBudget.liveTurnTokenBudget) /
          Math.max(1, args.activeWindowTokens)) *
          100
      )
    )
  )
  const economyRunner =
    args.params.economyCompactionRunner !== undefined
      ? args.params.economyCompactionRunner
      : args.params.modelFabricService.completeIrText
        ? undefined
        : null
  const compacted = await compactDirectContextThreeTier(args.messages, {
    sessionId: args.params.sessionId,
    modelId: args.activeModelId,
    ...(args.params.botId ? { botId: args.params.botId } : {}),
    allowedTiers: args.params.allowedTiers,
    contextWindowTokens: args.activeWindowTokens,
    overheadTokens: iterBudget.overheadTokens,
    thresholdPercent,
    maxTokens: iterBudget.liveTurnTokenBudget,
    maxBytes:
      args.params.maxContextBytes !== undefined
        ? args.params.maxContextBytes
        : iterBudget.liveTurnMaxBytes,
    digestMaxBytes:
      args.params.maxContextBytes !== undefined
        ? DEFAULT_COMPACTION_DIGEST_MAX_BYTES
        : iterBudget.digestMaxBytes,
    pinnedCurrentTurnIndex: args.pinnedCurrentTurnIndex,
    vaultSecrets: args.secrets,
    storageRoot: args.params.compactionStorageRoot,
    enableL2EconomyCompaction: args.params.enableL2EconomyCompaction,
    economyRunner,
    calibrationState: explicitByteCapExceeded ? null : calState
  })
  if (compacted.calibrationState) {
    setSessionCalibrationState(args.params.sessionId, compacted.calibrationState)
  } else if (
    explicitByteCapExceeded &&
    (compacted.compactedMessages > 0 || compacted.trimmedToolResults > 0)
  ) {
    setSessionCalibrationState(
      args.params.sessionId,
      markCompactionExecuted(calState, compacted.messages.length)
    )
  }
  let pinnedCurrentTurnIndex = args.pinnedCurrentTurnIndex
  let emittedLiveCompaction = args.emittedLiveCompaction
  if (
    compacted.tierUsed !== 'none' &&
    (compacted.compactedMessages > 0 || compacted.trimmedToolResults > 0)
  ) {
    args.messages.splice(0, args.messages.length, ...compacted.messages)
    pinnedCurrentTurnIndex = compacted.pinnedCurrentTurnIndex
    const anchor = args.params.replayCheckpointAnchor
    if (
      compacted.tierUsed === 'L2_anchored' &&
      compacted.checkpointText &&
      compacted.preTurnCheckpointMessages &&
      compacted.preTurnCheckpointMessages.length > 0 &&
      anchor &&
      anchor.throughSequence > 0 &&
      !args.params.signal.aborted
    ) {
      const scrubbedMessages = scrubReplayedIrMessages(
        compacted.preTurnCheckpointMessages,
        args.secrets
      )
      const scrubbedCheckpoint = scrubDirectToolText(compacted.checkpointText, args.secrets)
      await saveSessionCompactionCheckpoint(
        {
          version: 1,
          sessionId: args.params.sessionId,
          floorKey: anchor.floorKey,
          epoch: anchor.epoch,
          throughSequence: anchor.throughSequence,
          messages: scrubbedMessages,
          checkpointText: scrubbedCheckpoint,
          compactedMessages: (anchor.priorCompactedMessages ?? 0) + compacted.compactedMessages,
          trimmedToolResults: compacted.trimmedToolResults,
          updatedAt: Date.now()
        },
        args.params.compactionStorageRoot
      ).catch(() => {
        // The live context remains usable even when the checkpoint cannot be saved.
        args.params.emitNotice?.(
          'The automatic summary could not be saved. This turn can continue, but later turns may need to summarize again.',
          'turn-notice'
        )
      })
    }
    const skipDuplicateIter1Divider =
      args.iteration === 1 && args.params.replayCompactedNoticeEmitted === true
    if (
      (compacted.compactedMessages > 0 || compacted.tierUsed === 'L1_watermark') &&
      !emittedLiveCompaction &&
      !skipDuplicateIter1Divider
    ) {
      emittedLiveCompaction = true
      args.params.emitNotice?.(
        compacted.compactedMessages > 0
          ? `Compacted ${compacted.compactedMessages} earlier message(s) in-turn to stay within context limits.`
          : `Cleared ${compacted.trimmedToolResults} earlier tool output(s) to stay within context limits.`,
        'compaction'
      )
    }
  }
  return { iterBudget, pinnedCurrentTurnIndex, emittedLiveCompaction }
}
