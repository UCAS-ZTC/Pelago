// L2 4-part anchored iterative context compaction + 3-tier (L1 watermark -> L2 economy -> L0 fallback) orchestrator.
import { fenceQuotedText } from '../../shared/quoted-text-fence'
import { tryRunHandoffCheckpointViaModelFabric } from '../bots/pelago-model-routing/pelago-model-subrun-http'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import {
  ANCHORED_COMPACTION_SYSTEM_PROMPT,
  ANCHORED_COMPACTION_UPDATE_SYSTEM_PROMPT,
  buildAnchoredCheckpointMessageText,
  buildEmptyThreeTierResult,
  builtinAnchoredL0Fallback,
  formatMessagesForEconomySummary,
  isAnchoredCheckpointPart,
  mergeCheckpointAndKeptMessages,
  runCompactionCallWithTimeout,
  splitEvictedAndKeptForAnchored,
  type EconomyCompactionRunner,
  type ThreeTierCompactionOptions,
  type ThreeTierCompactionResult
} from './pelago-direct-anchored-compaction-helpers'
import { estimateIrMessageBytes } from './pelago-direct-compaction-digest'
import { finalizeSummary } from './pelago-direct-compaction-facts'
import {
  buildGapVerificationPrompt,
  gapCandidates,
  gapVerificationBackstop,
  parseGapVerificationResponse
} from './pelago-direct-compaction-gaps'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'
import { clearIrToolOutputsWithWatermark } from './pelago-direct-tool-clearing'
import {
  archiveEvictedTurnsToDisk,
  createEmptyToolClearingWatermark,
  saveSessionToolClearingWatermark,
  type SessionToolClearingWatermark
} from './pelago-direct-tool-clearing-store'
import {
  decideDirectAutoCompaction,
  estimateCalibratedContextTokens,
  invalidateMeasuredAnchorAfterL1Clearing,
  markCompactionExecuted,
  type DirectCompactionDecision,
  type DirectUsageCalibrationState
} from './pelago-direct-usage-calibration'

export {
  ANCHORED_CHECKPOINT_PREFIX,
  ANCHORED_COMPACTION_SYSTEM_PROMPT,
  ANCHORED_COMPACTION_UPDATE_SYSTEM_PROMPT,
  type EconomyCompactionRunner,
  type L0FallbackCompactor,
  type ThreeTierCompactionOptions,
  type ThreeTierCompactionResult
} from './pelago-direct-anchored-compaction-helpers'
export { finalizeSummary } from './pelago-direct-compaction-facts'
export { gapCandidates } from './pelago-direct-compaction-gaps'

const DEFAULT_ECONOMY_TIMEOUT_MS = 12_000
const DEFAULT_GAP_TIMEOUT_MS = 6_000

const buildDefaultEconomyRunner =
  (allowedTiers: ThreeTierCompactionOptions['allowedTiers']): EconomyCompactionRunner =>
  async (prompt, signal, meta) =>
    tryRunHandoffCheckpointViaModelFabric(prompt, signal, {
      ...(meta?.botId ? { botId: meta.botId } : {}),
      ...(allowedTiers ? { allowedTiers } : {})
    })

async function runAnchoredL2Step(args: {
  split: ReturnType<typeof splitEvictedAndKeptForAnchored>
  runner: EconomyCompactionRunner
  options: ThreeTierCompactionOptions
  secrets: readonly string[]
  l1ArchivePaths: readonly string[]
  l1ClearedCount: number
  watermark: SessionToolClearingWatermark
  calibration: DirectUsageCalibrationState | null
  decision: DirectCompactionDecision | null
  now: number
}): Promise<ThreeTierCompactionResult | null> {
  const { split, options, runner, secrets, now } = args
  if (split.evicted.length === 0) {
    return null
  }
  const evictedText = formatMessagesForEconomySummary(split.evicted, secrets)
  const prompt = split.previousCheckpoint
    ? `${ANCHORED_COMPACTION_UPDATE_SYSTEM_PROMPT}\n\n<previous-checkpoint>\n${fenceQuotedText(split.previousCheckpoint)}\n</previous-checkpoint>\n\n<new-turns>\n${fenceQuotedText(evictedText)}\n</new-turns>`
    : `${ANCHORED_COMPACTION_SYSTEM_PROMPT}\n\n<conversation>\n${fenceQuotedText(evictedText)}\n</conversation>`
  const primary = await runCompactionCallWithTimeout(
    (sig) => runner(prompt, sig, { botId: options.botId, phase: 'checkpoint' }),
    options.economyTimeoutMs ?? DEFAULT_ECONOMY_TIMEOUT_MS
  )
  if (!primary || !primary.text.trim()) {
    return null
  }
  const gaps = gapCandidates(evictedText, primary.text, split.previousCheckpoint, split.evicted)
  let extraFacts: string[] = []
  let extraConstraints: string[] = []
  let gapPassExecuted = false
  if (gaps.length > 0 && options.enableGapVerification !== false) {
    gapPassExecuted = true
    const gapAns = await runCompactionCallWithTimeout(
      (sig) => runner(buildGapVerificationPrompt(primary.text, gaps), sig, { botId: options.botId, phase: 'gap' }),
      options.gapTimeoutMs ?? DEFAULT_GAP_TIMEOUT_MS
    )
    const parsedGap = gapAns?.text
      ? parseGapVerificationResponse(gapAns.text, gaps, primary.text, `${split.previousCheckpoint ?? ''}\n${evictedText}`)
      : null
    const resolved = parsedGap ?? gapVerificationBackstop(gaps)
    extraFacts = resolved.keepFacts
    extraConstraints = resolved.keepConstraints
  }
  const finalized = finalizeSummary(primary.text, {
    evictedMessages: split.evicted,
    previousSummary: split.previousCheckpoint,
    extraFacts,
    extraConstraints,
    vaultSecrets: secrets
  })
  const turnsArchive =
    options.archiveToDisk !== false
      ? await archiveEvictedTurnsToDisk({
          sessionId: options.sessionId,
          messages: split.evicted,
          formattedBody: evictedText,
          storageRoot: options.storageRoot,
          now
        }).catch(() => null)
      : null
  const allArchives = [...new Set([...split.priorArchivePaths, ...args.l1ArchivePaths, ...(turnsArchive ? [turnsArchive] : [])])]
  const checkpointText = buildAnchoredCheckpointMessageText(primary.modelUsed, finalized, allArchives)
  const merged = mergeCheckpointAndKeptMessages(checkpointText, split.kept, split.pinnedMsgRef)
  const preTurnCheckpointMessages =
    split.evictedStrictlyPreTurn && split.preTurnKept !== null
      ? mergeCheckpointAndKeptMessages(checkpointText, split.preTurnKept, null).messages
      : null
  const resetWm: SessionToolClearingWatermark = {
    ...createEmptyToolClearingWatermark(options.sessionId, now),
    archiveByCallId: { ...args.watermark.archiveByCallId }
  }
  if (options.persistWatermark !== false) {
    await saveSessionToolClearingWatermark(resetWm, options.storageRoot, { reset: true }).catch(() => undefined)
  }
  return {
    tierUsed: 'L2_anchored', messages: merged.messages, compactedMessages: split.evicted.length,
    trimmedToolResults: args.l1ClearedCount, pinnedCurrentTurnIndex: merged.pinnedCurrentTurnIndex,
    checkpointText, preTurnCheckpointMessages, modelUsed: primary.modelUsed, gapPassExecuted,
    archivePaths: allArchives, watermark: resetWm,
    calibrationState: args.calibration ? markCompactionExecuted(args.calibration, merged.messages.length, now) : null,
    decision: args.decision
  }
}

/** Runs 3-tier Pelago Direct context compaction: L1 watermark -> L2 4-part anchored -> L0 fallback. */
export async function runThreeTierContextCompaction(
  messages: readonly ModelFabricIrMessage[],
  options: ThreeTierCompactionOptions
): Promise<ThreeTierCompactionResult> {
  const now = options.now ?? Date.now()
  const secrets = options.vaultSecrets ?? []
  const pinnedRaw = options.pinnedCurrentTurnIndex ?? Math.max(0, messages.length - 1)
  const overheadTokens = Math.max(0, Math.round(options.overheadTokens ?? 0))
  const contextWindow =
    Number.isFinite(options.contextWindowTokens) && options.contextWindowTokens > 0
      ? Math.max(1, Math.floor(options.contextWindowTokens))
      : 128_000
  const threshold = Math.max(5, Math.min(95, options.thresholdPercent ?? 80))
  let calibration = options.calibrationState ?? null
  let decision: DirectCompactionDecision | null = null

  if (calibration) {
    decision = decideDirectAutoCompaction(calibration, {
      modelId: options.modelId,
      messages,
      overheadTokens,
      contextWindowTokens: contextWindow,
      thresholdPercent: threshold,
      now
    })
    calibration = decision.nextState
    if (!decision.shouldCompact) {
      return buildEmptyThreeTierResult({
        tierUsed: 'none',
        messages: messages.map((m) => ({ role: m.role, parts: [...m.parts] })),
        pinnedCurrentTurnIndex: pinnedRaw,
        trimmedToolResults: 0,
        archivePaths: [],
        watermark: options.priorWatermark ?? null,
        calibrationState: calibration,
        decision
      })
    }
  }

  const scaleFactor =
    decision && decision.effectiveTokens > decision.heuristicTokens && decision.heuristicTokens > 0
      ? decision.effectiveTokens / decision.heuristicTokens
      : calibration && Number.isFinite(calibration.wireRatio) && calibration.wireRatio > 1
        ? calibration.wireRatio
        : 1
  const effectiveMaxTokens = Math.max(256, Math.floor(options.maxTokens / scaleFactor))

  const l1 = await clearIrToolOutputsWithWatermark(messages, {
    sessionId: options.sessionId,
    targetTokenLimit: effectiveMaxTokens,
    vaultSecrets: secrets,
    storageRoot: options.storageRoot,
    persist: options.persistWatermark,
    archiveToDisk: options.archiveToDisk,
    priorWatermark: options.priorWatermark,
    now
  })
  const l1Mutated = l1.clearedCount > 0 || l1.advanced || l1.appliedExisting
  if (calibration && l1Mutated) {
    calibration = invalidateMeasuredAnchorAfterL1Clearing(calibration, l1.messages.length, now)
  }
  const archivePaths = l1.archivePath ? [l1.archivePath] : []
  const withinBytes =
    options.maxBytes === undefined ||
    l1.messages.reduce((sum, m) => sum + estimateIrMessageBytes(m), 0) <= options.maxBytes

  const buildL1Result = (
    tierUsed: 'none' | 'L1_watermark',
    calibrationState: DirectUsageCalibrationState | null
  ) =>
    buildEmptyThreeTierResult({
      tierUsed,
      messages: l1.messages,
      pinnedCurrentTurnIndex: pinnedRaw,
      trimmedToolResults: l1.clearedCount,
      archivePaths,
      watermark: l1.watermark,
      calibrationState,
      decision
    })

  if (calibration) {
    const postL1Est = estimateCalibratedContextTokens(calibration, {
      modelId: options.modelId,
      messages: l1.messages,
      overheadTokens
    })
    const postL1UsagePercent = (postL1Est.effectiveTokens / contextWindow) * 100
    const postL1MsgTokens = Math.max(0, postL1Est.effectiveTokens - overheadTokens)
    if (l1Mutated && postL1UsagePercent < threshold && postL1MsgTokens <= options.maxTokens && withinBytes) {
      return buildL1Result('L1_watermark', markCompactionExecuted(calibration, l1.messages.length, now))
    }
  } else if (l1.messages.reduce((sum, m) => sum + estimateIrMessageTokens(m), 0) <= effectiveMaxTokens && withinBytes) {
    return buildL1Result(l1.advanced || l1.appliedExisting ? 'L1_watermark' : 'none', null)
  }

  const runner =
    options.enableL2EconomyCompaction === false
      ? null
      : options.economyRunner === undefined
        ? buildDefaultEconomyRunner(options.allowedTiers)
        : options.economyRunner
  const startsWithAnchoredCheckpoint =
    l1.messages[0]?.role === 'user' && l1.messages[0].parts.some(isAnchoredCheckpointPart)
  const anchoredSplit =
    runner || startsWithAnchoredCheckpoint
      ? splitEvictedAndKeptForAnchored(l1.messages, effectiveMaxTokens, pinnedRaw, options.keepRecentUnits ?? 2)
      : null
  // Protect an existing L2 4-part checkpoint from L0 degradation when no uncompacted older turns remain.
  if (startsWithAnchoredCheckpoint && anchoredSplit && anchoredSplit.evicted.length === 0) {
    return buildL1Result(l1.clearedCount > 0 ? 'L1_watermark' : 'none', calibration)
  }
  if (runner && anchoredSplit) {
    const l2 = await runAnchoredL2Step({
      split: anchoredSplit, runner, options, secrets, l1ArchivePaths: archivePaths,
      l1ClearedCount: l1.clearedCount, watermark: l1.watermark, calibration, decision, now
    })
    if (l2) {
      return l2
    }
  }

  const l0 = (options.l0Fallback ?? builtinAnchoredL0Fallback)(l1.messages, {
    maxTokens: effectiveMaxTokens,
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
    ...(options.digestMaxBytes !== undefined ? { digestMaxBytes: options.digestMaxBytes } : {}),
    pinnedCurrentTurnIndex: pinnedRaw
  })
  return {
    tierUsed: 'L0_fallback',
    messages: l0.messages,
    compactedMessages: l0.compactedMessages,
    trimmedToolResults: l1.clearedCount + l0.trimmedToolResults,
    pinnedCurrentTurnIndex: l0.pinnedCurrentTurnIndex,
    checkpointText: null,
    modelUsed: null,
    gapPassExecuted: false,
    archivePaths,
    watermark: l1.watermark,
    calibrationState:
      calibration && (l0.compactedMessages > 0 || l0.trimmedToolResults > 0)
        ? markCompactionExecuted(calibration, l0.messages.length, now)
        : calibration,
    decision
  }
}
